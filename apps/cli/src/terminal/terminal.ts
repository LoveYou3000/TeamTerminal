/**
 * 终端相关的底层操作：raw mode、按键解析、尺寸。
 */

import { emitKeypressEvents } from "node:readline";
import type { Size } from "./LineEditor";

let keypressBound = false;

/** 标准输入和标准输出都是终端时才能进交互模式。 */
export function isInteractive(
  input: { isTTY?: boolean } = process.stdin,
  output: { isTTY?: boolean } = process.stdout,
): boolean {
  return Boolean(input.isTTY && output.isTTY);
}

/**
 * 让输入流进入 raw mode，并把字节解析成 keypress 事件（LineEditor 监听这个事件）。
 * 返回恢复函数，进程退出前调用，否则终端会留在 raw mode。
 */
export function useRawInput(input: NodeJS.ReadStream): () => void {
  if (typeof input.setRawMode !== "function") {
    throw new Error("标准输入不是终端");
  }
  if (!keypressBound) {
    emitKeypressEvents(input);
    keypressBound = true;
  }
  const wasRaw = Boolean(input.isRaw);
  input.setRawMode(true);
  input.resume();
  return () => {
    input.setRawMode(wasRaw);
  };
}

/** 终端尺寸；拿不到时按 80×24。 */
export function terminalSize(output: { columns?: number; rows?: number } = process.stdout): Size {
  return {
    cols: output.columns && output.columns > 0 ? output.columns : 80,
    rows: output.rows && output.rows > 0 ? output.rows : 24,
  };
}

/** 清屏并把光标放到左上角。 */
export function clearScreen(output: { write(text: string): unknown }): void {
  output.write("\x1b[H\x1b[2J");
}

/** 当前终端的 TERM，用于告诉远端终端类型；没有或过于简陋时用 xterm-256color。 */
export function terminalType(env: NodeJS.ProcessEnv = process.env): string {
  const term = env.TERM?.trim();
  return !term || term === "dumb" ? "xterm-256color" : term;
}
