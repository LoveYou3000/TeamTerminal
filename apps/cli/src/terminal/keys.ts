/**
 * 把 readline 解析出的 keypress 转成行编辑器的动作。
 *
 * 按键序列（方向键、Ctrl 组合、多字节字符）由 `readline.emitKeypressEvents` 负责解析，
 * 这里只决定每个按键要做什么。快捷键与 bash / redis-cli 保持一致。
 */

import type { Key } from "node:readline";

export type Action =
  | { type: "insert"; text: string }
  | { type: "backspace" }
  /** 删除光标下的字符。 */
  | { type: "delete" }
  | { type: "left" }
  | { type: "right" }
  | { type: "home" }
  | { type: "end" }
  /** Ctrl+W：删除光标前的一个词。 */
  | { type: "deleteWordLeft" }
  /** Ctrl+U：删除光标之前的全部内容。 */
  | { type: "deleteToStart" }
  /** Ctrl+K：删除光标之后（含光标下）的全部内容。 */
  | { type: "deleteToEnd" }
  | { type: "historyPrev" }
  | { type: "historyNext" }
  | { type: "complete" }
  | { type: "clearScreen" }
  /** Ctrl+C。 */
  | { type: "interrupt" }
  /** Ctrl+D。 */
  | { type: "eof" }
  | { type: "submit" };

/** 普通字符、Ctrl 组合、方向键之外的那些键（F1、PageUp、Esc……）不处理。 */
export type KeyPress = [text: string | undefined, key: Key];

/** Ctrl 组合键里不用额外参数的那几个动作。 */
type EditAction = Exclude<Action, { type: "insert" }>;

const CTRL_ACTIONS: Record<string, EditAction["type"]> = {
  a: "home",
  e: "end",
  h: "backspace",
  k: "deleteToEnd",
  l: "clearScreen",
  n: "historyNext",
  p: "historyPrev",
  u: "deleteToStart",
  w: "deleteWordLeft",
};

function isPrintableText(text: string): boolean {
  // 控制字符（含 Tab、回车）都有专门的动作；可打印字符（含空格）才作为输入插入
  return [...text].every((char) => {
    const codePoint = char.codePointAt(0) ?? 0;
    return codePoint >= 0x20 && !(codePoint >= 0x7f && codePoint <= 0x9f);
  });
}

/**
 * keypress → 动作；不需要处理的键返回 null。
 *
 * readline 给普通字符时 `text` 是字符本身，`key.name` 是单字符名或 "space"；
 * 给功能键时 `text` 多半为空，只有 `key.name`（"up"、"home"、"tab"……）。
 */
export function toAction(text: string | undefined, key: Key): Action | null {
  const name = key.name ?? "";
  const ctrl = Boolean(key.ctrl);
  const meta = Boolean(key.meta);

  if (ctrl && !meta) {
    if (name === "c") {
      return { type: "interrupt" };
    }
    if (name === "d") {
      return { type: "eof" };
    }
    if (name === "j" || name === "m") {
      return { type: "submit" };
    }
    const type = CTRL_ACTIONS[name];
    return type ? { type } : null;
  }

  switch (name) {
    case "enter":
    case "return":
      return { type: "submit" };
    case "tab":
      return { type: "complete" };
    case "backspace":
      return { type: "backspace" };
    case "delete":
      return { type: "delete" };
    case "left":
      return { type: "left" };
    case "right":
      return { type: "right" };
    case "up":
      return { type: "historyPrev" };
    case "down":
      return { type: "historyNext" };
    case "home":
      return { type: "home" };
    case "end":
      return { type: "end" };
    default:
      break;
  }

  // Alt 组合键不当作输入；功能键的 text 是转义序列，里面带控制字符，也会被下面滤掉
  if (meta || typeof text !== "string" || text.length === 0) {
    return null;
  }
  return isPrintableText(text) ? { type: "insert", text } : null;
}
