import type { Terminal } from "@tt/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { DrizzleDb } from "../db/client";
import type { TagRow, TerminalRow } from "../db/schema";
import { permissions, tags, terminals, terminalTags, users } from "../db/schema";
import { type CreatorRef, toTerminal } from "../http/dto";
import { forbidden, notFound } from "../http/errors";
import { newId, nowIso } from "../version";
import { resolveAccess } from "./permissions";
import { requireMembership } from "./teams";

export function getTerminalRow(db: DrizzleDb, terminalId: string): TerminalRow | undefined {
  return db.select().from(terminals).where(eq(terminals.id, terminalId)).get();
}

export function loadTagsFor(db: DrizzleDb, terminalIds: string[]): Map<string, TagRow[]> {
  const map = new Map<string, TagRow[]>();
  if (terminalIds.length === 0) {
    return map;
  }
  const rows = db
    .select({ terminalId: terminalTags.terminalId, tag: tags })
    .from(terminalTags)
    .innerJoin(tags, eq(terminalTags.tagId, tags.id))
    .where(inArray(terminalTags.terminalId, terminalIds))
    .all();
  for (const row of rows) {
    const list = map.get(row.terminalId);
    if (list) {
      list.push(row.tag);
    } else {
      map.set(row.terminalId, [row.tag]);
    }
  }
  return map;
}

/** 我在这个团队里被提升为读写的终端 id。 */
function loadGrants(db: DrizzleDb, teamId: string, userId: string): Set<string> {
  return new Set(
    db
      .select({ terminalId: permissions.terminalId })
      .from(permissions)
      .where(and(eq(permissions.teamId, teamId), eq(permissions.userId, userId)))
      .all()
      .map((row) => row.terminalId),
  );
}

function loadCreator(db: DrizzleDb, createdById: string | null): CreatorRef | null {
  if (!createdById) {
    return null;
  }
  const user = db
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, createdById))
    .get();
  return user ?? null;
}

/** 团队成员视角的终端列表：团队内全部终端，各带「我的权限」。 */
export function listTeamTerminals(db: DrizzleDb, teamId: string, userId: string): Terminal[] {
  const membership = requireMembership(db, teamId, userId);
  const rows = db
    .select({
      terminal: terminals,
      creator: { id: users.id, username: users.username, displayName: users.displayName },
    })
    .from(terminals)
    .leftJoin(users, eq(terminals.createdById, users.id))
    .where(eq(terminals.teamId, teamId))
    .orderBy(desc(terminals.createdAt), terminals.name)
    .all();
  const tagsByTerminal = loadTagsFor(
    db,
    rows.map((row) => row.terminal.id),
  );
  const granted = membership.role === "admin" ? new Set<string>() : loadGrants(db, teamId, userId);

  return rows.map(({ terminal, creator }) =>
    toTerminal(
      terminal,
      tagsByTerminal.get(terminal.id) ?? [],
      creator,
      resolveAccess({
        role: membership.role,
        terminalId: terminal.id,
        createdById: terminal.createdById,
        userId,
        granted,
      }),
    ),
  );
}

export function getTerminalForUser(db: DrizzleDb, terminalId: string, userId: string): Terminal {
  const row = getTerminalRow(db, terminalId);
  if (!row) {
    throw notFound("终端不存在");
  }
  const membership = requireMembership(db, row.teamId, userId);
  const granted =
    membership.role === "admin" ? new Set<string>() : loadGrants(db, row.teamId, userId);
  return toTerminal(
    row,
    loadTagsFor(db, [row.id]).get(row.id) ?? [],
    loadCreator(db, row.createdById),
    resolveAccess({
      role: membership.role,
      terminalId: row.id,
      createdById: row.createdById,
      userId,
      granted,
    }),
  );
}

/** 替换终端的标签；不存在的标签会在该团队内新建。 */
export function setTerminalTags(
  db: DrizzleDb,
  input: { teamId: string; terminalId: string; tagNames: readonly string[] },
): void {
  const now = nowIso();
  const tagIds = input.tagNames.map((name) => {
    const existing = db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.teamId, input.teamId), eq(tags.name, name)))
      .get();
    if (existing) {
      return existing.id;
    }
    const id = newId();
    db.insert(tags).values({ id, teamId: input.teamId, name, createdAt: now }).run();
    return id;
  });

  db.delete(terminalTags).where(eq(terminalTags.terminalId, input.terminalId)).run();
  if (tagIds.length > 0) {
    db.insert(terminalTags)
      .values(tagIds.map((tagId) => ({ terminalId: input.terminalId, tagId })))
      .run();
  }
}

/** 删除团队内已经没有任何终端在用的标签。 */
export function pruneOrphanTags(db: DrizzleDb, teamId: string): void {
  db.run(sql`
    DELETE FROM tags
    WHERE team_id = ${teamId}
      AND NOT EXISTS (SELECT 1 FROM terminal_tags WHERE terminal_tags.tag_id = tags.id)
  `);
}

/** 修改连接信息需要读写权限。 */
export function requireWritableTerminal(
  db: DrizzleDb,
  terminalId: string,
  userId: string,
): { row: TerminalRow; terminal: Terminal } {
  const terminal = getTerminalForUser(db, terminalId, userId);
  if (terminal.myPermission !== "rw") {
    throw forbidden("只读权限，无法修改连接信息");
  }
  const row = getTerminalRow(db, terminalId);
  if (!row) {
    throw notFound("终端不存在");
  }
  return { row, terminal };
}

/** 删除终端需要是团队管理员或终端创建者。 */
export function requireDeletableTerminal(
  db: DrizzleDb,
  terminalId: string,
  userId: string,
): Terminal {
  const terminal = getTerminalForUser(db, terminalId, userId);
  if (!terminal.canDelete) {
    throw forbidden("只有团队管理员和终端创建者可以删除终端");
  }
  return terminal;
}
