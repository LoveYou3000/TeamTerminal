/**
 * team-terminal 的入口。
 *
 * 用法与 redis-cli 一致：不带参数进入交互模式；带参数执行一条命令后退出。
 * 服务器地址在构建时固定（见 config.ts），命令行上没有指定地址的参数。
 */

import { dispatch, helpText } from "./commands";
import { APP_VERSION, type CliContext, ConfigError, createContext } from "./context";
import { runRepl } from "./repl";
import { isInteractive, useRawInput } from "./terminal/terminal";

function write(text: string): void {
  process.stdout.write(text);
}

/** 等输出真正写出去再退出，否则重定向到管道时大段输出可能被截断。 */
function flush(streams: NodeJS.WriteStream[]): Promise<void> {
  return Promise.all(
    streams.map((stream) => new Promise<void>((resolve) => stream.write("", () => resolve()))),
  ).then(() => undefined);
}

async function main(argv: string[]): Promise<number> {
  const first = argv[0];
  if (first === "--version" || first === "-v") {
    write(`team-terminal ${APP_VERSION}\n`);
    return 0;
  }
  if (first === "--help" || first === "-h") {
    write(helpText());
    return 0;
  }

  let ctx: CliContext;
  try {
    ctx = createContext();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`配置错误：${error.message}\n`);
      return 1;
    }
    throw error;
  }

  if (argv.length === 0 && !isInteractive()) {
    process.stderr.write(
      "交互模式需要在终端里运行。执行单条命令：team-terminal <命令>，查看帮助：team-terminal --help\n",
    );
    return 1;
  }

  // 有交互（行编辑、密码输入、SSH 透传）时让 stdin 进入 raw mode，退出前恢复
  const restore = ctx.streams ? useRawInput(ctx.streams.stdin) : null;
  try {
    if (argv.length === 0) {
      return await runRepl(ctx);
    }
    return (await dispatch(ctx, argv, { repl: false })).code;
  } finally {
    restore?.();
    ctx.streams?.stdin.pause();
  }
}

main(process.argv.slice(2))
  .then(async (code) => {
    await flush([process.stdout, process.stderr]);
    process.exit(code);
  })
  .catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exit(1);
  });
