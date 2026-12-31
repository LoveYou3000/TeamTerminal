import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliContext, type Io } from "../context";
import { loadSession, resolvePaths, saveSession } from "../storage";
import { dispatch, findCommand, helpText, parseLine } from "./index";

const SERVER = "https://tt.test";

interface Route {
  status?: number;
  body?: unknown;
}

/** 用假的 fetch 搭的测试环境：routes 的键是去掉 /api 前缀后的路径（含查询串）。 */
interface Harness {
  ctx: CliContext;
  output: { out: string; err: string };
  calls: { method: string; path: string; auth: string | undefined }[];
}

function harness(options: { loggedIn?: boolean; routes?: Record<string, Route> } = {}): Harness {
  const paths = resolvePaths({ TT_CONFIG_DIR: mkdtempSync(join(tmpdir(), "tt-cli-cmd-")) });
  if (options.loggedIn) {
    saveSession(paths, { token: "tok", serverUrl: SERVER, username: "zhang", displayName: "张三" });
  }
  const output = { out: "", err: "" };
  const io: Io = {
    out: (text) => {
      output.out += text;
    },
    err: (text) => {
      output.err += text;
    },
  };
  const calls: Harness["calls"] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/api/, "") + url.search;
    const headers = init?.headers as Record<string, string> | undefined;
    calls.push({ method: init?.method ?? "GET", path, auth: headers?.Authorization });
    const route = options.routes?.[path] ?? {
      status: 404,
      body: { error: { code: "NOT_FOUND", message: `没有这个接口：${path}` } },
    };
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const ctx = new CliContext(io, paths, SERVER, { fetch, streams: null });
  return { ctx, output, calls };
}

describe("parseLine", () => {
  test("按空白分词", () => {
    expect(parseLine("  list   web  ")).toEqual(["list", "web"]);
    expect(parseLine("")).toEqual([]);
    expect(parseLine("   ")).toEqual([]);
  });

  test("引号里的空白保留，转义下一个字符", () => {
    expect(parseLine('connect "my server"')).toEqual(["connect", "my server"]);
    expect(parseLine("connect 'my server'")).toEqual(["connect", "my server"]);
    expect(parseLine("connect my\\ server")).toEqual(["connect", "my server"]);
    expect(parseLine('connect "a\\"b"')).toEqual(["connect", 'a"b']);
    expect(parseLine("connect ''")).toEqual(["connect", ""]);
  });

  test("引号没闭合时按原文到行尾", () => {
    expect(parseLine('connect "my server')).toEqual(["connect", "my server"]);
  });
});

describe("findCommand", () => {
  test("命令名和别名都能找到", () => {
    expect(findCommand("list")?.name).toBe("list");
    expect(findCommand("ls")?.name).toBe("list");
    expect(findCommand("quit")?.name).toBe("exit");
    expect(findCommand("nope")).toBeUndefined();
  });
});

describe("helpText", () => {
  test("整体帮助列出所有命令", () => {
    const text = helpText();
    for (const name of ["login", "logout", "whoami", "list", "connect", "help", "clear", "exit"]) {
      expect(text).toContain(name);
    }
    expect(text).toContain("redis-cli");
    expect(text).toContain("~.");
  });

  test("单个命令的说明", () => {
    const text = helpText(findCommand("connect"));
    expect(text).toContain("用法：team-terminal connect <名称|ID>");
    expect(text).toContain("匹配到多个");
  });
});

