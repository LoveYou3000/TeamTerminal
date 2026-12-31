import { describe, expect, test } from "bun:test";
import type { Terminal } from "@tt/shared";
import { CliContext, type Io, type TerminalEntry } from "../context";
import { completeLine } from "../repl";
import { resolvePaths } from "../storage";
import {
  fetchAllTerminals,
  listCommand,
  matchesKeyword,
  parseListArgs,
  renderList,
  resolveTerminal,
} from "./terminals";
import { UsageError } from "./types";

function terminal(id: string, name: string, extra: Partial<Terminal> = {}): Terminal {
  return {
    id,
    teamId: "t1",
    name,
    address: "10.0.0.1",
    port: 22,
    username: "deploy",
    authKind: "password",
    notes: "",
    rotationPeriodDays: null,
    credentialRotatedAt: "",
    credentialExpiresAt: null,
    tags: [],
    createdBy: { id: "u1", username: "zhang", displayName: "张三" },
    myPermission: "ro",
    canDelete: false,
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

function entry(teamName: string, item: Terminal): TerminalEntry {
  return { teamId: item.teamId, teamName, terminal: item };
}

const WEB = terminal("id-web", "web-1", {
  tags: [
    { id: "g1", name: "prod" },
    { id: "g2", name: "nginx" },
  ],
});
const DB = terminal("id-db", "db-prod", { address: "10.0.0.2", port: 2222, myPermission: "rw" });
const CACHE = terminal("id-cache", "cache", { teamId: "t2", username: "redis" });
const PLATFORM_WEB = entry("平台组", WEB);
const PLATFORM_DB = entry("平台组", DB);
const OPS_CACHE = entry("运维", CACHE);
const ENTRIES = [PLATFORM_WEB, PLATFORM_DB, OPS_CACHE];

describe("parseListArgs", () => {
  test("位置参数拼成关键字，--json 是开关", () => {
    expect(parseListArgs([])).toEqual({ keyword: "", json: false });
    expect(parseListArgs(["web"])).toEqual({ keyword: "web", json: false });
    expect(parseListArgs(["--json", "web", "1"])).toEqual({ keyword: "web 1", json: true });
  });

  test("不认识的参数报错", () => {
    expect(() => parseListArgs(["--raw"])).toThrow(UsageError);
  });
});

describe("matchesKeyword", () => {
  test("匹配名称、地址、用户名、标签和团队名，不区分大小写", () => {
    expect(matchesKeyword(PLATFORM_WEB, "WEB")).toBe(true);
    expect(matchesKeyword(PLATFORM_WEB, "10.0.0.1")).toBe(true);
    expect(matchesKeyword(PLATFORM_WEB, "deploy")).toBe(true);
    expect(matchesKeyword(PLATFORM_WEB, "nginx")).toBe(true);
    expect(matchesKeyword(PLATFORM_WEB, "平台")).toBe(true);
    expect(matchesKeyword(PLATFORM_WEB, "db")).toBe(false);
  });
});

describe("renderList", () => {
  test("按团队、ID、名称、地址、用户、标签、权限列出", () => {
    expect(renderList([PLATFORM_WEB, PLATFORM_DB]).split("\n")).toEqual([
      "团队    ID      名称     地址           用户    标签         权限",
      "------  ------  -------  -------------  ------  -----------  ----",
      "平台组  id-web  web-1    10.0.0.1:22    deploy  prod, nginx  只读",
      "平台组  id-db   db-prod  10.0.0.2:2222  deploy               读写",
    ]);
  });
});

describe("resolveTerminal", () => {
  test("id 精确匹配优先", () => {
    expect(resolveTerminal(ENTRIES, "id-db")).toEqual({ kind: "one", entry: PLATFORM_DB });
    expect(resolveTerminal(ENTRIES, " id-web ")).toEqual({ kind: "one", entry: PLATFORM_WEB });
  });

  test("团队/名称 精确匹配", () => {
    expect(resolveTerminal(ENTRIES, "平台组/db-prod")).toEqual({
      kind: "one",
      entry: PLATFORM_DB,
    });
    expect(resolveTerminal(ENTRIES, "平台组/cache")).toEqual({ kind: "none" });
  });

  test("名称精确匹配，不区分大小写", () => {
    expect(resolveTerminal(ENTRIES, "Cache")).toEqual({ kind: "one", entry: OPS_CACHE });
  });

  test("ID 可以只写开头几位，唯一时才连接", () => {
    expect(resolveTerminal(ENTRIES, "id-w")).toEqual({ kind: "one", entry: PLATFORM_WEB });
    expect(resolveTerminal(ENTRIES, "ID-DB")).toEqual({ kind: "one", entry: PLATFORM_DB });
    expect(resolveTerminal(ENTRIES, "id-")).toEqual({
      kind: "ambiguous",
      candidates: [PLATFORM_WEB, PLATFORM_DB, OPS_CACHE],
    });
  });

  test("名称包含匹配，唯一时才连接", () => {
    expect(resolveTerminal(ENTRIES, "prod")).toEqual({ kind: "one", entry: PLATFORM_DB });
    expect(resolveTerminal(ENTRIES, "-")).toEqual({
      kind: "ambiguous",
      candidates: [PLATFORM_WEB, PLATFORM_DB],
    });
  });

  test("找不到", () => {
    expect(resolveTerminal(ENTRIES, "")).toEqual({ kind: "none" });
    expect(resolveTerminal(ENTRIES, "nope")).toEqual({ kind: "none" });
  });
});

/** 搭一个带假 fetch 的上下文：两个团队，分别有 web / db 和 cache。 */
function harness(): { ctx: CliContext; output: { out: string; err: string }; calls: string[] } {
  const output = { out: "", err: "" };
  const io: Io = {
    out: (text) => {
      output.out += text;
    },
    err: (text) => {
      output.err += text;
    },
  };
  const calls: string[] = [];
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace(/^\/api/, "");
    calls.push(path);
    const body =
      path === "/teams"
        ? {
            teams: [
              { id: "t1", name: "平台组", myRole: "member", terminalCount: 2 },
              { id: "t2", name: "运维", myRole: "member", terminalCount: 1 },
            ],
          }
        : { terminals: path === "/teams/t1/terminals" ? [WEB, DB] : [CACHE] };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const ctx = new CliContext(
    io,
    resolvePaths({ TT_CONFIG_DIR: "/nonexistent" }),
    "https://tt.test",
    {
      fetch,
      streams: null,
    },
  );
  return { ctx, output, calls };
}

describe("list", () => {
  test("并行拉取所有团队的终端并列表显示", async () => {
    const { ctx, output, calls } = harness();
    const code = await listCommand.run([], ctx);
    expect(code).toBe(0);
    expect(calls.sort()).toEqual(["/teams", "/teams/t1/terminals", "/teams/t2/terminals"]);
    expect(output.out).toBe(`${renderList(ENTRIES)}\n`);
    // 每行都带短 ID，ambiguous 时可以直接用 list 里的 ID 重试
    expect(output.out).toContain("id-cache");
    expect(ctx.terminals).toHaveLength(3);
  });

  test("关键字筛选", async () => {
    const { ctx, output } = harness();
    expect(await listCommand.run(["运维"], ctx)).toBe(0);
    expect(output.out).toContain("cache");
    expect(output.out).not.toContain("web-1");

    output.out = "";
    expect(await listCommand.run(["nginx", "deploy"], ctx)).toBe(0);
    expect(output.out).toContain("web-1");
  });

  test("多个关键字都要命中", async () => {
    const { ctx, output } = harness();
    expect(await listCommand.run(["nginx", "deploy"], ctx)).toBe(0);
    expect(output.out).toContain("web-1");
    expect(output.out).not.toContain("db-prod");

    output.out = "";
    expect(await listCommand.run(["运维", "redis"], ctx)).toBe(0);
    expect(output.out).toContain("cache");
  });

  test("--json 输出带团队名的原始数据", async () => {
    const { ctx, output } = harness();
    expect(await listCommand.run(["--json", "db"], ctx)).toBe(0);
    const items = JSON.parse(output.out);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "id-db",
      name: "db-prod",
      teamId: "t1",
      teamName: "平台组",
    });
  });

  test("没有匹配时给出提示", async () => {
    const { ctx, output } = harness();
    expect(await listCommand.run(["nope"], ctx)).toBe(0);
    expect(output.out).toBe("没有匹配「nope」的终端\n");
  });
});

