/** SSH 传输层：Tauri 环境走 IPC，浏览器调试走开发中继。 */

import type { SshTransport } from "@tt/shared";
import { isTauriRuntime } from "@tt/shared";
import { relayTransport } from "./relayTransport";
import { tauriTransport } from "./tauriTransport";

export function chooseSshTransport(): SshTransport {
  return isTauriRuntime() ? tauriTransport : relayTransport;
}

/** 生成本次连接的会话标识。 */
export function newSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
