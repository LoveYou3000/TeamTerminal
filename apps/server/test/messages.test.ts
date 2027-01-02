import { describe, expect, test } from "bun:test";
import { messageRecipients, messages } from "../src/db/schema";
import { createMessage } from "../src/services/messages";
import { ADMIN_PASSWORD, type Auth, type TestServer, useTestServer } from "./helpers";

interface MessageView {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  sender: { id: string; username: string; displayName: string } | null;
  createdAt: string;
  readAt: string | null;
}

interface AdminMessageView extends Omit<MessageView, "readAt"> {
  recipientCount: number;
  readCount: number;
}

interface RecipientView {
  userId: string;
  username: string;
  readAt: string | null;
}

interface PagedView<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

interface AuditItem {
  action: string;
  targetId: string | null;
  detail: string | null;
}

interface ErrorBody {
  error: { code: string; message: string };
}

const getServer = useTestServer();

const input = (overrides: Record<string, unknown> = {}) => ({
  title: "维护通知",
  body: "本周六 02:00-04:00 升级\n请提前保存工作",
  ...overrides,
});

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("期望有值，实际为空");
  }
  return value;
}

describe("站内信", () => {
  let admin: Auth;
  let adminId: string;
  let alice: Auth;
  let bob: Auth;
  let carol: Auth;
  let aliceId: string;
  let bobId: string;
  let carolId: string;
  /** alice 是管理员，bob 是成员；carol 不在团队里。 */
  let teamId: string;

  async function unread(server: TestServer, auth: Auth): Promise<number> {
    const { status, body } = await server.get<{ unread: number }>(
      "/api/messages/unread-count",
      auth,
    );
    if (status !== 200) {
      throw new Error(`取未读数失败：${status}`);
    }
    return body.unread;
  }

  async function inbox(server: TestServer, auth: Auth, query = ""): Promise<MessageView[]> {
    const { status, body } = await server.get<PagedView<MessageView>>(
      `/api/messages${query}`,
      auth,
    );
    if (status !== 200) {
      throw new Error(`取收件箱失败：${status}`);
    }
    return body.items;
  }

  async function send(server: TestServer, body: unknown, auth: Auth = admin) {
    return server.post<{ message: AdminMessageView } | ErrorBody>(
      "/api/admin/messages",
      body,
      auth,
    );
  }

  test("准备：alice 创建团队并拉入 bob；carol 不是成员", async () => {
    const server = getServer();
    admin = { token: await server.loginClient("admin", ADMIN_PASSWORD) };
    const me = await server.get<{ user: { id: string } }>("/api/auth/me", admin);
    adminId = must(me.body.user).id;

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
      { name: "运维组" },
      alice,
    );
    teamId = created.body.team.id;
    expect(
      (await server.post(`/api/teams/${teamId}/members`, { username: "bob" }, alice)).status,
    ).toBe(201);
  });

  test("未登录不能访问收件箱", async () => {
    const server = getServer();
    expect((await server.get("/api/messages")).status).toBe(401);
    expect((await server.get("/api/messages/unread-count")).status).toBe(401);
    expect((await server.post("/api/messages/x/read")).status).toBe(401);
  });

  test("非平台管理员不能发站内信", async () => {
    const server = getServer();
    const refused = await send(server, input({ userIds: [aliceId] }), alice);
    expect(refused.status).toBe(403);
    expect(await unread(server, alice)).toBe(0);
    expect((await server.get("/api/admin/messages", bob)).status).toBe(403);
  });

  test("校验：空标题、没有收件人、不存在的用户或团队", async () => {
    const server = getServer();
    const cases: { body: Record<string, unknown>; code: string; message?: string }[] = [
      { body: input({ title: "   ", userIds: [bobId] }), code: "VALIDATION_ERROR" },
      { body: input({ body: "", userIds: [bobId] }), code: "VALIDATION_ERROR" },
      { body: input(), code: "VALIDATION_ERROR", message: "收件人" },
      { body: input({ teamIds: ["no-such-team"] }), code: "INVALID_RECIPIENT" },
      { body: input({ userIds: [bobId, "no-such-user"] }), code: "INVALID_RECIPIENT" },
    ];
    for (const { body, code, message } of cases) {
      const res = await send(server, body);
      expect(res.status).toBe(400);
      expect((res.body as ErrorBody).error.code).toBe(code);
      if (message) {
        expect((res.body as ErrorBody).error.message).toContain(message);
      }
    }
    expect(await unread(server, bob)).toBe(0);
  });

  test("发给指定用户：只有被选中的人收到，发送人是管理员", async () => {
    const server = getServer();
    const res = await send(server, input({ userIds: [bobId, bobId] }));
    expect(res.status).toBe(201);
    const message = must((res.body as { message: AdminMessageView }).message);
    expect(message).toMatchObject({
      kind: "admin",
      title: "维护通知",
      link: null,
      recipientCount: 1,
      readCount: 0,
      sender: { id: adminId, username: "admin" },
    });
    // 重复的 id 只算一个收件人
    expect(message.recipientCount).toBe(1);

    expect(await unread(server, bob)).toBe(1);
    expect(await unread(server, alice)).toBe(0);
    expect(await unread(server, carol)).toBe(0);

    const [item] = await inbox(server, bob);
    expect(item).toMatchObject({
      id: message.id,
      kind: "admin",
      body: "本周六 02:00-04:00 升级\n请提前保存工作",
      readAt: null,
      sender: { id: adminId, username: "admin" },
    });
  });

  test("发给团队：全体成员收到，团队外的人收不到", async () => {
    const server = getServer();
    const res = await send(server, input({ title: "给运维组", teamIds: [teamId] }));
    expect(res.status).toBe(201);
    expect(must((res.body as { message: AdminMessageView }).message).recipientCount).toBe(2);
    expect(await unread(server, alice)).toBe(1);
    expect(await unread(server, bob)).toBe(2);
    expect(await unread(server, carol)).toBe(0);
  });

  test("发给全体用户：每个人都有，包括发送的管理员自己", async () => {
    const server = getServer();
    const before = await unread(server, carol);
    const res = await send(server, input({ title: "全员通知", allUsers: true }));
    expect(res.status).toBe(201);
    // admin + alice + bob + carol
    expect(must((res.body as { message: AdminMessageView }).message).recipientCount).toBe(4);
    expect(await unread(server, carol)).toBe(before + 1);
    expect(await unread(server, admin)).toBe(1);
  });

  test("混合收件人取并集，同一用户只收到一份", async () => {
    const server = getServer();
    const res = await send(
      server,
      input({ title: "并集", teamIds: [teamId], userIds: [bobId, carolId] }),
    );
    expect(res.status).toBe(201);
    expect(must((res.body as { message: AdminMessageView }).message).recipientCount).toBe(3);
    // bob 之前收到 3 条，这次既是团队成员又在 userIds 里，只加 1
    expect(await unread(server, bob)).toBe(4);
    expect(await unread(server, carol)).toBe(2);
  });

  test("收件箱新的在前，filter=unread 只看未读", async () => {
    const server = getServer();
    const first = must((await send(server, input({ title: "第一条", userIds: [carolId] }))).body);
    const second = must((await send(server, input({ title: "第二条", userIds: [carolId] }))).body);
    const firstId = (first as { message: AdminMessageView }).message.id;
    const secondId = (second as { message: AdminMessageView }).message.id;

    expect((await server.post(`/api/messages/${firstId}/read`, undefined, carol)).status).toBe(204);

    const all = await server.get<PagedView<MessageView>>("/api/messages", carol);
    expect(all.body.total).toBe(4);
    expect(all.body.items.map((item) => item.id).slice(0, 2)).toEqual([secondId, firstId]);
    expect(all.body.items[0]?.readAt).toBeNull();
    expect(all.body.items[1]?.readAt).not.toBeNull();

    const unreadList = await server.get<PagedView<MessageView>>(
      "/api/messages?filter=unread",
      carol,
    );
    expect(unreadList.body.total).toBe(3);
    expect(unreadList.body.items[0]?.id).toBe(secondId);
    expect(unreadList.body.items.some((item) => item.id === firstId)).toBe(false);
    expect(unreadList.body.items.every((item) => item.readAt === null)).toBe(true);

    const paged = await server.get<PagedView<MessageView>>(
      "/api/messages?page=2&pageSize=2",
      carol,
    );
    expect(paged.body.total).toBe(4);
    expect(paged.body.items).toHaveLength(2);
    expect(paged.body.page).toBe(2);
  });

  test("只有收件人能标为已读或删除；标为已读后未读数下降", async () => {
    const server = getServer();
    const sent = must((await send(server, input({ title: "只给 bob", userIds: [bobId] }))).body);
    const id = (sent as { message: AdminMessageView }).message.id;
    const before = await unread(server, bob);

    expect((await server.post(`/api/messages/${id}/read`, undefined, carol)).status).toBe(404);
    expect((await server.delete(`/api/messages/${id}`, alice)).status).toBe(404);
    expect((await server.delete("/api/messages/no-such-id", bob)).status).toBe(404);

    expect((await server.post(`/api/messages/${id}/read`, undefined, bob)).status).toBe(204);
    expect(await unread(server, bob)).toBe(before - 1);
    // 再标一次没有影响
    expect((await server.post(`/api/messages/${id}/read`, undefined, bob)).status).toBe(204);
    expect(await unread(server, bob)).toBe(before - 1);
    const readAt = (await inbox(server, bob)).find((item) => item.id === id)?.readAt;
    expect(readAt).not.toBeNull();
    expect(Math.abs(Date.now() - Date.parse(must(readAt)))).toBeLessThan(60_000);
  });

  test("全部已读：只影响自己的收件箱", async () => {
    const server = getServer();
    expect(await unread(server, carol)).toBeGreaterThan(0);
    expect((await server.post("/api/messages/read-all", undefined, carol)).status).toBe(204);
    expect(await unread(server, carol)).toBe(0);
    const unreadList = await server.get<PagedView<MessageView>>(
      "/api/messages?filter=unread",
      carol,
    );
    expect(unreadList.body.total).toBe(0);
    expect(unreadList.body.items).toHaveLength(0);
    // 消息还在，只是都读过了
    expect((await inbox(server, carol)).every((item) => item.readAt !== null)).toBe(true);
    // 别人的未读不受影响
    expect(await unread(server, bob)).toBeGreaterThan(0);
  });

  test("删除只影响自己的收件箱，其他收件人仍然看得到", async () => {
    const server = getServer();
    const sent = must(
      (await send(server, input({ title: "给 bob 和 carol", userIds: [bobId, carolId] }))).body,
    );
    const id = (sent as { message: AdminMessageView }).message.id;
    const bobBefore = await unread(server, bob);

    expect((await server.delete(`/api/messages/${id}`, bob)).status).toBe(204);
    expect(await unread(server, bob)).toBe(bobBefore - 1);
    expect((await inbox(server, bob)).some((item) => item.id === id)).toBe(false);
    // 再删一次：已经不在收件箱里了
    expect((await server.delete(`/api/messages/${id}`, bob)).status).toBe(404);
    expect((await inbox(server, carol)).some((item) => item.id === id)).toBe(true);

    const list = await server.get<PagedView<AdminMessageView>>(
      "/api/admin/messages?pageSize=200",
      admin,
    );
    const row = list.body.items.find((item) => item.id === id);
    expect(row).toMatchObject({ recipientCount: 1, readCount: 0 });
  });

  test("已发列表新的在前，带收件人数和已读数；收件人详情带阅读时间", async () => {
    const server = getServer();
    const sent = must(
      (await send(server, input({ title: "给 alice 和 bob", userIds: [aliceId, bobId] }))).body,
    );
    const id = (sent as { message: AdminMessageView }).message.id;
    expect((await server.post(`/api/messages/${id}/read`, undefined, alice)).status).toBe(204);

    const list = await server.get<PagedView<AdminMessageView>>("/api/admin/messages", admin);
    expect(list.status).toBe(200);
    expect(list.body.items[0]?.id).toBe(id);
    expect(list.body.items[0]).toMatchObject({
      kind: "admin",
      title: "给 alice 和 bob",
      recipientCount: 2,
      readCount: 1,
      sender: { username: "admin" },
    });
    expect(list.body.total).toBeGreaterThan(1);

    const recipients = await server.get<PagedView<RecipientView>>(
      `/api/admin/messages/${id}/recipients`,
      admin,
    );
    expect(recipients.status).toBe(200);
    expect(recipients.body.total).toBe(2);
    expect(recipients.body.items.map((item) => item.username)).toEqual(["alice", "bob"]);
    expect(recipients.body.items[0]?.readAt).not.toBeNull();
    expect(recipients.body.items[1]?.readAt).toBeNull();

    const missing = await server.get(`/api/admin/messages/no-such-id/recipients`, admin);
    expect(missing.status).toBe(404);
  });

  test("发送站内信会记审计，审计里不带正文", async () => {
    const server = getServer();
    const sent = must(
      (await send(server, input({ title: "审计这条", body: "机密正文", userIds: [carolId] }))).body,
    );
    const id = (sent as { message: AdminMessageView }).message.id;

    const logs = await server.get<PagedView<AuditItem>>(
      "/api/admin/audit-logs?action=admin.message_send&pageSize=200",
      admin,
    );
    const entry = logs.body.items.find((item) => item.targetId === id);
    expect(entry).toBeDefined();
    const detail = JSON.parse(must(entry?.detail)) as Record<string, unknown>;
    expect(detail).toMatchObject({ title: "审计这条", recipientCount: 1, userCount: 1 });
    expect(JSON.stringify(detail)).not.toContain("机密正文");
  });

  test("server 侧可以直接发系统通知：没有发送人，可以带跳转路径", async () => {
    const server = getServer();
    const before = await unread(server, alice);
    const row = createMessage(server.deps.db, {
      kind: "system",
      senderId: null,
      title: "凭据即将到期",
      body: "「订单库」的凭据将在 10 天后到期",
      link: "/terminal/t-1",
      recipientIds: [aliceId],
    });
    expect(await unread(server, alice)).toBe(before + 1);

    const [item] = await inbox(server, alice);
    expect(item).toMatchObject({
      id: row.id,
      kind: "system",
      sender: null,
      link: "/terminal/t-1",
      title: "凭据即将到期",
    });

    // 后台也能看到这条系统消息
    const list = await server.get<PagedView<AdminMessageView>>("/api/admin/messages", admin);
    expect(list.body.items[0]).toMatchObject({ id: row.id, kind: "system", sender: null });

    expect(() =>
      createMessage(server.deps.db, {
        kind: "system",
        senderId: null,
        title: "没有收件人",
        body: "...",
        recipientIds: [],
      }),
    ).toThrow(expect.objectContaining({ status: 400, code: "NO_RECIPIENTS" }));
  });

  test("同一毫秒发出的两条，后发的排在前面", async () => {
    const server = getServer();
    const dave = await server.createUser("dave", "dave-pw-123");
    // 直接写库，绕开 createMessage 自己取时间：两条的 createdAt 要一模一样。
    // 先发的 id 字典序反而更大，拿随机 id 当第二排序键的话顺序会反过来。
    const at = new Date(0).toISOString();
    const send = (id: string) => {
      server.deps.db
        .insert(messages)
        .values({
          id,
          kind: "system",
          senderId: null,
          title: id,
          body: "",
          link: null,
          createdAt: at,
        })
        .run();
      server.deps.db
        .insert(messageRecipients)
        .values({ messageId: id, userId: dave.userId, readAt: null })
        .run();
    };
    send("zzz-first");
    send("aaa-second");

    expect((await inbox(server, { token: dave.token })).map((item) => item.title)).toEqual([
      "aaa-second",
      "zzz-first",
    ]);
    const list = await server.get<PagedView<AdminMessageView>>(
      "/api/admin/messages?pageSize=200",
      admin,
    );
    expect(list.body.items.slice(-2).map((item) => item.title)).toEqual([
      "aaa-second",
      "zzz-first",
    ]);
  });
});
