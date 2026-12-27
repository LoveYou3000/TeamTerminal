import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { terminals } from "../src/db/schema";
import { ADMIN_PASSWORD, type Auth, type TestServer, useTestServer } from "./helpers";

const DAY_MS = 86_400_000;
const SECRET = "s3cret-pw";

interface TerminalView {
  id: string;
  name: string;
  rotationPeriodDays: number | null;
  credentialRotatedAt: string;
  credentialExpiresAt: string | null;
}

interface RotationView {
  terminalId: string | null;
  terminalName: string;
  username: string;
  authKind: string;
  kind: string;
  rotatedAt: string;
  periodDays: number | null;
  expiresAt: string | null;
}

interface ErrorBody {
  error: { code: string; message: string };
}

const getServer = useTestServer();

const input = (overrides: Record<string, unknown> = {}) => ({
  name: "订单库",
  address: "10.0.0.11",
  port: 22,
  username: "deploy",
  authKind: "password",
  secret: SECRET,
  tagNames: [],
  notes: "",
  ...overrides,
});

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("期望有值，实际为空");
  }
  return value;
}

/** 模拟时间流逝：把凭据的设置时间改成 n 天前，到期时间相应前移。 */
function ageCredential(
  server: TestServer,
  terminalId: string,
  rotatedDaysAgo: number,
  periodDays: number,
): void {
  const rotatedAt = new Date(Date.now() - rotatedDaysAgo * DAY_MS).toISOString();
  server.deps.db
    .update(terminals)
    .set({
      credentialRotatedAt: rotatedAt,
      credentialExpiresAt: new Date(Date.parse(rotatedAt) + periodDays * DAY_MS).toISOString(),
    })
    .where(eq(terminals.id, terminalId))
    .run();
}

