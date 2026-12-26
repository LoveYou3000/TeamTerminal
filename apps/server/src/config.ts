import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_CORS_ORIGINS = [
  "tauri://localhost",
  "http://tauri.localhost",
  "http://localhost:1420",
  "http://127.0.0.1:1420",
];

export interface ServerConfig {
  hostname: string;
  port: number;
  dataDir: string;
  databasePath: string;
  /** 加密终端凭据的主密钥来源。 */
  secretKeyEnv: string | null;
  secretKeyFile: string;
  adminUsername: string;
  adminPassword: string | null;
  tls: { certFile: string; keyFile: string } | null;
  /** 信任反向代理传入的 X-Forwarded-For / X-Forwarded-Proto。 */
  trustProxy: boolean;
  corsOrigins: string[];
  /** 强制给 cookie 加 Secure（即使 TLS 由反向代理终止）。 */
  cookieSecure: boolean;
  /** 生产模式下不启用 HMR，并要求显式的主密钥或已存在的密钥文件。 */
  production: boolean;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") {
    return fallback;
  }
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const dataDir = env.TT_DATA_DIR ? env.TT_DATA_DIR : join(process.cwd(), "data");
  const tls =
    env.TT_TLS_CERT_FILE && env.TT_TLS_KEY_FILE
      ? { certFile: env.TT_TLS_CERT_FILE, keyFile: env.TT_TLS_KEY_FILE }
      : null;

  return {
    hostname: env.TT_HOST ?? "0.0.0.0",
    port: Number(env.PORT ?? 3000),
    dataDir,
    databasePath: join(dataDir, "teamterminal.sqlite"),
    secretKeyEnv: env.TT_SECRET_KEY ?? null,
    secretKeyFile: join(dataDir, "secret.key"),
    adminUsername: env.TT_ADMIN_USERNAME ?? "admin",
    adminPassword: env.TT_ADMIN_PASSWORD ?? null,
    tls,
    trustProxy: parseBoolean(env.TT_TRUST_PROXY, false),
    corsOrigins: [
      ...DEFAULT_CORS_ORIGINS,
      ...(env.TT_CORS_ORIGINS ?? "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ],
    cookieSecure: parseBoolean(env.TT_COOKIE_SECURE, false),
    production: env.NODE_ENV === "production",
  };
}

export function ensureDataDir(config: ServerConfig): void {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
}

/** 读取文本文件，不存在时返回 null。 */
export function readTextIfPresent(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/** 以仅所有者可读写的权限写文件（Unix）。 */
export function writePrivateFile(path: string, content: string): void {
  writeFileSync(path, content, { mode: 0o600 });
}
