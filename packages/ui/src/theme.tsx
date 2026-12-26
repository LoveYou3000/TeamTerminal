import type { ThemeConfig } from "antd";
import { App as AntdApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import type { PropsWithChildren } from "react";

export const THEME_TOKENS = {
  colorPrimary: "#2563eb",
  borderRadius: 6,
} as const;

interface AppThemeProviderProps extends PropsWithChildren {
  /** 追加在默认主题之上的配置（token / components）；不传时只用默认主题。 */
  theme?: ThemeConfig;
}

/** 统一的主题、中文文案，以及 antd 的 message / modal 上下文。 */
export function AppThemeProvider({ children, theme }: AppThemeProviderProps) {
  const merged: ThemeConfig = {
    ...theme,
    token: { ...THEME_TOKENS, ...theme?.token },
  };

  return (
    <ConfigProvider locale={zhCN} theme={merged}>
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}
