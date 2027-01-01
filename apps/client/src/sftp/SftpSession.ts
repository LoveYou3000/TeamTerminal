/**
 * 一个终端的 SFTP 会话：文件面板的状态（当前目录、条目、传输）和操作。
 *
 * 不依赖 React，由 SftpProvider 按 terminalId 持有（见 state/SftpContext.tsx）。
 * 传输由它管理，所以关掉面板或切到别的标签都不中断；
 * 终端断开、重连或关闭时由 provider 调 attach()，会话随之关闭或换到新的 SSH 会话上。
 *
 * 复用的是终端的 SSH 连接：这里只认终端会话的 sessionId，不接触连接凭据。
 */

import type { SftpEntry, SftpTransferEvent, SftpTransport } from "@tt/shared";
import { joinRemotePath, parentRemotePath, splitRemotePath, validateRemoteName } from "@tt/shared";
import { chooseSftpTransport, describeError, newTransferId } from "./index";

export type SftpStatus = "idle" | "opening" | "ready" | "error";
export type TransferStatus = "active" | "done" | "failed" | "cancelled";

/** 界面渲染用的传输快照。 */
export interface TransferSnapshot {
  id: string;
  direction: "upload" | "download";
  /** 文件名（显示用）。 */
  name: string;
  transferred: number;
  total: number;
  /** 字节 / 秒；没有在传时为 0。 */
  speed: number;
  status: TransferStatus;
  error: string | null;
}

/** 界面渲染用的状态快照；界面用 useSyncExternalStore 订阅。 */
export interface SftpSnapshot {
  /** 当前依附的 SSH 会话；终端没连上时为 null。 */
  sessionId: string | null;
  status: SftpStatus;
  /** 当前目录（绝对路径）；还没打开成功时为 null。 */
  path: string | null;
  /** 家目录；打开成功后有值。 */
  home: string | null;
  /** 当前目录的全部条目（目录在前）；隐藏文件的过滤在界面上做。 */
  entries: SftpEntry[];
  loading: boolean;
  /** 打开或读取目录失败的原因；单个操作失败直接抛给调用方。 */
  error: string | null;
  showHidden: boolean;
  transfers: TransferSnapshot[];
}

export interface SftpSessionOptions {
  terminalId: string;
  transport?: SftpTransport;
}

interface TransferRecord {
  snapshot: TransferSnapshot;
  /** 最近一次进度的字节数和时间，用来算速度。 */
  lastBytes: number;
  lastAt: number;
}

/** 当前目录里要显示的条目：按需过滤隐藏文件。 */
export function visibleEntries(snapshot: SftpSnapshot): SftpEntry[] {
  if (snapshot.showHidden) {
    return snapshot.entries;
  }
  return snapshot.entries.filter((entry) => !entry.name.startsWith("."));
}

export class SftpSession {
  readonly terminalId: string;

  private readonly transport: SftpTransport;
  private readonly listeners = new Set<() => void>();
  private readonly transfers = new Map<string, TransferRecord>();

  private sessionId: string | null = null;
  private status: SftpStatus = "idle";
  private path: string | null = null;
  private home: string | null = null;
  private entries: SftpEntry[] = [];
  private loading = false;
  private error: string | null = null;
  private showHidden = false;
  /** 列目录的序号：切到别的目录后，旧目录的结果不再生效。 */
  private listSeq = 0;
  private cached: SftpSnapshot | null = null;
  private disposed = false;

  constructor(options: SftpSessionOptions) {
    this.terminalId = options.terminalId;
    this.transport = options.transport ?? chooseSftpTransport();
  }

