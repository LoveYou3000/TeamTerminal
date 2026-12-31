/**
 * 行编辑器：提示符、回显、光标移动、历史、Tab 补全。
 *
 * Bun 自带的 node:readline 能把按键解析成 keypress 事件，但 `createInterface` 不做补全，
 * 方向键也不翻历史，所以这里在 keypress 事件之上自己实现一份轻量的（按键解析见 terminal.ts）。
 *
 * 渲染方式和 bash 一样：每次改动后整行重画，光标位置按终端显示宽度算（中文占 2 列）。
 * 输入输出都通过接口注入，测试里用假流驱动。
 */

import type { Key } from "node:readline";
import { toAction } from "./keys";
import { stringWidth } from "./width";

export interface Size {
  cols: number;
  rows: number;
}

/** 会产生 keypress 事件的输入流。 */
export interface KeySource {
  on(event: "keypress", listener: (text: string | undefined, key: Key) => void): unknown;
  off(event: "keypress", listener: (text: string | undefined, key: Key) => void): unknown;
}

export interface TextSink {
  write(text: string): unknown;
}

export interface LineEditorOptions {
  input: KeySource;
  output: TextSink;
  prompt: string;
  /** 历史记录，新的在末尾；编辑器会把提交的行追加进去。 */
  history?: string[];
  /** 补全：`before` 是光标所在词之前的内容，`token` 是光标所在词；返回替换 token 的候选词。 */
  completer?: (before: string, token: string) => string[];
  /** 不回显输入（密码）。 */
  hidden?: boolean;
  /** 终端尺寸；每次渲染时读取，窗口变化后自动跟上。 */
  size?: () => Size;
}

/** 空行上按 Ctrl+C。 */
export class InterruptedError extends Error {
  constructor() {
    super("interrupted");
    this.name = "InterruptedError";
  }
}

const DEFAULT_SIZE: Size = { cols: 80, rows: 24 };
/** 列出补全候选时最多显示多少个，超过的只给数量。 */
const MAX_COMPLETIONS_SHOWN = 100;

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

/** 光标所在词的起点下标。 */
function tokenStart(chars: string[], cursor: number): number {
  let index = cursor;
  while (index > 0 && !isWhitespace(chars[index - 1] ?? "")) {
    index -= 1;
  }
  return index;
}

function commonPrefix(words: string[]): string {
  let prefix = words[0] ?? "";
  for (const word of words.slice(1)) {
    while (prefix && !word.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
    }
  }
  return prefix;
}

/** 把候选项按终端宽度排成几行。 */
function wrapItems(items: string[], cols: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const item of items) {
    if (line && stringWidth(line) + 2 + stringWidth(item) > cols) {
      lines.push(line);
      line = "";
    }
    line = line ? `${line}  ${item}` : item;
  }
  if (line) {
    lines.push(line);
  }
  return lines;
}

export class LineEditor {
  private readonly input: KeySource;
  private readonly output: TextSink;
  private readonly prompt: string;
  private readonly history: string[];
  private readonly completer: ((before: string, token: string) => string[]) | undefined;
  private readonly hidden: boolean;
  private readonly size: () => Size;

  /** 当前行的字符（按码点拆开），光标是数组下标。 */
  private chars: string[] = [];
  private cursor = 0;
  /** 光标相对提示符所在行的行号、列号；下次重画时先按它回到提示符行。 */
  private cursorRow = 0;
  private cursorCol = 0;
  private rendered = false;
  /** 连续按 Tab 的次数：第二次 Tab 才列出候选。 */
  private tabCount = 0;
  private historyIndex: number | null = null;
  /** 翻历史之前正在输入的内容，翻回最新一行时恢复。 */
  private draft = "";
  private pending: {
    resolve: (line: string | null) => void;
    reject: (error: unknown) => void;
  } | null = null;

  constructor(options: LineEditorOptions) {
    this.input = options.input;
    this.output = options.output;
    this.prompt = options.prompt;
    this.history = options.history ?? [];
    this.completer = options.completer;
    this.hidden = options.hidden ?? false;
    this.size = options.size ?? (() => DEFAULT_SIZE);
  }

