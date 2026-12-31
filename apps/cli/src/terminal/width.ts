/**
 * 终端里的显示宽度。
 *
 * 对齐表格和行编辑器定位光标都要按「占了多少列」算，而不是字符串长度：
 * 中文、日文、韩文、全角符号和大多数 emoji 占 2 列，组合符号和零宽字符占 0 列。
 * 这是按 Unicode 区间做的近似，复杂的 emoji 序列（ZWJ 连接的一家人之类）会算宽。
 */

interface Range {
  from: number;
  to: number;
}

/** 不占列的码位：组合符号、变体选择符、零宽字符。 */
const ZERO_WIDTH: Range[] = [
  { from: 0x0300, to: 0x036f },
  { from: 0x0483, to: 0x0489 },
  { from: 0x0591, to: 0x05bd },
  { from: 0x0610, to: 0x061a },
  { from: 0x064b, to: 0x065f },
  { from: 0x0670, to: 0x0670 },
  { from: 0x06d6, to: 0x06dc },
  { from: 0x0730, to: 0x074a },
  { from: 0x07a6, to: 0x07b0 },
  { from: 0x0900, to: 0x0903 },
  { from: 0x093a, to: 0x093c },
  { from: 0x0941, to: 0x0948 },
  { from: 0x0e31, to: 0x0e31 },
  { from: 0x0e34, to: 0x0e3a },
  { from: 0x0e47, to: 0x0e4e },
  { from: 0x200b, to: 0x200f },
  { from: 0x2028, to: 0x202e },
  { from: 0x2060, to: 0x2064 },
  { from: 0x206a, to: 0x206f },
  { from: 0xfe00, to: 0xfe0f },
  { from: 0xfe20, to: 0xfe2f },
  { from: 0xfeff, to: 0xfeff },
  { from: 0x1f3fb, to: 0x1f3ff },
  { from: 0xe0100, to: 0xe01ef },
];

