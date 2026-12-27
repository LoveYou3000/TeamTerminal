/**
 * 已打开终端的会话管理：哪些终端开着、各自的连接状态，以及打开 / 切换 / 关闭。
 *
 * 挂在 AppLayout 里，登录后的所有路由共享：切换标签、回到列表都不会断开连接；
 * 退出登录时 AppLayout 卸载，所有会话随之关闭。
 * 同一个终端只开一个会话：再次打开只是切换过去（已经断开的顺手重连）。
 */

import type { Terminal } from "@tt/shared";
import { App, Typography } from "antd";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { matchPath, useLocation, useNavigate } from "react-router";
import { TerminalSession, type TerminalSnapshot } from "../terminal/TerminalSession";

export interface TerminalSessionsValue {
  /** 已打开的终端，按打开顺序。 */
  sessions: TerminalSnapshot[];
  /** 当前显示的终端 id；不在终端页时为 null。 */
  activeId: string | null;
  /** 打开终端并切过去；已经打开的不重复开会话，只切换。 */
  openTerminal: (terminal: Terminal) => void;
  /** 按 id 打开，不导航：用于直接进入 #/terminal/:id（刷新后、或标签已关闭的旧地址）。 */
  openTerminalById: (terminalId: string) => void;
  /** 关闭终端：断开连接并移出标签栏。 */
  closeTerminal: (terminalId: string) => void;
  /** 关闭全部终端并等访问结束上报完成；登出前调用。 */
  closeAll: () => Promise<void>;
  reconnect: (terminalId: string) => void;
  disconnect: (terminalId: string) => void;
  /** 把终端的 xterm 宿主挪进 element；返回的函数把它挪回停放区。 */
  attach: (terminalId: string, element: HTMLElement) => () => void;
}

const TerminalSessionsContext = createContext<TerminalSessionsValue | null>(null);

export function terminalPath(terminalId: string): string {
  return `/terminal/${terminalId}`;
}

function activeIdFromPath(pathname: string): string | null {
  return matchPath("/terminal/:id", pathname)?.params.id ?? null;
}

