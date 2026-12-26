import { PlusOutlined } from "@ant-design/icons";
import type { AdminTeam } from "@tt/shared";
import { adminTeamCreateSchema } from "@tt/shared";
import type { TableColumnsType } from "antd";
import { Alert, App, Button, Form, Input, Modal, Table } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { formatDateTime } from "../utils/format";
import { validateWithSchema } from "../utils/validate";

interface CreateTeamFormValues {
  name?: string;
  description?: string;
  ownerUsername?: string;
}

export function TeamsPage() {
  const { message } = App.useApp();
  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminTeam | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminListTeams();
      setTeams(res.teams);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: TableColumnsType<AdminTeam> = [
    { title: "名称", dataIndex: "name", key: "name" },
    {
      title: "描述",
      dataIndex: "description",
      key: "description",
      ellipsis: true,
      render: (value: string) => (value ? value : "-"),
    },
    {
      title: "管理员",
      key: "admins",
      render: (_, row) =>
        row.admins.length > 0 ? row.admins.map((admin) => admin.username).join("、") : "-",
    },
    { title: "成员数", dataIndex: "memberCount", key: "memberCount", width: 90 },
    { title: "终端数", dataIndex: "terminalCount", key: "terminalCount", width: 90 },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 180,
      render: formatDateTime,
    },
    {
      title: "操作",
      key: "actions",
      width: 90,
      render: (_, row) => (
        <Button size="small" danger onClick={() => setDeleteTarget(row)}>
          删除
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="团队"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建团队
          </Button>
        }
      />
      <Table
        rowKey="id"
        columns={columns}
        dataSource={teams}
        loading={loading}
        size="middle"
        pagination={false}
        scroll={{ x: 900 }}
      />
      <CreateTeamModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void load()}
      />
      <DeleteTeamModal
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />
    </div>
  );
}

/** 新建团队弹窗：名称、描述、管理员用户名。 */
function CreateTeamModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { message } = App.useApp();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
    }
  }, [open]);

  const handleFinish = async (values: CreateTeamFormValues) => {
    const parsed = validateWithSchema(adminTeamCreateSchema, {
      name: values.name ?? "",
      description: values.description ?? "",
      ownerUsername: values.ownerUsername ?? "",
    });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.adminCreateTeam(parsed.data);
      message.success(`已创建团队「${res.team.name}」`);
      onCreated();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="新建团队" open={open} onCancel={onClose} footer={null} destroyOnHidden>
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
      <Form<CreateTeamFormValues>
        layout="vertical"
        onFinish={(values) => void handleFinish(values)}
      >
        <Form.Item name="name" label="团队名称" required>
          <Input autoComplete="off" placeholder="团队名称" maxLength={64} />
        </Form.Item>
        <Form.Item name="description" label="描述">
          <Input.TextArea rows={3} placeholder="选填" maxLength={255} />
        </Form.Item>
        <Form.Item
          name="ownerUsername"
          label="管理员用户名"
          required
          extra="该用户将成为团队管理员"
        >
          <Input autoComplete="off" placeholder="管理员的用户名" />
        </Form.Item>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" htmlType="submit" loading={submitting}>
            创建
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

/** 删除团队：需输入团队名称确认。 */
function DeleteTeamModal({
  target,
  onClose,
  onDeleted,
}: {
  target: AdminTeam | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { message } = App.useApp();
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target === null) {
      setName("");
      setError(null);
    }
  }, [target]);

  const canSubmit = target !== null && name === target.name;

  const handleOk = async () => {
    if (target === null) {
      return;
    }
    setSubmitting(true);
    try {
      await api.adminDeleteTeam(target.id);
      message.success(`已删除团队「${target.name}」`);
      onDeleted();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="删除团队"
      open={target !== null}
      onCancel={onClose}
      onOk={() => void handleOk()}
      okText="删除"
      cancelText="取消"
      okButtonProps={{ danger: true, disabled: !canSubmit }}
      confirmLoading={submitting}
      destroyOnHidden
    >
      <Alert
        type="warning"
        showIcon
        message={`此操作将删除团队「${target?.name ?? ""}」，删除后不可恢复。`}
        style={{ marginBottom: 16 }}
      />
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
      <Input
        placeholder={`请输入团队名称「${target?.name ?? ""}」以确认`}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onPressEnter={() => {
          if (canSubmit) {
            void handleOk();
          }
        }}
      />
    </Modal>
  );
}
