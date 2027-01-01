/**
 * client 界面与 SFTP 实现之间的契约：在终端会话的连接上浏览远端目录、上传、下载。
 *
 * 与 ssh.ts 的分工：SFTP 总是依附于一个终端会话（sessionId），复用它的 SSH 连接；
 * 这里不接触连接凭据。正式实现走 Tauri invoke（apps/client/src/sftp），
 * 浏览器调试模式不支持文件传输（见 apps/client/src/sftp/index.ts）。
 */

/** 目录里的一项；路径是远端的绝对路径，用 `/` 分隔。 */
export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  /** 字节数；目录为 0。 */
  size: number;
  /** 修改时间（Unix 毫秒）；服务器没给时为 null。 */
  modified: number | null;
  /** `rwxr-xr-x` 形式；服务器没给时为 null。 */
  permissions: string | null;
}

/** 传输事件，tag 字段为 `type`。每个传输以 done / failed / cancelled 之一结束，且只发一次。 */
export type SftpTransferEvent =
  | { type: "progress"; transferId: string; transferred: number; total: number }
  | { type: "done"; transferId: string }
  | { type: "failed"; transferId: string; message: string }
  | { type: "cancelled"; transferId: string };

export type SftpEventHandler = (event: SftpTransferEvent) => void;

export interface SftpTransport {
  /** 在终端会话上打开 SFTP，返回家目录路径；已经打开的直接复用。 */
  open(sessionId: string): Promise<{ home: string }>;
  /** 列出目录：目录在前，同类按名称。 */
  list(sessionId: string, path: string): Promise<SftpEntry[]>;
  mkdir(sessionId: string, path: string): Promise<void>;
  rename(sessionId: string, from: string, to: string): Promise<void>;
  /** 删除文件或空目录，不递归。 */
  remove(sessionId: string, path: string): Promise<void>;
  /** 目标是否已存在（上传前判断要不要问覆盖）。 */
  exists(sessionId: string, path: string): Promise<boolean>;
  /**
   * 开始下载并立即返回，之后的结果通过 onEvent 通知。
   * 目标已存在且 overwrite 为 false 时直接拒绝；远端先写到 `<localPath>.part`，写完再改名。
   */
  download(
    sessionId: string,
    remotePath: string,
    localPath: string,
    overwrite: boolean,
    transferId: string,
    onEvent: SftpEventHandler,
  ): Promise<void>;
  /** 开始上传并立即返回，之后的结果通过 onEvent 通知。远端按覆盖方式直写。 */
  upload(
    sessionId: string,
    localPath: string,
    remotePath: string,
    transferId: string,
    onEvent: SftpEventHandler,
  ): Promise<void>;
  /** 取消传输；已经结束的会报错。 */
  cancel(transferId: string): Promise<void>;
  /** 关闭 SFTP 会话；它上面的传输会失败。没打开过时什么也不做。 */
  close(sessionId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// 远端路径：SFTP 固定用 `/` 分隔，和本机是什么系统无关
// ---------------------------------------------------------------------------

/** 拼接远端路径；多余的斜杠会被合并，根目录仍然是 `/`。 */
export function joinRemotePath(dir: string, name: string): string {
  const base = dir.endsWith("/") ? dir.slice(0, -1) : dir;
  const clean = name.replace(/^\/+|\/+$/g, "");
  if (!clean) {
    return base || "/";
  }
  return `${base}/${clean}`;
}

/** 上一级目录；已经在根目录时返回 `/`。 */
export function parentRemotePath(path: string): string {
  const trimmed = path.replace(/\/+$/g, "");
  const index = trimmed.lastIndexOf("/");
  return index <= 0 ? "/" : trimmed.slice(0, index);
}

/** 最后一段名称；根目录返回 `/`。 */
export function remoteBasename(path: string): string {
  const trimmed = path.replace(/\/+$/g, "");
  if (trimmed === "") {
    return "/";
  }
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** 面包屑用的各级目录：根目录 + 每一级的名称和完整路径。 */
export function splitRemotePath(path: string): { name: string; path: string }[] {
  const parts = [{ name: "/", path: "/" }];
  let current = "";
  for (const segment of path.split("/")) {
    if (!segment) {
      continue;
    }
    current = `${current}/${segment}`;
    parts.push({ name: segment, path: current });
  }
  return parts;
}

/**
 * 新建 / 重命名时的名称校验；合法返回 null，否则返回给用户看的原因。
 * 不允许 `/`、空名、`.` 和 `..`；其余交给服务器按它自己的规则判断。
 */
export function validateRemoteName(name: string): string | null {
  if (!name.trim()) {
    return "名称不能为空";
  }
  if (name === "." || name === "..") {
    return "名称不能是 . 或 ..";
  }
  if (name.includes("/")) {
    return "名称不能包含 /";
  }
  if (name.includes("\0")) {
    return "名称不能包含控制字符";
  }
  return null;
}