  /**
   * 读一行。空行上按 Ctrl+D 返回 null；空行上按 Ctrl+C 抛出 InterruptedError。
   */
  read(): Promise<string | null> {
    if (this.pending) {
      return Promise.reject(new Error("LineEditor 正在读取中"));
    }
    this.chars = [];
    this.cursor = 0;
    this.tabCount = 0;
    this.historyIndex = null;
    this.draft = "";
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      this.input.on("keypress", this.onKey);
      this.render();
    });
  }

  /** 终端尺寸变化后调用：在下面新起一行重画。旧的那行留在上面，不再更新。 */
  redraw(): void {
    if (!this.pending) {
      return;
    }
    this.output.write("\r\n");
    this.cursorRow = 0;
    this.cursorCol = 0;
    this.rendered = false;
    this.render();
  }

  private finish(line: string | null, error?: unknown): void {
    this.input.off("keypress", this.onKey);
    const pending = this.pending;
    this.pending = null;
    if (!pending) {
      return;
    }
    if (error) {
      pending.reject(error);
    } else {
      pending.resolve(line);
    }
  }

  private onKey = (text: string | undefined, key: Key): void => {
    const action = toAction(text, key);
    if (!action) {
      return;
    }
    if (action.type !== "complete") {
      this.tabCount = 0;
    }
    switch (action.type) {
      case "insert": {
        const chars = [...action.text];
        this.chars.splice(this.cursor, 0, ...chars);
        this.cursor += chars.length;
        break;
      }
      case "backspace":
        if (this.cursor > 0) {
          this.chars.splice(this.cursor - 1, 1);
          this.cursor -= 1;
        }
        break;
      case "delete":
        this.chars.splice(this.cursor, 1);
        break;
      case "left":
        this.cursor = Math.max(0, this.cursor - 1);
        break;
      case "right":
        this.cursor = Math.min(this.chars.length, this.cursor + 1);
        break;
      case "home":
        this.cursor = 0;
        break;
      case "end":
        this.cursor = this.chars.length;
        break;
      case "deleteToStart":
        this.chars.splice(0, this.cursor);
        this.cursor = 0;
        break;
      case "deleteToEnd":
        this.chars.splice(this.cursor);
        break;
      case "deleteWordLeft": {
        let start = this.cursor;
        while (start > 0 && isWhitespace(this.chars[start - 1] ?? "")) {
          start -= 1;
        }
        while (start > 0 && !isWhitespace(this.chars[start - 1] ?? "")) {
          start -= 1;
        }
        this.chars.splice(start, this.cursor - start);
        this.cursor = start;
        break;
      }
      case "historyPrev":
        this.walkHistory(-1);
        break;
      case "historyNext":
        this.walkHistory(1);
        break;
      case "complete":
        this.complete();
        return;
      case "clearScreen":
        this.output.write("\x1b[H\x1b[2J");
        this.cursorRow = 0;
        this.cursorCol = 0;
        this.rendered = false;
        break;
      case "interrupt":
        this.interrupt();
        return;
      case "eof":
        if (this.chars.length === 0) {
          this.output.write("\r\n");
          this.finish(null);
          return;
        }
        this.chars.splice(this.cursor, 1);
        break;
      case "submit":
        this.submit();
        return;
    }
    this.render();
  };

  private submit(): void {
    const line = this.chars.join("");
    if (!this.hidden) {
      this.moveTo(this.chars.length);
    }
    this.output.write("\r\n");
    if (!this.hidden && line.trim() && this.history[this.history.length - 1] !== line) {
      this.history.push(line);
    }
    this.finish(line);
  }

  /** Ctrl+C：有内容时清掉这一行，空行时结束读取。 */
  private interrupt(): void {
    if (!this.hidden) {
      this.moveTo(this.chars.length);
    }
    this.output.write("^C\r\n");
    if (this.chars.length === 0) {
      this.finish(null, new InterruptedError());
      return;
    }
    this.chars = [];
    this.cursor = 0;
    this.historyIndex = null;
    this.cursorRow = 0;
    this.cursorCol = 0;
    this.render();
  }

  private walkHistory(delta: number): void {
    if (this.history.length === 0) {
      return;
    }
    if (this.historyIndex === null) {
      if (delta > 0) {
        return;
      }
      this.draft = this.chars.join("");
      this.historyIndex = this.history.length - 1;
    } else {
      const next = this.historyIndex + delta;
      if (next >= this.history.length) {
        // 翻回最新一行：恢复正在输入的内容
        this.historyIndex = null;
        this.chars = [...this.draft];
        this.cursor = this.chars.length;
        return;
      }
      if (next < 0) {
        return;
      }
      this.historyIndex = next;
    }
    this.chars = [...(this.history[this.historyIndex] ?? "")];
    this.cursor = this.chars.length;
  }

  private replaceToken(start: number, text: string): void {
    const chars = [...text];
    this.chars.splice(start, this.cursor - start, ...chars);
    this.cursor = start + chars.length;
  }

  /** Tab：唯一的候选直接补上；多个候选先补公共前缀，没有可补的就在第二次 Tab 时列出来。 */
  private complete(): void {
    if (!this.completer) {
      return;
    }
    const start = tokenStart(this.chars, this.cursor);
    const token = this.chars.slice(start, this.cursor).join("");
    const before = this.chars.slice(0, start).join("");
    const candidates = this.completer(before, token).filter((candidate) => candidate.length > 0);
    if (candidates.length === 0) {
      return;
    }
    this.tabCount += 1;
    if (candidates.length === 1) {
      this.replaceToken(start, candidates[0] ?? "");
      this.tabCount = 0;
      this.render();
      return;
    }
    const sorted = [...candidates].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    const prefix = commonPrefix(sorted);
    if (prefix.length > token.length) {
      this.replaceToken(start, prefix);
      this.render();
      return;
    }
    if (this.tabCount < 2) {
      return;
    }
    this.tabCount = 0;
    this.moveTo(this.chars.length);
    const { cols } = this.size();
    const shown = sorted.slice(0, MAX_COMPLETIONS_SHOWN);
    const lines = wrapItems(shown, Math.max(cols, 20));
    if (sorted.length > shown.length) {
      lines.push(`…还有 ${sorted.length - shown.length} 个`);
    }
    this.output.write(`\r\n${lines.join("\r\n")}\r\n`);
    // 光标已经在下面新起的空行上，从这里开始重画
    this.cursorRow = 0;
    this.cursorCol = 0;
    this.render();
  }

  private render(): void {
    if (this.hidden) {
      // 密码：只画提示符，之后不再重画（内容不变）
      if (!this.rendered) {
        this.output.write(`\r\x1b[J${this.prompt}`);
        this.rendered = true;
      }
      return;
    }
    const { cols } = this.size();
    let sequence = "";
    if (this.rendered) {
      if (this.cursorRow > 0) {
        sequence += `\x1b[${this.cursorRow}A`;
      }
      sequence += "\r\x1b[J";
    }
    const text = this.chars.join("");
    const end = stringWidth(this.prompt) + stringWidth(text);
    sequence += this.prompt + text;
    // 正好填满整数行时终端会把光标挂在行尾，不等下一个字符不换行；主动换到下一行开头，位置好算
    if (end > 0 && end % cols === 0) {
      sequence += "\r\n";
    }
    this.output.write(sequence);
    this.cursorRow = Math.floor(end / cols);
    this.cursorCol = end % cols;
    this.moveTo(this.cursor);
    this.rendered = true;
  }

  /** 把光标移到第 index 个字符之前；已经在那里时什么都不写。 */
  private moveTo(index: number): void {
    const { cols } = this.size();
    const target = stringWidth(this.prompt) + stringWidth(this.chars.slice(0, index).join(""));
    const row = Math.floor(target / cols);
    const col = target % cols;
    if (row === this.cursorRow && col === this.cursorCol) {
      return;
    }
    let sequence = "";
    if (row > this.cursorRow) {
      sequence += `\x1b[${row - this.cursorRow}B`;
    }
    if (row < this.cursorRow) {
      sequence += `\x1b[${this.cursorRow - row}A`;
    }
    sequence += `\x1b[${col + 1}G`;
    this.output.write(sequence);
    this.cursorRow = row;
    this.cursorCol = col;
  }
}
