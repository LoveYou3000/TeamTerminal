/** 权限与角色的徽标样式，全应用统一。 */

import type { PermissionLevel, TeamRole } from "@tt/shared";
import { PERMISSION_LABELS, TEAM_ROLE_LABELS } from "@tt/shared";
import { Tag } from "antd";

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
