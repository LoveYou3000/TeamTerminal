import type { AuditLog } from "@tt/shared";
import { AUDIT_ACTION_LABELS } from "@tt/shared";

/** 本地时间显示：yyyy-MM-dd HH:mm:ss。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 只有日期：yyyy-MM-dd，用于到期日这类不关心具体时间的场合。 */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 显示用户：显示名（用户名），显示名为空或与用户名相同时只显示用户名。 */
export function formatUser(user: { username: string; displayName: string }): string {
  if (user.displayName && user.displayName !== user.username) {
    return `${user.displayName}（${user.username}）`;
  }
  return user.username;
}

/** 审计动作中文名，未知动作原样显示。 */
export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

/** 审计对象显示：类型 + ID。 */
export function formatTarget(log: Pick<AuditLog, "targetType" | "targetId">): string {
  if (log.targetType === null && log.targetId === null) {
    return "-";
  }
  const type = log.targetType ?? "-";
  const id = log.targetId ?? "-";
  return id === "-" ? type : `${type} ${id}`;
}
