/**
 * 客户端的构建期配置。
 *
 * 服务器地址写在 apps/client/app.config.json，构建时内联进包里。打包后无法修改：
 * 界面上没有入口，本机也不保存地址。换地址需要改配置文件后重新打包。
 */

import { normalizeBaseUrl } from "@tt/shared";
import appConfig from "../app.config.json";

const CONFIG_FILE = "apps/client/app.config.json";

export type ServerConfig = { ok: true; url: string } | { ok: false; error: string };

function resolveServerConfig(): ServerConfig {
  const raw = typeof appConfig.serverUrl === "string" ? appConfig.serverUrl.trim() : "";
  if (!raw) {
    return { ok: false, error: `${CONFIG_FILE} 里没有配置 serverUrl。` };
  }
  try {
    return { ok: true, url: normalizeBaseUrl(raw) };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, error: `${CONFIG_FILE} 的 serverUrl 无效：${reason}` };
  }
}

export const SERVER_CONFIG: ServerConfig = resolveServerConfig();
