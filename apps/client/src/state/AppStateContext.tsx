/**
 * 应用根状态：服务器地址（构建期固定）与当前登录用户。
 * 在 main.tsx 完成启动探测后由 App 挂到根部，各页面从这里取。
 */

import type { UserPublic } from "@tt/shared";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { setUnauthorizedHandler } from "../api/session";
import { SERVER_CONFIG } from "../config";

export interface AppStateValue {
  /** 构建时配置的服务器地址；配置无效时为 null。 */
  serverUrl: string | null;
  /** 配置无效时的说明；正常为 null。 */
  configError: string | null;
  /** 当前登录用户；null 表示未登录。 */
  user: UserPublic | null;
  setUser: (user: UserPublic | null) => void;
}

const AppStateContext = createContext<AppStateValue | null>(null);

export function AppStateProvider({
  initialUser,
  children,
}: {
  initialUser: UserPublic | null;
  children: ReactNode;
}) {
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
      serverUrl: SERVER_CONFIG.ok ? SERVER_CONFIG.url : null,
      configError: SERVER_CONFIG.ok ? null : SERVER_CONFIG.error,
      user,
      setUser,
    }),
    [user],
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
