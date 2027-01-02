import type {
  AdminMessage,
  AdminMessageRecipient,
  Message,
  MessageFilter,
  MessageKind,
  Paged,
} from "@tt/shared";
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DrizzleDb } from "../db/client";
import { newestFirst } from "../db/order";
import type { MessageRow } from "../db/schema";
import { messageRecipients, messages, teamMembers, teams, users } from "../db/schema";
import { toAdminMessage, toMessage, toMessageRecipient } from "../http/dto";
import { badRequest, notFound } from "../http/errors";
import { newId, nowIso } from "../version";

/** 一条 INSERT 最多带这么多个收件人，再多就分批写（SQLite 对绑定变量个数有上限）。 */
const RECIPIENT_BATCH = 400;

export interface CreateMessageInput {
  kind: MessageKind;
  /** 发送人；系统消息传 null。 */
  senderId: string | null;
  title: string;
  body: string;
  /** 客户端内的跳转路径，可省略。 */
  link?: string | null;
  /** 收件人 id，重复的会去掉。 */
  recipientIds: readonly string[];
}

/**
 * 给一批用户发一条站内信：一条消息 + 每个收件人一行收件记录。
 * server 侧要给某些人发通知时统一走这里。
 */
export function createMessage(db: DrizzleDb, input: CreateMessageInput): MessageRow {
  const recipientIds = [...new Set(input.recipientIds)];
  if (recipientIds.length === 0) {
    throw badRequest("站内信至少要有一个收件人", "NO_RECIPIENTS");
  }
  const row: MessageRow = {
    id: newId(),
    kind: input.kind,
    senderId: input.senderId,
    title: input.title,
    body: input.body,
    link: input.link ?? null,
    createdAt: nowIso(),
  };
  db.transaction((tx) => {
    tx.insert(messages).values(row).run();
    for (let start = 0; start < recipientIds.length; start += RECIPIENT_BATCH) {
      tx.insert(messageRecipients)
        .values(
          recipientIds
            .slice(start, start + RECIPIENT_BATCH)
            .map((userId) => ({ messageId: row.id, userId, readAt: null })),
        )
        .run();
    }
  });
  return row;
}

export interface RecipientScope {
  allUsers: boolean;
  teamIds: readonly string[];
  userIds: readonly string[];
}

/** 把「全体用户 / 按团队 / 指定用户」展开成去重后的用户 id 列表；有不存在的用户或团队时抛 400。 */
export function resolveRecipients(db: DrizzleDb, scope: RecipientScope): string[] {
  const ids = new Set<string>();
  if (scope.allUsers) {
    for (const { id } of db.select({ id: users.id }).from(users).all()) {
      ids.add(id);
    }
  }
  const teamIds = [...new Set(scope.teamIds)];
  if (teamIds.length > 0) {
    const found = db
      .select({ total: count() })
      .from(teams)
      .where(inArray(teams.id, teamIds))
      .get()?.total;
    if (found !== teamIds.length) {
      throw badRequest("有团队不存在", "INVALID_RECIPIENT");
    }
    const members = db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(inArray(teamMembers.teamId, teamIds))
      .all();
    for (const { userId } of members) {
      ids.add(userId);
    }
  }
  const userIds = [...new Set(scope.userIds)];
  if (userIds.length > 0) {
    const found = db
      .select({ total: count() })
      .from(users)
      .where(inArray(users.id, userIds))
      .get()?.total;
    if (found !== userIds.length) {
      throw badRequest("有用户不存在", "INVALID_RECIPIENT");
    }
    for (const id of userIds) {
      ids.add(id);
    }
  }
  return [...ids];
}

function countRows(db: DrizzleDb, condition: ReturnType<typeof and>): number {
  return db.select({ total: count() }).from(messageRecipients).where(condition).get()?.total ?? 0;
}