describe("fetchAllTerminals", () => {
  test("刷新补全用的缓存", async () => {
    const { ctx } = harness();
    expect(ctx.terminals).toBeNull();
    const entries = await fetchAllTerminals(ctx);
    expect(ctx.terminals).toBe(entries);
    expect(entries.map((item) => item.teamName)).toEqual(["平台组", "平台组", "运维"]);
  });
});

describe("completeLine", () => {
  test("第一个词补命令名，唯一时带空格", () => {
    const { ctx } = harness();
    expect(completeLine(ctx, "", "lo")).toEqual(["login", "logout"]);
    expect(completeLine(ctx, "", "logo")).toEqual(["logout "]);
    expect(completeLine(ctx, "", "zzz")).toEqual([]);
    expect(completeLine(ctx, "  ", "")).toContain("connect");
  });

  test("connect 的第二个词补终端名，其他位置不补", async () => {
    const { ctx } = harness();
    await fetchAllTerminals(ctx);
    expect(completeLine(ctx, "connect ", "")).toEqual(["web-1", "db-prod", "cache"]);
    expect(completeLine(ctx, "connect ", "c")).toEqual(["cache"]);
    expect(completeLine(ctx, "connect web-1 ", "")).toEqual([]);
    expect(completeLine(ctx, "list ", "")).toEqual([]);
  });

  test("list 的参数和 help 的参数", () => {
    const { ctx } = harness();
    expect(completeLine(ctx, "list ", "-")).toEqual(["--json"]);
    expect(completeLine(ctx, "help ", "con")).toEqual(["connect"]);
    expect(completeLine(ctx, "nope ", "")).toEqual([]);
  });
});
