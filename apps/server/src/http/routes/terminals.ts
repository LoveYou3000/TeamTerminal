import { credentialExpiresAt, terminalInputSchema } from "@tt/shared";
import { and, type Column, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { runInTransaction } from "../../db/client";
import type { TerminalRow } from "../../db/schema";
import { teams, terminalAccess, terminalCredentialRotations, terminals } from "../../db/schema";
import { requireMembership } from "../../services/teams";
import {
  getTerminalForUser,
  getTerminalRow,
  listCredentialRotations,
  listTeamTerminals,
  pruneOrphanTags,
  recordRotation,
  requireDeletableTerminal,
  requireWritableTerminal,
  setTerminalTags,
} from "../../services/terminals";
import { newId, nowIso } from "../../version";
import type { AppDeps } from "../app";
import type { AppEnv } from "../context";
import { badRequest, forbidden, notFound } from "../errors";
import { parseBody } from "../validate";

const MAX_CLIENT_INFO_LENGTH = 200;
/** 单条终端最多返回多少条轮换记录。 */
const MAX_ROTATIONS = 50;

function clientInfo(c: { req: { header: (name: string) => string | undefined } }): string | null {
  const value = c.req.header("x-tt-client") ?? c.req.header("user-agent");
  return value ? value.slice(0, MAX_CLIENT_INFO_LENGTH) : null;
}

/** 列与值相等；值为 null 时比较 IS NULL。 */
function matches(column: Column, value: string | null) {
  return value === null ? isNull(column) : eq(column, value);
}

/**
 * 终端接口。
 * 所有响应都不包含密码或私钥，只有 POST /terminals/:id/credential 例外。
 */
export function terminalRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, audit } = deps;

  /** 团队内全部终端，筛选在客户端完成。 */
  app.get("/teams/:id/terminals", (c) => {
    const teamId = c.req.param("id");
    return c.json({ terminals: listTeamTerminals(db, teamId, c.get("user").id) });
  });

  /** 任何团队成员都可以新建终端；新建者自动获得读写并可删除。 */
  app.post("/teams/:id/terminals", async (c) => {
    const user = c.get("user");
    const teamId = c.req.param("id");
    requireMembership(db, teamId, user.id);
    const input = await parseBody(terminalInputSchema, c);
    if (!input.secret) {
      throw badRequest("请填写密码或私钥", "SECRET_REQUIRED");
    }

    const now = nowIso(deps.now());
    const periodDays = input.rotationPeriodDays ?? null;
    const row: TerminalRow = {
      id: newId(),
      teamId,
      name: input.name,
      address: input.address,
      port: input.port,
      username: input.username,
      authKind: input.authKind,
      secretEnc: await deps.cipher.encrypt(input.secret),
      passphraseEnc:
        input.authKind === "private_key" && input.passphrase
          ? await deps.cipher.encrypt(input.passphrase)
          : null,
      notes: input.notes,
      rotationPeriodDays: periodDays,
      credentialRotatedAt: now,
      credentialExpiresAt: credentialExpiresAt(now, periodDays),
      createdById: user.id,
      createdAt: now,
      updatedAt: now,
    };
    runInTransaction(deps.sqlite, () => {
      db.insert(terminals).values(row).run();
      setTerminalTags(db, { teamId, terminalId: row.id, tagNames: input.tagNames });
      recordRotation(db, {
        terminalId: row.id,
        terminalName: row.name,
        teamId,
        userId: user.id,
        authKind: row.authKind,
        kind: "create",
        rotatedAt: now,
        periodDays,
      });
    });
    audit({
      actorId: user.id,
      action: "terminal.create",
      targetType: "terminal",
      targetId: row.id,
      detail: { teamId, name: row.name, tags: input.tagNames, rotationPeriodDays: periodDays },
      ip: c.get("ip"),
    });
    return c.json({ terminal: getTerminalForUser(db, row.id, user.id) }, 201);
  });

  app.get("/terminals/:id", (c) => {
    return c.json({ terminal: getTerminalForUser(db, c.req.param("id"), c.get("user").id) });
  });

  /** 终端的凭据轮换记录，新的在前。团队成员都可以看。 */
  app.get("/terminals/:id/rotations", (c) => {
    const terminal = getTerminalForUser(db, c.req.param("id"), c.get("user").id);
    const { items } = listCredentialRotations(db, {
      terminalId: terminal.id,
      page: 1,
      pageSize: MAX_ROTATIONS,
    });
    return c.json({ rotations: items });
  });

  /** 修改连接信息，需要读写权限。secret 留空表示保持不变。 */
  app.patch("/terminals/:id", async (c) => {
    const user = c.get("user");
    const terminalId = c.req.param("id");
    const { row } = requireWritableTerminal(db, terminalId, user.id);
    const input = await parseBody(terminalInputSchema, c);
    if (!input.secret && input.authKind !== row.authKind) {
      throw badRequest("切换认证方式时需要重新填写密码或私钥", "SECRET_REQUIRED");
    }

    const now = nowIso(deps.now());
    // 不传有效期表示保持原值（旧版客户端不会带这个字段），传 null 表示取消。
    const periodDays =
      input.rotationPeriodDays === undefined ? row.rotationPeriodDays : input.rotationPeriodDays;
    // 填了新的密码或私钥才算一次轮换，有效期从现在重新计时；否则沿用上次的轮换时间。
    const rotatedAt = input.secret ? now : (row.credentialRotatedAt ?? row.createdAt);
    const patch: Partial<TerminalRow> = {
      name: input.name,
      address: input.address,
      port: input.port,
      username: input.username,
      authKind: input.authKind,
      notes: input.notes,
      rotationPeriodDays: periodDays,
      credentialRotatedAt: rotatedAt,
      credentialExpiresAt: credentialExpiresAt(rotatedAt, periodDays),
      updatedAt: now,
    };
    // 口令只跟随新的私钥一起更新；私钥不变时保持原样。
    if (input.secret) {
      patch.secretEnc = await deps.cipher.encrypt(input.secret);
      patch.passphraseEnc =
        input.authKind === "private_key" && input.passphrase
          ? await deps.cipher.encrypt(input.passphrase)
          : null;
    }

    runInTransaction(deps.sqlite, () => {
      db.update(terminals).set(patch).where(eq(terminals.id, row.id)).run();
      setTerminalTags(db, { teamId: row.teamId, terminalId: row.id, tagNames: input.tagNames });
      pruneOrphanTags(db, row.teamId);
      if (input.secret) {
        recordRotation(db, {
          terminalId: row.id,
          terminalName: input.name,
          teamId: row.teamId,
          userId: user.id,
          authKind: input.authKind,
          kind: "rotate",
          rotatedAt: now,
          periodDays,
        });
      }
    });
    audit({
      actorId: user.id,
      action: "terminal.update",
      targetType: "terminal",
      targetId: row.id,
      detail: {
        teamId: row.teamId,
        name: input.name,
        tags: input.tagNames,
        secretChanged: Boolean(input.secret),
        rotationPeriodDays: periodDays,
      },
      ip: c.get("ip"),
    });
    return c.json({ terminal: getTerminalForUser(db, row.id, user.id) });
  });

  /** 只有团队管理员和终端创建者可以删除。 */
  app.delete("/terminals/:id", (c) => {
    const user = c.get("user");
    const terminalId = c.req.param("id");
    const terminal = requireDeletableTerminal(db, terminalId, user.id);
    runInTransaction(deps.sqlite, () => {
      // 历史记录（连接、凭据轮换）保留，只解除对终端的引用。
      db.update(terminalAccess)
        .set({ terminalId: null })
        .where(eq(terminalAccess.terminalId, terminalId))
        .run();
      db.update(terminalCredentialRotations)
        .set({ terminalId: null })
        .where(eq(terminalCredentialRotations.terminalId, terminalId))
        .run();
      db.delete(terminals).where(eq(terminals.id, terminalId)).run();
      pruneOrphanTags(db, terminal.teamId);
    });
    audit({
      actorId: user.id,
      action: "terminal.delete",
      targetType: "terminal",
      targetId: terminalId,
      detail: { teamId: terminal.teamId, name: terminal.name },
      ip: c.get("ip"),
    });
    return c.body(null, 204);
  });

  /**
   * 取连接信息（含密码或私钥）。团队成员都可以取。
   * 每次取用都会记一条连接记录和一条审计。
   */
  app.post("/terminals/:id/credential", async (c) => {
    const user = c.get("user");
    const terminalId = c.req.param("id");
    const terminal = getTerminalForUser(db, terminalId, user.id);
    const row = getTerminalRow(db, terminalId);
    if (!row) {
      throw notFound("终端不存在");
    }

    const [secret, passphrase] = await Promise.all([
      deps.cipher.decrypt(row.secretEnc),
      row.passphraseEnc ? deps.cipher.decrypt(row.passphraseEnc) : Promise.resolve(null),
    ]);
    const team = db.select({ name: teams.name }).from(teams).where(eq(teams.id, row.teamId)).get();

    const info = clientInfo(c);
    const ip = c.get("ip");
    const startedAt = nowIso(deps.now());
    // 同一个客户端重新连接同一终端时，旧会话必然已经结束（客户端崩溃或被强杀时来不及上报）。
    // 先把旧的未结束记录收掉，避免它们一直挂着。
    db.update(terminalAccess)
      .set({ endedAt: startedAt })
      .where(
        and(
          eq(terminalAccess.userId, user.id),
          eq(terminalAccess.terminalId, row.id),
          isNull(terminalAccess.endedAt),
          matches(terminalAccess.clientInfo, info),
          matches(terminalAccess.ip, ip),
        ),
      )
      .run();

    const accessId = newId();
    db.insert(terminalAccess)
      .values({
        id: accessId,
        userId: user.id,
        teamId: row.teamId,
        teamName: team?.name ?? "",
        terminalId: row.id,
        terminalName: row.name,
        permission: terminal.myPermission,
        clientInfo: info,
        ip,
        startedAt,
        endedAt: null,
      })
      .run();
    audit({
      actorId: user.id,
      action: "terminal.credential_access",
      targetType: "terminal",
      targetId: row.id,
      detail: { teamId: row.teamId, name: row.name, accessId },
      ip: c.get("ip"),
    });

    return c.json({
      credential: {
        accessId,
        terminalId: row.id,
        address: row.address,
        port: row.port,
        username: row.username,
        authKind: row.authKind,
        secret,
        passphrase,
      },
    });
  });

  /** client 在连接结束后上报。只能结束自己的记录，平台管理员除外。 */
  app.post("/terminal-access/:id/end", (c) => {
    const user = c.get("user");
    const accessId = c.req.param("id");
    const access = db.select().from(terminalAccess).where(eq(terminalAccess.id, accessId)).get();
    if (!access) {
      throw notFound("连接记录不存在");
    }
    if (access.userId !== user.id && !user.isPlatformAdmin) {
      throw forbidden("只能结束自己的连接记录");
    }
    if (!access.endedAt) {
      db.update(terminalAccess)
        .set({ endedAt: nowIso(deps.now()) })
        .where(eq(terminalAccess.id, accessId))
        .run();
    }
    return c.body(null, 204);
  });

  return app;
}
