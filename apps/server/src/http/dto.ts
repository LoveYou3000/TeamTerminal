import type {
  AdminMessage,
  AdminMessageRecipient,
  AdminTeam,
  AdminTerminalCredential,
  AuditLog,
  CredentialRotation,
  Message,
  Team,
  TeamMember,
  TeamRole,
  Terminal,
  TerminalAccess,
  UserPublic,
} from "@tt/shared";
import type {
  AuditLogRow,
  MessageRow,
  TagRow,
  TeamRow,
  TerminalAccessRow,
  TerminalCredentialRotationRow,
  TerminalRow,
  UserRow,
} from "../db/schema";
import type { AccessSummary } from "../services/permissions";

export function toUserPublic(row: UserRow): UserPublic {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    isPlatformAdmin: row.isPlatformAdmin,
    disabled: row.disabled,
    createdAt: row.createdAt,
  };
}

export function toTeam(
  row: TeamRow,
  role: TeamRole,
  memberCount: number,
  terminalCount: number,
): Team {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    myRole: role,
    memberCount,
    terminalCount,
    createdAt: row.createdAt,
  };
}

export function toAdminTeam(
  row: TeamRow,
  admins: { id: string; username: string; displayName: string }[],
  memberCount: number,
  terminalCount: number,
): AdminTeam {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    admins,
    memberCount,
    terminalCount,
    createdAt: row.createdAt,
  };
}

function byName(a: TagRow, b: TagRow): number {
  return a.name.localeCompare(b.name, "zh-Hans-CN");
}

export interface CreatorRef {
  id: string;
  username: string;
  displayName: string;
}

/** 组装给前端的终端对象。响应里永远不包含密码或私钥。 */
export function toTerminal(
  row: TerminalRow,
  tags: TagRow[],
  creator: CreatorRef | null,
  access: AccessSummary,
): Terminal {
  return {
    id: row.id,
    teamId: row.teamId,
    name: row.name,
    address: row.address,
    port: row.port,
    username: row.username,
    authKind: row.authKind,
    notes: row.notes,
    rotationPeriodDays: row.rotationPeriodDays,
    // 功能上线前创建的终端没有轮换时间，按创建时间算。
    credentialRotatedAt: row.credentialRotatedAt ?? row.createdAt,
    credentialExpiresAt: row.credentialExpiresAt,
    tags: [...tags].sort(byName).map((tag) => ({ id: tag.id, name: tag.name })),
    createdBy: creator ?? { id: "", username: "已删除的用户", displayName: "已删除的用户" },
    myPermission: access.permission,
    canDelete: access.canDelete,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toTeamMember(
  membership: { role: TeamRole; joinedAt: string },
  user: UserRow,
): TeamMember {
  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    isPlatformAdmin: user.isPlatformAdmin,
    role: membership.role,
    joinedAt: membership.joinedAt,
  };
}

export function toAuditLog(
  row: AuditLogRow,
  actor: { username: string; displayName: string } | null,
): AuditLog {
  return {
    id: row.id,
    actorId: row.actorId,
    actorUsername: actor
      ? actor.displayName
        ? `${actor.displayName}（${actor.username}）`
        : actor.username
      : null,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    detail: row.detail,
    ip: row.ip,
    createdAt: row.createdAt,
  };
}

export function toTerminalAccess(
  row: TerminalAccessRow,
  user: { username: string; displayName: string } | null,
): TerminalAccess {
  return {
    id: row.id,
    userId: row.userId,
    username: user?.username ?? "已删除的用户",
    displayName: user?.displayName ?? "已删除的用户",
    teamId: row.teamId,
    teamName: row.teamName,
    terminalId: row.terminalId,
    terminalName: row.terminalName,
    clientInfo: row.clientInfo,
    ip: row.ip,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  };
}

export function toCredentialRotation(
  row: TerminalCredentialRotationRow,
  user: { username: string; displayName: string } | null,
): CredentialRotation {
  return {
    id: row.id,
    terminalId: row.terminalId,
    terminalName: row.terminalName,
    teamId: row.teamId,
    teamName: row.teamName,
    userId: row.userId,
    username: user?.username ?? "已删除的用户",
    displayName: user?.displayName ?? "已删除的用户",
    authKind: row.authKind,
    kind: row.kind,
    rotatedAt: row.rotatedAt,
    periodDays: row.periodDays,
    expiresAt: row.expiresAt,
  };
}

/** 后台视角的终端凭据状态。调用方已经筛出设置了有效期的终端，没设置的返回 null。 */
export function toAdminTerminalCredential(
  row: TerminalRow,
  extra: { teamName: string; creator: CreatorRef | null },
): AdminTerminalCredential | null {
  const { rotationPeriodDays, credentialExpiresAt } = row;
  if (rotationPeriodDays === null || credentialExpiresAt === null) {
    return null;
  }
  return {
    terminalId: row.id,
    terminalName: row.name,
    address: row.address,
    port: row.port,
    teamId: row.teamId,
    teamName: extra.teamName,
    authKind: row.authKind,
    creator: extra.creator,
    rotationPeriodDays,
    credentialRotatedAt: row.credentialRotatedAt ?? row.createdAt,
    credentialExpiresAt,
  };
}

/** left join 出来的发送人：系统消息没有发送人，各字段为 null。 */
export type SenderJoin = {
  id: string | null;
  username: string | null;
  displayName: string | null;
} | null;

function toSender(sender: SenderJoin): CreatorRef | null {
  return sender?.id
    ? { id: sender.id, username: sender.username ?? "", displayName: sender.displayName ?? "" }
    : null;
}

/** 收件箱视角的站内信。 */
export function toMessage(row: MessageRow, sender: SenderJoin, readAt: string | null): Message {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    sender: toSender(sender),
    createdAt: row.createdAt,
    readAt,
  };
}

export function toAdminMessage(
  row: MessageRow,
  sender: SenderJoin,
  counts: { recipientCount: number; readCount: number },
): AdminMessage {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    sender: toSender(sender),
    recipientCount: counts.recipientCount,
    readCount: counts.readCount,
    createdAt: row.createdAt,
  };
}

export function toMessageRecipient(user: UserRow, readAt: string | null): AdminMessageRecipient {
  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    readAt,
  };
}
