import { describe, expect, test } from "bun:test";
import type { Key } from "node:readline";
import {
  InterruptedError,
  type KeySource,
  LineEditor,
  type LineEditorOptions,
  type Size,
  type TextSink,
} from "./LineEditor";

type Listener = (text: string | undefined, key: Key) => void;

/** 假的按键源：手动触发 keypress。 */
class FakeInput implements KeySource {
  listeners = new Set<Listener>();

  on(_event: "keypress", listener: Listener): void {
    this.listeners.add(listener);
  }

  off(_event: "keypress", listener: Listener): void {
    this.listeners.delete(listener);
  }

  press(text: string | undefined, extra: Partial<Key> = {}): void {
    const key: Key = { name: undefined, ctrl: false, meta: false, shift: false, ...extra };
    for (const listener of this.listeners) {
      listener(text, key);
    }
  }

  /** 像 readline 那样：字母数字的 name 就是字符本身，其他字符只有 text。 */
  type(text: string): void {
    for (const char of text) {
      this.press(char, { name: /[a-zA-Z0-9]/.test(char) ? char : undefined });
    }
  }

  enter(): void {
    this.press("\n", { name: "enter" });
  }

  named(name: string, extra: Partial<Key> = {}): void {
    this.press(undefined, { name, ...extra });
  }

  ctrl(letter: string): void {
    this.press(undefined, { name: letter, ctrl: true });
  }
}

