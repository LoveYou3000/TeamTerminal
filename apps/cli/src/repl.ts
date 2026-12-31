/**
 * 交互模式：像 redis-cli 那样读一行、执行一条命令、再读一行。
 *
 * 行编辑（补全、历史、快捷键）由 LineEditor 负责；命令的分发和错误处理与单条命令模式共用 commands/index.ts。
 */

import { COMMANDS, dispatch, findCommand, parseLine } from "./commands";
import { fetchAllTerminals } from "./commands/terminals";
import { APP_VERSION, type CliContext, describeUser } from "./context";
import { appendHistory, loadHistory } from "./storage";
import { InterruptedError, LineEditor } from "./terminal/LineEditor";
import { terminalSize } from "./terminal/terminal";

const PROMPT = "team-terminal> ";

/**
 * 补全：第一个词补命令名；connect 的第二个词补终端名（用最近一次拿到的列表）；
 * list 的参数补 --json；help 的参数补命令名。
 */
export function completeLine(ctx: CliContext, before: string, token: string): string[] {
  const words = before.trimStart().split(/\s+/).filter(Boolean);
  const lower = token.toLowerCase();
  if (words.length === 0) {
    const names = COMMANDS.flatMap((command) => [command.name, ...(command.aliases ?? [])]);
    const hits = names.filter((name) => name.startsWith(token));
    // 只有一个候选时补上并带个空格，接着输参数
    return hits.length === 1 ? [`${hits[0]} `] : hits;
  }
  const command = findCommand(words[0] ?? "");
  if (!command || !before.endsWith(" ")) {
    return [];
  }
  if (command.name === "connect" && words.length === 1) {
    const names = (ctx.terminals ?? []).map((entry) => entry.terminal.name);
    return [...new Set(names.filter((name) => name.toLowerCase().startsWith(lower)))];
  }
  if (command.name === "list" && token.startsWith("-")) {
    return ["--json"];
  }
  if (command.name === "help") {
    return COMMANDS.map((item) => item.name).filter((name) => name.startsWith(token));
  }
  return [];
}

/** 运行交互模式，返回进程退出码。调用方要先让 stdin 进入 raw mode 并在结束后恢复。 */
export async function runRepl(ctx: CliContext): Promise<number> {
  const streams = ctx.streams;
  if (!streams) {
    throw new Error("交互模式需要在终端里运行");
  }
  const { stdin, stdout } = streams;
  const history = loadHistory(ctx.paths.historyFile);
  const editor = new LineEditor({
    input: stdin,
    output: stdout,
    prompt: PROMPT,
    history,
    completer: (before, token) => completeLine(ctx, before, token),
    size: () => terminalSize(stdout),
  });
  const onResize = (): void => editor.redraw();
  process.on("SIGWINCH", onResize);

  stdout.write(`TeamTerminal CLI ${APP_VERSION} → ${ctx.serverUrl}\n`);
  if (ctx.session) {
    stdout.write(`已登录：${describeUser(ctx.session)}\n`);
    // 补全用的终端列表，拿不到也无所谓
    void fetchAllTerminals(ctx).catch(() => {});
  } else {
    stdout.write("未登录，输入 login 登录\n");
  }
  stdout.write("输入 help 查看命令，exit 退出。\n");

  let code = 0;
  try {
    for (;;) {
      let line: string | null;
      try {
        line = await editor.read();
      } catch (error) {
        if (error instanceof InterruptedError) {
          // 空行上按 Ctrl+C
          code = 130;
          break;
        }
        throw error;
      }
      // Ctrl+D
      if (line === null) {
        break;
      }
      const argv = parseLine(line);
      if (argv.length === 0) {
        continue;
      }
      appendHistory(ctx.paths.historyFile, line);
      const result = await dispatch(ctx, argv, { repl: true });
      code = result.exit ? result.code : 0;
      if (result.exit) {
        break;
      }
    }
  } finally {
    process.off("SIGWINCH", onResize);
  }
  return code;
}
