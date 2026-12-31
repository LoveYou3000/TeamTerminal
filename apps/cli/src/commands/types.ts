/** 命令的接口与命令层会抛出的错误。 */

import type { CliContext } from "../context";

export interface Command {
  /** 命令名，也是 help 里显示的名字。 */
  name: string;
  aliases?: string[];
  /** 用法，不含命令名本身，例如 "[关键字] [--json]"。 */
  usage: string;
  description: string;
  /** `help <命令>` 时额外显示的说明，可以多行。 */
  details?: string;
  requiresLogin: boolean;
  /** 只在交互模式里可用。 */
  replOnly?: boolean;
  /** 执行命令，返回退出码。 */
  run(args: string[], ctx: CliContext): Promise<number>;
}

/** 给用户看的错误：只打印信息，不带堆栈。 */
export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

/** 参数不对；打印时会带上用法。 */
export class UsageError extends CliError {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** 没登录就执行了需要登录的命令。 */
export class NotLoggedInError extends CliError {
  constructor() {
    super("未登录");
    this.name = "NotLoggedInError";
  }
}
