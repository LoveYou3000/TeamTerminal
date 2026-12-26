import type { PermissionLevel, TeamRole } from "@tt/shared";

export interface AccessSummary {
  permission: PermissionLevel;
  canDelete: boolean;
}

export interface AccessInput {
  role: TeamRole;
  terminalId: string;
  createdById: string | null;
  userId: string;
  /** 被提升为读写的终端 id 集合。 */
  granted: ReadonlySet<string>;
}

/**
 * 有效权限，按顺序判断：
 * 1. 团队管理员或终端创建者 → 读写，可删除
 * 2. 有授权记录 → 读写
 * 3. 其余团队成员 → 只读
 */
export function resolveAccess({
  role,
  terminalId,
  createdById,
  userId,
  granted,
}: AccessInput): AccessSummary {
  if (role === "admin" || (createdById !== null && createdById === userId)) {
    return { permission: "rw", canDelete: true };
  }
  if (granted.has(terminalId)) {
    return { permission: "rw", canDelete: false };
  }
  return { permission: "ro", canDelete: false };
}
