/** 品牌标：CSS 画的圆角方块 + 提示符「>_」，和安装包图标一致。 */

export function AppLogo({ size = 36 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="tt-brand-mark"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        fontSize: Math.round(size * 0.4),
      }}
    >
      {">_"}
    </span>
  );
}
