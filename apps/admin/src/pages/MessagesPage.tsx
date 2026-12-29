import { PlusOutlined } from "@ant-design/icons";
import type { AdminMessage, AdminMessageRecipient, AdminTeam, Paged, UserPublic } from "@tt/shared";
import { adminMessageSendSchema, MESSAGE_KIND_LABELS } from "@tt/shared";
import type { TableColumnsType } from "antd";
import { Alert, App, Button, Form, Input, Modal, Radio, Select, Space, Table, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { formatDateTime, formatUser } from "../utils/format";
import { validateWithSchema } from "../utils/validate";

/** 收件方式三选一：指定用户 / 按团队（全部成员）/ 全体用户。 */
type RecipientMode = "users" | "teams" | "all";

const MODE_OPTIONS: { label: string; value: RecipientMode }[] = [
  { label: "指定用户", value: "users" },
  { label: "按团队", value: "teams" },
  { label: "全体用户", value: "all" },
];

/** 站内信：给用户发通知，查看已发过的和每个人的阅读状态。 */
export function MessagesPage() {
  const { message } = App.useApp();
  const [data, setData] = useState<Paged<AdminMessage> | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [composeOpen, setComposeOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<AdminMessage | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.adminListMessages({ page, pageSize }));
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 新发的排在最前面：回到第一页刷新。 */
  const handleSent = useCallback(() => {
    if (page === 1) {
      void load();
    } else {
      setPage(1);
    }
  }, [load, page]);

  const columns: TableColumnsType<AdminMessage> = [
    {
      title: "时间",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 180,
      render: formatDateTime,
    },
    {
      title: "标题",
      dataIndex: "title",
      key: "title",
      render: (title: string, row) => (
        <Space size={8}>
          <Tag bordered={false} color={row.kind === "system" ? "blue" : "geekblue"}>
            {MESSAGE_KIND_LABELS[row.kind]}
          </Tag>
          <span>{title}</span>
        </Space>
      ),
    },
    {
      title: "发送人",
      key: "sender",
      width: 160,
      render: (_, row) => (row.sender ? formatUser(row.sender) : "系统"),
    },
    {
      title: "收件人",
      dataIndex: "recipientCount",
      key: "recipientCount",
      width: 100,
      align: "right",
    },
    {
      title: "已读",
      key: "read",
      width: 100,
      align: "right",
      render: (_, row) => `${row.readCount} / ${row.recipientCount}`,
    },
    {
      title: "操作",
      key: "actions",
      width: 120,
      render: (_, row) => (
        <Button size="small" onClick={() => setDetailTarget(row)}>
          查看收件人
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="站内信"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setComposeOpen(true)}>
            写站内信
          </Button>
        }
      />
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="发给用户的通知会出现在桌面客户端侧边栏的「消息」里，客户端每分钟检查一次新消息。server 自己产生的系统通知也列在这里。已发送的消息不能撤回，收件人删除后不再计入收件人数。"
      />
      <Table
        rowKey="id"
        columns={columns}
        dataSource={data?.items ?? []}
        loading={loading}
        size="middle"
        scroll={{ x: 900 }}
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
      <ComposeModal open={composeOpen} onClose={() => setComposeOpen(false)} onSent={handleSent} />
      {/* key 跟着消息走：换一条就重新挂载，分页和数据都从头开始 */}
      <RecipientsModal
        key={detailTarget?.id ?? "none"}
        target={detailTarget}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
}

interface ComposeFormValues {
  title?: string;
  body?: string;
  mode?: RecipientMode;
  userIds?: string[];
  teamIds?: string[];
}

/** 用户选项的文案：显示名（用户名），禁用的账号标出来。 */
function userOptionLabel(user: UserPublic): string {
  return `${formatUser(user)}${user.disabled ? "（已禁用）" : ""}`;
}

/** 写站内信：标题、正文、收件人三选一。 */
function ComposeModal({
  open,
  onClose,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<ComposeFormValues>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const mode = Form.useWatch("mode", form) ?? "users";

  // 打开时加载用户和团队列表，收件人选择用。
  useEffect(() => {
    if (!open) {
      setError(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [userRes, teamRes] = await Promise.all([api.adminListUsers(), api.adminListTeams()]);
        if (!cancelled) {
          setUsers(userRes.users);
          setTeams(teamRes.teams);
        }
      } catch (err) {
        if (!cancelled) {
          message.error(getErrorMessage(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, message]);

  const handleFinish = async (values: ComposeFormValues) => {
    const parsed = validateWithSchema(adminMessageSendSchema, {
      title: values.title ?? "",
      body: values.body ?? "",
      allUsers: mode === "all",
      teamIds: mode === "teams" ? (values.teamIds ?? []) : [],
      userIds: mode === "users" ? (values.userIds ?? []) : [],
    });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.adminSendMessage(parsed.data);
      message.success(`已发送给 ${res.message.recipientCount} 人`);
      form.resetFields();
      onSent();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="写站内信"
      open={open}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
      width={560}
    >
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
      <Form<ComposeFormValues>
        form={form}
        layout="vertical"
        initialValues={{ mode: "users" }}
        onFinish={(values) => void handleFinish(values)}
      >
        <Form.Item name="title" label="标题" required extra="最多 100 个字符">
          <Input autoComplete="off" maxLength={100} placeholder="例如：周六凌晨升级维护" />
        </Form.Item>
        <Form.Item name="body" label="内容" required extra="纯文本，最多 2000 个字符，保留换行">
          <Input.TextArea
            rows={6}
            maxLength={2000}
            showCount
            placeholder="通知正文。发出去后不能修改或撤回。"
          />
        </Form.Item>
        <Form.Item name="mode" label="收件人">
          <Radio.Group options={MODE_OPTIONS} />
        </Form.Item>
        {mode === "users" ? (
          <Form.Item name="userIds" rules={[{ required: true, message: "请选择至少一个用户" }]}>
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              placeholder="搜索并选择用户"
              options={users.map((user) => ({ value: user.id, label: userOptionLabel(user) }))}
            />
          </Form.Item>
        ) : null}
        {mode === "teams" ? (
          <Form.Item name="teamIds" rules={[{ required: true, message: "请选择至少一个团队" }]}>
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              placeholder="发给所选团队的全部成员"
              options={teams.map((team) => ({
                value: team.id,
                label: `${team.name}（${team.memberCount} 个成员）`,
              }))}
            />
          </Form.Item>
        ) : null}
        {mode === "all" ? (
          <Alert
            type="warning"
            showIcon
            message={`将发给全部 ${users.length} 个用户，包括其他平台管理员和已禁用的账号。`}
            style={{ marginBottom: 16 }}
          />
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" htmlType="submit" loading={submitting}>
            发送
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

/** 某条站内信的收件人和阅读状态，服务端分页。 */
function RecipientsModal({
  target,
  onClose,
}: {
  target: AdminMessage | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const [data, setData] = useState<Paged<AdminMessageRecipient> | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // 换一条消息时由父组件用 key 重新挂载，页码和数据自然回到初始状态；这里只管拉取。
  useEffect(() => {
    if (target === null) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .adminListMessageRecipients(target.id, { page, pageSize })
      .then((res) => {
        if (!cancelled) {
          setData(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          message.error(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target, page, message]);

  const columns: TableColumnsType<AdminMessageRecipient> = [
    {
      title: "用户",
      key: "user",
      render: (_, row) => formatUser(row),
    },
    {
      title: "状态",
      key: "status",
      width: 100,
      render: (_, row) => (row.readAt ? <Tag color="green">已读</Tag> : <Tag>未读</Tag>),
    },
    {
      title: "阅读时间",
      dataIndex: "readAt",
      key: "readAt",
      width: 180,
      render: (value: string | null) => (value ? formatDateTime(value) : "-"),
    },
  ];

  return (
    <Modal
      title={target ? `收件人 — ${target.title}` : "收件人"}
      open={target !== null}
      onCancel={onClose}
      footer={null}
      width={640}
      destroyOnHidden
    >
      <Table
        rowKey="userId"
        size="small"
        columns={columns}
        dataSource={data?.items ?? []}
        loading={loading}
        pagination={{
          current: page,
          pageSize,
          total: data?.total ?? 0,
          showSizeChanger: false,
          showTotal: (total) => `共 ${total} 人`,
          onChange: setPage,
        }}
      />
    </Modal>
  );
}
