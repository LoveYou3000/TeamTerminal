/**
 * 会话级的 api 客户端：服务器地址来自构建期配置（见 config.ts），
 * 内存中持有登录令牌，启动时从本机存储恢复。
 */

import { type ApiClient, createApiClient } from "@tt/shared";
import { SERVER_CONFIG } from "../config";
import { clearToken as clearStoredToken, saveToken as persistToken } from "../storage";

export const APP_VERSION = "0.1.4";

/** 按浏览器 UA 粗略判断平台，用于连接记录里的客户端描述。 */
function detectPlatform(): string {
  if (typeof navigator === "undefined") {
    return "未知";
  }
  const ua = navigator.userAgent;
  if (ua.includes("Mac")) {
    return "macOS";
  }
  if (ua.includes("Win")) {
    return "Windows";
  }
  if (ua.includes("Linux") && !ua.includes("Android")) {
    return "Linux";
  }
  return "Web";
}

let currentToken: string | null = null;
let client: ApiClient | null = null;
let unauthorizedHandler: (() => void) | null = null;

/** 收到 401 时由 api 客户端调用：清掉本地凭据并通知界面回到登录页。 */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function rebuildClient(): void {
  // 配置无效时不建客户端，界面会显示配置错误页。
  if (!SERVER_CONFIG.ok) {
    client = null;
    return;
  }
  client = createApiClient({
    baseUrl: SERVER_CONFIG.url,
    getToken: () => currentToken,
    clientInfo: `TeamTerminal Client ${APP_VERSION} (${detectPlatform()})`,
    // 离开终端页时的「连接结束」上报发生在页面卸载阶段，keepalive 让请求不被中断。
    fetch: (input, init) => globalThis.fetch(input, { ...init, keepalive: true }),
    onUnauthorized: () => {
      currentToken = null;
      void clearStoredToken();
      unauthorizedHandler?.();
    },
  });
}

/** 启动时初始化（不写存储）。 */
export function initSession(token: string | null): void {
  currentToken = token;
  rebuildClient();
}

/** 当前可用的 api 客户端；配置无效时抛错。 */
export function getApi(): ApiClient {
  if (!client) {
    throw new Error("客户端配置无效，无法连接服务器");
  }
  return client;
}

/** 登录成功后保存令牌。 */
export async function loginWithToken(token: string): Promise<void> {
  currentToken = token;
  await persistToken(token);
}

/** 退出登录：清掉本地令牌（服务端登出由调用方先行尝试）。 */
export async function forgetToken(): Promise<void> {
  currentToken = null;
  await clearStoredToken();
}