export function TerminalSessionsProvider({ children }: { children: ReactNode }) {
  const { modal } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const parkRef = useRef<HTMLDivElement | null>(null);
  /** 会话实例按打开顺序存放；sessions 是它同步出来的快照。 */
  const sessionMap = useRef(new Map<string, TerminalSession>());
  const [sessions, setSessions] = useState<TerminalSnapshot[]>([]);

  const activeId = activeIdFromPath(location.pathname);

  const sync = useCallback(() => {
    setSessions([...sessionMap.current.values()].map((session) => session.snapshot()));
  }, []);

  const createSession = useCallback(
    (terminalId: string, meta: Terminal | null) => {
      const park = parkRef.current;
      if (!park || sessionMap.current.has(terminalId)) {
        return;
      }
      const session = new TerminalSession({
        terminalId,
        meta,
        park,
        onChange: sync,
        confirmHostKey: (prompt, decide) => {
          const instance = modal.confirm({
            title: "无法确认主机真实性",
            content: (
              <div>
                <p style={{ margin: 0 }}>
                  首次连接 <b>{prompt.name}</b>（{prompt.address}:{prompt.port}
                  ），无法确认它的真实性。 请核对指纹后决定是否继续。
                </p>
                <p style={{ margin: "8px 0 0" }}>
                  主机密钥类型：<Typography.Text code>{prompt.keyType}</Typography.Text>
                </p>
                <p style={{ margin: "4px 0 0" }}>
                  指纹：<Typography.Text code>{prompt.fingerprint}</Typography.Text>
                </p>
              </div>
            ),
            okText: "信任并继续",
            cancelText: "拒绝",
            onOk: () => decide(true),
            onCancel: () => decide(false),
          });
          return () => instance.destroy();
        },
      });
      sessionMap.current.set(terminalId, session);
      sync();
      void session.connect();
    },
    [modal, sync],
  );

  const openTerminal = useCallback(
    (terminal: Terminal) => {
      const existing = sessionMap.current.get(terminal.id);
      if (existing) {
        // 已经开着：不重复开会话，只切换过去；断开了的顺手重连。
        if (existing.snapshot().phase === "closed") {
          void existing.connect();
        }
      } else {
        createSession(terminal.id, terminal);
      }
      void navigate(terminalPath(terminal.id));
    },
    [createSession, navigate],
  );

  const openTerminalById = useCallback(
    (terminalId: string) => {
      createSession(terminalId, null);
    },
    [createSession],
  );

  const closeTerminal = useCallback(
    (terminalId: string) => {
      const session = sessionMap.current.get(terminalId);
      if (!session) {
        return;
      }
      const order = [...sessionMap.current.keys()];
      sessionMap.current.delete(terminalId);
      session.dispose();
      sync();
      // 关掉的是正在显示的终端：切到右边那个，没有就左边，再没有就回列表。
      if (activeId === terminalId) {
        const index = order.indexOf(terminalId);
        const neighbor = order[index + 1] ?? order[index - 1];
        void navigate(neighbor ? terminalPath(neighbor) : "/", { replace: true });
      }
    },
    [activeId, navigate, sync],
  );

  /** 关闭全部终端，等所有「访问结束」上报完成后再 resolve（登出前调用）。 */
  const closeAll = useCallback(async () => {
    const all = [...sessionMap.current.values()];
    sessionMap.current.clear();
    sync();
    await Promise.all(all.map((session) => session.dispose()));
  }, [sync]);

  const reconnect = useCallback((terminalId: string) => {
    void sessionMap.current.get(terminalId)?.connect();
  }, []);

  const disconnect = useCallback((terminalId: string) => {
    sessionMap.current.get(terminalId)?.disconnect();
  }, []);

  const attach = useCallback((terminalId: string, element: HTMLElement) => {
    const session = sessionMap.current.get(terminalId);
    if (!session) {
      return () => {};
    }
    session.mount(element);
    return () => session.unmount();
  }, []);

  // 快捷键：Ctrl+Tab / Cmd(Ctrl)+Shift+] 下一个，Ctrl+Shift+Tab / Cmd(Ctrl)+Shift+[ 上一个，
  // Cmd(Ctrl)+1…8 跳到第 n 个，Cmd(Ctrl)+9 跳到最后一个，Cmd(Ctrl)+Shift+W 关闭当前终端。
  // 用捕获阶段：终端聚焦时 xterm 不会先把这些组合键吃掉。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const ids = [...sessionMap.current.keys()];
      if (ids.length === 0 || event.altKey || !(event.ctrlKey || event.metaKey)) {
        return;
      }
      const index = activeId ? ids.indexOf(activeId) : -1;
      const neighbor = (offset: 1 | -1) => ids[(index + offset + ids.length) % ids.length];

      let target: string | undefined;
      if (event.code === "Tab" && event.ctrlKey && !event.metaKey) {
        target = neighbor(event.shiftKey ? -1 : 1);
      } else if (event.shiftKey) {
        if (event.code === "BracketRight") {
          target = neighbor(1);
        } else if (event.code === "BracketLeft") {
          target = neighbor(-1);
        } else if (event.code === "KeyW" && activeId) {
          event.preventDefault();
          closeTerminal(activeId);
          return;
        }
      } else if (/^Digit[1-9]$/.test(event.code)) {
        const count = Number(event.code.slice(5));
        target = count === 9 ? ids.at(-1) : ids[count - 1];
      }
      if (target) {
        event.preventDefault();
        void navigate(terminalPath(target));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeId, closeTerminal, navigate]);

  // 退出登录时 AppLayout 卸载：断开所有会话并上报访问结束。
  useEffect(() => {
    const map = sessionMap.current;
    const disposeAll = () => {
      for (const session of map.values()) {
        session.dispose();
      }
      map.clear();
    };
    // 刷新或关闭窗口也要收尾，否则这些连接记录会一直显示为「未结束」。
    // 上报请求带 keepalive（见 api/session.ts），页面卸载后仍会发出。
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) {
        disposeAll();
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      disposeAll();
    };
  }, []);

  const value = useMemo<TerminalSessionsValue>(
    () => ({
      sessions,
      activeId,
      openTerminal,
      openTerminalById,
      closeTerminal,
      closeAll,
      reconnect,
      disconnect,
      attach,
    }),
    [
      sessions,
      activeId,
      openTerminal,
      openTerminalById,
      closeTerminal,
      closeAll,
      reconnect,
      disconnect,
      attach,
    ],
  );

  return (
    <TerminalSessionsContext.Provider value={value}>
      {children}
      <div aria-hidden className="tt-term-park" ref={parkRef} />
    </TerminalSessionsContext.Provider>
  );
}

export function useTerminalSessions(): TerminalSessionsValue {
  const value = useContext(TerminalSessionsContext);
  if (!value) {
    throw new Error("useTerminalSessions 必须在 TerminalSessionsProvider 内使用");
  }
  return value;
}
