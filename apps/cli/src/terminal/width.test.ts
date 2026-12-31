import { describe, expect, test } from "bun:test";
import { padEnd, stringWidth, truncate } from "./width";

describe("stringWidth", () => {
  test("ASCII 每个字符 1 列", () => {
    expect(stringWidth("")).toBe(0);
    expect(stringWidth("web-1")).toBe(5);
  });

  test("中文、全角符号、假名占 2 列", () => {
    expect(stringWidth("中文")).toBe(4);
    expect(stringWidth("平台组 web-1")).toBe(12);
    expect(stringWidth("（）")).toBe(4);
    expect(stringWidth("サーバー")).toBe(8);
  });

  test("emoji 占 2 列", () => {
    expect(stringWidth("😀")).toBe(2);
    expect(stringWidth("👍")).toBe(2);
    expect(stringWidth("a😀b")).toBe(4);
  });

  test("组合符号、零宽字符不占列，控制字符也不占列", () => {
    expect(stringWidth("e\u0301")).toBe(1);
    expect(stringWidth("a\u200bb")).toBe(2);
    expect(stringWidth("a\u0007b")).toBe(2);
  });
});

describe("padEnd", () => {
  test("按显示宽度补空格", () => {
    expect(padEnd("中文", 6)).toBe("中文  ");
    expect(padEnd("abc", 5)).toBe("abc  ");
  });

  test("已经够宽时原样返回", () => {
    expect(padEnd("中文", 3)).toBe("中文");
    expect(padEnd("", 0)).toBe("");
  });
});

describe("truncate", () => {
  test("不超宽时原样返回", () => {
    expect(truncate("abc", 5)).toBe("abc");
    expect(truncate("abc", 3)).toBe("abc");
  });

  test("超宽时截断并以 … 结尾，总宽度正好等于 maxWidth", () => {
    expect(truncate("abcdef", 4)).toBe("abc…");
    expect(truncate("中文中文", 5)).toBe("中文…");
    expect(stringWidth(truncate("中文中文", 5))).toBe(5);
  });
});