describe("dispatch", () => {
  test("未知命令", async () => {
    const { ctx, output } = harness();
    const result = await dispatch(ctx, ["nope"], { repl: false });
    expect(result).toEqual({ code: 1, exit: false });
    expect(output.err).toContain("未知命令「nope」");
  });

  test("需要登录的命令在未登录时提示先登录，不发请求", async () => {
    const { ctx, output, calls } = harness();
    const result = await dispatch(ctx, ["list"], { repl: false });
    expect(result.code).toBe(1);
    expect(output.err).toContain("未登录");
    expect(calls).toEqual([]);
  });

  test("只在交互模式里可用的命令", async () => {
    const { ctx, output } = harness({ loggedIn: true });
    const result = await dispatch(ctx, ["exit"], { repl: false });
    expect(result.code).toBe(1);
    expect(output.err).toContain("只在交互模式里可用");
    const inRepl = await dispatch(ctx, ["exit"], { repl: true });
    expect(inRepl).toEqual({ code: 0, exit: true });
  });

  test("参数不对时给出用法", async () => {
    const { ctx, output } = harness({ loggedIn: true });
    const result = await dispatch(ctx, ["connect"], { repl: true });
    expect(result.code).toBe(1);
    expect(output.err).toContain("connect 后面只能跟一个终端");
    expect(output.err).toContain("用法：team-terminal connect <名称|ID>");
  });

  test("令牌失效（401）时清掉本地登录态并提示重新登录", async () => {
    const { ctx, output } = harness({
      loggedIn: true,
      routes: {
        "/auth/me": { status: 401, body: { error: { code: "UNAUTHORIZED", message: "请先登录" } } },
      },
    });
    const result = await dispatch(ctx, ["whoami"], { repl: false });
    expect(result.code).toBe(1);
    expect(output.err).toContain("登录已失效");
    expect(ctx.session).toBeNull();
    expect(loadSession(ctx.paths)).toBeNull();
  });

  test("登录接口的 401 是「用户名或密码错误」，不说令牌失效", async () => {
    const { ctx, output } = harness({
      routes: {
        "/auth/login": {
          status: 401,
          body: { error: { code: "INVALID_CREDENTIALS", message: "用户名或密码错误" } },
        },
      },
    });
    // 没有终端时不提问，直接报错；这里只验证错误文案的处理
    const result = await dispatch(ctx, ["login", "zhang"], { repl: false });
    expect(result.code).toBe(1);
    expect(output.err).not.toContain("登录已失效");
  });

  test("服务端的其他错误原样提示", async () => {
    const { ctx, output } = harness({
      loggedIn: true,
      routes: {
        "/teams": { status: 403, body: { error: { code: "FORBIDDEN", message: "没有权限" } } },
      },
    });
    const result = await dispatch(ctx, ["list"], { repl: false });
    expect(result.code).toBe(1);
    expect(output.err).toBe("没有权限\n");
  });
});

describe("logout", () => {
  test("通知服务端并清掉本地登录态", async () => {
    const { ctx, output, calls } = harness({
      loggedIn: true,
      routes: { "/auth/logout": { status: 204 } },
    });
    const result = await dispatch(ctx, ["logout"], { repl: false });
    expect(result.code).toBe(0);
    expect(calls).toEqual([{ method: "POST", path: "/auth/logout", auth: "Bearer tok" }]);
    expect(output.out).toBe("已退出登录\n");
    expect(ctx.session).toBeNull();
    expect(loadSession(ctx.paths)).toBeNull();
  });

  test("服务端不可达时也清掉本地登录态", async () => {
    const { ctx, output } = harness({ loggedIn: true });
    const result = await dispatch(ctx, ["logout"], { repl: false });
    expect(result.code).toBe(0);
    expect(output.out).toBe("已退出登录\n");
    expect(ctx.session).toBeNull();
  });

  test("本来就没登录", async () => {
    const { ctx, output, calls } = harness();
    const result = await dispatch(ctx, ["logout"], { repl: false });
    expect(result.code).toBe(0);
    expect(output.out).toBe("当前未登录\n");
    expect(calls).toEqual([]);
  });
});

test("whoami：用户、服务器和团队", async () => {
  const { ctx, output, calls } = harness({
    loggedIn: true,
    routes: {
      "/auth/me": {
        body: {
          user: {
            id: "u1",
            username: "zhang",
            displayName: "张三",
            isPlatformAdmin: true,
            disabled: false,
            createdAt: "",
          },
        },
      },
      "/teams": {
        body: {
          teams: [
            { id: "t1", name: "平台组", myRole: "admin", terminalCount: 3 },
            { id: "t2", name: "运维", myRole: "member", terminalCount: 0 },
          ],
        },
      },
    },
  });
  const result = await dispatch(ctx, ["whoami"], { repl: false });
  expect(result.code).toBe(0);
  expect(output.out).toBe(
    [
      `服务器：${SERVER}`,
      "用户：zhang（张三）（平台管理员）",
      "团队：",
      "  平台组  管理员  3 台终端",
      "  运维  成员  0 台终端",
      "",
    ].join("\n"),
  );
  expect(calls.every((call) => call.auth === "Bearer tok")).toBe(true);
});
