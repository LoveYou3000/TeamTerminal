/** 名称头像：按名字哈希到固定的渐变色，同一个名字每次颜色都一样。 */

import { Avatar } from "antd";

const GRADIENTS: ReadonlyArray<readonly [string, string]> = [
  ["#2563eb", "#60a5fa"],
  ["#7c3aed", "#a78bfa"],
  ["#0891b2", "#22d3ee"],
  ["#059669", "#34d399"],
  ["#d97706", "#fbbf24"],
  ["#db2777", "#f472b6"],
  ["#dc2626", "#f87171"],
  ["#4f46e5", "#818cf8"],
];

function gradientFor(name: string): string {
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % GRADIENTS.length;
  }
  const [from, to] = GRADIENTS[hash] ?? ["#2563eb", "#60a5fa"];
  return `linear-gradient(135deg, ${from}, ${to})`;
}

export interface NameAvatarProps {
  name: string;
  /** 像素尺寸，默认 32。 */
  size?: number;
  shape?: "circle" | "square";
}

export function NameAvatar({ name, size = 32, shape = "square" }: NameAvatarProps) {
  const label = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <Avatar
      className="tt-name-avatar"
      shape={shape}
      size={size}
      style={{
        backgroundColor: "transparent",
        backgroundImage: gradientFor(name),
        fontSize: Math.round(size * 0.45),
        fontWeight: 600,
      }}
    >
      {label}
    </Avatar>
  );
}