class FakeOutput implements TextSink {
  text = "";

  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

function setup(options: Partial<LineEditorOptions> = {}): {
  input: FakeInput;
  output: FakeOutput;
  read: () => Promise<string | null>;
} {
  const input = new FakeInput();
  const output = new FakeOutput();
  const editor = new LineEditor({ input, output, prompt: "tt> ", ...options });
  return { input, output, read: () => editor.read() };
}

describe("LineEditor", () => {
  test("回显输入，回车返回这一行并记入历史", async () => {
    const history: string[] = [];
    const { input, output, read } = setup({ history });
    const line = read();
    input.type("list");
    input.enter();
    expect(await line).toBe("list");
    // 提示符 4 列 + 4 个字符，光标停在第 9 列（已经在那里，不再输出定位序列）；回车时直接换行
    expect(output.text.endsWith("\r\x1b[Jtt> list\r\n")).toBe(true);
    expect(history).toEqual(["list"]);
    expect(input.listeners.size).toBe(0);
  });

  test("退格、删除、左右移动、Home / End", async () => {
    const { input, read } = setup();
    let line = read();
    input.type("ab");
    input.named("backspace");
    input.type("c");
    input.enter();
    expect(await line).toBe("ac");

    line = read();
    input.type("ab");
    input.named("left");
    input.type("x");
    input.enter();
    expect(await line).toBe("axb");

    line = read();
    input.type("abc");
    input.named("home");
    input.named("delete");
    input.named("end");
    input.type("!");
    input.enter();
    expect(await line).toBe("bc!");
  });

  test("Ctrl+U / K / W 删除", async () => {
    const { input, read } = setup();
    let line = read();
    input.type("one two");
    input.ctrl("w");
    input.enter();
    expect(await line).toBe("one ");

    line = read();
    input.type("keep drop");
    for (let index = 0; index < 5; index += 1) {
      input.named("left");
    }
    input.ctrl("k");
    input.enter();
    expect(await line).toBe("keep");

    line = read();
    input.type("drop keep");
    for (let index = 0; index < 4; index += 1) {
      input.named("left");
    }
    input.ctrl("u");
    input.enter();
    expect(await line).toBe("keep");
  });

  test("上下方向键翻历史，翻回最新时恢复正在输入的内容", async () => {
    const history: string[] = [];
    const { input, read } = setup({ history });
    let line = read();
    input.type("first");
    input.enter();
    await line;
    line = read();
    input.type("second");
    input.enter();
    await line;
    expect(history).toEqual(["first", "second"]);

    // 从草稿往上翻三次：最旧的那条之后不再往前（提交后 first 又进了历史）
    line = read();
    input.type("dra");
    input.named("up");
    input.named("up");
    input.named("up");
    input.enter();
    expect(await line).toBe("first");
    expect(history).toEqual(["first", "second", "first"]);

    // 翻上去再翻回来，恢复草稿
    line = read();
    input.type("dra");
    input.named("up");
    input.named("down");
    input.enter();
    expect(await line).toBe("dra");

    // 最新一行上再往下翻没有东西
    line = read();
    input.named("down");
    input.named("up");
    input.named("down");
    input.named("down");
    input.enter();
    expect(await line).toBe("");
    expect(history).toEqual(["first", "second", "first", "dra"]);
  });

  test("连续提交同一行不重复记入历史，空行不入历史", async () => {
    const history: string[] = [];
    const { input, read } = setup({ history });
    for (const text of ["", "a", "a", "   "]) {
      const line = read();
      input.type(text);
      input.enter();
      await line;
    }
    expect(history).toEqual(["a"]);
  });

  test("Tab：唯一候选直接补上，多个候选先补公共前缀，第二次 Tab 列出来", async () => {
    const completer = (_before: string, token: string) =>
      ["list ", "login ", "logout"].filter((word) => word.startsWith(token));
    const { input, output, read } = setup({ completer });
    let line = read();
    input.type("li");
    input.named("tab");
    input.enter();
    expect(await line).toBe("list ");

    // 几个候选没有公共部分可补：第一次 Tab 不动，第二次列出候选
    line = read();
    input.type("l");
    output.text = "";
    input.named("tab");
    expect(output.text).not.toContain("login");
    input.named("tab");
    expect(output.text).toBe("\r\nlist   login   logout\r\n\r\x1b[Jtt> l");
    input.enter();
    expect(await line).toBe("l");

    line = read();
    input.type("lo");
    input.named("tab");
    input.enter();
    expect(await line).toBe("log");
  });

  test("补全只替换光标所在的词", async () => {
    const completer = (before: string, token: string) =>
      before.endsWith("connect ")
        ? ["web-1", "web-2", "db"].filter((name) => name.startsWith(token))
        : [];
    const { input, read } = setup({ completer });
    const line = read();
    input.type("connect w");
    input.named("tab");
    input.enter();
    expect(await line).toBe("connect web-");
  });

  test("不回显密码，但能读到输入", async () => {
    const { input, output, read } = setup({ hidden: true, prompt: "密码：" });
    const line = read();
    input.type("secret");
    input.named("backspace");
    input.type("t");
    input.enter();
    expect(await line).toBe("secret");
    expect(output.text).not.toContain("secre");
    expect(output.text).toContain("密码：");
  });

  test("Ctrl+C：空行上结束读取，有内容时清掉这一行继续", async () => {
    const { input, output, read } = setup();
    const line = read();
    input.ctrl("c");
    await expect(line).rejects.toBeInstanceOf(InterruptedError);
    expect(output.text).toContain("^C\r\n");
    expect(input.listeners.size).toBe(0);

    const next = read();
    input.type("abc");
    input.ctrl("c");
    expect(output.text).toContain("tt> abc^C\r\n");
    input.type("ok");
    input.enter();
    expect(await next).toBe("ok");
  });

  test("Ctrl+D：空行上返回 null，有内容时删除光标下的字符", async () => {
    const { input, read } = setup();
    let line = read();
    input.ctrl("d");
    expect(await line).toBeNull();

    line = read();
    input.type("abc");
    input.named("home");
    input.ctrl("d");
    input.enter();
    expect(await line).toBe("bc");
  });

  test("按显示宽度定位光标，中文占 2 列", async () => {
    const { input, output, read } = setup();
    const line = read();
    input.type("中文");
    // 提示符 4 列 + 中文 4 列，光标在第 9 列
    expect(output.text.endsWith("tt> 中文")).toBe(true);
    input.named("left");
    expect(output.text.endsWith("\x1b[7G")).toBe(true);
    input.enter();
    expect(await line).toBe("中文");
  });

  test("超过终端宽度时换行重画，光标按行列定位", async () => {
    const size = (): Size => ({ cols: 8, rows: 24 });
    const { input, output, read } = setup({ size });
    const line = read();
    // 提示符 4 列 + 4 个字符正好填满 8 列：主动换到下一行开头，光标已经在那里
    input.type("abcd");
    expect(output.text.endsWith("\r\x1b[Jtt> abcd\r\n")).toBe(true);
    // 再输入一个字符：先回到提示符行，清掉下方内容后重画，光标停在第 2 行第 2 列
    input.type("e");
    expect(output.text.endsWith("\x1b[1A\r\x1b[Jtt> abcde")).toBe(true);
    input.type("f");
    expect(output.text.endsWith("\x1b[1A\r\x1b[Jtt> abcdef")).toBe(true);
    input.named("home");
    expect(output.text.endsWith("\x1b[1A\x1b[5G")).toBe(true);
    // 每次按键都整行重画；回到行尾时光标已经在那里，不再输出定位序列
    input.named("end");
    expect(output.text.endsWith("\r\x1b[Jtt> abcdef")).toBe(true);
    input.enter();
    expect(await line).toBe("abcdef");
    expect(output.text.endsWith("\r\n")).toBe(true);
  });

  test("Ctrl+L 清屏后保留已输入的内容", async () => {
    const { input, output, read } = setup();
    const line = read();
    input.type("ab");
    input.ctrl("l");
    expect(output.text.endsWith("\x1b[H\x1b[2Jtt> ab")).toBe(true);
    input.enter();
    expect(await line).toBe("ab");
  });

  test("同时在读两次会报错", async () => {
    const { input, read } = setup();
    const first = read();
    await expect(read()).rejects.toThrow("正在读取中");
    input.enter();
    expect(await first).toBe("");
  });
});
