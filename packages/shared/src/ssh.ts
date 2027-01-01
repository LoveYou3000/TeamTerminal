/**
 * client 界面与 SSH 实现之间的契约。
 *
 * 正式实现走 Tauri invoke（apps/client/src-tauri），
 * 开发时另有一个基于 WebSocket 的实现（scripts/dev/relay.ts），用于在浏览器里调试界面。
 */

export interface SshConnectParams {
  /** 由界面生成的连接标识，后续 write / resize / disconnect 都用它。 */
  sessionId: string;
  address: string;
  port: number;
  username: string;
  authKind: "password" | "private_key";
  /** 密码或私钥内容。 */
  secret: string;
  /** 私钥的口令。 */
  passphrase: string | null;
  cols: number;
  rows: number;
}

export type SshEvent =
  | { type: "connected"; sessionId: string }
  /** 首次连接遇到未知主机指纹，需要用户决定是否信任。 */
  | { type: "host-key"; sessionId: string; fingerprint: string; keyType: string }
  | { type: "error"; sessionId: string; message: string }
  /** 连接结束（对端关闭、出错或主动断开），只会触发一次。 */
  | { type: "closed"; sessionId: string; message: string };

export type SshOutputHandler = (data: Uint8Array) => void;
export type SshEventHandler = (event: SshEvent) => void;

export interface SshTransport {
  /** 发起连接。resolve 只代表参数被接受，真正的结果通过 onEvent 通知。 */
  connect(
    params: SshConnectParams,
    onOutput: SshOutputHandler,
    onEvent: SshEventHandler,
  ): Promise<void>;
  write(sessionId: string, data: Uint8Array): Promise<void>;
  resize(sessionId: string, cols: number, rows: number): Promise<void>;
  /** 回应 host-key 事件。 */
  trustHostKey(sessionId: string, accept: boolean): Promise<void>;
  disconnect(sessionId: string): Promise<void>;
}

/** Tauri 命令名与参数，Rust 侧（apps/client/src-tauri/src）必须保持一致。 */
export const TAURI_COMMANDS = {
  connect: "ssh_connect",
  write: "ssh_write",
  resize: "ssh_resize",
  trust: "ssh_trust",
  disconnect: "ssh_disconnect",
  loadToken: "load_token",
  saveToken: "save_token",
  clearToken: "clear_token",
  sftpOpen: "ssh_sftp_open",
  sftpList: "ssh_sftp_list",
  sftpMkdir: "ssh_sftp_mkdir",
  sftpRename: "ssh_sftp_rename",
  sftpRemove: "ssh_sftp_remove",
  sftpExists: "ssh_sftp_exists",
  sftpDownload: "ssh_sftp_download",
  sftpUpload: "ssh_sftp_upload",
  sftpCancel: "ssh_sftp_cancel",
  sftpClose: "ssh_sftp_close",
} as const;

export function isTauriRuntime(): boolean {
  return typeof globalThis !== "undefined" && "__TAURI_INTERNALS__" in globalThis;
}
