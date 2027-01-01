/** SFTP 传输层：Tauri 环境走 IPC，浏览器调试模式不支持文件传输。 */

import type { SftpTransport } from "@tt/shared";
import { isTauriRuntime } from "@tt/shared";
import { tauriSftpTransport } from "./tauriSftpTransport";

export const SFTP_UNSUPPORTED_MESSAGE = "文件传输仅桌面端支持，浏览器调试模式下不可用";

async function rejectUnsupported(): Promise<never> {
  throw new Error(SFTP_UNSUPPORTED_MESSAGE);
}

/** 浏览器里每个方法都直接报错；界面会提前显示「仅桌面端支持」，正常走不到这里。 */
export const unsupportedSftpTransport: SftpTransport = {
  open: rejectUnsupported,
  list: rejectUnsupported,
  mkdir: rejectUnsupported,
  rename: rejectUnsupported,
  remove: rejectUnsupported,
  exists: rejectUnsupported,
  download: rejectUnsupported,
  upload: rejectUnsupported,
  cancel: rejectUnsupported,
  close: async () => {},
};

export function chooseSftpTransport(): SftpTransport {
  return isTauriRuntime() ? tauriSftpTransport : unsupportedSftpTransport;
}

/** 生成本次传输的标识。 */
export function newTransferId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `transfer-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** 本地路径的最后一段（Windows 用 `\`，其余用 `/`）。 */
export function localBasename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** 拼接本地路径，分隔符跟随目标文件夹的风格。 */
export function joinLocalPath(dir: string, name: string): string {
  const separator = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.endsWith(separator) ? `${dir}${name}` : `${dir}${separator}${name}`;
}

/**
 * Rust 侧拒绝覆盖时带的话。Tauri invoke 抛出来的是字符串而不是 Error，
 * 所以统一转成字符串再判断。
 */
export function isExistsError(cause: unknown): boolean {
  return String(cause).includes("已存在同名文件");
}

/** 把 invoke 抛出的任何东西转成给用户看的文案。 */
export function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
