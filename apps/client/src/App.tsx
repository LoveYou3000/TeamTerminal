/** 应用根组件：路由表 + 全局主题；配置无效时显示配置错误页。 */

import type { UserPublic } from "@tt/shared";
import { AppThemeProvider } from "@tt/ui";
import { useMemo } from "react";
import { createHashRouter, Navigate, RouterProvider } from "react-router";
import { AppLayout } from "./components/AppLayout";
import { SERVER_CONFIG } from "./config";
import { ConfigErrorPage } from "./pages/ConfigErrorPage";
import { LoginPage } from "./pages/LoginPage";
import { MePage } from "./pages/MePage";
import { MessagesPage } from "./pages/MessagesPage";
import { TeamSettingsPage } from "./pages/TeamSettingsPage";
import { TeamsPage } from "./pages/TeamsPage";
import { TerminalListPage } from "./pages/TerminalListPage";
import { TerminalPage } from "./pages/TerminalPage";
import { AppStateProvider } from "./state/AppStateContext";
import { RequireSession } from "./state/SessionContext";
import { CLIENT_THEME } from "./theme";

export function App({ bootUser }: { bootUser: UserPublic | null }) {
  const router = useMemo(
    () =>
      createHashRouter([
        { path: "/login", element: <LoginPage /> },
        {
          path: "/",
          element: (
            <RequireSession>
              <AppLayout />
            </RequireSession>
          ),
          children: [
            { index: true, element: <TerminalListPage /> },
            { path: "terminal/:id", element: <TerminalPage /> },
            { path: "teams", element: <TeamsPage /> },
            { path: "teams/:id/settings", element: <TeamSettingsPage /> },
            { path: "messages", element: <MessagesPage /> },
            { path: "me", element: <MePage /> },
          ],
        },
        { path: "*", element: <Navigate to="/" replace /> },
      ]),
    [],
  );

  return (
    <AppStateProvider initialUser={bootUser}>
      <AppThemeProvider theme={CLIENT_THEME}>
        {SERVER_CONFIG.ok ? (
          <RouterProvider router={router} />
        ) : (
          <ConfigErrorPage error={SERVER_CONFIG.error} />
        )}
      </AppThemeProvider>
    </AppStateProvider>
  );
}
