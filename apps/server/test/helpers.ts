import { afterAll, beforeAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { openDatabase } from "../src/db/client";
import { applyMigrations } from "../src/db/migrate";
import { type AppDeps, createApp } from "../src/http/app";
import type { AppEnv } from "../src/http/context";
import { createAuditRecorder } from "../src/services/audit";
import { bootstrapAdmin } from "../src/services/bootstrap";
import { createCipher } from "../src/services/crypto";
import { LoginRateLimiter } from "../src/services/rate-limit";

export const TEST_IP = "203.0.113.9";
export const ADMIN_PASSWORD = "admin-password";

export interface Auth {
  token?: string;
  cookie?: string;
}

export interface TestServer {
  app: Hono<AppEnv>;
  deps: AppDeps;
  dataDir: string;
  close(): void;
  loginClient(username: string, password: string): Promise<string>;
  loginWeb(username: string, password: string): Promise<string>;
  fetch(path: string, init?: RequestInit, auth?: Auth): Promise<Response>;
  /** 发请求并解析 JSON；204 的 body 为 null。 */
  call<T = unknown>(
    path: string,
    init?: RequestInit,
    auth?: Auth,
  ): Promise<{ status: number; body: T }>;
  post<T = unknown>(
    path: string,
    body?: unknown,
    auth?: Auth,
  ): Promise<{ status: number; body: T }>;
  patch<T = unknown>(
    path: string,
    body?: unknown,
    auth?: Auth,
  ): Promise<{ status: number; body: T }>;
  put<T = unknown>(path: string, body?: unknown, auth?: Auth): Promise<{ status: number; body: T }>;
  get<T = unknown>(path: string, auth?: Auth): Promise<{ status: number; body: T }>;
  delete<T = unknown>(path: string, auth?: Auth): Promise<{ status: number; body: T }>;
  /** 用平台管理员创建一个用户（已存在则直接登录），返回其 client token。 */
  createUser(username: string, password: string): Promise<{ userId: string; token: string }>;
}

type Json = Record<string, unknown>;

function readSetCookie(response: Response): string {
  const header = response.headers.get("set-cookie");
  const match = header?.match(/tt_session=([^;]+)/);
  if (!match?.[1]) {
    throw new Error("登录响应里没有 tt_session cookie");
  }
  return `tt_session=${match[1]}`;
}

/**
 * 每个测试文件建一个独立的临时数据库和 app，互不影响。
 * app.request 的第三个参数是客户端 IP（见 http/context.ts 的 Bindings）。
 */
export async function createTestServer(
  options: { adminPassword?: string } = {},
): Promise<TestServer> {
  const dataDir = mkdtempSync(join(tmpdir(), "tt-test-"));
  const { sqlite, db } = openDatabase(join(dataDir, "test.sqlite"));
  applyMigrations(sqlite);
  const { cipher } = await createCipher({ secretKeyEnv: "test-secret-key", secretKeyFile: "" });
  const deps: AppDeps = {
    db,
    sqlite,
    cipher,
    config: {
      hostname: "127.0.0.1",
      port: 0,
      dataDir,
      databasePath: join(dataDir, "test.sqlite"),
      secretKeyEnv: "test-secret-key",
      secretKeyFile: "",
      adminUsername: "admin",
      adminPassword: null,
      tls: null,
      trustProxy: false,
      corsOrigins: [],
      cookieSecure: false,
      production: false,
    },
    audit: createAuditRecorder(db),
    rateLimiter: new LoginRateLimiter(),
    now: () => new Date(),
    log: () => {},
  };
  await bootstrapAdmin(db, {
    username: "admin",
    password: options.adminPassword ?? ADMIN_PASSWORD,
  });
  const app = createApp(deps);

  const fetch = async (
    path: string,
    init: RequestInit = {},
    auth: Auth = {},
  ): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (auth.token) {
      headers.set("Authorization", `Bearer ${auth.token}`);
    }
    if (auth.cookie) {
      headers.set("Cookie", auth.cookie);
      headers.set("X-TT-Web", "1");
    }
    return app.request(path, { ...init, headers }, { ip: TEST_IP });
  };

  const parse = async <T>(response: Response): Promise<{ status: number; body: T }> => ({
    status: response.status,
    body: (response.status === 204 ? null : await response.json()) as T,
  });

  const server: TestServer = {
    app,
    deps,
    dataDir,
    fetch,
    call: <T>(path: string, init: RequestInit = {}, auth: Auth = {}) =>
      fetch(path, init, auth).then((r) => parse<T>(r)),
    post: <T>(path: string, body?: unknown, auth?: Auth) =>
      fetch(
        path,
        { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) },
        auth,
      ).then((r) => parse<T>(r)),
    patch: <T>(path: string, body?: unknown, auth?: Auth) =>
      fetch(path, { method: "PATCH", body: JSON.stringify(body) }, auth).then((r) => parse<T>(r)),
    put: <T>(path: string, body?: unknown, auth?: Auth) =>
      fetch(path, { method: "PUT", body: JSON.stringify(body) }, auth).then((r) => parse<T>(r)),
    get: <T>(path: string, auth?: Auth) => fetch(path, {}, auth).then((r) => parse<T>(r)),
    delete: <T>(path: string, auth?: Auth) =>
      fetch(path, { method: "DELETE" }, auth).then((r) => parse<T>(r)),
    close: () => {
      sqlite.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
    async loginClient(username, password) {
      const { status, body } = await server.post<Json>("/api/auth/login", {
        username,
        password,
        client: "client",
      });
      if (status !== 200) {
        throw new Error(`client 登录失败：${status} ${JSON.stringify(body)}`);
      }
      return body.token as string;
    },
    async loginWeb(username, password) {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password, client: "web" }),
      });
      if (response.status !== 200) {
        throw new Error(`web 登录失败：${response.status}`);
      }
      return readSetCookie(response);
    },
    async createUser(username, password) {
      const adminToken = await server.loginClient("admin", options.adminPassword ?? ADMIN_PASSWORD);
      const { status, body } = await server.post<Json>(
        "/api/admin/users",
        { username, password, displayName: "", isPlatformAdmin: false },
        { token: adminToken },
      );

      let userId: string;
      if (status === 201) {
        userId = (body.user as Json).id as string;
      } else if (status === 409) {
        const users = await server.get<{ users: Json[] }>("/api/admin/users", {
          token: adminToken,
        });
        const existing = users.body.users.find((entry) => entry.username === username);
        if (!existing) {
          throw new Error(`用户 ${username} 应已存在，但没有找到`);
        }
        userId = existing.id as string;
      } else {
        throw new Error(`创建用户失败：${status} ${JSON.stringify(body)}`);
      }
      return { userId, token: await server.loginClient(username, password) };
    },
  };

  return server;
}

/** 为一组测试创建并清理 TestServer。 */
export function useTestServer(options: { adminPassword?: string } = {}): () => TestServer {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer(options);
  });
  afterAll(() => {
    server?.close();
  });
  return () => {
    if (!server) {
      throw new Error("测试服务器尚未初始化");
    }
    return server;
  };
}
