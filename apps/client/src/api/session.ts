/**
 * 会话级的 api 客户端：内存中持有当前服务器地址与令牌，
 * 启动时根据存储内容初始化，登录 / 更换服务器时更新。
 */

import { type ApiClient, createApiClient } from "@tt/shared";
import {
  clearToken as clearStoredToken,
  setServerUrl as persistServerUrl,
  saveToken as persistToken,
} from "../storage";

export const APP_VERSION = "0.1.0";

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

let currentServerUrl: string | null = null;
let currentToken: string | null = null;
let client: ApiClient | null = null;
let unauthorizedHandler: (() => void) | null = null;

/** 收到 401 时由 api 客户端调用：清掉本地凭据并通知界面回到登录页。 */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function rebuildClient(): void {
  if (!currentServerUrl) {
    client = null;
    return;
  }
  client = createApiClient({
    baseUrl: currentServerUrl,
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
export function initSession(params: { serverUrl: string | null; token: string | null }): void {
  currentServerUrl = params.serverUrl;
  currentToken = params.token;
  rebuildClient();
}

export function getSessionServerUrl(): string | null {
  return currentServerUrl;
}

/** 当前可用的 api 客户端；未配置服务器时抛错。 */
export function getApi(): ApiClient {
  if (!client) {
    throw new Error("尚未配置服务器地址");
  }
  return client;
}

/** 保存新的服务器地址并重建客户端；旧令牌作废。调用方需先用 normalizeBaseUrl 归一化。 */
export async function applyServerUrl(url: string): Promise<void> {
  currentServerUrl = url;
  currentToken = null;
  await persistServerUrl(url);
  await clearStoredToken();
  rebuildClient();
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