  /** 当前的界面状态；没有变化时返回同一个对象。 */
  snapshot = (): SftpSnapshot => {
    if (!this.cached) {
      this.cached = {
        sessionId: this.sessionId,
        status: this.status,
        path: this.path,
        home: this.home,
        entries: this.entries,
        loading: this.loading,
        error: this.error,
        showHidden: this.showHidden,
        transfers: [...this.transfers.values()].map((record) => record.snapshot),
      };
    }
    return this.cached;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * 终端会话变了：连上（或重连）就挂到新的 SSH 会话上，断开传 null。
   * 旧会话上的 SFTP 随之关闭；上面的传输会因通道断开而失败。
   */
  attach(sessionId: string | null): void {
    if (this.sessionId === sessionId) {
      return;
    }
    const previous = this.sessionId;
    this.sessionId = sessionId;
    this.status = "idle";
    this.listSeq += 1;
    this.entries = [];
    this.loading = false;
    this.error = null;
    if (previous) {
      void this.transport.close(previous).catch(() => {});
    }
    this.notify();
  }

  /** 标签关闭或退出登录：关掉会话，之后这个实例不能再使用。 */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.attach(null);
    this.listeners.clear();
  }

  /** 打开 SFTP 并进入目录：默认回到上次所在目录，没有就家目录；进不去再退回家目录。 */
  async open(preferred?: string | null): Promise<void> {
    const sessionId = this.sessionId;
    if (!sessionId) {
      return;
    }
    this.status = "opening";
    this.error = null;
    this.notify();
    try {
      const { home } = await this.transport.open(sessionId);
      if (sessionId !== this.sessionId) {
        return;
      }
      this.home = home;
      this.status = "ready";
      const target = preferred ?? this.path ?? home;
      if (!(await this.list(target)) && target !== home) {
        await this.list(home);
      }
    } catch (cause) {
      if (sessionId !== this.sessionId) {
        return;
      }
      this.status = "error";
      this.error = describeError(cause);
      this.notify();
    }
  }

  /** 进入目录；还没打开过就先打开。 */
  async goTo(path: string): Promise<void> {
    if (this.status === "ready") {
      await this.list(path);
    } else {
      await this.open(path);
    }
  }

  async up(): Promise<void> {
    if (this.path) {
      await this.goTo(parentRemotePath(this.path));
    }
  }

  async refresh(): Promise<void> {
    await this.goTo(this.path ?? this.home ?? ".");
  }

  setShowHidden(value: boolean): void {
    this.showHidden = value;
    this.notify();
  }

  /** 新建文件夹，然后刷新目录。名称不合法直接抛错。 */
  async mkdir(name: string): Promise<void> {
    const invalid = validateRemoteName(name);
    if (invalid) {
      throw new Error(invalid);
    }
    await this.require((sessionId) =>
      this.transport.mkdir(sessionId, joinRemotePath(this.path ?? "/", name.trim())),
    );
    await this.refresh();
  }

  /** 重命名当前目录里的一项。 */
  async rename(entry: SftpEntry, newName: string): Promise<void> {
    const invalid = validateRemoteName(newName);
    if (invalid) {
      throw new Error(invalid);
    }
    if (newName.trim() === entry.name) {
      return;
    }
    await this.require((sessionId) =>
      this.transport.rename(
        sessionId,
        entry.path,
        joinRemotePath(parentRemotePath(entry.path), newName.trim()),
      ),
    );
    await this.refresh();
  }

  /** 删除文件或空目录（不递归，非空目录服务器会拒绝）。 */
  async remove(entry: SftpEntry): Promise<void> {
    await this.require((sessionId) => this.transport.remove(sessionId, entry.path));
    await this.refresh();
  }

  /** 远端路径是否已存在。 */
  exists(remotePath: string): Promise<boolean> {
    return this.require((sessionId) => this.transport.exists(sessionId, remotePath));
  }

  /**
   * 下载一个文件。overwrite 为 false 且本地已有同名文件时拒绝（见 isExistsError），
   * 调用方问过用户后可以再用 overwrite=true 调一次。
   */
  async download(entry: SftpEntry, localPath: string, overwrite: boolean): Promise<void> {
    await this.startTransfer("download", entry.name, (transferId, onEvent) =>
      this.require((sessionId) =>
        this.transport.download(sessionId, entry.path, localPath, overwrite, transferId, onEvent),
      ),
    );
  }

  /** 上传一个本地文件到指定的远端路径；同名文件会被覆盖（要不要覆盖由调用方先确认）。 */
  async upload(localPath: string, remotePath: string, name: string): Promise<void> {
    await this.startTransfer("upload", name, (transferId, onEvent) =>
      this.require((sessionId) =>
        this.transport.upload(sessionId, localPath, remotePath, transferId, onEvent),
      ),
    );
  }

