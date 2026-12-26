import type { PermissionMatrix, Team, TeamRole } from "@tt/shared";
import { and, count, eq, inArray } from "drizzle-orm";
import type { DrizzleDb } from "../db/client";
import type { TeamMemberRow, TeamRow, UserRow } from "../db/schema";
import { permissions, teamMembers, teams, terminals, users } from "../db/schema";
import { toTeam, toTeamMember } from "../http/dto";
import { badRequest, forbidden, HttpError, notFound } from "../http/errors";
import { newId, nowIso } from "../version";

export interface MemberWithUser {
  membership: TeamMemberRow;
  user: UserRow;
}

export function getMembership(
  db: DrizzleDb,
  teamId: string,
  userId: string,
): TeamMemberRow | undefined {
  return db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .get();
}

/** 必须是团队成员；不是则返回 404（不暴露团队是否存在）。 */
export function requireMembership(db: DrizzleDb, teamId: string, userId: string): TeamMemberRow {
  const membership = getMembership(db, teamId, userId);
  if (!membership) {
    throw notFound("团队不存在，或者你不是该团队的成员");
  }
  return membership;
}

export function requireTeamAdmin(db: DrizzleDb, teamId: string, userId: string): TeamMemberRow {
  const membership = requireMembership(db, teamId, userId);
  if (membership.role !== "admin") {
    throw forbidden("需要团队管理员权限");
  }
  return membership;
}

interface TeamStats {
  members: number;
  terminals: number;
}

export function loadTeamStats(db: DrizzleDb, teamIds: string[]): Map<string, TeamStats> {
  const stats = new Map<string, TeamStats>();
  if (teamIds.length === 0) {
    return stats;
  }
  const get = (teamId: string): TeamStats => {
    let entry = stats.get(teamId);
    if (!entry) {
      entry = { members: 0, terminals: 0 };
      stats.set(teamId, entry);
    }
    return entry;
  };

  const memberRows = db
    .select({ teamId: teamMembers.teamId, total: count() })
    .from(teamMembers)
    .where(inArray(teamMembers.teamId, teamIds))
    .groupBy(teamMembers.teamId)
    .all();
  for (const row of memberRows) {
    get(row.teamId).members = row.total;
  }

  const terminalRows = db
    .select({ teamId: terminals.teamId, total: count() })
    .from(terminals)
    .where(inArray(terminals.teamId, teamIds))
    .groupBy(terminals.teamId)
    .all();
  for (const row of terminalRows) {
    get(row.teamId).terminals = row.total;
  }
  return stats;
}

/** 我加入的全部团队，按名称排序。 */
export function listMyTeams(db: DrizzleDb, userId: string): Team[] {
  const memberships = db.select().from(teamMembers).where(eq(teamMembers.userId, userId)).all();
  if (memberships.length === 0) {
    return [];
  }
  const teamIds = memberships.map((membership) => membership.teamId);
  const rows = db.select().from(teams).where(inArray(teams.id, teamIds)).all();
  const stats = loadTeamStats(db, teamIds);
  const roleByTeam = new Map(
    memberships.map((membership) => [membership.teamId, membership.role] as const),
  );

  return rows
    .map((row) => {
      const entry = stats.get(row.id);
      return toTeam(
        row,
        roleByTeam.get(row.id) ?? "member",
        entry?.members ?? 0,
        entry?.terminals ?? 0,
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

export function getTeamForUser(db: DrizzleDb, teamId: string, userId: string): Team {
  const membership = requireMembership(db, teamId, userId);
  const row = db.select().from(teams).where(eq(teams.id, teamId)).get();
  if (!row) {
    throw notFound("团队不存在");
  }
  const stats = loadTeamStats(db, [teamId]).get(teamId);
  return toTeam(row, membership.role, stats?.members ?? 0, stats?.terminals ?? 0);
}

/** 任何人都可以创建团队，创建者即团队管理员。 */
export function createTeam(
  db: DrizzleDb,
  input: { name: string; description: string; userId: string },
): TeamRow {
  const existing = db.select({ id: teams.id }).from(teams).where(eq(teams.name, input.name)).get();
  if (existing) {
    throw new HttpError(409, "TEAM_EXISTS", "团队名称已存在");
  }
  const now = nowIso();
  const row: TeamRow = {
    id: newId(),
    name: input.name,
    description: input.description,
    createdById: input.userId,
    createdAt: now,
  };
  db.transaction((tx) => {
    tx.insert(teams).values(row).run();
    tx.insert(teamMembers)
      .values({ teamId: row.id, userId: input.userId, role: "admin", joinedAt: now })
      .run();
  });
  return row;
}

export function listMembers(db: DrizzleDb, teamId: string): MemberWithUser[] {
  return db
    .select({ membership: teamMembers, user: users })
    .from(teamMembers)
    .innerJoin(users, eq(teamMembers.userId, users.id))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(users.username)
    .all();
}

export function toMember(row: MemberWithUser) {
  return toTeamMember(row.membership, row.user);
}

function mustGetUser(db: DrizzleDb, userId: string): UserRow {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) {
    throw notFound("用户不存在");
  }
  return user;
}

export function addMember(
  db: DrizzleDb,
  input: { teamId: string; username: string },
): MemberWithUser {
  const user = db.select().from(users).where(eq(users.username, input.username)).get();
  if (!user) {
    throw notFound("用户不存在，请先由平台管理员创建账号");
  }
  if (user.disabled) {
    throw badRequest("该用户已被禁用", "USER_DISABLED");
  }
  if (getMembership(db, input.teamId, user.id)) {
    throw new HttpError(409, "ALREADY_MEMBER", "该用户已经在团队中");
  }
  const membership: TeamMemberRow = {
    teamId: input.teamId,
    userId: user.id,
    role: "member",
    joinedAt: nowIso(),
  };
  db.insert(teamMembers).values(membership).run();
  return { membership, user };
}

function countAdmins(db: DrizzleDb, teamId: string): number {
  return (
    db
      .select({ total: count() })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, "admin")))
      .get()?.total ?? 0
  );
}

