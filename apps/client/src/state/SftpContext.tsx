/**
 * 各终端的 SFTP 会话管理：按终端 id 持有 SftpSession，跟着终端的连接状态挂上 / 摘掉。
 *
 * 挂在 AppLayout 里 TerminalSessionsProvider 的里面：要读终端会话列表。
 * 传输记录也在 SftpSession 里，所以面板关着、切到别的标签时传输照常进行。
 */

import { App } from "antd";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type { SftpSnapshot } from "../sftp/SftpSession";
import { SftpSession } from "../sftp/SftpSession";
import { useTerminalSessions } from "./TerminalSessionsContext";

type SftpGetter = (terminalId: string) => SftpSession;

const SftpContext = createContext<SftpGetter | null>(null);

/** 覆盖同名文件前的确认；覆盖返回 true，跳过返回 false。 */
export type ConfirmOverwrite = (
  direction: "upload" | "download",
  names: string[],
) => Promise<boolean>;

const ConfirmOverwriteContext = createContext<ConfirmOverwrite | null>(null);

export function SftpProvider({ children }: { children: ReactNode }) {
  const { sessions } = useTerminalSessions();
  const { modal } = App.useApp();
  /** 按需创建，直到终端标签关闭才销毁（中间可能一直没打开过面板）。 */
  const map = useRef(new Map<string, SftpSession>());

  const get = useCallback<SftpGetter>((terminalId) => {
    let session = map.current.get(terminalId);
    if (!session) {
      session = new SftpSession({ terminalId });
      map.current.set(terminalId, session);
    }
    return session;
  }, []);

  const confirmOverwrite = useMemo<ConfirmOverwrite>(
    () => (direction, names) => {
      const what = direction === "upload" ? "远端" : "本地";
      const preview =
        names.length === 0 ? "" : names.slice(0, 5).join("、") + (names.length > 5 ? " 等" : "");
      return new Promise((resolve) => {
        modal.confirm({
          title: `覆盖 ${what}的 ${names.length} 个同名文件？`,
          content: (
            <div>
              <p style={{ margin: 0 }}>
                {what}已经有同名的文件：{preview}
              </p>
              <p style={{ margin: "8px 0 0" }}>「覆盖」会替换它们，「跳过」只处理其余的文件。</p>
            </div>
          ),
          okText: "覆盖",
          cancelText: "跳过",
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
    },
    [modal],
  );

  // 终端会话变化：连上（或重连）就挂到新的 SSH 会话上，断开就摘掉；关掉的标签顺手销毁。
  useEffect(() => {
    const alive = new Set<string>();
    for (const terminal of sessions) {
      alive.add(terminal.terminalId);
      get(terminal.terminalId).attach(terminal.phase === "connected" ? terminal.sessionId : null);
    }
    for (const [terminalId, session] of map.current) {
      if (!alive.has(terminalId)) {
        session.dispose();
        map.current.delete(terminalId);
      }
    }
  }, [sessions, get]);

  // 退出登录时 AppLayout 卸载：关掉所有 SFTP 会话。
  useEffect(() => {
    const current = map.current;
    return () => {
      for (const session of current.values()) {
        session.dispose();
      }
      current.clear();
    };
  }, []);

  const value = useMemo(() => ({ get, confirmOverwrite }), [get, confirmOverwrite]);

  return (
    <SftpContext.Provider value={value.get}>
      <ConfirmOverwriteContext.Provider value={value.confirmOverwrite}>
        {children}
      </ConfirmOverwriteContext.Provider>
    </SftpContext.Provider>
  );
}

/**
 * 取某个终端的 SFTP 会话和它的状态快照。
 * 快照用 useSyncExternalStore 订阅；session 的引用稳定，可以放心放进依赖里。
 */
export function useSftp(terminalId: string): [SftpSession, SftpSnapshot] {
  const get = useContext(SftpContext);
  if (!get) {
    throw new Error("useSftp 必须在 SftpProvider 内使用");
  }
  const session = get(terminalId);
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  return [session, snapshot];
}

/** 覆盖同名文件的确认弹窗。 */
export function useConfirmOverwrite(): ConfirmOverwrite {
  const confirm = useContext(ConfirmOverwriteContext);
  if (!confirm) {
    throw new Error("useConfirmOverwrite 必须在 SftpProvider 内使用");
  }
  return confirm;
}
