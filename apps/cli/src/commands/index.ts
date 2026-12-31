/**
 * 命令表、命令行分词、分发和帮助文案。
 *
 * 用法与 redis-cli 一致：不带参数进入交互模式（见 repl.ts），带参数执行一条命令后退出（见 index.ts），
 * 两条路都走这里的 dispatch。
 */

import { ApiError } from "@tt/shared";
import type { CliContext } from "../context";
import { PromptCancelledError } from "../terminal/prompt";
import { padEnd } from "../terminal/width";
import { loginCommand, logoutCommand, whoamiCommand } from "./session";
import { connectCommand, listCommand } from "./terminals";
import { type Command, NotLoggedInError, UsageError } from "./types";

export const COMMANDS: Command[] = [
  loginCommand,
  logoutCommand,
  whoamiCommand,
  listCommand,
  connectCommand,
  {
    name: "help",
    usage: "[命令]",
    description: "查看命令列表，或某个命令的详细说明",
    requiresLogin: false,
    async run(args, ctx) {
      if (args.length > 1) {
        throw new UsageError("help 最多带一个参数（命令名）");
      }
      const name = args[0];
      const command = name ? findCommand(name) : undefined;
      if (name && !command) {
        ctx.io.err(`没有「${name}」这个命令\n`);
        return 1;
      }
      ctx.io.out(helpText(command));
      return 0;
    },
  },
  {
    name: "clear",
    usage: "",
    description: "清屏",
    requiresLogin: false,
    replOnly: true,
    async run(_args, ctx) {
      ctx.io.out("\x1b[H\x1b[2J");
      return 0;
    },
  },
  {
    name: "exit",
    aliases: ["quit"],
    usage: "",
    description: "退出交互模式",
    requiresLogin: false,
    replOnly: true,
    async run() {
      return 0;
    },
  },
];

/** 按空白分词；单引号、双引号里的内容算一个词，反斜杠转义下一个字符。 */
export function parseLine(line: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: string | null = null;
  let started = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (char === "\\" && quote === '"' && index + 1 < line.length) {
        current += line[index + 1] ?? "";
        index += 1;
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === "\\" && index + 1 < line.length) {
      current += line[index + 1] ?? "";
      started = true;
      index += 1;
    } else if (/\s/.test(char)) {
      if (started) {
        args.push(current);
        current = "";
        started = false;
      }
    } else {
      current += char;
      started = true;
    }
  }
  if (started) {
    args.push(current);
  }
  return args;
}

export function findCommand(name: string): Command | undefined {
  return COMMANDS.find((command) => command.name === name || command.aliases?.includes(name));
}

function commandLine(command: Command): string {
  const names = [command.name, ...(command.aliases ?? [])].join("、");
  const usage = command.usage ? ` ${command.usage}` : "";
  return `${names}${usage}`;
}

/** `help <命令>`：用法、说明和补充；不给时是整体帮助。 */
export function helpText(command?: Command): string {
  if (command) {
    const lines = [`用法：team-terminal ${commandLine(command)}`, "", command.description];
    if (command.details) {
      lines.push("", command.details);
    }
    return `${lines.join("\n")}\n`;
  }
  const lines = [
    "用法：team-terminal [命令 [参数]]",
    "",
    "不带参数进入交互模式，像 redis-cli 那样逐条输入命令；带参数则执行一条命令后退出。",
    "",
    "命令：",
  ];
  for (const item of COMMANDS) {
    const replOnly = item.replOnly ? "（仅交互模式）" : "";
    lines.push(`  ${padEnd(commandLine(item), 30)}${item.description}${replOnly}`);
  }
  lines.push(
    "",
    "交互模式：Tab 补全命令和终端名，↑↓ 翻历史，Ctrl+L 清屏，Ctrl+C 或 Ctrl+D 退出。",
    "连接终端后，在新行开头输入 ~. 可以断开连接，~? 查看转义帮助。",
  );
  return `${lines.join("\n")}\n`;
}

export interface DispatchResult {
  code: number;
  /** 命令要求退出交互模式（exit / quit）。 */
  exit: boolean;
}

/** 执行一条命令；所有错误都在这里变成提示文字和退出码，不会向外抛。 */
export async function dispatch(
  ctx: CliContext,
  argv: string[],
  options: { repl: boolean },
): Promise<DispatchResult> {
  const [name, ...args] = argv;
  const command = name !== undefined ? findCommand(name) : undefined;
  if (!command) {
    ctx.io.err(`未知命令「${name ?? ""}」，输入 help 查看命令列表\n`);
    return { code: 1, exit: false };
  }
  try {
    if (command.replOnly && !options.repl) {
      throw new UsageError(`「${command.name}」只在交互模式里可用`);
    }
    if (command.requiresLogin && !ctx.session) {
      throw new NotLoggedInError();
    }
    const code = await command.run(args, ctx);
    return { code, exit: command.name === "exit" };
  } catch (error) {
    return { code: handleError(ctx, error, command), exit: false };
  }
}

function handleError(ctx: CliContext, error: unknown, command: Command): number {
  if (error instanceof NotLoggedInError) {
    ctx.io.err("未登录。先执行 team-terminal login\n");
    return 1;
  }
  if (error instanceof PromptCancelledError) {
    ctx.io.err("已取消\n");
    return 130;
  }
  if (error instanceof UsageError) {
    ctx.io.err(`${error.message}\n用法：team-terminal ${commandLine(command)}\n`);
    return 1;
  }
  if (error instanceof ApiError) {
    // 登录接口本身的 401 是「用户名或密码错误」，由服务器给出文案；其他的 401 是令牌失效
    if (error.status === 401 && ctx.unauthorized && command.name !== "login") {
      ctx.io.err("登录已失效，请重新登录：team-terminal login\n");
    } else {
      ctx.io.err(`${error.message}\n`);
    }
    return 1;
  }
  ctx.io.err(`${error instanceof Error ? error.message : String(error)}\n`);
  return 1;
}
