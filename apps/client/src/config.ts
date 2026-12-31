/**
 * 客户端的构建期配置。
 *
 * 服务器地址写在 apps/client/.env.development / .env.production，构建时内联进包里。打包后无法修改：
 * 界面上没有入口，本机也不保存地址。换地址需要改配置文件后重新打包。
 *
 * 两份 .env 文件都按文本导入，靠 Bun 内联的 NODE_ENV 选用：开发服务器是 development，
 * bun build --production 是 production，用不到的那份会被从包里去掉。
 */

import { normalizeBaseUrl, parseDotenv } from "@tt/shared";
import developmentEnv from "../.env.development" with { type: "text" };
import productionEnv from "../.env.production" with { type: "text" };

const SERVER_URL_KEY = "TT_SERVER_URL";

export type ServerConfig = { ok: true; url: string } | { ok: false; error: string };

function resolveServerConfig(): ServerConfig {
  const configFile = `apps/client/${process.env.NODE_ENV === "production" ? ".env.production" : ".env.development"}`;
  const env = parseDotenv(process.env.NODE_ENV === "production" ? productionEnv : developmentEnv);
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