function assertNotLastAdmin(db: DrizzleDb, membership: TeamMemberRow): void {
  if (membership.role === "admin" && countAdmins(db, membership.teamId) <= 1) {
    throw badRequest("团队至少需要保留一名管理员", "LAST_ADMIN");
  }
}

export function changeMemberRole(
  db: DrizzleDb,
  input: { teamId: string; userId: string; role: TeamRole },
): MemberWithUser {
  const membership = getMembership(db, input.teamId, input.userId);
  if (!membership) {
    throw notFound("该用户不在团队中");
  }
  if (input.role === "member") {
    assertNotLastAdmin(db, membership);
  }
  db.update(teamMembers)
    .set({ role: input.role })
    .where(and(eq(teamMembers.teamId, input.teamId), eq(teamMembers.userId, input.userId)))
    .run();
  return { membership: { ...membership, role: input.role }, user: mustGetUser(db, input.userId) };
}

/** 移除成员，同时清掉他在这个团队里的读写授权。 */
export function removeMember(
  db: DrizzleDb,
  input: { teamId: string; userId: string },
): MemberWithUser {
  const membership = getMembership(db, input.teamId, input.userId);
  if (!membership) {
    throw notFound("该用户不在团队中");
  }
  assertNotLastAdmin(db, membership);
  const user = mustGetUser(db, input.userId);
  db.transaction((tx) => {
    tx.delete(teamMembers)
      .where(and(eq(teamMembers.teamId, input.teamId), eq(teamMembers.userId, input.userId)))
      .run();
    tx.delete(permissions)
      .where(and(eq(permissions.teamId, input.teamId), eq(permissions.userId, input.userId)))
      .run();
  });
  return { membership, user };
}

export interface MatrixData extends PermissionMatrix {
  /** terminalId → 创建者 id，用于标出隐含读写的格子。 */
  createdBy: Record<string, string | null>;
}

export function getPermissionMatrix(db: DrizzleDb, teamId: string): MatrixData {
  const terminalRows = db
    .select({ id: terminals.id, name: terminals.name, createdById: terminals.createdById })
    .from(terminals)
    .where(eq(terminals.teamId, teamId))
    .orderBy(terminals.name)
    .all();
  const grants = db
    .select({ userId: permissions.userId, terminalId: permissions.terminalId })
    .from(permissions)
    .where(eq(permissions.teamId, teamId))
    .all();

  return {
    terminals: terminalRows.map((row) => ({ id: row.id, name: row.name })),
    members: listMembers(db, teamId).map((row) => ({
      userId: row.user.id,
      username: row.user.username,
      displayName: row.user.displayName,
      role: row.membership.role,
    })),
    grants,
    createdBy: Object.fromEntries(terminalRows.map((row) => [row.id, row.createdById])),
  };
}

/**
 * 用一份完整的授权集合覆盖团队现有的授权。
 * 管理员和创建者的读写是隐含的，提交里针对他们的条目会被静默丢弃。
 * 返回相对现状的新增和移除（"userId:terminalId"）。
 */
export function setPermissionGrants(
  db: DrizzleDb,
  input: {
    teamId: string;
    grants: readonly { userId: string; terminalId: string }[];
    actorId: string;
  },
): { added: string[]; removed: string[] } {
  const matrix = getPermissionMatrix(db, input.teamId);
  const memberIds = new Set(matrix.members.map((member) => member.userId));
  const terminalIds = new Set(matrix.terminals.map((terminal) => terminal.id));

  const implicit = new Set<string>();
  for (const member of matrix.members) {
    if (member.role === "admin") {
      for (const terminalId of terminalIds) {
        implicit.add(`${member.userId}:${terminalId}`);
      }
    }
  }
  for (const [terminalId, createdById] of Object.entries(matrix.createdBy)) {
    if (createdById) {
      implicit.add(`${createdById}:${terminalId}`);
    }
  }

  const next = new Set<string>();
  for (const grant of input.grants) {
    if (!memberIds.has(grant.userId)) {
      throw badRequest("有成员不在该团队中", "INVALID_GRANT");
    }
    if (!terminalIds.has(grant.terminalId)) {
      throw badRequest("有终端不在该团队中", "INVALID_GRANT");
    }
    const key = `${grant.userId}:${grant.terminalId}`;
    if (!implicit.has(key)) {
      next.add(key);
    }
  }

  const current = new Set(matrix.grants.map((grant) => `${grant.userId}:${grant.terminalId}`));
  const added = [...next].filter((key) => !current.has(key));
  const removed = [...current].filter((key) => !next.has(key));
  if (added.length === 0 && removed.length === 0) {
    return { added, removed };
  }

  const now = nowIso();
  db.transaction((tx) => {
    tx.delete(permissions).where(eq(permissions.teamId, input.teamId)).run();
    if (next.size > 0) {
      tx.insert(permissions)
        .values(
          [...next].map((key) => {
            const [userId, terminalId] = key.split(":") as [string, string];
            return {
              teamId: input.teamId,
              userId,
              terminalId,
              grantedById: input.actorId,
              updatedAt: now,
            };
          }),
        )
        .run();
    }
  });
  return { added, removed };
}
