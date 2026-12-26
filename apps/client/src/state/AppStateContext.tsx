/**
 * 应用根状态：当前登录用户。
 * 在 main.tsx 完成启动探测后由 App 挂到根部，各页面从这里取。
 */

import type { UserPublic } from "@tt/shared";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { setUnauthorizedHandler } from "../api/session";

export interface AppStateValue {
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
