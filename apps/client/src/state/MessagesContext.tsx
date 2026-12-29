/**
 * 站内信的未读数：侧边栏徽标和消息页共用。
 * 页面可见时每 60 秒轮询一次，窗口回到前台时立刻刷新；发现新消息时提示一次。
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
  useState,
} from "react";
import { useNavigate } from "react-router";
import { getApi } from "../api/session";

/** 轮询间隔。server 没有推送，新消息最多延迟这么久出现。 */
export const UNREAD_POLL_MS = 60_000;

export interface MessagesValue {
  /** 未读数；还没拿到过时为 null。 */
  unread: number | null;
  /** 立即刷新一次未读数；标为已读、删除之后调用。 */
  refreshUnread: () => Promise<void>;
}

const MessagesContext = createContext<MessagesValue | null>(null);

export function MessagesProvider({ children }: { children: ReactNode }) {
  const { notification } = App.useApp();
  const navigate = useNavigate();
  const [unread, setUnread] = useState<number | null>(null);
  /** 上一次拿到的未读数，用来判断有没有新消息；和 unread 分开存，避免在 setState 里做副作用。 */
  const lastUnread = useRef<number | null>(null);
  const inFlight = useRef(false);

  const refreshUnread = useCallback(async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    try {
      const { unread: next } = await getApi().getUnreadMessageCount();
      const previous = lastUnread.current;
      lastUnread.current = next;
      setUnread(next);
      // 首次拿到数不算新消息；标为已读后变少也不提示。
      if (previous !== null && next > previous) {
        notification.info({
          message: "收到新的站内信",
          description: `你现在有 ${next} 条未读消息`,
          duration: 6,
          onClick: () => void navigate("/messages"),
        });
      }
    } catch {
      // 轮询失败不打扰用户，下一轮再试；401 由 api 客户端统一处理。
    } finally {
      inFlight.current = false;
    }
  }, [notification, navigate]);

  useEffect(() => {
    void refreshUnread();
    const refreshIfVisible = () => {
      if (!document.hidden) {
        void refreshUnread();
      }
    };
    const timer = window.setInterval(refreshIfVisible, UNREAD_POLL_MS);
    window.addEventListener("focus", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [refreshUnread]);

  const value = useMemo<MessagesValue>(() => ({ unread, refreshUnread }), [unread, refreshUnread]);

  return <MessagesContext.Provider value={value}>{children}</MessagesContext.Provider>;
}

export function useMessages(): MessagesValue {
  const value = useContext(MessagesContext);
  if (!value) {
    throw new Error("useMessages 必须在 MessagesProvider 内使用");
  }
  return value;
}
