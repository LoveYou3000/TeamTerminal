import type { AdminTerminalCredential, CredentialStatusFilter, Paged } from "@tt/shared";
import {
  CREDENTIAL_FILTER_LABELS,
  credentialStatusInfo,
  ROTATION_REMINDER_DAYS,
  TERMINAL_AUTH_KIND_LABELS,
} from "@tt/shared";
import type { TableColumnsType } from "antd";
import { App, Input, Select, Space, Table, Tag, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { formatDate, formatUser } from "../utils/format";

const STATUS_OPTIONS = (["due", "expired", "expiring", "all"] as const).map((value) => ({
  value,
  label: CREDENTIAL_FILTER_LABELS[value],
}));

/** 状态列：已过期、即将到期的用提醒色，正常的显示还剩多少天。 */
function StatusTag({ expiresAt }: { expiresAt: string }) {
  const { status, text, daysLeft } = credentialStatusInfo(expiresAt);
  if (status === "ok" && daysLeft !== null) {
    return (
      <span>
        <Tag bordered={false} color="success">
          正常
        </Tag>
        <Typography.Text type="secondary">还有 {daysLeft} 天</Typography.Text>
      </span>
    );
  }
  return (
    <Tag bordered={false} color={status === "expired" ? "error" : "warning"}>
      {text}
    </Tag>
  );
}

/** 设置了有效期的终端及到期状态，按到期时间从早到晚。默认只看待轮换的。 */
export function TerminalCredentialsTab() {
  const { message } = App.useApp();
  const [data, setData] = useState<Paged<AdminTerminalCredential> | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<CredentialStatusFilter>("due");
  const [keyword, setKeyword] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminListTerminalCredentials({
        page,
        pageSize,
        status,
        keyword: keyword || undefined,
      });
      setData(res);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message, page, pageSize, status, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: TableColumnsType<AdminTerminalCredential> = [
    {
      title: "终端",
      key: "terminal",
      render: (_, row) => (
        <span>
          <Typography.Text strong>{row.terminalName}</Typography.Text>
          <Typography.Text style={{ marginLeft: 8 }} type="secondary">
            {row.address}:{row.port}
          </Typography.Text>
        </span>
      ),
    },
    { title: "团队", dataIndex: "teamName", key: "teamName", width: 120 },
    {
      title: "创建人",
      key: "creator",
      width: 140,
      render: (_, row) =>
        row.creator ? (
          formatUser(row.creator)
        ) : (
          <Typography.Text type="secondary">已删除的用户</Typography.Text>
        ),
    },
    {
      title: "凭据",
      key: "authKind",
      width: 70,
      render: (_, row) => TERMINAL_AUTH_KIND_LABELS[row.authKind],
    },
    {
      title: "有效期",
      key: "period",
      width: 80,
      render: (_, row) => `${row.rotationPeriodDays} 天`,
    },
    {
      title: "上次设置",
      dataIndex: "credentialRotatedAt",
      key: "credentialRotatedAt",
      width: 110,
      render: formatDate,
    },
    {
      title: "到期日",
      dataIndex: "credentialExpiresAt",
      key: "credentialExpiresAt",
      width: 110,
      render: formatDate,
    },
    {
      title: "状态",
      key: "status",
      width: 150,
      render: (_, row) => <StatusTag expiresAt={row.credentialExpiresAt} />,
    },
  ];

  return (
    <div>
      <Space wrap size="middle" style={{ marginBottom: 16 }}>
        <Select
          onChange={(next: CredentialStatusFilter) => {
            setStatus(next);
            setPage(1);
          }}
          options={STATUS_OPTIONS}
          style={{ width: 140 }}
          value={status}
        />
        <Input.Search
          allowClear
          placeholder="按终端名称或地址搜索"
          style={{ width: 260 }}
          onSearch={(value) => {
            setKeyword(value.trim());
            setPage(1);
          }}
        />
        <Typography.Text type="secondary">
          到期前 {ROTATION_REMINDER_DAYS} 天开始提醒；需要轮换 = 已过期或即将到期
        </Typography.Text>
      </Space>
      <Table
        rowKey="terminalId"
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
    </div>
  );
}