/** 占 2 列的码位：CJK 文字、全角符号、emoji。 */
const WIDE: Range[] = [
  { from: 0x1100, to: 0x115f },
  { from: 0x231a, to: 0x231b },
  { from: 0x2329, to: 0x232a },
  { from: 0x23e9, to: 0x23ec },
  { from: 0x23f0, to: 0x23f0 },
  { from: 0x23f3, to: 0x23f3 },
  { from: 0x25fd, to: 0x25fe },
  { from: 0x2614, to: 0x2615 },
  { from: 0x2648, to: 0x2653 },
  { from: 0x267f, to: 0x267f },
  { from: 0x2693, to: 0x2693 },
  { from: 0x26aa, to: 0x26ab },
  { from: 0x26bd, to: 0x26be },
  { from: 0x26c4, to: 0x26c5 },
  { from: 0x26ce, to: 0x26ce },
  { from: 0x26d4, to: 0x26d4 },
  { from: 0x26ea, to: 0x26ea },
  { from: 0x26f2, to: 0x26f3 },
  { from: 0x26f5, to: 0x26f5 },
  { from: 0x26fa, to: 0x26fa },
  { from: 0x26fd, to: 0x26fd },
  { from: 0x2705, to: 0x2705 },
  { from: 0x270a, to: 0x270b },
  { from: 0x2728, to: 0x2728 },
  { from: 0x274c, to: 0x274c },
  { from: 0x274e, to: 0x274e },
  { from: 0x2753, to: 0x2755 },
  { from: 0x2757, to: 0x2757 },
  { from: 0x2795, to: 0x2797 },
  { from: 0x27b0, to: 0x27b0 },
  { from: 0x27bf, to: 0x27bf },
  { from: 0x2b1b, to: 0x2b1c },
  { from: 0x2b50, to: 0x2b50 },
  { from: 0x2b55, to: 0x2b55 },
  { from: 0x2e80, to: 0x303e },
  { from: 0x3041, to: 0x33ff },
  { from: 0x3400, to: 0x4dbf },
  { from: 0x4e00, to: 0x9fff },
  { from: 0xa000, to: 0xa4cf },
  { from: 0xa960, to: 0xa97f },
  { from: 0xac00, to: 0xd7a3 },
  { from: 0xf900, to: 0xfaff },
  { from: 0xfe10, to: 0xfe19 },
  { from: 0xfe30, to: 0xfe6f },
  { from: 0xff00, to: 0xff60 },
  { from: 0xffe0, to: 0xffe6 },
  { from: 0x16fe0, to: 0x16fe4 },
  { from: 0x17000, to: 0x18aff },
  { from: 0x1b000, to: 0x1b2fb },
  { from: 0x1f004, to: 0x1f004 },
  { from: 0x1f0cf, to: 0x1f0cf },
  { from: 0x1f18e, to: 0x1f18e },
  { from: 0x1f191, to: 0x1f19a },
  { from: 0x1f200, to: 0x1f320 },
  { from: 0x1f32d, to: 0x1f335 },
  { from: 0x1f337, to: 0x1f37c },
  { from: 0x1f37e, to: 0x1f393 },
  { from: 0x1f3a0, to: 0x1f3ca },
  { from: 0x1f3cf, to: 0x1f3d3 },
  { from: 0x1f3e0, to: 0x1f3f0 },
  { from: 0x1f3f4, to: 0x1f3f4 },
  { from: 0x1f3f8, to: 0x1f43e },
  { from: 0x1f440, to: 0x1f440 },
  { from: 0x1f442, to: 0x1f4fc },
  { from: 0x1f4ff, to: 0x1f53d },
  { from: 0x1f54b, to: 0x1f54e },
  { from: 0x1f550, to: 0x1f567 },
  { from: 0x1f57a, to: 0x1f57a },
  { from: 0x1f595, to: 0x1f596 },
  { from: 0x1f5a4, to: 0x1f5a4 },
  { from: 0x1f5fb, to: 0x1f64f },
  { from: 0x1f680, to: 0x1f6c5 },
  { from: 0x1f6cc, to: 0x1f6cc },
  { from: 0x1f6d0, to: 0x1f6d2 },
  { from: 0x1f6eb, to: 0x1f6ec },
  { from: 0x1f6f4, to: 0x1f6fc },
  { from: 0x1f7e0, to: 0x1f7eb },
  { from: 0x1f90c, to: 0x1f93a },
  { from: 0x1f93c, to: 0x1f945 },
  { from: 0x1f947, to: 0x1f9ff },
  { from: 0x1fa70, to: 0x1faff },
  { from: 0x20000, to: 0x2fffd },
  { from: 0x30000, to: 0x3fffd },
];

function inRanges(codePoint: number, ranges: Range[]): boolean {
  // 区间不多，顺序查找即可
  return ranges.some((range) => codePoint >= range.from && codePoint <= range.to);
}

/** 单个码位占几列：0、1 或 2。 */
export function charWidth(codePoint: number): 0 | 1 | 2 {
  if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) {
    return 0;
  }
  if (inRanges(codePoint, ZERO_WIDTH)) {
    return 0;
  }
  return inRanges(codePoint, WIDE) ? 2 : 1;
}

/** 字符串在终端里占的列数。 */
export function stringWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    width += charWidth(char.codePointAt(0) ?? 0);
  }
  return width;
}

/** 按显示宽度在右侧补空格。 */
export function padEnd(text: string, width: number): string {
  const fill = width - stringWidth(text);
  return fill > 0 ? `${text}${" ".repeat(fill)}` : text;
}

/** 超过 maxWidth 列时截断并以 … 结尾，正好占 maxWidth 列。 */
export function truncate(text: string, maxWidth: number): string {
  if (stringWidth(text) <= maxWidth) {
    return text;
  }
  let result = "";
  let width = 0;
  for (const char of text) {
    const charWidthValue = charWidth(char.codePointAt(0) ?? 0);
    // 给结尾的 … 留 1 列
    if (width + charWidthValue > maxWidth - 1) {
      break;
    }
    result += char;
    width += charWidthValue;
  }
  return `${result}…`;
}
