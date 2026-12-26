import { KeyOutlined, PlusOutlined } from "@ant-design/icons";
import type { AdminUserUpdateInput, UserPublic } from "@tt/shared";
import { adminResetPasswordSchema, adminUserCreateSchema, adminUserUpdateSchema } from "@tt/shared";
import type { TableColumnsType } from "antd";
import { Alert, App, Button, Checkbox, Form, Input, Modal, Space, Table, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { formatDateTime } from "../utils/format";
import { validateWithSchema } from "../utils/validate";

interface CreateUserFormValues {
  username?: string;
  displayName?: string;
  password?: string;
  isPlatformAdmin?: boolean;
}

interface ResetPasswordFormValues {
  password?: string;
}

export function UsersPage() {
  const { message, modal } = App.useApp();
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserPublic | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminListUsers();
      setUsers(res.users);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 修改用户（启用禁用 / 平台管理员），payload 先过 adminUserUpdateSchema。 */
  const updateUser = useCallback(
    async (userId: string, patch: AdminUserUpdateInput, successText: string) => {
      const parsed = validateWithSchema(adminUserUpdateSchema, patch);
      if (!parsed.ok) {
        message.error(parsed.message);
        return;
      }
      try {
        const res = await api.adminUpdateUser(userId, parsed.data);
        setUsers((prev) => prev.map((user) => (user.id === userId ? res.user : user)));
        message.success(successText);
      } catch (error) {
        message.error(getErrorMessage(error));
      }
    },
    [message],
  );

  const confirmToggleDisabled = useCallback(
    (row: UserPublic) => {
      const enable = row.disabled;
      modal.confirm({
        title: enable ? "启用用户" : "禁用用户",
        content: `确定要${enable ? "启用" : "禁用"}用户「${row.username}」吗？${
          enable ? "" : "禁用后该用户将无法登录。"
        }`,
        okText: enable ? "启用" : "禁用",
        cancelText: "取消",
        okButtonProps: enable ? undefined : { danger: true },
        onOk: () => updateUser(row.id, { disabled: !row.disabled }, enable ? "已启用" : "已禁用"),
      });
    },
    [modal, updateUser],
  );

  const confirmTogglePlatformAdmin = useCallback(
    (row: UserPublic) => {
      const promote = !row.isPlatformAdmin;
      modal.confirm({
        title: promote ? "设为平台管理员" : "取消平台管理员",
        content: promote
          ? `确定要将用户「${row.username}」设为平台管理员吗？平台管理员可管理所有用户、团队并查看审计。`
          : `确定要取消用户「${row.username}」的平台管理员权限吗？`,
        okText: "确定",
        cancelText: "取消",
        onOk: () =>
          updateUser(
            row.id,
            { isPlatformAdmin: promote },
            promote ? "已设为平台管理员" : "已取消平台管理员",
          ),
      });
    },
    [modal, updateUser],
  );

  const columns: TableColumnsType<UserPublic> = [
    {
      title: "用户名",
      dataIndex: "username",
      key: "username",
      render: (_, row) => (
        <Space size={8}>
          <span>{row.username}</span>
          {row.id === currentUser?.id ? <Tag color="blue">当前用户</Tag> : null}
        </Space>
      ),
    },
    {
      title: "显示名",
      dataIndex: "displayName",
      key: "displayName",
      render: (value: string) => (value ? value : "-"),
    },
    {
      title: "平台管理员",
      dataIndex: "isPlatformAdmin",
      key: "isPlatformAdmin",
      width: 120,
      render: (value: boolean) =>
        value ? <Tag color="gold">平台管理员</Tag> : <Tag>普通用户</Tag>,
    },
    {
      title: "状态",
      dataIndex: "disabled",
      key: "disabled",
      width: 100,
      render: (value: boolean) =>
        value ? <Tag color="red">已禁用</Tag> : <Tag color="green">启用</Tag>,
    },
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
      width: 300,
      render: (_, row) => {
        const isSelf = row.id === currentUser?.id;
        return (
          <Space size={4}>
            <Button size="small" icon={<KeyOutlined />} onClick={() => setResetTarget(row)}>
              重置密码
            </Button>
            <span title={isSelf ? "不能禁用当前登录用户" : undefined}>
              <Button
                size="small"
                danger={!row.disabled}
                disabled={isSelf}
                onClick={() => confirmToggleDisabled(row)}
              >
                {row.disabled ? "启用" : "禁用"}
              </Button>
            </span>
            <span title={isSelf ? "不能修改当前登录用户的管理员身份" : undefined}>
              <Button
                size="small"
                disabled={isSelf}
                onClick={() => confirmTogglePlatformAdmin(row)}
              >
                {row.isPlatformAdmin ? "取消平台管理员" : "设为平台管理员"}
              </Button>
            </span>
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title="用户"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建用户
          </Button>
        }
      />
      <Table
        rowKey="id"
        columns={columns}
        dataSource={users}
        loading={loading}
        size="middle"
        pagination={false}
        scroll={{ x: 900 }}
      />
      <CreateUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void load()}
      />
      <ResetPasswordModal target={resetTarget} onClose={() => setResetTarget(null)} />
    </div>
  );
}

/** 新建用户弹窗：用户名、显示名、初始密码、是否平台管理员。 */
function CreateUserModal({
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

  const handleFinish = async (values: CreateUserFormValues) => {
    const parsed = validateWithSchema(adminUserCreateSchema, {
      username: values.username ?? "",
      password: values.password ?? "",
      displayName: values.displayName ?? "",
      isPlatformAdmin: values.isPlatformAdmin ?? false,
    });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.adminCreateUser(parsed.data);
      message.success(`已创建用户「${res.user.username}」`);
      onCreated();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="新建用户" open={open} onCancel={onClose} footer={null} destroyOnHidden>
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
      <Form<CreateUserFormValues>
        layout="vertical"
        onFinish={(values) => void handleFinish(values)}
      >
        <Form.Item name="username" label="用户名" required extra="2-32 位，可含字母、数字、_ . -">
          <Input autoComplete="off" placeholder="用户名" />
        </Form.Item>
        <Form.Item name="displayName" label="显示名">
          <Input autoComplete="off" placeholder="选填" maxLength={64} />
        </Form.Item>
        <Form.Item name="password" label="初始密码" required extra="至少 6 位">
          <Input.Password autoComplete="new-password" placeholder="初始密码" />
        </Form.Item>
        <Form.Item name="isPlatformAdmin" valuePropName="checked" initialValue={false}>
          <Checkbox>设为平台管理员</Checkbox>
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

/** 重置密码弹窗。 */
function ResetPasswordModal({
  target,
  onClose,
}: {
  target: UserPublic | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target === null) {
      setError(null);
    }
  }, [target]);

  const handleFinish = async (values: ResetPasswordFormValues) => {
    const parsed = validateWithSchema(adminResetPasswordSchema, {
      password: values.password ?? "",
    });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    if (target === null) {
      return;
    }
    setSubmitting(true);
    try {
      await api.adminResetPassword(target.id, parsed.data);
      message.success(`已重置「${target.username}」的密码`);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={target ? `重置密码 — ${target.username}` : "重置密码"}
      open={target !== null}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
    >
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
      <Form<ResetPasswordFormValues>
        layout="vertical"
        onFinish={(values) => void handleFinish(values)}
      >
        <Form.Item name="password" label="新密码" required extra="至少 6 位">
          <Input.Password autoComplete="new-password" placeholder="新密码" autoFocus />
        </Form.Item>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" htmlType="submit" loading={submitting}>
            确定
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
