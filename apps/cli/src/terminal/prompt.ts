/**
 * 询问式的单行输入（用户名、密码、是否信任主机指纹）。
 *
 * 基于 LineEditor，所以支持退格、粘贴；密码不回显。Ctrl+C 或 Ctrl+D 取消，抛出 PromptCancelledError。
 * 调用方要先让 stdin 进入 raw mode（见 terminal.ts 的 useRawInput）。
 */

import {
  InterruptedError,
  type KeySource,
  LineEditor,
  type LineEditorOptions,
  type TextSink,
} from "./LineEditor";

export interface PromptIO {
  input: KeySource;
  output: TextSink;
  size?: LineEditorOptions["size"];
}

/** 用户在提示符上按了 Ctrl+C 或 Ctrl+D。 */
export class PromptCancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "PromptCancelledError";
  }
}

/** 问一个问题，返回去掉首尾空白的回答。 */
export async function ask(
  io: PromptIO,
  question: string,
  options: { hidden?: boolean } = {},
): Promise<string> {
  const editor = new LineEditor({
    input: io.input,
    output: io.output,
    prompt: question,
    hidden: options.hidden,
    size: io.size,
  });
  let line: string | null;
  try {
    line = await editor.read();
  } catch (error) {
    if (error instanceof InterruptedError) {
      throw new PromptCancelledError();
    }
    throw error;
  }
  if (line === null) {
    throw new PromptCancelledError();
  }
  return line.trim();
}

/** 问一个是/否的问题；只有 yes / y 返回 true，直接回车或 no / n 返回 false。 */
export async function confirm(io: PromptIO, question: string): Promise<boolean> {
  const answer = await ask(io, question);
  return /^(y|yes)$/i.test(answer);
}
