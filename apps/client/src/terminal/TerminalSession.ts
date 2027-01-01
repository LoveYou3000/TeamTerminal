/**
 * 一个打开的终端：xterm 实例 + SSH 会话 + 连接记录上报。
 *
 * 不依赖 React，由 TerminalSessionsProvider 持有。host 元素始终在 DOM 里，
 * 只是在当前标签的视图和停放区（display: none）之间挪动；实例不销毁，
 * 所以切换标签或回到列表页时连接保持不断。xterm 在不可见时会暂停渲染，重新可见时自动刷新。
 *
 * 流程与原来单终端时一致：取连接信息 → 按容器尺寸算行列 → transport.connect；
 * 事件驱动：connected 聚焦、host-key 弹确认、closed 等待重连。
 */

import type { SshEvent, SshTransport, Terminal as TerminalInfo } from "@tt/shared";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { getApi } from "../api/session";
import { chooseSshTransport, newSessionId } from "../ssh";
import { createTerminal, fitToHost } from "./xterm";

export type TerminalPhase = "connecting" | "connected" | "closed";

/** 界面渲染用的状态快照；TerminalSessionsProvider 把它同步到 React。 */
export interface TerminalSnapshot {
  terminalId: string;
  /** 终端名称；元信息还没取到时为「终端」。 */
  name: string;
  meta: TerminalInfo | null;
  phase: TerminalPhase;
  error: string | null;
  closedMessage: string;
  /** 当前 SSH 会话标识；没有进行中的连接时为 null。文件面板（SFTP）用它复用这条连接。 */
  sessionId: string | null;
}

/** 需要用户确认的未知主机指纹；带上终端名和地址，多个终端同时连接时分得清是哪一台。 */
export interface HostKeyPrompt {
  name: string;
  address: string;
  port: number;
  fingerprint: string;
  keyType: string;
}

export interface TerminalSessionOptions {
  terminalId: string;
  /** 从列表打开时已知的元信息，先用它显示名称；连接时仍会重新拉取。 */
  meta?: TerminalInfo | null;
  /** 不在视图中时 host 元素停放的位置。 */
  park: HTMLElement;
  /** 状态有变化时调用，之后通过 snapshot() 读取。 */
  onChange: () => void;
  /**
   * 请用户确认未知主机指纹，用 decide 回应。
   * 返回的函数用来撤回弹窗（标签被关闭或重新连接时）。
   */
  confirmHostKey: (prompt: HostKeyPrompt, decide: (accept: boolean) => void) => () => void;
}

export class TerminalSession {
  readonly terminalId: string;
  /** xterm 的宿主元素。 */
  readonly host: HTMLDivElement;

  private readonly options: TerminalSessionOptions;
  private readonly term: Terminal;
  private readonly fit: FitAddon;
  private readonly transport: SshTransport;

  private meta: TerminalInfo | null;
  private phase: TerminalPhase = "connecting";
  private error: string | null = null;
  private closedMessage = "";

  /** 当前 SSH 会话标识；没有进行中的连接时为 null。 */
  private sessionId: string | null = null;
  /** 连接记录；ended 表示已经上报过结束。 */
  private access: { accessId: string; ended: boolean } | null = null;
  /** 最近一次「访问结束」上报，dispose 时等它完成。 */
  private pendingEnd: Promise<void> | null = null;
  /** 是否已收到 connected 事件。 */
  private connected = false;
  /** 连接序号，见 connect()。 */
  private connectSeq = 0;
  /** 远端当前的窗口大小（连接时给的，或最近一次 resize）。 */
  private remoteCols = 0;
  private remoteRows = 0;
  /** 本次连接的目标主机，用于指纹确认弹窗。 */
  private target: { address: string; port: number } | null = null;
  /** host 是否在标签视图里（而不是停放区）。 */
  private mounted = false;
  private observer: ResizeObserver | null = null;
  private frame = 0;
  private dismissHostKey: (() => void) | null = null;
  private disposed = false;

  constructor(options: TerminalSessionOptions) {
    this.options = options;
    this.terminalId = options.terminalId;
    this.meta = options.meta ?? null;
    this.transport = chooseSshTransport();

    this.host = document.createElement("div");
    this.host.className = "tt-term-host";
    options.park.appendChild(this.host);

    const { term, fit } = createTerminal();
    this.term = term;
    this.fit = fit;
    term.open(this.host);
    const encoder = new TextEncoder();
    term.onData((data) => {
      const sessionId = this.sessionId;
      if (sessionId) {
        void this.transport.write(sessionId, encoder.encode(data)).catch(() => {});
      }
    });
  }

