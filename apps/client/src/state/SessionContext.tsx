/**
 * 已登录会话状态：团队列表、当前团队。
 * 由 RequireSession（路由守卫）挂载，登录后所有页面从这里取。
 */

import type { Team, UserPublic } from "@tt/shared";
import { App } from "antd";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Navigate } from "react-router";
import { getApi } from "../api/session";
import { CURRENT_TEAM_KEY } from "../constants";
import { useAppState } from "./AppStateContext";

export interface SessionValue {
  user: UserPublic;
  setUser: (user: UserPublic | null) => void;
  teams: Team[];
  teamsLoading: boolean;
  refreshTeams: () => Promise<Team[]>;
  /** 当前团队 id；没有团队时为 null。 */
  currentTeamId: string | null;
  currentTeam: Team | null;
  switchTeam: (teamId: string | null) => void;
}

const SessionContext = createContext<SessionValue | null>(null);

function readStoredTeamId(): string | null {
  try {
    return localStorage.getItem(CURRENT_TEAM_KEY);
  } catch {
    return null;
  }
}

/** 路由守卫 + 会话状态提供者：未配置服务器或未登录时重定向。 */
export function RequireSession({ children }: { children: ReactNode }) {
  const { message } = App.useApp();
  const { serverUrl, user, setUser } = useAppState();
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [currentTeamId, setCurrentTeamId] = useState<string | null>(readStoredTeamId);

  const switchTeam = useCallback((teamId: string | null) => {
    try {
      if (teamId) {
        localStorage.setItem(CURRENT_TEAM_KEY, teamId);
      } else {
        localStorage.removeItem(CURRENT_TEAM_KEY);
      }
    } catch {
      // 忽略本地存储异常
    }
    setCurrentTeamId(teamId);
  }, []);

  const refreshTeams = useCallback(async () => {
    const { teams: list } = await getApi().listTeams();
    setTeams(list);
    return list;
  }, []);

  // 团队列表跟随登录用户：登录（或换账号）时拉取，退出时清空。
  useEffect(() => {
    if (!user) {
      setTeams(null);
      return;
    }
    let cancelled = false;
    refreshTeams().catch((error: unknown) => {
      if (!cancelled) {
        message.error(error instanceof Error ? error.message : "团队列表加载失败");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user, refreshTeams, message]);

  // 校正当前团队：本地存的 id 不在列表里时，回退到第一个团队。
  useEffect(() => {
    if (!teams) {
      return;
    }
    if (teams.length === 0) {
      if (currentTeamId !== null) {
        switchTeam(null);
      }
      return;
    }
    if (!currentTeamId || !teams.some((team) => team.id === currentTeamId)) {
      switchTeam(teams[0]?.id ?? null);
    }
  }, [teams, currentTeamId, switchTeam]);

  const value = useMemo<SessionValue>(() => {
    const list = teams ?? [];
    const storedValid =
      currentTeamId !== null && list.some((team) => team.id === currentTeamId)
        ? currentTeamId
        : null;
    const effectiveId = storedValid ?? list[0]?.id ?? null;
    return {
      user: user as UserPublic,
      setUser,
      teams: list,
      teamsLoading: teams === null,
      refreshTeams,
      currentTeamId: effectiveId,
      currentTeam: list.find((team) => team.id === effectiveId) ?? null,
      switchTeam,
    };
  }, [user, setUser, teams, currentTeamId, refreshTeams, switchTeam]);

  // 守卫：所有 hook 之后才允许提前返回。
  if (!serverUrl) {
    return <Navigate to="/setup" replace />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSession 必须在 RequireSession 内使用");
  }
  return value;
}