/** 我的收件箱，新的在前。filter 为 unread 时只看未读。 */
export function listInbox(
  db: DrizzleDb,
  userId: string,
  query: { page: number; pageSize: number; filter: MessageFilter },
): Paged<Message> {
  const conditions = [eq(messageRecipients.userId, userId)];
  if (query.filter === "unread") {
    conditions.push(isNull(messageRecipients.readAt));
  }
  const where = and(...conditions);
  const rows = db
    .select({
      message: messages,
      readAt: messageRecipients.readAt,
      sender: { id: users.id, username: users.username, displayName: users.displayName },
    })
    .from(messageRecipients)
    .innerJoin(messages, eq(messageRecipients.messageId, messages.id))
    .leftJoin(users, eq(messages.senderId, users.id))
    .where(where)
    .orderBy(...newestFirst(messages, messages.createdAt))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();
  return {
    items: rows.map((row) => toMessage(row.message, row.sender, row.readAt)),
    total: countRows(db, where),
    page: query.page,
    pageSize: query.pageSize,
  };
}

export function countUnread(db: DrizzleDb, userId: string): number {
  return countRows(db, and(eq(messageRecipients.userId, userId), isNull(messageRecipients.readAt)));
}

/** 收件记录；用户已把这条站内信从收件箱删除或本来就不是收件人时抛 404。 */
function mustGetRecipient(db: DrizzleDb, userId: string, messageId: string) {
  const row = db
    .select()
    .from(messageRecipients)
    .where(and(eq(messageRecipients.userId, userId), eq(messageRecipients.messageId, messageId)))
    .get();
  if (!row) {
    throw notFound("消息不存在");
  }
  return row;
}

/** 标为已读；已读的再标一次没有影响。 */
export function markRead(db: DrizzleDb, userId: string, messageId: string): void {
  mustGetRecipient(db, userId, messageId);
  db.update(messageRecipients)
    .set({ readAt: nowIso() })
    .where(
      and(
        eq(messageRecipients.userId, userId),
        eq(messageRecipients.messageId, messageId),
        isNull(messageRecipients.readAt),
      ),
    )
    .run();
}

/** 把收件箱里的未读全部标为已读，返回标为已读的条数。 */
export function markAllRead(db: DrizzleDb, userId: string): number {
  const unread = countUnread(db, userId);
  db.update(messageRecipients)
    .set({ readAt: nowIso() })
    .where(and(eq(messageRecipients.userId, userId), isNull(messageRecipients.readAt)))
    .run();
  return unread;
}

/** 从自己的收件箱里删除。只删自己的收件记录，其他收件人不受影响。 */
export function removeFromInbox(db: DrizzleDb, userId: string, messageId: string): void {
  mustGetRecipient(db, userId, messageId);
  db.delete(messageRecipients)
    .where(and(eq(messageRecipients.userId, userId), eq(messageRecipients.messageId, messageId)))
    .run();
}

/** 全部站内信（管理员发的和系统产生的），新的在前，带收件和已读人数。 */
export function listMessages(
  db: DrizzleDb,
  query: { page: number; pageSize: number },
): Paged<AdminMessage> {
  const rows = db
    .select({
      message: messages,
      sender: { id: users.id, username: users.username, displayName: users.displayName },
      recipientCount: sql<number>`(select count(*) from ${messageRecipients} where ${messageRecipients.messageId} = ${messages.id})`,
      readCount: sql<number>`(select count(*) from ${messageRecipients} where ${messageRecipients.messageId} = ${messages.id} and ${messageRecipients.readAt} is not null)`,
    })
    .from(messages)
    .leftJoin(users, eq(messages.senderId, users.id))
    .orderBy(...newestFirst(messages, messages.createdAt))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();
  return {
    items: rows.map((row) =>
      toAdminMessage(row.message, row.sender, {
        recipientCount: row.recipientCount,
        readCount: row.readCount,
      }),
    ),
    total: db.select({ total: count() }).from(messages).get()?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** 某条站内信的收件人和阅读状态，按用户名排序。消息不存在时抛 404。 */
export function listRecipients(
  db: DrizzleDb,
  messageId: string,
  query: { page: number; pageSize: number },
): Paged<AdminMessageRecipient> {
  const message = db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.id, messageId))
    .get();
  if (!message) {
    throw notFound("消息不存在");
  }
  const where = eq(messageRecipients.messageId, messageId);
  const rows = db
    .select({ readAt: messageRecipients.readAt, user: users })
    .from(messageRecipients)
    .innerJoin(users, eq(messageRecipients.userId, users.id))
    .where(where)
    .orderBy(asc(users.username))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();
  return {
    items: rows.map((row) => toMessageRecipient(row.user, row.readAt)),
    total: countRows(db, where),
    page: query.page,
    pageSize: query.pageSize,
  };
}
