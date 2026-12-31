import { describe, expect, test } from "bun:test";
import { renderTable } from "./table";

describe("renderTable", () => {
  test("按显示宽度对齐，中文表头和内容都算 2 列", () => {
    const text = renderTable(
      ["团队", "名称", "地址"],
      [
        ["平台组", "web-1", "10.0.0.1:22"],
        ["运维", "db", "10.0.0.2:22"],
      ],
    );
    expect(text).toBe(
      [
        "团队    名称   地址",
        "------  -----  -----------",
        "平台组  web-1  10.0.0.1:22",
        "运维    db     10.0.0.2:22",
      ].join("\n"),
    );
  });

  test("缺少的单元格按空处理，单元格里的换行换成空格", () => {
    const text = renderTable(["a", "b"], [["x"], ["y\nz", "w"]]);
    expect(text.split("\n")).toEqual(["a    b", "---  -", "x", "y z  w"]);
  });

  test("没有数据行时只有表头和分隔线", () => {
    expect(renderTable(["名称"], [])).toBe("名称\n----");
  });
});
