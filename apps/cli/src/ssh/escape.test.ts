import { describe, expect, test } from "bun:test";
import { EscapeFilter } from "./escape";

/** 逐字符输入，返回每个字符转发出去的内容（没有输出的不记）和触发的动作。 */
function run(filter: EscapeFilter, text: string): string[] {
  const outputs: string[] = [];
  for (const char of text) {
    const result = filter.feed(Buffer.from(char));
    if (result.data.length > 0) {
      outputs.push(Buffer.from(result.data).toString());
    }
    if (result.action) {
      outputs.push(`<${result.action}>`);
    }
  }
  return outputs;
}

describe("EscapeFilter", () => {
  test("普通输入原样转发，回车之后进入行首", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "ls -la\r")).toEqual(["l", "s", " ", "-", "l", "a", "\r"]);
    expect(run(filter, "exit\r")).toEqual(["e", "x", "i", "t", "\r"]);
  });

  test("会话刚开始时 ~. 断开连接", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "~.")).toEqual(["<disconnect>"]);
  });

  test("回车后的 ~. 断开连接", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "ls\r~.")).toEqual(["l", "s", "\r", "<disconnect>"]);
  });

  test("行中间的 ~ 原样发送", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "cd ~\r")).toEqual(["c", "d", " ", "~", "\r"]);
  });

  test("行首的 ~~ 发送一个 ~，~? 显示帮助后仍在行首", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "~~x\r")).toEqual(["~", "x", "\r"]);
    const again = new EscapeFilter();
    expect(run(again, "~?~.")).toEqual(["<help>", "<disconnect>"]);
  });

  test("行首的 ~ 后面跟别的字符时原样发送", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "~a")).toEqual(["~a"]);
    expect(run(filter, "\r~\r")).toEqual(["\r", "~\r"]);
  });

  test("多字节输入和粘贴的整段内容", () => {
    const filter = new EscapeFilter();
    const first = filter.feed(Buffer.from("中文\r\n"));
    expect(Buffer.from(first.data).toString()).toBe("中文\r\n");
    const second = filter.feed(Buffer.from("echo ~ | xargs\r"));
    expect(Buffer.from(second.data).toString()).toBe("echo ~ | xargs\r");
  });

  test("终端自动回复的查询响应不算输入，不影响行首状态", () => {
    // 光标位置响应、设备属性响应、OSC 颜色响应：会话开始后可能先于用户的按键到达
    for (const reply of [
      "\x1b[1;1R",
      "\x1b[?62;22c",
      "\x1b]11;rgb:0000/0000/0000\x07",
      "\x1b]10;?\x1b\\",
    ]) {
      const filter = new EscapeFilter();
      const result = filter.feed(Buffer.from(reply));
      expect(Buffer.from(result.data).toString()).toBe(reply);
      expect(run(filter, "~.")).toEqual(["<disconnect>"]);
    }
  });

  test("查询响应和输入混在一个块里也按顺序处理", () => {
    const filter = new EscapeFilter();
    const result = filter.feed(Buffer.from("\x1b[1;1R~."));
    expect(Buffer.from(result.data).toString()).toBe("\x1b[1;1R");
    expect(result.action).toBe("disconnect");
  });

  test("方向键、功能键这些转义序列不影响行首状态，序列里的 ~ 也不算转义字符", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "\x1b[A~.")).toEqual(["\x1b", "[", "A", "<disconnect>"]);
    const ss3 = new EscapeFilter();
    expect(run(ss3, "\x1bOA~.")).toEqual(["\x1b", "O", "A", "<disconnect>"]);
    const functionKey = new EscapeFilter();
    // F5 是 \x1b[15~，里面的 ~ 不能被当成转义字符
    expect(run(functionKey, "\x1b[15~ab\r~.")).toEqual([
      "\x1b",
      "[",
      "1",
      "5",
      "~",
      "a",
      "b",
      "\r",
      "<disconnect>",
    ]);
  });

  test("带括号粘贴的 ~. 也能断开（粘贴标记不影响行首状态）", () => {
    const filter = new EscapeFilter();
    const start = filter.feed(Buffer.from("\x1b[200~"));
    expect(Buffer.from(start.data).toString()).toBe("\x1b[200~");
    const result = filter.feed(Buffer.from("~.\x1b[201~"));
    expect(result.action).toBe("disconnect");
    // 粘贴的其他内容照常转发
    const text = new EscapeFilter();
    const pasted = text.feed(Buffer.from("\x1b[200~echo ~.\x1b[201~"));
    expect(Buffer.from(pasted.data).toString()).toBe("\x1b[200~echo ~.\x1b[201~");
    expect(pasted.action).toBeUndefined();
  });

  test("Alt+字符算输入：之后不在行首", () => {
    const filter = new EscapeFilter();
    expect(run(filter, "\x1b x~.")).toEqual(["\x1b", " ", "x", "~", "."]);
  });
});
