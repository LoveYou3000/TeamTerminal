/**
 * 应用根状态：服务器地址与当前登录用户。
 * 在 main.tsx 完成启动探测后由 App 挂到根部，登录 / 设置页都从这里取。
 */

import type { UserPublic } from "@tt/shared";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { applyServerUrl, setUnauthorizedHandler } from "../api/session";

export interface AppStateValue {
  /** 当前服务器地址；null 表示尚未配置。 */
  serverUrl: string | null;
  /** 当前登录用户；null 表示未登录。 */
  user: UserPublic | null;
  setUser: (user: UserPublic | null) => void;
  /** 保存新的服务器地址（写存储、重建 api 客户端），旧令牌作废。 */
  changeServer: (url: string) => Promise<void>;
}

const AppStateContext = createContext<AppStateValue | null>(null);

export function AppStateProvider({
  initialServerUrl,
  initialUser,
  children,
}: {
  initialServerUrl: string | null;
  initialUser: UserPublic | null;
  children: ReactNode;
}) {
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [user, setUser] = useState(initialUser);

  // 收到 401 时清空本地登录态，路由守卫会把用户带回登录页。
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, []);

  const value = useMemo<AppStateValue>(
    () => ({
      serverUrl,
      user,
      setUser,
      changeServer: async (url: string) => {
        await applyServerUrl(url);
        setServerUrl(url);
        setUser(null);
      },
    }),
    [serverUrl, user],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateValue {
  const value = useContext(AppStateContext);
  if (!value) {
    throw new Error("useAppState 必须在 AppStateProvider 内使用");
  }
  return value;
}
