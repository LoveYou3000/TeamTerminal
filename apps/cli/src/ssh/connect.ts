/**
 * 连接一台终端：取连接信息 → ssh2 握手（TOFU 校验主机指纹）→ 把本机终端交给远端 shell → 结束后上报。
 *
 * 流程与桌面端一致（apps/client/src/terminal/TerminalSession.ts、src-tauri/src/ssh.rs）：
 * 凭据只在内存里，不落盘、不打日志；server 在取连接信息时记了一条连接记录，结束时通过
 * endTerminalAccess 上报。断开方式：远端 shell 退出、在新行开头输入 ~.（见 escape.ts）、进程收到信号。
 */

import type { Terminal, TerminalCredential } from "@tt/shared";
import type { ClientChannel, ConnectConfig } from "ssh2";
import { Client } from "ssh2";
import type { CliContext } from "../context";
import { type KnownHostEntry, loadKnownHosts, saveKnownHost } from "../storage";
import { confirm, PromptCancelledError, type PromptIO } from "../terminal/prompt";
import { terminalSize, terminalType } from "../terminal/terminal";
import { EscapeFilter } from "./escape";
import { classifyHostKey, describeHostKey, hostKeyKey } from "./hostKeys";

/** 整个握手（TCP + KEX + 认证，含等待用户确认指纹）的超时，与桌面端一致。 */
const READY_TIMEOUT_MS = 300_000;
const KEEPALIVE_INTERVAL_MS = 15_000;
const KEEPALIVE_COUNT_MAX = 4;
/** 收到信号后等待「连接结束」上报的时间，超时就直接退出。 */
const END_REPORT_TIMEOUT_MS = 2_000;
const ESCAPE_HELP = "\r\n~.  断开连接\r\n~?  显示本帮助\r\n";
/** 会话期间收到这些信号就主动断开。 */
const SIGNALS: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

const SIGNAL_EXIT_CODES: Partial<Record<NodeJS.Signals, number>> = {
  SIGHUP: 129,
  SIGINT: 130,
  SIGTERM: 143,
};

export interface ConnectResult {
  ok: boolean;
  message: string;
  /** 因为收到信号而断开时是那个信号。 */
  signal?: NodeJS.Signals;
}

/** 被我们主动拒绝的连接：原因已经打印过，message 留空，调用方不用再提示。 */
const ABORTED: ConnectResult = { ok: false, message: "" };

/** 连接因为信号断开时的退出码（128 + 信号编号）；其他情况按结果正常算。 */
export function exitCodeFor(result: ConnectResult, fallback: number): number {
  return result.signal ? (SIGNAL_EXIT_CODES[result.signal] ?? 1) : fallback;
}

interface ShellOptions extends ShellStreams {
  credential: TerminalCredential;
  knownHostsFile: string;
  out(text: string): void;
  err(text: string): void;
}

interface ShellStreams {
  prompt: PromptIO;
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
}

/**
 * 连接一台终端并在结束后上报。返回结果和给用户看的说明；server 没能给连接信息时直接抛出 ApiError。
 */
export async function connectTerminal(
  ctx: CliContext,
  terminal: Terminal,
  streams: ShellStreams,
): Promise<ConnectResult> {
  const { credential } = await ctx.api.getTerminalCredential(terminal.id);
  let ended = false;
  // 每条连接记录只上报一次；上报失败不影响用户
  const reportEnd = (): Promise<void> => {
    if (ended) {
      return Promise.resolve();
    }
    ended = true;
    return ctx.api.endTerminalAccess(credential.accessId).catch(() => {});
  };

  const result = await openShell({
    ...streams,
    credential,
    knownHostsFile: ctx.paths.knownHostsFile,
    out: ctx.io.out,
    err: ctx.io.err,
  });
  if (result.signal) {
    // 终端可能正在关闭，等一小会儿就走
    await Promise.race([reportEnd(), Bun.sleep(END_REPORT_TIMEOUT_MS)]);
  } else {
    await reportEnd();
  }
  return result;
}

/** 建立 SSH 连接并把本机终端交给远端 shell；会话结束（或连接失败）后 resolve。 */
function openShell(options: ShellOptions): Promise<ConnectResult> {
  const { credential, stdout } = options;
  const { address, port } = credential;
  const host = `${address}:${port}`;
  const conn = new Client();
  // 我们自己拒绝的连接（指纹不符、用户不信任）：原因已经打印过，ssh2 随后报的错不再重复提示
  let refused = false;
  let established = false;

  return new Promise<ConnectResult>((resolve) => {
    let settled = false;
    const finish = (result: ConnectResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };

    conn.on("ready", () => {
      const { cols, rows } = terminalSize(stdout);
      conn.shell({ term: terminalType(), cols, rows }, (error, stream) => {
        if (error) {
          finish({ ok: false, message: `打开 shell 失败：${error.message}` });
          conn.end();
          return;
        }
        established = true;
        attach(stream, conn, options, finish);
      });
    });

    conn.on("error", (error) => {
      finish(
        refused
          ? ABORTED
          : established
            ? { ok: true, message: `连接出错：${error.message}` }
            : { ok: false, message: describeConnectError(error, host) },
      );
    });

    conn.on("close", () => {
      finish(
        refused
          ? ABORTED
          : {
              ok: established,
              message: established ? "连接已关闭" : `连接失败：${host} 关闭了连接`,
            },
      );
    });

    const config: ConnectConfig = {
      host: address,
      port,
      username: credential.username,
      readyTimeout: READY_TIMEOUT_MS,
      keepaliveInterval: KEEPALIVE_INTERVAL_MS,
      keepaliveCountMax: KEEPALIVE_COUNT_MAX,
      hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
        void verifyHost(key, verify, options, host, () => (refused = true));
      },
    };
    if (credential.authKind === "password") {
      config.password = credential.secret;
    } else {
      config.privateKey = credential.secret;
      if (credential.passphrase) {
        config.passphrase = credential.passphrase;
      }
    }
    conn.connect(config);
  });
}