  /** 当前的界面状态。 */
  snapshot(): TerminalSnapshot {
    return {
      terminalId: this.terminalId,
      name: this.meta?.name ?? "终端",
      meta: this.meta,
      phase: this.phase,
      error: this.error,
      closedMessage: this.closedMessage,
      sessionId: this.connected ? this.sessionId : null,
    };
  }

  /** 把 host 挪进标签视图，按容器尺寸同步行列并聚焦。 */
  mount(target: HTMLElement): void {
    if (this.disposed) {
      return;
    }
    this.mounted = true;
    if (this.host.parentElement !== target) {
      target.appendChild(this.host);
    }
    if (!this.observer) {
      // ResizeObserver 回调里直接改布局会触发
      // "ResizeObserver loop completed with undelivered notifications"，推迟到下一帧处理。
      this.observer = new ResizeObserver(() => this.scheduleSync());
    }
    this.observer.observe(this.host);
    this.syncSize();
    // 刚挪进来的这一帧 xterm 可能还没量好字符尺寸，下一帧再同步一次。
    this.scheduleSync();
    this.focus();
  }

  /** 离开标签视图：停掉尺寸监听，host 挪回停放区。连接不受影响。 */
  unmount(): void {
    if (this.disposed) {
      return;
    }
    this.mounted = false;
    this.observer?.disconnect();
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    if (this.host.parentElement !== this.options.park) {
      this.options.park.appendChild(this.host);
    }
  }

  focus(): void {
    if (this.mounted && !this.disposed) {
      this.term.focus();
    }
  }

  /** 连接（或重连）：重新取连接信息，建立新会话。 */
  async connect(): Promise<void> {
    if (this.disposed) {
      return;
    }
    // 每次连接一个序号：等待取连接信息期间如果又发起了新连接或标签被关闭，本次作废。
    const seq = ++this.connectSeq;
    // 上一轮留下的指纹确认弹窗已经没有意义，撤掉。
    this.dismissHostKey?.();
    this.dismissHostKey = null;
    // 先给旧会话的访问记录结账（幂等），再断开旧会话。
    void this.endAccess();
    const previous = this.sessionId;
    this.connected = false;
    if (previous) {
      void this.transport.disconnect(previous).catch(() => {});
      this.sessionId = null;
    }
    this.phase = "connecting";
    this.error = null;
    this.closedMessage = "";
    this.term.reset();
    this.notify();

    try {
      try {
        this.meta = (await getApi().getTerminal(this.terminalId)).terminal;
      } catch {
        // 元信息拿不到不阻塞连接，仅影响展示；保留已有的名称。
      }
      this.notify();
      const { credential } = await getApi().getTerminalCredential(this.terminalId);
      if (seq !== this.connectSeq) {
        // 已作废：刚记下的连接记录立即结束，不建立会话。
        void getApi()
          .endTerminalAccess(credential.accessId)
          .catch(() => {});
        return;
      }
      this.access = { accessId: credential.accessId, ended: false };
      this.target = { address: credential.address, port: credential.port };

      // 在视图里时按容器尺寸算行列；还在停放区就沿用当前行列，显示出来后 syncSize 会再同步。
      if (this.mounted) {
        try {
          fitToHost(this.term, this.fit, this.host);
        } catch {
          // 容器尺寸异常时跳过，后续 ResizeObserver 会再触发。
        }
      }
      const sessionId = newSessionId();
      this.sessionId = sessionId;
      this.remoteCols = this.term.cols;
      this.remoteRows = this.term.rows;
      await this.transport.connect(
        {
          sessionId,
          address: credential.address,
          port: credential.port,
          username: credential.username,
          authKind: credential.authKind,
          secret: credential.secret,
          passphrase: credential.passphrase,
          cols: this.term.cols,
          rows: this.term.rows,
        },
        (data) => {
          // 忽略旧会话的残留输出（重连后、关闭后）。
          if (this.sessionId === sessionId && !this.disposed) {
            this.term.write(data);
          }
        },
        this.handleEvent(sessionId),
      );
      if (this.disposed) {
        // 等待期间标签被关闭：disconnect 可能先于 Rust 侧登记会话而落空，补一次。
        void this.transport.disconnect(sessionId).catch(() => {});
      }
    } catch (cause) {
      if (seq !== this.connectSeq) {
        return;
      }
      this.phase = "closed";
      this.closedMessage = cause instanceof Error ? cause.message : "无法发起连接";
      this.notify();
      void this.endAccess();
    }
  }

