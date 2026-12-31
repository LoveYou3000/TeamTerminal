/**
 * CLI 的本地文件：登录态、已信任的主机指纹、REPL 历史。
 *
 * 都放在配置目录下（见 resolvePaths），敏感文件权限 0600。与桌面客户端的目录分开，互不影响：
 * - config.json       登录令牌和它对应的 server 地址
 * - known_hosts.json  已信任的主机指纹，格式与桌面端 Rust 侧一致（见 apps/client/src-tauri/src/storage.rs）
 * - history           REPL 里输入过的命令
 *
 * 服务器地址本身不在这里：它写在 apps/cli/.env.*，构建时就固定了。
 */

import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** REPL 历史最多保留多少条。 */
export const MAX_HISTORY = 500;

export interface CliPaths {
  dir: string;
  configFile: string;
  knownHostsFile: string;
  historyFile: string;
}

function defaultConfigDir(env: NodeJS.ProcessEnv, home: string, platform: string): string {
  if (platform === "win32") {
    return join(env.APPDATA || join(home, "AppData", "Roaming"), "team-terminal");
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support", "team-terminal");
  }
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "team-terminal");
}

/**
 * 配置目录：macOS 在 ~/Library/Application Support，Linux 按 XDG_CONFIG_HOME（默认 ~/.config），
 * Windows 在 %APPDATA%。设置 TT_CONFIG_DIR 可以换地方（测试或多套环境时用）。
 */
export function resolvePaths(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  platform: string = process.platform,
): CliPaths {
  const dir = env.TT_CONFIG_DIR?.trim() || defaultConfigDir(env, home, platform);
  return {
    dir,
    configFile: join(dir, "config.json"),
    knownHostsFile: join(dir, "known_hosts.json"),
    historyFile: join(dir, "history"),
  };
}

function readJson(path: string): unknown | undefined {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw new Error(`读取 ${path} 失败：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    // 文件坏了当作没有；下次写入时会覆盖
    return undefined;
  }
}

/** 写文件；Unix 下权限设为 0600（文件已存在时也收紧）。 */
function writePrivate(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, { mode: 0o600 });
  if (process.platform !== "win32") {
    chmodSync(path, 0o600);
  }
}

// ---------- 登录态 ----------

export interface SessionRecord {
  token: string;
  /** 令牌对应的 server 地址。换了一个指向别的 server 的构建时，旧令牌不能再用。 */
  serverUrl: string;
  username: string;
  displayName: string;
}

/** 读取登录态；没登录或文件不可用时返回 null。 */
export function loadSession(paths: CliPaths): SessionRecord | null {
  const data = readJson(paths.configFile);
  if (!data || typeof data !== "object") {
    return null;
  }
  const record = data as Partial<SessionRecord>;
  if (typeof record.token !== "string" || !record.token) {
    return null;
  }
  return {
    token: record.token,
    serverUrl: typeof record.serverUrl === "string" ? record.serverUrl : "",
    username: typeof record.username === "string" ? record.username : "",
    displayName: typeof record.displayName === "string" ? record.displayName : "",
  };
}

export function saveSession(paths: CliPaths, session: SessionRecord): void {
  writePrivate(paths.configFile, JSON.stringify(session, null, 2));
}

/** 清掉登录态；本来就没有时静默返回。 */
export function clearSession(paths: CliPaths): void {
  rmSync(paths.configFile, { force: true });
}

// ---------- 主机指纹 ----------

/** known_hosts.json 里的一条记录，键为 "<address>:<port>"。 */
export interface KnownHostEntry {
  /** 主机密钥算法名，如 ssh-ed25519。 */
  keyType: string;
  /** SHA256 指纹，形如 SHA256:<base64>。 */
  fingerprint: string;
}

export function loadKnownHosts(file: string): Record<string, KnownHostEntry> {
  const data = readJson(file);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {};
  }
  // 只保留格式正确的条目，坏掉的当没有（下次连接会重新询问）
  const result: Record<string, KnownHostEntry> = {};
  for (const [key, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === "object" &&
      typeof (value as KnownHostEntry).keyType === "string" &&
      typeof (value as KnownHostEntry).fingerprint === "string"
    ) {
      result[key] = value as KnownHostEntry;
    }
  }
  return result;
}

/** 记住一条信任的主机指纹（已有则覆盖）。 */
export function saveKnownHost(file: string, key: string, entry: KnownHostEntry): void {
  const hosts = loadKnownHosts(file);
  hosts[key] = entry;
  writePrivate(file, `${JSON.stringify(hosts, null, 2)}\n`);
}

// ---------- 历史 ----------

export function loadHistory(file: string): string[] {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return raw.split("\n").filter((line) => line.trim().length > 0);
}

/** 追加一条历史（与最后一条相同时不重复），只保留最近的 MAX_HISTORY 条。 */
export function appendHistory(file: string, line: string): void {
  const trimmed = line.trim();
  if (!trimmed || trimmed.includes("\n")) {
    return;
  }
  const history = loadHistory(file);
  if (history[history.length - 1] === trimmed) {
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  if (history.length >= MAX_HISTORY) {
    writeFileSync(
      file,
      `${[...history.slice(history.length - MAX_HISTORY + 1), trimmed].join("\n")}\n`,
    );
    return;
  }
  appendFileSync(file, `${trimmed}\n`, { mode: 0o600 });
}
