import {
  adminMessageSendSchema,
  adminResetPasswordSchema,
  adminTeamCreateSchema,
  adminUserCreateSchema,
  adminUserUpdateSchema,
  auditLogQuerySchema,
  DAY_MS,
  paginationSchema,
  ROTATION_REMINDER_DAYS,
  terminalAccessQuerySchema,
  terminalCredentialQuerySchema,
} from "@tt/shared";
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  like,
  lte,
  ne,
  type SQL,
  sql,
} from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import type { DrizzleDb } from "../../db/client";
import { newestFirst } from "../../db/order";
import type { UserRow } from "../../db/schema";
import {
  auditLogs,
  authSessions,
  teamMembers,
  teams,
  terminalAccess,
  terminals,
  users,
} from "../../db/schema";
import { hashPassword } from "../../services/auth";
import {
  createMessage,
  listMessages,
  listRecipients,
  resolveRecipients,
} from "../../services/messages";
import { createTeam, loadTeamStats } from "../../services/teams";
import { listCredentialRotations } from "../../services/terminals";
import { newId, nowIso } from "../../version";
import type { AppDeps } from "../app";
import type { AppEnv } from "../context";
import {
  toAdminMessage,
  toAdminTeam,
  toAdminTerminalCredential,
  toAuditLog,
  toTerminalAccess,
  toUserPublic,
} from "../dto";
import { badRequest, HttpError, notFound } from "../errors";
import { parseBody, parseQuery } from "../validate";

function countRows(db: DrizzleDb, table: SQLiteTable, condition?: SQL): number {
  return db.select({ total: count() }).from(table).where(condition).get()?.total ?? 0;
}

/** 名称或地址包含关键字（通配符按空格处理，不当成 LIKE 语法）。 */
function matchesKeyword(keyword: string): SQL {
  const pattern = `%${keyword.replace(/[%_]/g, " ")}%`;
  return sql`(${like(terminals.name, pattern)} OR ${like(terminals.address, pattern)})`;
}

