/** 按显示宽度对齐的纯文本表格。 */

import { padEnd, stringWidth } from "../terminal/width";

/** 列与列之间的间隔。 */
const GAP = "  ";

/**
 * 渲染表格：表头、分隔线、各行。每列宽度取该列最宽的内容（按终端显示宽度算）。
 * 单元格里的换行会替换成空格；行里缺少的单元格按空处理。
 */
export function renderTable(headers: string[], rows: string[][]): string {
  const cell = (row: string[], index: number): string =>
    (row[index] ?? "").replace(/\s*\r?\n\s*/g, " ");
  const widths = headers.map((header, index) =>
    Math.max(stringWidth(header), ...rows.map((row) => stringWidth(cell(row, index)))),
  );
  const line = (cells: string[]): string =>
    cells
      .map((value, index) => padEnd(value, widths[index] ?? 0))
      .join(GAP)
      .trimEnd();

  return [
    line(headers),
    widths.map((width) => "-".repeat(width)).join(GAP),
    ...rows.map((row) => line(row.map((_value, index) => cell(row, index)))),
  ].join("\n");
}
