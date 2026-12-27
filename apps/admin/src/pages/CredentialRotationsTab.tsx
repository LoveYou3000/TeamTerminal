import type { CredentialRotation, Paged } from "@tt/shared";
import { TERMINAL_AUTH_KIND_LABELS } from "@tt/shared";
import type { TableColumnsType } from "antd";
import { App, Table, Tag, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { formatDate, formatDateTime, formatUser } from "../utils/format";

/** 全平台的凭据轮换记录，服务端分页。终端删除后记录保留。 */
export function CredentialRotationsTab() {
  const { message } = App.useApp();
  const [data, setData] = useState<Paged<CredentialRotation> | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.adminListCredentialRotations({ page, pageSize }));
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: TableColumnsType<CredentialRotation> = [
    {
      title: "时间",
      dataIndex: "rotatedAt",
      key: "rotatedAt",
      width: 180,
      render: formatDateTime,
    },
    {
      title: "操作人",
      key: "user",
      width: 160,
      render: (_, row) => formatUser(row),
    },
    { title: "团队", dataIndex: "teamName", key: "teamName" },
    {
      title: "终端",
      key: "terminal",
      render: (_, row) => (
        <span>
          {row.terminalName}
          {row.terminalId === null ? (
            <Typography.Text style={{ marginLeft: 4 }} type="secondary">
              （已删除）
            </Typography.Text>
          ) : null}
        </span>
      ),
    },
    {
      title: "动作",
      key: "kind",
      width: 180,
      render: (_, row) => (
        <span>
          <Tag bordered={false} color={row.kind === "create" ? "green" : "blue"}>
            {row.kind === "create" ? "首次设置" : "更换凭据"}
          </Tag>
          {TERMINAL_AUTH_KIND_LABELS[row.authKind]}
        </span>
      ),
    },
    {
      title: "有效期",
      key: "period",
      width: 100,
      render: (_, row) => (row.periodDays === null ? "-" : `${row.periodDays} 天`),
    },
    {
      title: "到期日",
      key: "expiresAt",
      width: 120,
      render: (_, row) => (row.expiresAt === null ? "-" : formatDate(row.expiresAt)),
    },
  ];

  return (
    <Table
      rowKey="id"
      columns={columns}
      dataSource={data?.items ?? []}
      loading={loading}
      size="middle"
      scroll={{ x: 1000 }}
      pagination={{
        current: page,
        pageSize,
        total: data?.total ?? 0,
        showSizeChanger: true,
        showTotal: (total) => `共 ${total} 条`,
        onChange: (nextPage, nextPageSize) => {
          setPage(nextPage);
          setPageSize(nextPageSize);
        },
      }}
    />
  );
}