  /** 主动断开；远端回 closed 事件后界面才切到「已断开」。 */
  disconnect(): void {
    const sessionId = this.sessionId;
    if (sessionId) {
      void this.transport.disconnect(sessionId).catch(() => {});
    }
  }

  /**
   * 关闭标签：断开连接、上报访问结束、释放 xterm。之后这个实例不能再使用。
   * 返回的 Promise 在访问结束的上报完成后 resolve（登出前要等它：令牌失效后就报不上了）。
   */
  dispose(): Promise<void> {
    if (this.disposed) {
      return this.pendingEnd ?? Promise.resolve();
    }
    this.disposed = true;
    this.unmount();
    this.dismissHostKey?.();
    this.dismissHostKey = null;
    // 让还在等待取连接信息的流程作废（见 connect）。
    this.connectSeq += 1;
    const sessionId = this.sessionId;
    if (sessionId) {
      void this.transport.disconnect(sessionId).catch(() => {});
      this.sessionId = null;
    }
    const reported = this.endAccess();
    this.term.dispose();
    this.host.remove();
    return reported;
  }

  private handleEvent(expectedSessionId: string): (event: SshEvent) => void {
    return (event) => {
      // 忽略旧会话的事件（重连后残留）。
      if (event.sessionId !== expectedSessionId || event.sessionId !== this.sessionId) {
        return;
      }
      switch (event.type) {
        case "connected": {
          this.connected = true;
          this.phase = "connected";
          this.error = null;
          this.notify();
          // 连接期间容器尺寸可能变过（比如标签是在停放区开始连接的），现在同步给远端。
          this.syncSize();
          this.focus();
          break;
        }
        case "host-key": {
          this.dismissHostKey = this.options.confirmHostKey(
            {
              name: this.meta?.name ?? "终端",
              address: this.target?.address ?? "",
              port: this.target?.port ?? 0,
              fingerprint: event.fingerprint,
              keyType: event.keyType,
            },
            (accept) => {
              this.dismissHostKey = null;
              void this.transport.trustHostKey(expectedSessionId, accept).catch(() => {});
            },
          );
          break;
        }
        case "error": {
          this.error = event.message;
          this.notify();
          break;
        }
        case "closed": {
          this.connected = false;
          this.phase = "closed";
          this.closedMessage = event.message;
          this.notify();
          void this.endAccess();
          break;
        }
      }
    };
  }

  /** 下一帧同步一次尺寸（同一帧内的多次触发合并）。 */
  private scheduleSync(): void {
    if (!this.frame) {
      this.frame = requestAnimationFrame(this.syncSize);
    }
  }

  private syncSize = (): void => {
    this.frame = 0;
    // 停放区里（或窗口最小化时）量不到尺寸，不去算，免得把远端改成 2×1。
    if (!this.mounted || this.host.clientWidth === 0 || this.host.clientHeight === 0) {
      return;
    }
    try {
      fitToHost(this.term, this.fit, this.host);
    } catch {
      // 容器尺寸异常时跳过，后续 ResizeObserver 会再触发。
      return;
    }
    // 和远端一致就不发，避免 fit → 布局变化 → 再次触发监听的循环。
    const { cols, rows } = this.term;
    if (!this.connected || cols <= 0 || rows <= 0) {
      return;
    }
    if (cols === this.remoteCols && rows === this.remoteRows) {
      return;
    }
    this.remoteCols = cols;
    this.remoteRows = rows;
    const sessionId = this.sessionId;
    if (sessionId) {
      void this.transport.resize(sessionId, cols, rows).catch(() => {});
    }
  };

  /**
   * 上报访问结束：无论 closed 还是关闭标签，每条连接记录只调一次。
   * 返回最近一次上报的 Promise；已经报过（或没有连接记录）时也返回它，方便调用方等待。
   */
  private endAccess(): Promise<void> {
    const access = this.access;
    if (!access || access.ended) {
      return this.pendingEnd ?? Promise.resolve();
    }
    access.ended = true;
    this.pendingEnd = getApi()
      .endTerminalAccess(access.accessId)
      .catch(() => {
        // 上报失败不影响界面
      });
    return this.pendingEnd;
  }

  private notify(): void {
    if (!this.disposed) {
      this.options.onChange();
    }
  }
}
