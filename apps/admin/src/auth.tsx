import type { UserPublic } from "@tt/shared";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import { setUnauthorizedHandler } from "./api/client";

interface AuthContextValue {
  user: UserPublic | null;
  setUser: (user: UserPublic | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** 全局登录态：会话失效（401）时清空用户并跳回登录页。 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      if (window.location.hash !== "#/login") {
        window.location.hash = "#/login";
      }
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, []);

  return <AuthContext.Provider value={{ user, setUser }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth 必须在 AuthProvider 内使用");
  }
  return value;
}
