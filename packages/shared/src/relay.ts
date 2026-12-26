import type { SshConnectParams } from "./ssh";

/**
 * 开发中继（scripts/dev/relay.ts）与浏览器之间的 WebSocket 协议。
 * 一个 WebSocket 对应一条 SSH 连接：文本帧是 JSON 控制消息，二进制帧是终端输出。
 */

export const RELAY_URL = "ws://127.0.0.1:2422/ssh";

export type RelayClientMessage =
  | { type: "connect"; params: SshConnectParams }
  | { type: "write"; data: string }
  | { type: "resize"; cols: number; rows: number }
  | { type: "disconnect" };

export type RelayServerMessage =
  { type: "connected" } | { type: "error"; message: string } | { type: "closed"; message: string };

export function encodeBinary(data: Uint8Array): string {
  let text = "";
  for (const byte of data) {
    text += String.fromCharCode(byte);
  }
  return btoa(text);
}

export function decodeBinary(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
