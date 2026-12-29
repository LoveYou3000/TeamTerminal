import type { Database } from "bun:sqlite";
import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import type { ServerConfig } from "../config";
import type { DrizzleDb } from "../db/client";
import type { AuditRecorder } from "../services/audit";
import type { CredentialCipher } from "../services/crypto";
import type { LoginRateLimiter } from "../services/rate-limit";
import { APP_NAME, APP_VERSION } from "../version";
import { type AppEnv, captureClientIp, createRequireUser } from "./context";
import { errorHandler, forbidden } from "./errors";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { messageRoutes } from "./routes/messages";
import { teamRoutes } from "./routes/teams";
import { terminalRoutes } from "./routes/terminals";

export interface AppDeps {
  db: DrizzleDb;
  /** 原生连接，用于把多条语句包进同一个事务。 */
  sqlite: Database;
  cipher: CredentialCipher;
  config: ServerConfig;
  audit: AuditRecorder;
  rateLimiter: LoginRateLimiter;
  now: () => Date;
  log: (message: string) => void;
}

/** 组装 API 应用。静态页面（admin 后台）由 index.ts 里的 Bun.serve 负责。 */
export function createApp(deps: AppDeps): Hono<AppEnv> {
  const requireUser = createRequireUser(deps);
  const requirePlatformAdmin: MiddlewareHandler<AppEnv> = createMiddleware<AppEnv>(
    async (c, next) => {
      if (!c.get("user").isPlatformAdmin) {
        throw forbidden("需要平台管理员权限");
      }
      await next();
    },
  );

  const app = new Hono<AppEnv>();
  app.use("*", captureClientIp);
  app.use("/api/*", async (c, next) => {
    const started = performance.now();
    await next();
    if (c.req.path !== "/api/health") {
      deps.log(
        `${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - started)}ms`,
      );
    }
  });
  // client（Tauri）跨源调用；admin 与 server 同源，不依赖 CORS。
  app.use(
    "/api/*",
    cors({
      origin: (origin) => (deps.config.corsOrigins.includes(origin) ? origin : null),
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type", "X-TT-Client", "X-TT-Web"],
      maxAge: 600,
    }),
  );

  app.get("/api/health", (c) => c.json({ ok: true, name: APP_NAME, version: APP_VERSION }));
  app.route("/api/auth", authRoutes(deps));

  // 以下接口都需要登录。
  const api = new Hono<AppEnv>();
  api.use("/*", requireUser);
  api.route("/teams", teamRoutes(deps));
  api.route("/", terminalRoutes(deps));
  api.route("/messages", messageRoutes(deps));
  api.route("/admin", adminRoutes(deps, requirePlatformAdmin));
  app.route("/api", api);

  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: { code: "NOT_FOUND", message: "接口不存在" } }, 404);
    }
    return c.text("Not Found", 404);
  });
  app.onError(errorHandler);
  return app;
}