/** 平台管理接口，仅平台管理员可用（由 app.ts 挂上的中间件保证）。 */
export function adminRoutes(
  deps: AppDeps,
  requirePlatformAdmin: MiddlewareHandler<AppEnv>,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, audit } = deps;
  app.use("/*", requirePlatformAdmin);

  const mustGetUser = (userId: string): UserRow => {
    const user = db.select().from(users).where(eq(users.id, userId)).get();
    if (!user) {
      throw notFound("用户不存在");
    }
    return user;
  };

  app.get("/stats", (c) => {
    const now = nowIso(deps.now());
    const soon = nowIso(new Date(deps.now().getTime() + ROTATION_REMINDER_DAYS * DAY_MS));
    return c.json({
      users: countRows(db, users),
      teams: countRows(db, teams),
      terminals: countRows(db, terminals),
      activeAccess: countRows(db, terminalAccess, isNull(terminalAccess.endedAt)),
      expiredCredentials: countRows(db, terminals, lte(terminals.credentialExpiresAt, now)),
      expiringCredentials: countRows(
        db,
        terminals,
        and(gt(terminals.credentialExpiresAt, now), lte(terminals.credentialExpiresAt, soon)),
      ),
    });
  });

  // ---------- 用户 ----------

  app.get("/users", (c) => {
    return c.json({
      users: db.select().from(users).orderBy(users.username).all().map(toUserPublic),
    });
  });

  app.post("/users", async (c) => {
    const actor = c.get("user");
    const input = await parseBody(adminUserCreateSchema, c);
    const existing = db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, input.username))
      .get();
    if (existing) {
      throw new HttpError(409, "USERNAME_EXISTS", "用户名已存在");
    }
    const now = nowIso(deps.now());
    const row: UserRow = {
      id: newId(),
      username: input.username,
      passwordHash: await hashPassword(input.password),
      displayName: input.displayName,
      isPlatformAdmin: input.isPlatformAdmin,
      disabled: false,
      createdAt: now,
      updatedAt: now,
    };
    db.insert(users).values(row).run();
    audit({
      actorId: actor.id,
      action: "admin.user_create",
      targetType: "user",
      targetId: row.id,
      detail: { username: row.username, isPlatformAdmin: row.isPlatformAdmin },
      ip: c.get("ip"),
    });
    return c.json({ user: toUserPublic(row) }, 201);
  });

  app.patch("/users/:id", async (c) => {
    const actor = c.get("user");
    const row = mustGetUser(c.req.param("id"));
    const input = await parseBody(adminUserUpdateSchema, c);
    if (row.id === actor.id) {
      if (input.disabled) {
        throw badRequest("不能禁用自己的账号", "SELF_ACTION");
      }
      if (input.isPlatformAdmin === false) {
        throw badRequest("不能取消自己的平台管理员权限", "SELF_ACTION");
      }
    }

    db.update(users)
      .set({ ...input, updatedAt: nowIso(deps.now()) })
      .where(eq(users.id, row.id))
      .run();
    // 禁用后立即踢下线。
    if (input.disabled) {
      db.delete(authSessions).where(eq(authSessions.userId, row.id)).run();
    }
    audit({
      actorId: actor.id,
      action: "admin.user_update",
      targetType: "user",
      targetId: row.id,
      detail: { username: row.username, changes: input },
      ip: c.get("ip"),
    });
    return c.json({ user: toUserPublic(mustGetUser(row.id)) });
  });

  app.post("/users/:id/reset-password", async (c) => {
    const actor = c.get("user");
    const row = mustGetUser(c.req.param("id"));
    const input = await parseBody(adminResetPasswordSchema, c);
    db.update(users)
      .set({ passwordHash: await hashPassword(input.password), updatedAt: nowIso(deps.now()) })
      .where(eq(users.id, row.id))
      .run();
    // 其他会话全部失效；给自己重置时保留当前会话。
    db.delete(authSessions)
      .where(and(eq(authSessions.userId, row.id), ne(authSessions.id, actor.sessionId)))
      .run();
    audit({
      actorId: actor.id,
      action: "admin.user_reset_password",
      targetType: "user",
      targetId: row.id,
      detail: { username: row.username },
      ip: c.get("ip"),
    });
    return c.body(null, 204);
  });

  // ---------- 团队 ----------

  app.get("/teams", (c) => {
    const rows = db.select().from(teams).orderBy(teams.name).all();
    const teamIds = rows.map((row) => row.id);
    const stats = loadTeamStats(db, teamIds);
    const adminRows =
      teamIds.length === 0
        ? []
        : db
            .select({
              teamId: teamMembers.teamId,
              id: users.id,
              username: users.username,
              displayName: users.displayName,
            })
            .from(teamMembers)
            .innerJoin(users, eq(teamMembers.userId, users.id))
            .where(and(inArray(teamMembers.teamId, teamIds), eq(teamMembers.role, "admin")))
            .all();
    const adminsByTeam = new Map<string, { id: string; username: string; displayName: string }[]>();
    for (const { teamId, ...admin } of adminRows) {
      const list = adminsByTeam.get(teamId);
      if (list) {
        list.push(admin);
      } else {
        adminsByTeam.set(teamId, [admin]);
      }
    }
    return c.json({
      teams: rows.map((row) =>
        toAdminTeam(
          row,
          adminsByTeam.get(row.id) ?? [],
          stats.get(row.id)?.members ?? 0,
          stats.get(row.id)?.terminals ?? 0,
        ),
      ),
    });
  });

  /** 平台管理员可以代建团队，并指定一位已有账号的管理员。 */
  app.post("/teams", async (c) => {
    const actor = c.get("user");
    const input = await parseBody(adminTeamCreateSchema, c);
    const owner = db.select().from(users).where(eq(users.username, input.ownerUsername)).get();
    if (!owner) {
      throw notFound("管理员用户不存在，请先创建该账号");
    }
    if (owner.disabled) {
      throw badRequest("管理员账号已被禁用", "USER_DISABLED");
    }
    const row = createTeam(db, {
      name: input.name,
      description: input.description,
      userId: owner.id,
    });
    audit({
      actorId: actor.id,
      action: "admin.team_create",
      targetType: "team",
      targetId: row.id,
      detail: { name: row.name, owner: owner.username },
      ip: c.get("ip"),
    });
    return c.json({ team: row }, 201);
  });

  /** 删除团队会连带删除它的成员关系、终端、标签和授权；连接记录保留。 */
  app.delete("/teams/:id", (c) => {
    const actor = c.get("user");
    const teamId = c.req.param("id");
    const row = db.select().from(teams).where(eq(teams.id, teamId)).get();
    if (!row) {
      throw notFound("团队不存在");
    }
    db.delete(teams).where(eq(teams.id, teamId)).run();
    audit({
      actorId: actor.id,
      action: "admin.team_delete",
      targetType: "team",
      targetId: teamId,
      detail: { name: row.name },
      ip: c.get("ip"),
    });
    return c.body(null, 204);
  });

  // ---------- 审计 ----------

  app.get("/audit-logs", (c) => {
    const query = parseQuery(auditLogQuerySchema, c);
    const where =
      query.action || query.userId
        ? and(
            ...(query.action ? [eq(auditLogs.action, query.action)] : []),
            ...(query.userId ? [eq(auditLogs.actorId, query.userId)] : []),
          )
        : undefined;
    const rows = db
      .select({
        log: auditLogs,
        actor: { username: users.username, displayName: users.displayName },
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(where)
      .orderBy(...newestFirst(auditLogs, auditLogs.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all();
    return c.json({
      items: rows.map((row) => toAuditLog(row.log, row.actor)),
      total: countRows(db, auditLogs, where),
      page: query.page,
      pageSize: query.pageSize,
    });
  });

  app.get("/terminal-access", (c) => {
    const query = parseQuery(terminalAccessQuerySchema, c);
    const conditions: SQL[] = [];
    if (query.open === true) {
      conditions.push(isNull(terminalAccess.endedAt));
    } else if (query.open === false) {
      conditions.push(isNotNull(terminalAccess.endedAt));
    }
    if (query.userId) {
      conditions.push(eq(terminalAccess.userId, query.userId));
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const rows = db
      .select({
        access: terminalAccess,
        user: { username: users.username, displayName: users.displayName },
      })
      .from(terminalAccess)
      .leftJoin(users, eq(terminalAccess.userId, users.id))
      .where(where)
      .orderBy(...newestFirst(terminalAccess, terminalAccess.startedAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all();
    return c.json({
      items: rows.map((row) => toTerminalAccess(row.access, row.user)),
      total: countRows(db, terminalAccess, where),
      page: query.page,
      pageSize: query.pageSize,
    });
  });

  // ---------- 凭据轮换 ----------

  /** 设置了有效期的终端及到期状态，按到期时间从早到晚。 */
  app.get("/terminal-credentials", (c) => {
    const query = parseQuery(terminalCredentialQuerySchema, c);
    const now = nowIso(deps.now());
    const soon = nowIso(new Date(deps.now().getTime() + ROTATION_REMINDER_DAYS * DAY_MS));
    const conditions: SQL[] = [
      isNotNull(terminals.rotationPeriodDays),
      isNotNull(terminals.credentialExpiresAt),
    ];
    if (query.status === "expired") {
      conditions.push(lte(terminals.credentialExpiresAt, now));
    } else if (query.status === "expiring") {
      conditions.push(
        gt(terminals.credentialExpiresAt, now),
        lte(terminals.credentialExpiresAt, soon),
      );
    } else if (query.status === "due") {
      conditions.push(lte(terminals.credentialExpiresAt, soon));
    }
    if (query.keyword) {
      conditions.push(matchesKeyword(query.keyword));
    }
    const where = and(...conditions);
    const rows = db
      .select({
        terminal: terminals,
        teamName: teams.name,
        creator: { id: users.id, username: users.username, displayName: users.displayName },
      })
      .from(terminals)
      .leftJoin(teams, eq(terminals.teamId, teams.id))
      .leftJoin(users, eq(terminals.createdById, users.id))
      .where(where)
      .orderBy(asc(terminals.credentialExpiresAt), terminals.name)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .all();
    return c.json({
      items: rows.flatMap(({ terminal, teamName, creator }) => {
        const item = toAdminTerminalCredential(terminal, { teamName: teamName ?? "", creator });
        return item ? [item] : [];
      }),
      total: countRows(db, terminals, where),
      page: query.page,
      pageSize: query.pageSize,
    });
  });

  /** 全平台的凭据轮换记录，包括已经删除的终端。 */
  app.get("/credential-rotations", (c) => {
    const query = parseQuery(paginationSchema, c);
    return c.json(listCredentialRotations(db, { page: query.page, pageSize: query.pageSize }));
  });

  // ---------- 站内信 ----------

  /** 所有站内信（管理员发的和系统产生的），新的在前。 */
  app.get("/messages", (c) => {
    const query = parseQuery(paginationSchema, c);
    return c.json(listMessages(db, query));
  });

  /** 发送站内信。全体用户 / 按团队 / 指定用户可以任意组合，同一用户只收到一份。 */
  app.post("/messages", async (c) => {
    const actor = c.get("user");
    const input = await parseBody(adminMessageSendSchema, c);
    const recipientIds = resolveRecipients(db, input);
    const row = createMessage(db, {
      kind: "admin",
      senderId: actor.id,
      title: input.title,
      body: input.body,
      recipientIds,
    });
    audit({
      actorId: actor.id,
      action: "admin.message_send",
      targetType: "message",
      targetId: row.id,
      detail: {
        title: row.title,
        allUsers: input.allUsers,
        teamCount: input.teamIds.length,
        userCount: input.userIds.length,
        recipientCount: recipientIds.length,
      },
      ip: c.get("ip"),
    });
    return c.json(
      {
        message: toAdminMessage(
          row,
          { id: actor.id, username: actor.username, displayName: actor.displayName },
          { recipientCount: recipientIds.length, readCount: 0 },
        ),
      },
      201,
    );
  });

  app.get("/messages/:id/recipients", (c) => {
    const query = parseQuery(paginationSchema, c);
    return c.json(listRecipients(db, c.req.param("id"), query));
  });

  return app;
}
