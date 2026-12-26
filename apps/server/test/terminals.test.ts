import { describe, expect, test } from "bun:test";
import { tags, terminals } from "../src/db/schema";
import { ADMIN_PASSWORD, type Auth, type TestServer, useTestServer } from "./helpers";

interface TerminalView {
  id: string;
  name: string;
  address: string;
  port: number;
  username: string;
  authKind: string;
  notes: string;
  tags: { id: string; name: string }[];
  createdBy: { id: string; username: string; displayName: string };
  myPermission: string;
  canDelete: boolean;
}

interface CredentialBody {
  credential: {
    accessId: string;
    terminalId: string;
    secret: string;
    passphrase: string | null;
    authKind: string;
  };
}

interface Matrix {
  terminals: { id: string; name: string }[];
  members: { userId: string; username: string; role: string }[];
  grants: { userId: string; terminalId: string }[];
}

interface ErrorBody {
  error: { code: string; message: string };
}

const getServer = useTestServer();

const SECRET = "s3cret-pw";

const input = (overrides: Record<string, unknown> = {}) => ({
  name: "订单库",
  address: "10.0.0.11",
  port: 22,
  username: "deploy",
  authKind: "password",
  secret: SECRET,
  tagNames: ["生产", "数据库"],
  notes: "订单库主库",
  ...overrides,
});

