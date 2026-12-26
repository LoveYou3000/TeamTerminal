/**
 * 启动 server：读配置 → 打开数据库并迁移 → 准备加密 → 创建初始管理员 → 监听端口。
 *
 * admin 后台页面有三种提供方式：
 * - 开发（dev.ts）：交给 Bun 的 HTML import（adminRoutes），带热更新。
 * - 普通构建：从静态目录读取（adminDir），见 index.ts。
 * - 单文件可执行：读取内嵌文件（adminFiles），见 scripts/build-server-binaries.ts。
 */
import { join } from "node:path";
import { ensureDataDir, loadConfig } from "./config";
import { openDatabase } from "./db/client";
import { applyMigrations } from "./db/migrate";
import { createApp } from "./http/app";
import { createAuditRecorder } from "./services/audit";
import { bootstrapAdmin } from "./services/bootstrap";
import { createCipher } from "./services/crypto";
import { LoginRateLimiter } from "./services/rate-limit";
import { APP_NAME, APP_VERSION } from "./version";

export interface StartOptions {
  /** admin 静态文件目录（普通构建）。 */
  adminDir?: string;
  /** 逻辑路径 → 内嵌文件路径（单文件可执行）。 */
  adminFiles?: Record<string, string>;
  /** Bun 的 HTML import 生成的页面路由（开发模式）。 */
  adminRoutes?: Record<string, Bun.HTMLBundle>;
  /** 是否开启开发模式（HMR）。 */
  development?: boolean;
}

const ADMIN_PREFIX = "/admin/";

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function clientIp(
  request: Request,
  server: { requestIP(request: Request): { address: string } | null },
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) {
      return forwarded;
    }
  }
  return server.requestIP(request)?.address ?? "127.0.0.1";
}

/** 带内容哈希的文件可以长期缓存，其余每次都重新验证。 */
function assetResponse(file: ReturnType<typeof Bun.file>, name: string): Response {
  const immutable = /-[a-z0-9]{8,}\.(js|css|png|svg|woff2?)$/i.test(name);
  return new Response(file, {
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    },
  });
}

function isUnsafePath(path: string): boolean {
  return path.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

/** 提供 admin 的静态文件；找不到的路径回退到 index.html（单页应用）。 */
async function resolveAdminAsset(
  options: StartOptions,
  pathname: string,
): Promise<Response | null> {
  if (pathname !== "/admin" && !pathname.startsWith(ADMIN_PREFIX)) {
    return null;
  }
  const isRoot = pathname === "/admin" || pathname === ADMIN_PREFIX;
  const requested = isRoot ? "" : pathname.slice(ADMIN_PREFIX.length);
  if (requested && isUnsafePath(requested)) {
    return new Response("Not Found", { status: 404 });
  }

  const names = requested ? [requested, "index.html"] : ["index.html"];
  for (const name of names) {
    if (options.adminFiles) {
      const embedded = options.adminFiles[name];
      if (embedded !== undefined) {
        return assetResponse(Bun.file(embedded), name);
      }
    } else if (options.adminDir) {
      const file = Bun.file(join(options.adminDir, name));
      if (await file.exists()) {
        return assetResponse(file, name);
      }
    }
  }
  return new Response("Not Found", { status: 404 });
}

export async function startServer(options: StartOptions): Promise<void> {
  const config = loadConfig();
  ensureDataDir(config);

  const { sqlite, db } = openDatabase(config.databasePath);
  const applied = applyMigrations(sqlite);
  if (applied.length > 0) {
    log(`已应用数据库迁移：${applied.join(", ")}`);
  }

  const { cipher, generated } = await createCipher(config);
  if (generated) {
    log(
      `警告：未设置 TT_SECRET_KEY，已自动生成主密钥并保存到 ${config.secretKeyFile}。` +
        "生产环境请显式设置 TT_SECRET_KEY；密钥丢失后已保存的终端凭据将无法解密。",
    );
  }

  const bootstrap = await bootstrapAdmin(db, {
    username: config.adminUsername,
    password: config.adminPassword,
  });
  if (bootstrap.created) {
    if (bootstrap.generatedPassword) {
      log(
        `已创建初始平台管理员：用户名 ${bootstrap.username}，密码 ${bootstrap.generatedPassword}`,
      );
      log("密码只显示这一次，请登录后尽快修改。");
    } else {
      log(`已创建初始平台管理员：${bootstrap.username}（密码来自 TT_ADMIN_PASSWORD）`);
    }
  }

  const app = createApp({
    db,
    sqlite,
    cipher,
    config,
    audit: createAuditRecorder(db),
    rateLimiter: new LoginRateLimiter(),
    now: () => new Date(),
    log: (message) => log(message),
  });

  if (options.adminDir && !(await Bun.file(join(options.adminDir, "index.html")).exists())) {
    sqlite.close();
    throw new Error(
      `找不到 admin 页面文件：${join(options.adminDir, "index.html")}。请先执行 bun run build。`,
    );
  }

  const hasPages = Boolean(options.adminDir || options.adminRoutes || options.adminFiles);
  const tls = config.tls
    ? { cert: Bun.file(config.tls.certFile), key: Bun.file(config.tls.keyFile) }
    : undefined;

  const server = Bun.serve({
    hostname: config.hostname,
    port: config.port,
    tls,
    routes: options.adminRoutes,
    development: options.development ? { hmr: true } : false,
    idleTimeout: 60,
    async fetch(request, upgradeServer) {
      const { pathname } = new URL(request.url);
      if (pathname === "/" || (pathname === "/admin" && !hasPages)) {
        return new Response(null, { status: 302, headers: { Location: ADMIN_PREFIX } });
      }
      const asset = await resolveAdminAsset(options, pathname);
      if (asset) {
        return asset;
      }
      return app.fetch(request, { ip: clientIp(request, upgradeServer, config.trustProxy) });
    },
  });

  const displayHost =
    config.hostname === "0.0.0.0" || config.hostname === "::" ? "localhost" : config.hostname;
  const scheme = tls ? "https" : "http";
  log(`${APP_NAME} server ${APP_VERSION} 已启动`);
  if (hasPages) {
    log(`  平台管理后台：${scheme}://${displayHost}:${server.port}${ADMIN_PREFIX}`);
  }
  log(`  API 健康检查：${scheme}://${displayHost}:${server.port}/api/health`);
  log(`  数据目录：${config.dataDir}`);

  const shutdown = () => {
    log("正在关闭……");
    server.stop();
    sqlite.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