describe("凭据轮换", () => {
  let teamId: string;
  let alice: Auth;
  let bob: Auth;
  let carol: Auth;

  async function createTerminal(server: TestServer, overrides: Record<string, unknown> = {}) {
    const { status, body } = await server.post<{ terminal: TerminalView }>(
      `/api/teams/${teamId}/terminals`,
      input(overrides),
      alice,
    );
    if (status !== 201) {
      throw new Error(`新建终端失败：${status} ${JSON.stringify(body)}`);
    }
    return body.terminal;
  }

  async function patch(server: TestServer, auth: Auth, terminalId: string, body: unknown) {
    return server.patch<{ terminal: TerminalView } | ErrorBody>(
      `/api/terminals/${terminalId}`,
      body,
      auth,
    );
  }

  /** 以 alice 的视角取某条终端的轮换记录，新的在前。 */
  async function listRotations(server: TestServer, terminalId: string): Promise<RotationView[]> {
    const { status, body } = await server.get<{ rotations: RotationView[] }>(
      `/api/terminals/${terminalId}/rotations`,
      alice,
    );
    if (status !== 200) {
      throw new Error(`取轮换记录失败：${status}`);
    }
    return body.rotations;
  }

  test("准备：alice 创建团队并拉入 bob；carol 不是成员", async () => {
    const server = getServer();
    const createdAlice = await server.createUser("alice", "alice-pw-1");
    const createdBob = await server.createUser("bob", "bob-pw-123");
    const createdCarol = await server.createUser("carol", "carol-pw-12");
    alice = { token: createdAlice.token };
    bob = { token: createdBob.token };
    carol = { token: createdCarol.token };

    const created = await server.post<{ team: { id: string } }>(
      "/api/teams",
      { name: "运维组" },
      alice,
    );
    teamId = created.body.team.id;
    expect(
      (await server.post(`/api/teams/${teamId}/members`, { username: "bob" }, alice)).status,
    ).toBe(201);
  });

  test("不设有效期时不跟踪，新建时记一条「创建」", async () => {
    const server = getServer();
    const terminal = await createTerminal(server);
    expect(terminal.rotationPeriodDays).toBeNull();
    expect(terminal.credentialExpiresAt).toBeNull();
    expect(terminal.credentialRotatedAt).toBeTruthy();

    const rotations = await listRotations(server, terminal.id);
    expect(rotations).toHaveLength(1);
    expect(rotations[0]).toMatchObject({
      kind: "create",
      username: "alice",
      authKind: "password",
      terminalName: "订单库",
      periodDays: null,
      expiresAt: null,
    });
  });

  test("新建时可以设置有效期，到期时间从设置的时间起算", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });
    expect(terminal.rotationPeriodDays).toBe(90);
    const span =
      Date.parse(must(terminal.credentialExpiresAt)) - Date.parse(terminal.credentialRotatedAt);
    expect(span).toBe(90 * DAY_MS);

    const [latest] = await listRotations(server, terminal.id);
    expect(latest).toMatchObject({
      kind: "create",
      periodDays: 90,
      expiresAt: terminal.credentialExpiresAt,
    });
  });

  test("更换密码记一条轮换，有效期从现在重新计时", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });
    // 凭据是 100 天前设置的，90 天有效期已经过了
    ageCredential(server, terminal.id, 100, 90);

    const rotated = await patch(server, alice, terminal.id, input({ secret: "rotated-pw-1" }));
    expect(rotated.status).toBe(200);
    const after = must((rotated.body as { terminal: TerminalView }).terminal);
    // 轮换时间就是现在，到期时间顺延 90 天
    expect(Math.abs(Date.now() - Date.parse(after.credentialRotatedAt))).toBeLessThan(60_000);
    expect(
      Date.parse(must(after.credentialExpiresAt)) - Date.parse(after.credentialRotatedAt),
    ).toBe(90 * DAY_MS);

    const rotations = await listRotations(server, terminal.id);
    expect(rotations.map((item) => item.kind)).toEqual(["rotate", "create"]);
    expect(rotations[0]).toMatchObject({
      username: "alice",
      authKind: "password",
      periodDays: 90,
      expiresAt: after.credentialExpiresAt,
    });
  });

  test("切换为私钥也算一次轮换，记录新的认证方式", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 30 });
    const rotated = await patch(
      server,
      alice,
      terminal.id,
      input({ authKind: "private_key", secret: "-----BEGIN OPENSSH PRIVATE KEY-----" }),
    );
    expect(rotated.status).toBe(200);
    const rotations = await listRotations(server, terminal.id);
    expect(rotations[0]).toMatchObject({ kind: "rotate", authKind: "private_key", periodDays: 30 });
  });

  test("不换密码只改别的字段：不记轮换，轮换时间和到期时间都不变", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });

    const patched = await patch(
      server,
      alice,
      terminal.id,
      input({ name: "订单库-新", secret: undefined }),
    );
    expect(patched.status).toBe(200);
    expect((patched.body as { terminal: TerminalView }).terminal).toMatchObject({
      name: "订单库-新",
      credentialRotatedAt: terminal.credentialRotatedAt,
      credentialExpiresAt: terminal.credentialExpiresAt,
    });
    expect(await listRotations(server, terminal.id)).toHaveLength(1);
  });

  test("只改有效期：不记轮换，到期时间按上次轮换的时间重算", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });
    ageCredential(server, terminal.id, 10, 90);

    const patched = await patch(
      server,
      alice,
      terminal.id,
      input({ secret: undefined, rotationPeriodDays: 30 }),
    );
    const after = must((patched.body as { terminal: TerminalView }).terminal);
    expect(after.rotationPeriodDays).toBe(30);
    // 基准仍是 10 天前那次设置，所以 20 天后到期
    expect(
      Date.parse(must(after.credentialExpiresAt)) - Date.parse(after.credentialRotatedAt),
    ).toBe(30 * DAY_MS);
    expect(Date.now() - Date.parse(after.credentialRotatedAt)).toBeGreaterThan(9 * DAY_MS);
    expect(await listRotations(server, terminal.id)).toHaveLength(1);
  });

  test("不传有效期保持原值（旧版客户端），传 null 取消有效期", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });

    const kept = await patch(server, alice, terminal.id, input({ secret: undefined }));
    expect(must((kept.body as { terminal: TerminalView }).terminal).rotationPeriodDays).toBe(90);

    const cleared = await patch(
      server,
      alice,
      terminal.id,
      input({ secret: undefined, rotationPeriodDays: null }),
    );
    expect(must((cleared.body as { terminal: TerminalView }).terminal)).toMatchObject({
      rotationPeriodDays: null,
      credentialExpiresAt: null,
      credentialRotatedAt: terminal.credentialRotatedAt,
    });
  });

  test("有效期必须是 1-3650 的整数天", async () => {
    const server = getServer();
    for (const invalid of [0, 3651, 1.5]) {
      const res = await server.post<ErrorBody>(
        `/api/teams/${teamId}/terminals`,
        input({ rotationPeriodDays: invalid }),
        alice,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  test("只读成员不能改有效期，但可以看轮换记录；团队外的人看不到", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });

    const refused = await patch(
      server,
      bob,
      terminal.id,
      input({ secret: undefined, rotationPeriodDays: 30 }),
    );
    expect(refused.status).toBe(403);

    expect((await server.get(`/api/terminals/${terminal.id}/rotations`, bob)).status).toBe(200);
    expect((await server.get(`/api/terminals/${terminal.id}/rotations`, carol)).status).toBe(404);
    expect((await server.get(`/api/terminals/${terminal.id}/rotations`)).status).toBe(401);
  });

  test("轮换记录里不包含密码或私钥", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { rotationPeriodDays: 90 });
    await patch(server, alice, terminal.id, input({ secret: "rotated-pw-2" }));

    const text = JSON.stringify(
      (await server.get(`/api/terminals/${terminal.id}/rotations`, alice)).body,
    );
    for (const leak of [SECRET, "rotated-pw-2", "secretEnc"]) {
      expect(text).not.toContain(leak);
    }
  });

  test("删除终端后轮换记录保留，只解除对终端的引用", async () => {
    const server = getServer();
    const terminal = await createTerminal(server, { name: "待删除", rotationPeriodDays: 90 });
    await patch(server, alice, terminal.id, input({ name: "待删除", secret: "rotated-pw-2" }));
    expect((await server.delete(`/api/terminals/${terminal.id}`, alice)).status).toBe(204);

    const admin: Auth = { token: await server.loginClient("admin", ADMIN_PASSWORD) };
    const feed = await server.get<{ items: RotationView[] }>(
      "/api/admin/credential-rotations?pageSize=200",
      admin,
    );
    const kept = feed.body.items.filter((item) => item.terminalName === "待删除");
    expect(kept.map((item) => item.kind)).toEqual(["rotate", "create"]);
    expect(kept.every((item) => item.terminalId === null)).toBe(true);
  });
});
