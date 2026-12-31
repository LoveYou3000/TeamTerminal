/**
 * 一次运行里共享的状态：服务器地址、登录态、api 客户端、本地文件路径、输入输出。
 * 命令都通过它取用这些东西，不直接碰 process.stdout / 本地文件。
 */

import {
  type ApiClient,
  type ApiClientOptions,
  createApiClient,
  type Terminal,
  type UserPublic,
} from "@tt/shared";
import pkg from "../package.json";
import { SERVER_CONFIG } from "./config";
import {
  type CliPaths,
  clearSession,
  loadSession,
  resolvePaths,
  type SessionRecord,
  saveSession,
} from "./storage";
import type { PromptIO } from "./terminal/prompt";
import { isInteractive, terminalSize } from "./terminal/terminal";

export const APP_VERSION: string = pkg.version;

/** 构建期配置（apps/cli/.env.*）有问题。 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

/** list 命令拿到的一条终端，带上所属团队。 */
export interface TerminalEntry {
  teamId: string;
  teamName: string;
  terminal: Terminal;
}

/** 写进连接记录的客户端描述，server 据此区分桌面端和 CLI。 */
export function clientInfo(): string {
  const platforms: Record<string, string> = {
    darwin: "macOS",
    win32: "Windows",
    linux: "Linux",
  };
  const platform = platforms[process.platform] ?? process.platform;
  return `TeamTerminal CLI ${APP_VERSION} (${platform})`;
}

/** 「zhang（张三）」；显示名为空时只有用户名。 */
export function describeUser(user: Pick<UserPublic, "username" | "displayName">): string {
  return user.displayName ? `${user.username}（${user.displayName}）` : user.username;
}

/** 交互用的真实流：行编辑、密码输入和 SSH 透传都走它们。 */
export interface Streams {
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
}

export class CliContext {
  readonly api: ApiClient;
  /** 当前登录态；未登录或已失效时为 null。 */
  session: SessionRecord | null;
  /** 这次运行里是否碰到过 401（令牌失效），用来给出更明确的提示。 */
  unauthorized = false;
  /** 最近一次拿到的终端列表，供补全和 connect 解析名称用。 */
  terminals: TerminalEntry[] | null = null;
  /** 不在终端里运行（输出被重定向、stdin 是管道）时为 null。 */
  readonly streams: Streams | null;
  /** 交互式提问用的输入输出；不在终端里运行时为 null。 */
  readonly prompt: PromptIO | null;

  constructor(
    readonly io: Io,
    readonly paths: CliPaths,
    readonly serverUrl: string,
    options: {
      fetch?: ApiClientOptions["fetch"];
      streams?: Streams | null;
      prompt?: PromptIO | null;
    } = {},
  ) {
    this.streams = options.streams ?? null;
    this.prompt =
      options.prompt ??
      (this.streams
        ? {
            input: this.streams.stdin,
            output: this.streams.stdout,
            size: () => terminalSize(this.streams?.stdout),
          }
        : null);
    const stored = loadSession(paths);
    // 保存的令牌是给别的 server 的（换过构建）：当作没登录
    this.session = stored && stored.serverUrl === serverUrl ? stored : null;
    this.api = createApiClient({
      baseUrl: serverUrl,
      getToken: () => this.session?.token,
      clientInfo: clientInfo(),
      fetch: options.fetch,
      onUnauthorized: () => {
        this.session = null;
        this.unauthorized = true;
        clearSession(paths);
      },
    });
  }

  async signIn(user: UserPublic, token: string): Promise<void> {
    this.session = {
      token,
      serverUrl: this.serverUrl,
      username: user.username,
      displayName: user.displayName,
    };
    this.unauthorized = false;
    saveSession(this.paths, this.session);
  }

  async signOut(): Promise<void> {
    this.session = null;
    this.terminals = null;
    clearSession(this.paths);
  }
}

export interface ContextOptions {
  io?: Io;
  paths?: CliPaths;
  fetch?: ApiClientOptions["fetch"];
  /** 默认按 stdin / stdout 是否为终端判断；测试里可以关掉。 */
  interactive?: boolean;
}

/** 创建运行上下文；构建期配置无效时抛出 ConfigError。 */
export function createContext(options: ContextOptions = {}): CliContext {
  if (!SERVER_CONFIG.ok) {
    throw new ConfigError(SERVER_CONFIG.error);
  }
  const interactive = options.interactive ?? isInteractive();
  const stdout = process.stdout;
  return new CliContext(
    options.io ?? {
      out: (text) => stdout.write(text),
      err: (text) => process.stderr.write(text),
    },
    options.paths ?? resolvePaths(),
    SERVER_CONFIG.url,
    {
      fetch: options.fetch,
      streams: interactive ? { stdin: process.stdin, stdout } : null,
    },
  );
}
