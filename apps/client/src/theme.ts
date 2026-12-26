/**
 * 客户端的 antd 主题：冷灰中性色 + 品牌蓝，叠在 @tt/ui 的默认主题之上。
 * 颜色和字体同时写在 styles.css 的 CSS 变量里（:root），两处保持一致。
 */

import type { ThemeConfig } from "antd";

export const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, "Noto Sans", sans-serif';
export const FONT_MONO =
  '"JetBrains Mono", "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace';

/** 侧边栏配色。 */
export const SIDER = {
  bg: "#0f172a",
  text: "rgba(255, 255, 255, 0.68)",
  textMuted: "rgba(255, 255, 255, 0.45)",
  hover: "rgba(255, 255, 255, 0.06)",
  selected: "rgba(255, 255, 255, 0.14)",
} as const;

export const CLIENT_THEME: ThemeConfig = {
  token: {
    colorPrimary: "#2563eb",
    colorInfo: "#2563eb",
    colorSuccess: "#16a34a",
    colorWarning: "#d97706",
    colorError: "#dc2626",
    colorTextBase: "#0f172a",
    colorBgLayout: "#f3f5f9",
    colorBorder: "#d6dbe3",
    colorBorderSecondary: "#e9edf2",
    borderRadius: 8,
    controlHeight: 36,
    controlHeightSM: 28,
    controlHeightLG: 42,
    controlHeightXS: 20,
    fontFamily: FONT_SANS,
    fontFamilyCode: FONT_MONO,
    fontSizeHeading4: 22,
    boxShadowSecondary: "0 12px 32px -8px rgba(15, 23, 42, 0.16), 0 2px 8px rgba(15, 23, 42, 0.06)",
    boxShadowTertiary: "0 4px 14px rgba(15, 23, 42, 0.08)",
  },
  components: {
    Layout: { siderBg: SIDER.bg, bodyBg: "#f3f5f9" },
    Menu: {
      activeBarBorderWidth: 0,
      itemBorderRadius: 8,
      itemMarginBlock: 4,
      itemMarginInline: 12,
      itemHeight: 40,
      iconSize: 16,
      iconMarginInlineEnd: 10,
      darkItemBg: "transparent",
      darkItemColor: SIDER.text,
      darkItemHoverBg: SIDER.hover,
      darkItemHoverColor: "#ffffff",
      darkItemSelectedBg: SIDER.selected,
      darkItemSelectedColor: "#ffffff",
    },
    Button: { fontWeight: 500 },
    Card: { bodyPadding: 20, headerFontSize: 15 },
    Table: {
      headerBg: "#f8fafc",
      headerColor: "#64748b",
      headerBorderRadius: 12,
      rowHoverBg: "#f3f7ff",
      borderColor: "#eef1f5",
      cellPaddingBlockMD: 12,
      cellPaddingInlineMD: 12,
    },
    Tabs: {
      itemColor: "#64748b",
      itemSelectedColor: "#0f172a",
      titleFontSize: 14,
      horizontalItemPadding: "10px 4px",
    },
    Tag: { defaultBg: "#f1f5f9", defaultColor: "#475569" },
    Segmented: {
      trackBg: "#f1f5f9",
      itemColor: "#64748b",
      itemSelectedColor: "#0f172a",
    },
    Form: { verticalLabelPadding: "0 0 6px", itemMarginBottom: 20 },
    Descriptions: { labelBg: "#f8fafc", labelColor: "#64748b" },
    Typography: { titleMarginBottom: 0 },
    Modal: { titleFontSize: 17 },
  },
};
