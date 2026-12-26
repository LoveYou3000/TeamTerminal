import { changePasswordSchema, loginSchema } from "@tt/shared";
import { and, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { AuthSessionRow } from "../../db/schema";
import { authSessions, users } from "../../db/schema";
import {
  burnPasswordCheck,
  hashPassword,
  hashToken,
  newToken,
  sessionExpiresAt,
  verifyPassword,
  WEB_SESSION_TTL_MS,
} from "../../services/auth";
import { newId, nowIso } from "../../version";
import type { AppDeps } from "../app";
import { type AppEnv, createRequireUser, SESSION_COOKIE } from "../context";
import { toUserPublic } from "../dto";
import { HttpError } from "../errors";
import { parseBody } from "../validate";

const MAX_HEADER_LENGTH = 512;

function truncate(value: string | undefined): string | null {
  return value ? value.slice(0, MAX_HEADER_LENGTH) : null;
}

function isSecureRequest(
  url: string,
  forwardedProto: string | undefined,
  trustProxy: boolean,
): boolean {
  if (new URL(url).protocol === "https:") {
    return true;
  }
  return trustProxy && forwardedProto?.split(",")[0]?.trim() === "https";
}

function mustGetUser(deps: AppDeps, userId: string) {
  const user = deps.db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) {
    throw new HttpError(401, "UNAUTHORIZED", "请先登录");
  }
  return user;
}

export function authRoutes(deps: AppDeps): Hono<AppEnv> {
  const requireUser = createRequireUser(deps);
  const app = new Hono<AppEnv>();

  /** 登录：client 取 token，admin 走 httpOnly cookie。 */
  app.post("/login", async (c) => {
    const input = await parseBody(loginSchema, c);
    const ip = c.get("ip");
    const limitKey = `${ip}|${input.username}`;
    if (deps.rateLimiter.isBlocked(limitKey)) {
      throw new HttpError(429, "RATE_LIMITED", "登录失败次数过多，请一分钟后再试");
    }

    const user = deps.db.select().from(users).where(eq(users.username, input.username)).get();
    let passwordOk = false;
    if (user) {
      passwordOk = await verifyPassword(input.password, user.passwordHash);
    } else {
      await burnPasswordCheck(input.password);
    }

    if (!user || !passwordOk) {
      deps.rateLimiter.recordFailure(limitKey);
      deps.audit({
        actorId: user?.id ?? null,
        action: "user.login_failed",
        targetType: "user",
        targetId: user?.id ?? null,
        detail: { username: input.username, client: input.client },
        ip,
      });
      throw new HttpError(401, "INVALID_CREDENTIALS", "用户名或密码错误");
    }
    if (user.disabled) {
      throw new HttpError(403, "USER_DISABLED", "该账号已被禁用");
    }
    deps.rateLimiter.reset(limitKey);

    const now = deps.now();
    const token = newToken();
    const session: AuthSessionRow = {
      id: newId(),
      userId: user.id,
      tokenHash: hashToken(token),
      kind: input.client,
      expiresAt: sessionExpiresAt(now, input.client).toISOString(),
      lastSeenAt: now.toISOString(),
      createdAt: now.toISOString(),
      userAgent: truncate(c.req.header("user-agent")),
      ip,
    };
    deps.db.insert(authSessions).values(session).run();
    deps.audit({
      actorId: user.id,
      action: "user.login",
      targetType: "user",
      targetId: user.id,
      detail: { client: input.client },
      ip,
    });

    if (input.client === "client") {
      return c.json({ user: toUserPublic(user), token });
    }
    const secure =
      deps.config.cookieSecure ||
      isSecureRequest(c.req.url, c.req.header("x-forwarded-proto"), deps.config.trustProxy);
    setCookie(c, SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      secure,
      maxAge: Math.floor(WEB_SESSION_TTL_MS / 1000),
    });
    return c.json({ user: toUserPublic(user) });
  });

  app.post("/logout", requireUser, (c) => {
    const user = c.get("user");
    deps.db.delete(authSessions).where(eq(authSessions.id, user.sessionId)).run();
    deps.audit({
      actorId: user.id,
      action: "user.logout",
      targetType: "user",
      targetId: user.id,
      ip: c.get("ip"),
    });
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  app.get("/me", requireUser, (c) => {
    return c.json({ user: toUserPublic(mustGetUser(deps, c.get("user").id)) });
  });

  /** 修改密码后，该用户的其他登录会话全部失效。 */
  app.post("/change-password", requireUser, async (c) => {
    const user = c.get("user");
    const input = await parseBody(changePasswordSchema, c);
    const row = mustGetUser(deps, user.id);
    if (!(await verifyPassword(input.oldPassword, row.passwordHash))) {
      throw new HttpError(400, "INVALID_PASSWORD", "当前密码不正确");
    }
    deps.db
      .update(users)
      .set({ passwordHash: await hashPassword(input.newPassword), updatedAt: nowIso(deps.now()) })
      .where(eq(users.id, row.id))
      .run();
    deps.db
      .delete(authSessions)
      .where(and(eq(authSessions.userId, row.id), ne(authSessions.id, user.sessionId)))
      .run();
    deps.audit({
      actorId: user.id,
      action: "user.change_password",
      targetType: "user",
      targetId: user.id,
      ip: c.get("ip"),
    });
    return c.body(null, 204);
  });

  return app;
}