  /** 上传结束后刷新目录，让新文件出现在列表里。 */
  async refreshAfterUpload(): Promise<void> {
    if (this.status === "ready") {
      await this.refresh();
    }
  }

  cancel(transferId: string): void {
    void this.transport.cancel(transferId).catch(() => {});
  }

  /** 移除已经结束的传输记录。 */
  clearFinished(): void {
    for (const [id, record] of this.transfers) {
      if (record.snapshot.status !== "active") {
        this.transfers.delete(id);
      }
    }
    this.notify();
  }

  /** 面包屑用的各级目录（见 splitRemotePath）。 */
  breadcrumbs(): { name: string; path: string }[] {
    return splitRemotePath(this.path ?? "/");
  }

  /** 在当前依附的 SSH 会话上执行操作；没连上时抛错。 */
  private async require<T>(run: (sessionId: string) => Promise<T>): Promise<T> {
    const sessionId = this.sessionId;
    if (!sessionId) {
      throw new Error("终端尚未连接");
    }
    return run(sessionId);
  }

  /** 读目录；返回是否成功。失败时留在原目录，原因放进 error。 */
  private async list(path: string): Promise<boolean> {
    const sessionId = this.sessionId;
    if (!sessionId) {
      return false;
    }
    const seq = ++this.listSeq;
    this.loading = true;
    this.error = null;
    this.notify();
    try {
      const entries = await this.transport.list(sessionId, path);
      if (seq !== this.listSeq) {
        return false;
      }
      this.path = path;
      this.entries = entries;
      return true;
    } catch (cause) {
      if (seq !== this.listSeq) {
        return false;
      }
      this.error = describeError(cause);
      return false;
    } finally {
      if (seq === this.listSeq) {
        this.loading = false;
        this.notify();
      }
    }
  }

  /** 登记一个传输并开始；没能开始的（参数错误、重名被拒）不留记录，原因抛给调用方。 */
  private async startTransfer(
    direction: "upload" | "download",
    name: string,
    start: (transferId: string, onEvent: (event: SftpTransferEvent) => void) => Promise<void>,
  ): Promise<void> {
    const id = newTransferId();
    this.transfers.set(id, {
      snapshot: {
        id,
        direction,
        name,
        transferred: 0,
        total: 0,
        speed: 0,
        status: "active",
        error: null,
      },
      lastBytes: 0,
      lastAt: Date.now(),
    });
    this.notify();
    try {
      await start(id, (event) => this.handleEvent(id, event));
    } catch (cause) {
      this.transfers.delete(id);
      this.notify();
      throw cause;
    }
    if (direction === "upload") {
      void this.refreshAfterUpload();
    }
  }

  private handleEvent(id: string, event: SftpTransferEvent): void {
    const record = this.transfers.get(id);
    if (!record) {
      return;
    }
    const { snapshot } = record;
    switch (event.type) {
      case "progress": {
        const seconds = (Date.now() - record.lastAt) / 1000;
        if (seconds > 0.05 && event.transferred >= record.lastBytes) {
          // 指数平滑一下，免得数字跳来跳去。
          const instant = (event.transferred - record.lastBytes) / seconds;
          snapshot.speed = snapshot.speed === 0 ? instant : snapshot.speed * 0.6 + instant * 0.4;
          record.lastAt = Date.now();
          record.lastBytes = event.transferred;
        }
        snapshot.transferred = event.transferred;
        snapshot.total = event.total;
        break;
      }
      case "done":
        snapshot.status = "done";
        snapshot.transferred = snapshot.total;
        snapshot.speed = 0;
        break;
      case "failed":
        snapshot.status = "failed";
        snapshot.error = event.message;
        snapshot.speed = 0;
        break;
      case "cancelled":
        snapshot.status = "cancelled";
        snapshot.speed = 0;
        break;
    }
    this.notify();
  }

  private notify(): void {
    this.cached = null;
    if (this.disposed) {
      return;
    }
    for (const listener of this.listeners) {
      listener();
    }
  }
}
