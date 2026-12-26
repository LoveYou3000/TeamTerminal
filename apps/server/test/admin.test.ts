import { describe, expect, test } from "bun:test";
import { tags, terminals } from "../src/db/schema";
import { type Auth, useTestServer } from "./helpers";

interface Stats {
  users: number;
  teams: number;
  terminals: number;
  activeAccess: number;
}

interface ErrorBody {
  error: { code: string; message: string };
}

interface AdminTeam {
  id: string;
  name: string;
  admins: { username: string }[];
  memberCount: number;
  terminalCount: number;
}

const getServer = useTestServer();

const terminalInput = (name: string, tagNames: string[] = []) => ({
  name,
  address: "10.0.0.1",
  port: 22,
  username: "root",
  authKind: "password",
  secret: "pw",
  tagNames,
});

describe("平台管理", () => {
  test("未登录返回 401，普通用户返回 403", async () => {
    const server = getServer();
    expect((await server.get("/api/admin/stats")).status).toBe(401);

    const alice = await server.createUser("alice", "alice-pw-1");
    const refused = await server.get<ErrorBody>("/api/admin/stats", alice);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toContain("平台管理员");
  });

  test("统计数字正确，未结束的连接单独计数", async () => {
    const server = getServer();
    const admin: Auth = { token: await server.loginClient("admin", "admin-password") };
    const alice = await server.createUser("alice", "alice-pw-1");

    const teamId = (
      await server.post<{ team: { id: string } }>("/api/teams", { name: "运维组" }, alice)
    ).body.team.id;
    const terminalId = (
      await server.post<{ terminal: { id: string } }>(
        `/api/teams/${teamId}/terminals`,
        terminalInput("主机"),
        alice,
      )
    ).body.terminal.id;

    const before = await server.get<Stats>("/api/admin/stats", admin);
    expect(before.body).toEqual({ users: 2, teams: 1, terminals: 1, activeAccess: 0 });

    const access = await server.post<{ credential: { accessId: string } }>(
      `/api/terminals/${terminalId}/credential`,
      undefined,
      alice,
    );
    const during = await server.get<Stats>("/api/admin/stats", admin);
    expect(during.body.activeAccess).toBe(1);

    await server.post(
      `/api/terminal-access/${access.body.credential.accessId}/end`,
      undefined,
      alice,
    );
    const after = await server.get<Stats>("/api/admin/stats", admin);
    expect(after.body.activeAccess).toBe(0);
  });

  test("用户管理：重名被拒；不能禁用自己，也不能取消自己的平台管理员权限", async () => {
    const server = getServer();
    const admin: Auth = { token: await server.loginClient("admin", "admin-password") };
    const me = await server.get<{ user: { id: string } }>("/api/auth/me", admin);
    const myId = me.body.user.id;

    const duplicate = await server.post<ErrorBody>(
      "/api/admin/users",
      { username: "alice", password: "another-pw-1" },
      admin,
    );
    expect(duplicate.status).toBe(409);

    const selfDisable = await server.patch<ErrorBody>(
      `/api/admin/users/${myId}`,
      { disabled: true },
      admin,
    );
    expect(selfDisable.status).toBe(400);
    expect(selfDisable.body.error.code).toBe("SELF_ACTION");

    expect(
      (await server.patch(`/api/admin/users/${myId}`, { isPlatformAdmin: false }, admin)).status,
    ).toBe(400);

    const renamed = await server.patch<{ user: { displayName: string } }>(
      `/api/admin/users/${myId}`,
      { displayName: "主管" },
      admin,
    );
    expect(renamed.body.user.displayName).toBe("主管");
  });

  test("重置密码后，该用户已有的登录全部失效", async () => {
    const server = getServer();
    const admin: Auth = { token: await server.loginClient("admin", "admin-password") };
    const alice = await server.createUser("alice", "alice-pw-1");
    const secondSession: Auth = { token: await server.loginClient("alice", "alice-pw-1") };

    expect(
      (
        await server.post(
          `/api/admin/users/${alice.userId}/reset-password`,
          { password: "reset-pw-123" },
          admin,
        )
      ).status,
    ).toBe(204);

    expect((await server.get("/api/auth/me", alice)).status).toBe(401);
    expect((await server.get("/api/auth/me", secondSession)).status).toBe(401);
    expect(
      (await server.post("/api/auth/login", { username: "alice", password: "alice-pw-1" })).status,
    ).toBe(401);
    expect(
      (await server.post("/api/auth/login", { username: "alice", password: "reset-pw-123" }))
        .status,
    ).toBe(200);
  });

  test("团队列表带管理员和数量；平台管理员可以代建、删除团队", async () => {
    const server = getServer();
    const admin: Auth = { token: await server.loginClient("admin", "admin-password") };
    const alice: Auth = { token: await server.loginClient("alice", "reset-pw-123") };

    const created = await server.post<{ team: { id: string } }>(
      "/api/admin/teams",
      { name: "新建的团队", ownerUsername: "alice" },
      admin,
    );
    expect(created.status).toBe(201);
    const newTeamId = created.body.team.id;
    const newTerminalId = (
      await server.post<{ terminal: { id: string } }>(
        `/api/teams/${newTeamId}/terminals`,
        terminalInput("主机", ["核心"]),
        alice,
      )
    ).body.terminal.id;

    const unknownOwner = await server.post<ErrorBody>(
      "/api/admin/teams",
      { name: "没管理员的团队", ownerUsername: "ghost" },
      admin,
    );
    expect(unknownOwner.status).toBe(404);

    const listed = await server.get<{ teams: AdminTeam[] }>("/api/admin/teams", admin);
    expect(listed.body.teams.find((team) => team.id === newTeamId)).toMatchObject({
      name: "新建的团队",
      admins: [{ id: expect.any(String), username: "alice", displayName: "" }],
      memberCount: 1,
      terminalCount: 1,
    });

    expect((await server.delete(`/api/admin/teams/${newTeamId}`, admin)).status).toBe(204);
    expect((await server.get(`/api/teams/${newTeamId}`, alice)).status).toBe(404);
    // 连带删除的不仅是团队，还有它的终端和标签
    expect(
      server.deps.db
        .select()
        .from(terminals)
        .all()
        .some((row) => row.id === newTerminalId),
    ).toBe(false);
    expect(
      server.deps.db
        .select()
        .from(tags)
        .all()
        .map((tag) => tag.name),
    ).not.toContain("核心");
  });

  test("操作记录可以按动作筛选；连接记录可以只看未结束的", async () => {
    const server = getServer();
    const admin: Auth = { token: await server.loginClient("admin", "admin-password") };

    const logins = await server.get<{ items: { action: string }[]; total: number }>(
      "/api/admin/audit-logs?action=user.login&pageSize=5",
      admin,
    );
    expect(logins.body.total).toBeGreaterThan(0);
    expect([...new Set(logins.body.items.map((item) => item.action))]).toEqual(["user.login"]);
    expect(logins.body.items.length).toBeLessThanOrEqual(5);

    const none = await server.get("/api/admin/audit-logs?action=terminal.delete", admin);
    expect(none.body).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });

    // 前面的用例留下一条已结束的连接；这里再制造一条未结束的
    const alice: Auth = { token: await server.loginClient("alice", "reset-pw-123") };
    const teamId = (
      await server.post<{ team: { id: string } }>("/api/teams", { name: "审计组" }, alice)
    ).body.team.id;
    const terminalId = (
      await server.post<{ terminal: { id: string } }>(
        `/api/teams/${teamId}/terminals`,
        terminalInput("审计主机"),
        alice,
      )
    ).body.terminal.id;
    expect(
      (await server.post(`/api/terminals/${terminalId}/credential`, undefined, alice)).status,
    ).toBe(200);

    const open = await server.get<{ items: { username: string }[]; total: number }>(
      "/api/admin/terminal-access?open=true",
      admin,
    );
    expect(open.body.total).toBe(1);
    expect(open.body.items[0]?.username).toBe("alice");

    const closed = await server.get<{ items: unknown[]; total: number }>(
      "/api/admin/terminal-access?open=false",
      admin,
    );
    expect(closed.body.total).toBe(1);

    const all = await server.get<{ items: unknown[]; total: number }>(
      "/api/admin/terminal-access",
      admin,
    );
    expect(all.body.total).toBe(2);
  });
});