describe("终端与权限", () => {
  let teamId: string;
  let alice: Auth;
  let bob: Auth;
  let carol: Auth;
  let aliceId: string;
  let bobId: string;
  let carolId: string;
  let db: string;
  let web: string;

  async function createTerminal(
    server: TestServer,
    auth: Auth,
    overrides: Record<string, unknown> = {},
  ) {
    const { status, body } = await server.post<{ terminal: TerminalView }>(
      `/api/teams/${teamId}/terminals`,
      input(overrides),
      auth,
    );
    if (status !== 201) {
      throw new Error(`新建终端失败：${status} ${JSON.stringify(body)}`);
    }
    return body.terminal;
  }

  async function viewAs(server: TestServer, auth: Auth, terminalId: string): Promise<TerminalView> {
    const { status, body } = await server.get<{ terminal: TerminalView }>(
      `/api/terminals/${terminalId}`,
      auth,
    );
    if (status !== 200) {
      throw new Error(`查看终端失败：${status}`);
    }
    return body.terminal;
  }

  test("准备：alice 创建团队，拉入 bob 和 carol", async () => {
    const server = getServer();
    const createdAlice = await server.createUser("alice", "alice-pw-1");
    const createdBob = await server.createUser("bob", "bob-pw-123");
    const createdCarol = await server.createUser("carol", "carol-pw-12");
    alice = { token: createdAlice.token };
    bob = { token: createdBob.token };
    carol = { token: createdCarol.token };
    aliceId = createdAlice.userId;
    bobId = createdBob.userId;
    carolId = createdCarol.userId;

    const created = await server.post<{ team: { id: string } }>(
      "/api/teams",
      { name: "平台组" },
      alice,
    );
    teamId = created.body.team.id;
    expect(
      (await server.post(`/api/teams/${teamId}/members`, { username: "bob" }, alice)).status,
    ).toBe(201);
    expect(
      (await server.post(`/api/teams/${teamId}/members`, { username: "carol" }, alice)).status,
    ).toBe(201);
  });

  test("新建终端必须填写密码或私钥", async () => {
    const server = getServer();
    const { status, body } = await server.post<ErrorBody>(
      `/api/teams/${teamId}/terminals`,
      input({ secret: undefined }),
      bob,
    );
    expect(status).toBe(400);
    expect(body.error.code).toBe("SECRET_REQUIRED");
  });

  test("任何成员都可以新建终端；新建者是创建者，对它读写且可删除", async () => {
    const terminal = await createTerminal(getServer(), bob);
    expect(terminal).toMatchObject({
      name: "订单库",
      address: "10.0.0.11",
      port: 22,
      username: "deploy",
      authKind: "password",
      myPermission: "rw",
      canDelete: true,
    });
    expect(terminal.createdBy).toEqual({ id: bobId, username: "bob", displayName: "" });
    expect(terminal.tags.map((tag) => tag.name)).toEqual(["生产", "数据库"]);
    expect(JSON.stringify(terminal)).not.toContain(SECRET);
    db = terminal.id;
  });

  test("团队内所有成员都能看到全部终端：管理员读写，普通成员默认只读", async () => {
    const server = getServer();
    const adminView = await viewAs(server, alice, db);
    expect(adminView).toMatchObject({ myPermission: "rw", canDelete: true });

    const memberView = await viewAs(server, carol, db);
    expect(memberView).toMatchObject({ myPermission: "ro", canDelete: false });

    const listed = await server.get<{ terminals: TerminalView[] }>(
      `/api/teams/${teamId}/terminals`,
      carol,
    );
    expect(listed.body.terminals.map((terminal) => terminal.id)).toEqual([db]);
    expect(JSON.stringify(listed.body)).not.toContain(SECRET);
    expect(JSON.stringify(listed.body)).not.toContain("secretEnc");
  });

  test("只读成员能取连接信息，但不能修改、不能删除", async () => {
    const server = getServer();
    const credential = await server.post<CredentialBody>(
      `/api/terminals/${db}/credential`,
      undefined,
      carol,
    );
    expect(credential.status).toBe(200);
    expect(credential.body.credential).toMatchObject({
      terminalId: db,
      secret: SECRET,
      passphrase: null,
      authKind: "password",
    });

    const patched = await server.patch<ErrorBody>(
      `/api/terminals/${db}`,
      input({ name: "被改了" }),
      carol,
    );
    expect(patched.status).toBe(403);
    expect(patched.body.error.message).toContain("只读权限");

    expect((await server.delete(`/api/terminals/${db}`, carol)).status).toBe(403);
    expect((await viewAs(server, bob, db)).name).toBe("订单库");
  });

  test("创建者可以修改连接信息；密码留空则保持不变", async () => {
    const server = getServer();
    const patched = await server.patch<{ terminal: TerminalView }>(
      `/api/terminals/${db}`,
      input({ name: "订单库-新", port: 2222, secret: undefined }),
      bob,
    );
    expect(patched.status).toBe(200);
    expect(patched.body.terminal).toMatchObject({ name: "订单库-新", port: 2222 });

    const credential = await server.post<CredentialBody>(
      `/api/terminals/${db}/credential`,
      undefined,
      bob,
    );
    expect(credential.body.credential.secret).toBe(SECRET);
  });

  test("切换认证方式时必须重新填写密码或私钥", async () => {
    const server = getServer();
    const { status, body } = await server.patch<ErrorBody>(
      `/api/terminals/${db}`,
      input({ authKind: "private_key", secret: undefined }),
      bob,
    );
    expect(status).toBe(400);
    expect(body.error.code).toBe("SECRET_REQUIRED");
  });

  test("私钥认证：加密保存，取用时原样返回", async () => {
    const server = getServer();
    const privateKey =
      "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----";
    const keyTerminal = await createTerminal(server, bob, {
      name: "跳板机",
      authKind: "private_key",
      secret: privateKey,
      passphrase: "key-passphrase",
    });

    const stored = server.deps.db
      .select()
      .from(terminals)
      .where(undefined)
      .all()
      .find((row) => row.id === keyTerminal.id);
    expect(stored?.secretEnc.startsWith("v1.")).toBe(true);
    expect(stored?.secretEnc).not.toContain("OPENSSH");
    expect(stored?.passphraseEnc).not.toContain("key-passphrase");

    const credential = await server.post<CredentialBody>(
      `/api/terminals/${keyTerminal.id}/credential`,
      undefined,
      carol,
    );
    expect(credential.body.credential.secret).toBe(privateKey);
    expect(credential.body.credential.passphrase).toBe("key-passphrase");
  });

  test("权限矩阵只有团队管理员能改；提升后成员可以修改", async () => {
    const server = getServer();
    const refused = await server.put(
      `/api/teams/${teamId}/permissions`,
      { grants: [{ userId: carolId, terminalId: db }] },
      bob,
    );
    expect(refused.status).toBe(403);

    const updated = await server.put<{ matrix: Matrix }>(
      `/api/teams/${teamId}/permissions`,
      { grants: [{ userId: carolId, terminalId: db }] },
      alice,
    );
    expect(updated.status).toBe(200);
    expect(updated.body.matrix.grants).toEqual([{ userId: carolId, terminalId: db }]);
    expect(updated.body.matrix.members.map((member) => member.username).sort()).toEqual([
      "alice",
      "bob",
      "carol",
    ]);

    const patched = await server.patch<{ terminal: TerminalView }>(
      `/api/terminals/${db}`,
      input({ name: "订单库-新2" }),
      carol,
    );
    expect(patched.status).toBe(200);
    expect(patched.body.terminal).toMatchObject({ myPermission: "rw", canDelete: false });
  });

  test("管理员和创建者的隐含读写不会进入授权记录", async () => {
    const server = getServer();
    const updated = await server.put<{ matrix: Matrix }>(
      `/api/teams/${teamId}/permissions`,
      {
        grants: [
          { userId: aliceId, terminalId: db },
          { userId: bobId, terminalId: db },
          { userId: carolId, terminalId: db },
        ],
      },
      alice,
    );
    expect(updated.body.matrix.grants).toEqual([{ userId: carolId, terminalId: db }]);

    const invalid = await server.put<ErrorBody>(
      `/api/teams/${teamId}/permissions`,
      { grants: [{ userId: aliceId, terminalId: "not-a-terminal" }] },
      alice,
    );
    expect(invalid.status).toBe(400);
  });

  test("之后加入的成员同样默认只读", async () => {
    const server = getServer();
    const dave = await server.createUser("dave", "dave-pw-123");
    expect(
      (await server.post(`/api/teams/${teamId}/members`, { username: "dave" }, alice)).status,
    ).toBe(201);
    expect(await viewAs(server, dave, db)).toMatchObject({ myPermission: "ro", canDelete: false });
  });

  test("删除：创建者和团队管理员可以，其他人不行；连接记录保留", async () => {
    const server = getServer();
    const temp = await createTerminal(server, bob, { name: "临时" });
    expect(
      (await server.post(`/api/terminals/${temp.id}/credential`, undefined, carol)).status,
    ).toBe(200);

    expect((await server.delete(`/api/terminals/${temp.id}`, carol)).status).toBe(403);
    expect((await server.delete(`/api/terminals/${temp.id}`, bob)).status).toBe(204);
    expect((await server.get(`/api/terminals/${temp.id}`, bob)).status).toBe(404);

    const admin = await server.loginClient("admin", ADMIN_PASSWORD);
    const history = await server.get<{
      items: { terminalName: string; terminalId: string | null }[];
    }>("/api/admin/terminal-access?pageSize=200", { token: admin });
    const kept = history.body.items.find((item) => item.terminalName === "临时");
    expect(kept).toMatchObject({ terminalName: "临时", terminalId: null });
  });

  test("标签：更新时整体替换；没人用的标签会被清理", async () => {
    const server = getServer();
    web = (await createTerminal(server, bob, { name: "网关", tagNames: ["生产", "网关"] })).id;

    const tagNames = () =>
      server.deps.db
        .select()
        .from(tags)
        .all()
        .map((tag) => tag.name)
        .sort();
    // 此时：订单库 = 生产 + 数据库，跳板机 = 生产 + 数据库，网关 = 生产 + 网关
    expect(tagNames()).toEqual(["数据库", "生产", "网关"]);

    const patched = await server.patch<{ terminal: TerminalView }>(
      `/api/terminals/${db}`,
      input({ tagNames: ["测试"] }),
      bob,
    );
    expect(patched.body.terminal.tags.map((tag) => tag.name)).toEqual(["测试"]);
    expect(tagNames()).toEqual(["数据库", "测试", "生产", "网关"]);

    // 跳板机还在用「生产」「数据库」，所以它们保留；网关的标签清空后「网关」被清理
    await server.patch(`/api/terminals/${web}`, input({ tagNames: [] }), bob);
    expect(tagNames()).toEqual(["数据库", "测试", "生产"]);
  });

  test("连接记录：取连接信息时创建，只能由本人结束", async () => {
    const server = getServer();
    const { body } = await server.post<CredentialBody>(
      `/api/terminals/${db}/credential`,
      undefined,
      carol,
    );
    const accessId = body.credential.accessId;

    expect((await server.post(`/api/terminal-access/${accessId}/end`, undefined, bob)).status).toBe(
      403,
    );
    expect(
      (await server.post(`/api/terminal-access/${accessId}/end`, undefined, carol)).status,
    ).toBe(204);
    expect(
      (await server.post(`/api/terminal-access/${accessId}/end`, undefined, carol)).status,
    ).toBe(204);
  });

  test("同一客户端重新取连接信息时，旧的未结束记录自动结束；别的客户端不受影响", async () => {
    const server = getServer();
    const admin = await server.loginClient("admin", ADMIN_PASSWORD);
    const take = (client: string, auth: Auth = carol) =>
      server
        .call<CredentialBody>(
          `/api/terminals/${db}/credential`,
          { method: "POST", headers: { "X-TT-Client": client } },
          auth,
        )
        .then((result) => result.body.credential.accessId);
    const endedAt = async (accessId: string) => {
      const { body } = await server.get<{ items: { id: string; endedAt: string | null }[] }>(
        "/api/admin/terminal-access?pageSize=200",
        { token: admin },
      );
      return body.items.find((item) => item.id === accessId)?.endedAt;
    };

    const first = await take("client-A");
    const second = await take("client-A");
    const otherClient = await take("client-B");
    const otherUser = await take("client-A", bob);

    // 同一客户端的旧记录被收掉；最新的那条、其他客户端的、其他用户的都保持未结束
    expect(await endedAt(first)).not.toBeNull();
    expect(await endedAt(second)).toBeNull();
    expect(await endedAt(otherClient)).toBeNull();
    expect(await endedAt(otherUser)).toBeNull();
  });
});
