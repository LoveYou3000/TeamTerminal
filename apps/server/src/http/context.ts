import type { ClientKind } from "@tt/shared";
import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { DrizzleDb } from "../db/client";
import { authSessions, users } from "../db/schema";
import {
  hashToken,
  isSessionExpired,
  sessionExpiresAt,
  shouldTouchSession,
} from "../services/auth";
import { HttpError } from "./errors";

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  isPlatformAdmin: boolean;
  sessionId: string;
  authKind: ClientKind;
}

export type AppEnv = {
  Variables: {
    user: AuthUser;
    ip: string;
  };
  Bindings: {
    /** 由 Bun.serve 的 fetch 传入的客户端 IP（测试里也会传）。 */
    ip?: string;
  };
};

export const SESSION_COOKIE = "tt_session";

/** admin 前端（cookie 登录）发起写请求时必须带的自定义请求头，用于防 CSRF。 */
export const WEB_REQUEST_HEADER = "x-tt-web";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** 把客户端 IP 放进上下文，后续审计和限速都用它。 */
export const captureClientIp: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
  async (c, next) => {
    const ip = c.env.ip;
    c.set("ip", ip ? ip : "127.0.0.1");
    await next();
  },
);

export function createRequireUser(deps: {
  db: DrizzleDb;
  now: () => Date;
}): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header("authorization");
    const bearer = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const token = bearer || getCookie(c, SESSION_COOKIE) || "";
    if (!token) {
      throw new HttpError(401, "UNAUTHORIZED", "请先登录");
    }

    const now = deps.now();
    const record = deps.db
      .select({ session: authSessions, user: users })
      .from(authSessions)
      .innerJoin(users, eq(authSessions.userId, users.id))
      .where(eq(authSessions.tokenHash, hashToken(token)))
      .get();
    if (!record || isSessionExpired(record.session.expiresAt, now)) {
      throw new HttpError(401, "UNAUTHORIZED", "登录已过期，请重新登录");
    }
    if (record.user.disabled) {
      deps.db.delete(authSessions).where(eq(authSessions.id, record.session.id)).run();
      throw new HttpError(403, "USER_DISABLED", "该账号已被禁用");
    }

    // cookie 是浏览器自动携带的，写操作必须带自定义头，挡住跨站表单伪造。
    if (!bearer && MUTATING_METHODS.has(c.req.method) && c.req.header(WEB_REQUEST_HEADER) !== "1") {
      throw new HttpError(403, "CSRF_REJECTED", "跨站请求被拒绝");
    }

    if (shouldTouchSession(record.session.lastSeenAt, now)) {
      deps.db
        .update(authSessions)
        .set({
          lastSeenAt: now.toISOString(),
          expiresAt:
            record.session.kind === "client"
              ? sessionExpiresAt(now, "client").toISOString()
              : record.session.expiresAt,
        })
        .where(eq(authSessions.id, record.session.id))
        .run();
    }

    c.set("user", {
      id: record.user.id,
      username: record.user.username,
      displayName: record.user.displayName,
      isPlatformAdmin: record.user.isPlatformAdmin,
      sessionId: record.session.id,
      authKind: record.session.kind,
    });
    await next();
  });
}