/**
 * TOFU 判定（规则与桌面端一致）：已记录且一致 → 放行；不一致 → 拒绝；没见过 → 问用户，同意后记录。
 * 返回前不结束握手，所以用户有整个握手超时那么长的时间来考虑。
 */
async function verifyHost(
  key: Buffer,
  verify: (valid: boolean) => void,
  options: ShellOptions,
  host: string,
  markRefused: () => void,
): Promise<void> {
  const { credential, prompt, knownHostsFile, out, err } = options;
  let current: KnownHostEntry;
  try {
    current = describeHostKey(key);
  } catch (error) {
    markRefused();
    err(`${error instanceof Error ? error.message : String(error)}\n`);
    verify(false);
    return;
  }
  const id = hostKeyKey(credential.address, credential.port);
  const stored = loadKnownHosts(knownHostsFile)[id];

  switch (classifyHostKey(stored, current)) {
    case "trusted":
      verify(true);
      return;
    case "mismatch":
      markRefused();
      err(
        `主机 ${host} 的指纹不匹配（已知 ${stored?.fingerprint ?? ""}，本次 ${current.fingerprint}），` +
          "可能存在中间人攻击，连接已中止\n",
      );
      verify(false);
      return;
    case "unknown": {
      out(`无法确认主机 ${host} 的真实性。\n${current.keyType} 指纹是 ${current.fingerprint}。\n`);
      let trusted = false;
      try {
        trusted = await confirm(prompt, "是否信任并继续连接（yes/no）？");
      } catch (error) {
        if (!(error instanceof PromptCancelledError)) {
          throw error;
        }
      }
      if (!trusted) {
        markRefused();
        err("已拒绝该主机指纹，连接已中止\n");
        verify(false);
        return;
      }
      try {
        saveKnownHost(knownHostsFile, id, current);
      } catch (error) {
        markRefused();
        err(
          `保存主机指纹失败：${error instanceof Error ? error.message : String(error)}，连接已中止\n`,
        );
        verify(false);
        return;
      }
      verify(true);
    }
  }
}

/** 会话期间：stdin → 远端；远端 → stdout；窗口变化同步给远端；信号和 ~. 断开。 */
function attach(
  stream: ClientChannel,
  conn: Client,
  options: ShellOptions,
  finish: (result: ConnectResult) => void,
): void {
  const { stdin, stdout, out } = options;
  const filter = new EscapeFilter();
  let settled = false;
  const done = (result: ConnectResult): void => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    finish(result);
  };

  const onStdin = (chunk: Buffer | string): void => {
    const data = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    const { data: bytes, action } = filter.feed(data);
    if (action === "disconnect") {
      out("\r\n");
      conn.end();
      done({ ok: true, message: "已断开连接（~.）" });
      return;
    }
    if (action === "help") {
      out(ESCAPE_HELP);
    }
    if (bytes.length > 0) {
      stream.write(Buffer.from(bytes));
    }
  };
  const onRemote = (data: Buffer): void => {
    stdout.write(data);
  };
  const onResize = (): void => {
    const { cols, rows } = terminalSize(stdout);
    stream.setWindow(rows, cols, 0, 0);
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    conn.end();
    done({ ok: true, message: `连接已断开（${signal}）`, signal });
  };
  const onStdinEnd = (): void => {
    conn.end();
    done({ ok: true, message: "输入已关闭，连接已断开" });
  };

  const cleanup = (): void => {
    stdin.off("data", onStdin);
    stdin.off("end", onStdinEnd);
    stream.off("data", onRemote);
    stream.stderr.off("data", onRemote);
    stream.off("close", onStreamClose);
    stream.off("error", onStreamError);
    process.off("SIGWINCH", onResize);
    for (const signal of SIGNALS) {
      process.off(signal, onSignal);
    }
  };

  const onStreamClose = (code: number | null, signal?: string): void => {
    const exit = code != null && code !== 0 ? `（退出码 ${code}）` : "";
    const by = signal ? `（信号 ${signal}）` : "";
    done({ ok: true, message: `远程会话已结束${exit || by}` });
  };
  const onStreamError = (error: Error): void => {
    done({ ok: true, message: `会话出错：${error.message}` });
  };

  stdin.on("data", onStdin);
  stdin.on("end", onStdinEnd);
  stdin.resume();
  stream.on("data", onRemote);
  stream.stderr.on("data", onRemote);
  stream.on("close", onStreamClose);
  stream.on("error", onStreamError);
  process.on("SIGWINCH", onResize);
  for (const signal of SIGNALS) {
    process.on(signal, onSignal);
  }
  onResize();
}

type ConnectError = NodeJS.ErrnoException & { level?: string };

/** 握手失败的文案；ssh2 的错误信息里不含凭据，这里也只补主机和原因。 */
function describeConnectError(error: ConnectError, host: string): string {
  if (error.level === "client-authentication") {
    return "认证失败：服务器拒绝了用户名或密码 / 私钥";
  }
  switch (error.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return `找不到主机 ${host}`;
    case "ECONNREFUSED":
      return `连接被拒绝：${host} 没有监听，或者被防火墙拦住了`;
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return `主机不可达：${host}`;
    case "ETIMEDOUT":
      return `连接超时：${host}`;
    default:
      break;
  }
  if (/handshake|ready/i.test(error.message)) {
    return `连接超时：${host} 没有在 ${READY_TIMEOUT_MS / 1000} 秒内完成握手`;
  }
  return `连接失败：${error.message}`;
}
