/** 应用根组件：路由表 + 全局主题。 */

import type { UserPublic } from "@tt/shared";
import { AppThemeProvider } from "@tt/ui";
import { useMemo } from "react";
import { createHashRouter, Navigate, RouterProvider } from "react-router";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { MePage } from "./pages/MePage";
import { SetupPage } from "./pages/SetupPage";
import { TeamSettingsPage } from "./pages/TeamSettingsPage";
import { TeamsPage } from "./pages/TeamsPage";
import { TerminalListPage } from "./pages/TerminalListPage";
import { TerminalPage } from "./pages/TerminalPage";
import { AppStateProvider } from "./state/AppStateContext";
import { RequireSession } from "./state/SessionContext";

export function App({
  bootServerUrl,
  bootUser,
}: {
  bootServerUrl: string | null;
  bootUser: UserPublic | null;
}) {
  const router = useMemo(
    () =>
      createHashRouter([
        { path: "/setup", element: <SetupPage /> },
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
            { path: "me", element: <MePage /> },
          ],
        },
        { path: "*", element: <Navigate to="/" replace /> },
      ]),
    [],
  );

  return (
    <AppStateProvider initialServerUrl={bootServerUrl} initialUser={bootUser}>
      <AppThemeProvider>
        <RouterProvider router={router} />
      </AppThemeProvider>
    </AppStateProvider>
  );
}
