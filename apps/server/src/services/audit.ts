import type { DrizzleDb } from "../db/client";
import { auditLogs } from "../db/schema";
import { newId, nowIso } from "../version";

export interface AuditEntry {
  actorId: string | null;
  /** 形如 "team.permission_change"，中文名见 @tt/shared 的 AUDIT_ACTION_LABELS。 */
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  /** 会以 JSON 形式保存。不要放密码、私钥等敏感内容。 */
  detail?: unknown;
  ip?: string | null;
}

export type AuditRecorder = (entry: AuditEntry) => void;

export function createAuditRecorder(db: DrizzleDb): AuditRecorder {
  return (entry) => {
    db.insert(auditLogs)
      .values({
        id: newId(),
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType ?? null,
        targetId: entry.targetId ?? null,
        detail: entry.detail === undefined ? null : JSON.stringify(entry.detail),
        ip: entry.ip ?? null,
        createdAt: nowIso(),
      })
      .run();
  };
}
