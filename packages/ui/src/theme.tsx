import { App as AntdApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import type { PropsWithChildren } from "react";

export const THEME_TOKENS = {
  colorPrimary: "#2563eb",
  borderRadius: 6,
} as const;

/** 统一的主题、中文文案，以及 antd 的 message / modal 上下文。 */
export function AppThemeProvider({ children }: PropsWithChildren) {
  return (
    <ConfigProvider locale={zhCN} theme={{ token: THEME_TOKENS }}>
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}
