/**
 * CLI 的构建期配置。
 *
 * 服务器地址写在 apps/cli/.env.development / .env.production，构建时内联进可执行文件，和桌面客户端
 * （apps/client/src/config.ts）是同一套做法：命令行上没有指定地址的参数，本机也不保存地址。
 * 换地址需要改配置文件后重新打包。
 *
 * 两份 .env 文件都按文本导入，靠 Bun 内联的 NODE_ENV 选用：源码运行是 development，
 * bun build --production 是 production，用不到的那份会被从包里去掉。
 */

import { normalizeBaseUrl, parseDotenv } from "@tt/shared";
import developmentEnv from "../.env.development" with { type: "text" };
import productionEnv from "../.env.production" with { type: "text" };

const SERVER_URL_KEY = "TT_SERVER_URL";

export type ServerConfig = { ok: true; url: string } | { ok: false; error: string };

function resolveServerConfig(): ServerConfig {
  const production = process.env.NODE_ENV === "production";
  const configFile = `apps/cli/${production ? ".env.production" : ".env.development"}`;
  const env = parseDotenv(production ? productionEnv : developmentEnv);
  const raw = env[SERVER_URL_KEY]?.trim() ?? "";
  if (!raw) {
    return { ok: false, error: `${configFile} 里没有配置 ${SERVER_URL_KEY}。` };
  }
  try {
    return { ok: true, url: normalizeBaseUrl(raw) };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, error: `${configFile} 的 ${SERVER_URL_KEY} 无效：${reason}` };
  }
}

export const SERVER_CONFIG: ServerConfig = resolveServerConfig();
