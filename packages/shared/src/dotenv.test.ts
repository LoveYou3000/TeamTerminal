import { describe, expect, test } from "bun:test";
import { parseDotenv } from "./dotenv";

describe("parseDotenv", () => {
  test("读出 KEY=value", () => {
    expect(parseDotenv("TT_SERVER_URL=http://localhost:3000\n")).toEqual({
      TT_SERVER_URL: "http://localhost:3000",
    });
  });

  test("跳过空行和注释，忽略等号两边的空白", () => {
    const text = [
      "# 客户端连接的 server 地址",
      "",
      "  A = 1 ",
      "  # 缩进的注释",
      "B=2",
      "   ",
    ].join("\n");
    expect(parseDotenv(text)).toEqual({ A: "1", B: "2" });
  });

  test("支持 Windows 换行和 export 前缀", () => {
    expect(parseDotenv("A=1\r\nexport B=2\r\n")).toEqual({ A: "1", B: "2" });
  });

  test("去掉引号，引号后可以跟注释", () => {
    const text = "A=\"http://a.example.com\" # 双引号\nB='http://b.example.com'";
    expect(parseDotenv(text)).toEqual({ A: "http://a.example.com", B: "http://b.example.com" });
  });

  test("没加引号时只把 ` #` 之后当注释，地址里的 # 保留", () => {
    expect(parseDotenv("A=http://a.example.com/ # 注释\nB=http://b.example.com/#x")).toEqual({
      A: "http://a.example.com/",
      B: "http://b.example.com/#x",
    });
  });

  test("引号没闭合时保留原文", () => {
    expect(parseDotenv('A="http://a.example.com')).toEqual({ A: '"http://a.example.com' });
  });

  test("没有等号或键名不合法的行跳过", () => {
    expect(parseDotenv("NOT_A_SETTING\n1A=1\nA-B=2\n=3\nC=4")).toEqual({ C: "4" });
  });

  test("值里可以有等号，后面的同名键覆盖前面的", () => {
    expect(parseDotenv("A=a=b\nA=c")).toEqual({ A: "c" });
  });
});
