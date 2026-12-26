import type { AuditLog } from "@tt/shared";
import type { TableColumnsType } from "antd";
import { Tag } from "antd";
import { auditActionLabel, formatDateTime, formatTarget } from "../utils/format";

/** 操作记录表格的通用列；概览页不需要 IP 列。 */
export function auditLogColumns(includeIp = true): TableColumnsType<AuditLog> {
  const columns: TableColumnsType<AuditLog> = [
    { title: "时间", dataIndex: "createdAt", width: 180, render: formatDateTime },
    {
      title: "操作者",
      dataIndex: "actorUsername",
      width: 140,
      render: (value: string | null) => value ?? "-",
    },
    {
      title: "动作",
      dataIndex: "action",
      width: 150,
      render: (value: string) => <Tag>{auditActionLabel(value)}</Tag>,
    },
    { title: "对象", key: "target", width: 220, render: (_, row) => formatTarget(row) },
    {
      title: "详情",
      dataIndex: "detail",
      ellipsis: true,
      render: (value: string | null) => value ?? "-",
    },
  ];
  if (includeIp) {
    columns.push({
      title: "IP",
      dataIndex: "ip",
      width: 140,
      render: (value: string | null) => value ?? "-",
    });
  }
  return columns;
}
