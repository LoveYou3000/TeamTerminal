import type { AuditLog, Paged } from "@tt/shared";
import { AUDIT_ACTION_LABELS } from "@tt/shared";
import { App, Input, Select, Space, Table } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { auditLogColumns } from "../components/auditColumns";

const ACTION_OPTIONS = Object.entries(AUDIT_ACTION_LABELS).map(([value, label]) => ({
  value,
  label,
}));

/** 操作记录：按动作、用户 ID 筛选，服务端分页。 */
export function AuditLogsTab() {
  const { message } = App.useApp();
  const [data, setData] = useState<Paged<AuditLog> | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [action, setAction] = useState<string | undefined>(undefined);
  const [userId, setUserId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminListAuditLogs({
        page,
        pageSize,
        action,
        userId: userId || undefined,
      });
      setData(res);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message, page, pageSize, action, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns = auditLogColumns(true);

  return (
    <div>
      <Space wrap size="middle" style={{ marginBottom: 16 }}>
        <Select
          allowClear
          placeholder="全部动作"
          options={ACTION_OPTIONS}
          value={action}
          onChange={(value) => {
            setAction(value);
            setPage(1);
          }}
          style={{ width: 200 }}
        />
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
