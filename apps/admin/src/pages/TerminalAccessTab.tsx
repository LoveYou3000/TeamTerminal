import type { Paged, TerminalAccess } from "@tt/shared";
import { formatDuration } from "@tt/shared";
import type { TableColumnsType } from "antd";
import { App, Checkbox, Input, Space, Table, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { formatDateTime, formatUser } from "../utils/format";

/** 连接记录：谁在何时取了哪条终端的连接信息，服务端分页。 */
export function TerminalAccessTab() {
  const { message } = App.useApp();
  const [data, setData] = useState<Paged<TerminalAccess> | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [openOnly, setOpenOnly] = useState(false);
  const [userId, setUserId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminListTerminalAccess({
        page,
        pageSize,
        open: openOnly || undefined,
        userId: userId || undefined,
      });
      setData(res);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message, page, pageSize, openOnly, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: TableColumnsType<TerminalAccess> = [
    { title: "时间", dataIndex: "startedAt", key: "startedAt", width: 180, render: formatDateTime },
    {
      title: "用户",
      key: "user",
      width: 180,
      render: (_, row) => formatUser(row),
    },
    { title: "团队", dataIndex: "teamName", key: "teamName" },
    { title: "终端", dataIndex: "terminalName", key: "terminalName" },
    {
      title: "客户端",
      dataIndex: "clientInfo",
      key: "clientInfo",
      ellipsis: true,
      render: (value: string | null) => (value ? value : "-"),
    },
    {
      title: "IP",
      dataIndex: "ip",
      key: "ip",
      width: 140,
      render: (value: string | null) => (value ? value : "-"),
    },
    {
      title: "时长",
      key: "duration",
      width: 140,
      render: (_, row) => {
        if (row.endedAt === null) {
          return <Tag color="processing">未结束</Tag>;
        }
        const ms = Date.parse(row.endedAt) - Date.parse(row.startedAt);
        return formatDuration(ms);
      },
    },
  ];

  return (
    <div>
      <Space wrap size="middle" style={{ marginBottom: 16 }}>
        <Checkbox
          checked={openOnly}
          onChange={(event) => {
            setOpenOnly(event.target.checked);
            setPage(1);
          }}
        >
          仅看未结束
        </Checkbox>
        <Input.Search
          allowClear
          placeholder="按用户 ID 筛选"
          style={{ width: 220 }}
          onSearch={(value) => {
            setUserId(value.trim());
            setPage(1);
          }}
        />
      </Space>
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
    </div>
  );
}
