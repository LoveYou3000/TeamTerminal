/** 权限、角色与凭据到期状态的徽标样式，全应用统一。 */

import type { PermissionLevel, TeamRole } from "@tt/shared";
import { credentialStatusInfo, PERMISSION_LABELS, TEAM_ROLE_LABELS } from "@tt/shared";
import { Tag } from "antd";
import { formatDateTime } from "../lib/format";

/**
 * 凭据到期提醒：已过期（红）、即将到期（橙）。没有有效期或还早时不显示。
 * 文案按「现在」算，不做定时刷新；列表重新加载或切换团队时会更新。
 */
export function CredentialStatusTag({ expiresAt }: { expiresAt: string | null }) {
  if (!expiresAt) {
    return null;
  }
  const { status, text } = credentialStatusInfo(expiresAt);
  if (status !== "expired" && status !== "expiring") {
    return null;
  }
  return (
    <Tag
      bordered={false}
      color={status === "expired" ? "error" : "warning"}
      style={{ flex: "none", marginInlineEnd: 0 }}
      title={`到期时间：${formatDateTime(expiresAt)}`}
    >
      {text}
    </Tag>
  );
}

export function PermissionTag({ permission }: { permission: PermissionLevel }) {
  if (permission === "rw") {
    return (
      <Tag bordered={false} color="success">
        {PERMISSION_LABELS.rw}
      </Tag>
    );
  }
  return (
    <Tag bordered={false} color="default">
      {PERMISSION_LABELS.ro}
    </Tag>
  );
}

export function RoleTag({ role }: { role: TeamRole }) {
  if (role === "admin") {
    return (
      <Tag bordered={false} color="warning">
        {TEAM_ROLE_LABELS.admin}
      </Tag>
    );
  }
  return (
    <Tag bordered={false} color="processing">
      {TEAM_ROLE_LABELS.member}
    </Tag>
  );
}
