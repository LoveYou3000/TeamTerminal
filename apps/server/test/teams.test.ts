import { describe, expect, test } from "bun:test";
import { type Auth, type TestServer, useTestServer } from "./helpers";

interface TeamView {
  id: string;
  name: string;
  myRole: string;
  memberCount: number;
  terminalCount: number;
}

interface MemberView {
  userId: string;
  username: string;
  displayName: string;
  isPlatformAdmin: boolean;
  role: string;
  joinedAt: string;
}

interface ErrorBody {
  error: { code: string; message: string };
}

const getServer = useTestServer();

const login = async (username: string, password: string): Promise<Auth> => ({
  token: await getServer().loginClient(username, password),
});

describe("团队", () => {
  test("任何用户都可以创建团队，并成为团队管理员", async () => {
    const server = getServer();
    const alice = await server.createUser("alice", "alice-pw-1");
    const { status, body } = await server.post<{ team: TeamView }>(
      "/api/teams",
      { name: "平台组" },
      alice,
    );
    expect(status).toBe(201);
    expect(body.team).toMatchObject({
      name: "平台组",
      myRole: "admin",
      memberCount: 1,
      terminalCount: 0,
    });

    const listed = await server.get<{ teams: TeamView[] }>("/api/teams", alice);
    expect(listed.body.teams.map((team) => team.name)).toEqual(["平台组"]);
  });

  test("团队名称不能重复", async () => {
    const server = getServer();
    const bob = await server.createUser("bob", "bob-pw-123");
    const { status, body } = await server.post<ErrorBody>("/api/teams", { name: "平台组" }, bob);
    expect(status).toBe(409);
    expect(body.error.code).toBe("TEAM_EXISTS");
  });

  test("非成员看不到团队；成员列表只有团队管理员能看", async () => {
    const server = getServer();
    const bob = await server.createUser("bob", "bob-pw-123");
    const alice = await login("alice", "alice-pw-1");
    const teamId = await firstTeamId(server, alice);

    expect((await server.get(`/api/teams/${teamId}`, bob)).status).toBe(404);
    expect((await server.get(`/api/teams/${teamId}/members`, bob)).status).toBe(404);
    expect((await server.get(`/api/teams/${teamId}/members`, alice)).status).toBe(200);
  });

  test("添加成员：用户必须存在、不能重复；新成员立即能看到团队", async () => {
    const server = getServer();
    const bob = await server.createUser("bob", "bob-pw-123");
    const alice = await login("alice", "alice-pw-1");
    const teamId = await firstTeamId(server, alice);

    const unknown = await server.post<ErrorBody>(
      `/api/teams/${teamId}/members`,
      { username: "ghost" },
      alice,
    );
    expect(unknown.status).toBe(404);

    const added = await server.post<{ member: MemberView }>(
      `/api/teams/${teamId}/members`,
      { username: "bob" },
      alice,
    );
    expect(added.status).toBe(201);
    expect(added.body.member).toEqual({
      userId: bob.userId,
      username: "bob",
      displayName: "",
      isPlatformAdmin: false,
      role: "member",
      joinedAt: expect.any(String),
    });

    expect(
      (await server.post(`/api/teams/${teamId}/members`, { username: "bob" }, alice)).status,
    ).toBe(409);

    const bobView = await server.get<{ team: TeamView }>(`/api/teams/${teamId}`, bob);
    expect(bobView.body.team).toMatchObject({ myRole: "member", memberCount: 2 });
  });

  test("变更角色与移除成员；团队至少保留一名管理员", async () => {
    const server = getServer();
    const bob = await server.createUser("bob", "bob-pw-123");
    const alice = await login("alice", "alice-pw-1");
    const teamId = await firstTeamId(server, alice);

    // 普通成员不能改别人的角色
    const refused = await server.patch(
      `/api/teams/${teamId}/members/${bob.userId}`,
      { role: "admin" },
      bob,
    );
    expect(refused.status).toBe(403);

    const promoted = await server.patch<{ member: MemberView }>(
      `/api/teams/${teamId}/members/${bob.userId}`,
      { role: "admin" },
      alice,
    );
    expect(promoted.body.member.role).toBe("admin");

    const aliceId = (await server.get<{ user: { id: string } }>("/api/auth/me", alice)).body.user
      .id;
    // 此时有两位管理员，移除其中一位是允许的
    expect((await server.delete(`/api/teams/${teamId}/members/${aliceId}`, bob)).status).toBe(204);

    const onlyAdmin = await server.patch<ErrorBody>(
      `/api/teams/${teamId}/members/${bob.userId}`,
      { role: "member" },
      bob,
    );
    expect(onlyAdmin.status).toBe(400);
    expect(onlyAdmin.body.error.code).toBe("LAST_ADMIN");
  });

  test("同一个用户可以加入多个团队，并全部列出", async () => {
    const server = getServer();
    const bob = await server.createUser("bob", "bob-pw-123");
    expect((await server.post("/api/teams", { name: "第二个团队" }, bob)).status).toBe(201);

    const listed = await server.get<{ teams: TeamView[] }>("/api/teams", bob);
    expect(listed.body.teams.map((team) => team.name)).toEqual(["第二个团队", "平台组"]);
  });
});

async function firstTeamId(server: TestServer, auth: Auth): Promise<string> {
  const listed = await server.get<{ teams: TeamView[] }>("/api/teams", auth);
  const id = listed.body.teams[0]?.id;
  if (!id) {
    throw new Error("没有找到团队");
  }
  return id;
}
