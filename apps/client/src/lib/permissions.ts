/**
 * 终端权限矩阵的纯逻辑：谁默认只读、谁被提升为读写、管理员与创建者锁定为读写。
 * UI 只负责渲染，计算全部在这里，方便单独测试。
 */

import type { PermissionMatrix, TeamRole } from "@tt/shared";

/** granted 集合里的键格式：`${userId}|${terminalId}`。 */
export function grantKey(userId: string, terminalId: string): string {
  return `${userId}|${terminalId}`;
}

/** 把 matrix.grants 展开成 Set。 */
export function parseGrants(matrix: PermissionMatrix): Set<string> {
  return new Set(matrix.grants.map((grant) => grantKey(grant.userId, grant.terminalId)));
}

/**
 * 锁定格的说明文案：管理员与终端创建者隐含读写。
 * 返回 null 表示该格可编辑；两者兼具时同时标注。
 */
export function lockedCellBadge(role: TeamRole, isCreator: boolean): string | null {
  const labels: string[] = [];
  if (role === "admin") {
    labels.push("管理员");
  }
  if (isCreator) {
    labels.push("创建者");
  }
  return labels.length > 0 ? labels.join(" / ") : null;
}

/** 判断某个（成员, 终端）格子是否可编辑。 */
export function isCellEditable(
  member: { role: TeamRole; userId: string },
  terminalId: string,
  creatorIds: ReadonlyMap<string, string>,
): boolean {
  if (member.role === "admin") {
    return false;
  }
  return creatorIds.get(terminalId) !== member.userId;
}

/** 把 granted 集合序列化成可比较的字符串（用于脏检查）。 */
export function serializeGrants(granted: ReadonlySet<string>): string {
  return [...granted].sort().join(",");
}

/**
 * 计算要提交的授权集合：只包含普通成员（非管理员、非创建者）的读写格。
 * 保存时提交完整集合，因此 server 端可以直接按结果覆盖。
 */
export function collectSaveGrants(
  matrix: PermissionMatrix,
  creatorIds: ReadonlyMap<string, string>,
  granted: ReadonlySet<string>,
): { userId: string; terminalId: string }[] {
  const grants: { userId: string; terminalId: string }[] = [];
  for (const member of matrix.members) {
    for (const terminal of matrix.terminals) {
      if (!isCellEditable(member, terminal.id, creatorIds)) {
        continue;
      }
      if (granted.has(grantKey(member.userId, terminal.id))) {
        grants.push({ userId: member.userId, terminalId: terminal.id });
      }
    }
  }
  return grants;
}
