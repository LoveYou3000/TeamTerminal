/** 团队设置 - 成员页签：添加、移除、设为 / 取消管理员。 */

import { PlusOutlined } from "@ant-design/icons";
import type { TeamMember } from "@tt/shared";
import { collectZodIssues, memberAddSchema } from "@tt/shared";
import { Alert, App, Button, Form, Input, Modal, Space, Table, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useState } from "react";
import { getApi } from "../../api/session";
import { RoleTag } from "../../components/Badges";
import { NameAvatar } from "../../components/NameAvatar";
import { formatDateTime } from "../../lib/format";
import { useSession } from "../../state/SessionContext";

interface AddMemberFormValues {
  username: string;
}

export function MembersPanel({ teamId }: { teamId: string }) {
  const { message, modal } = App.useApp();
  const { user, refreshTeams } = useSession();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form] = Form.useForm<AddMemberFormValues>();

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const { members: list } = await getApi().listMembers(teamId);
      setMembers(list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "成员列表加载失败");
    } finally {
      setLoading(false);
    }
  }, [teamId, message]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function handleAdd(): Promise<void> {
    if (adding) {
      return;
    }
    const values = await form.validateFields().catch(() => null);
    if (!values) {
      return;
    }
    setAddError(null);
    const parsed = memberAddSchema.safeParse({ username: values.username });
    if (!parsed.success) {
      setAddError(collectZodIssues(parsed.error)[0] ?? "表单校验失败");
      return;
    }
    setAdding(true);
    try {
      await getApi().addMember(teamId, parsed.data.username);
      message.success("成员已添加");
      setAddOpen(false);
      form.resetFields();
      await reload();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "添加失败");
    } finally {
      setAdding(false);
    }
  }

  function handleRemove(member: TeamMember): void {
    const isSelf = member.userId === user.id;
    modal.confirm({
      title: "移除成员",
      content: isSelf
        ? `确定要移除「${member.displayName || member.username}」吗？移除后你将离开该团队。`
        : `确定要移除「${member.displayName || member.username}」吗？`,
      okText: "移除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await getApi().removeMember(teamId, member.userId);
          message.success("成员已移除");
          await reload();
          await refreshTeams();
        } catch (error) {
          message.error(error instanceof Error ? error.message : "移除失败");
        }
      },
    });
  }

  function handleChangeRole(member: TeamMember, role: "admin" | "member"): void {
    const target = role === "admin" ? "设为管理员" : "取消管理员";
    modal.confirm({
      title: target,
      content: `确定要将「${member.displayName || member.username}」${target}吗？团队必须至少保留一名管理员。`,
      okText: target,
      cancelText: "取消",
      onOk: async () => {
        try {
          await getApi().updateMemberRole(teamId, member.userId, role);
          message.success("角色已更新");
          await reload();
        } catch (error) {
          message.error(error instanceof Error ? error.message : "更新失败");
        }
      },
    });
  }

  const columns: ColumnsType<TeamMember> = [
    {
      title: "成员",
      key: "member",
      render: (_, record) => {
        const name = record.displayName || record.username;
        const showHandle = record.displayName !== "" && record.displayName !== record.username;
        return (
          <span className="tt-member-cell">
            <NameAvatar name={name} size={30} />
            <span className="tt-member-cell-text">
              <span>{name}</span>
              {showHandle ? (
                <Typography.Text className="tt-member-username" type="secondary">
                  @{record.username}
                </Typography.Text>
              ) : null}
            </span>
          </span>
        );
      },
    },
    { title: "角色", key: "role", render: (_, record) => <RoleTag role={record.role} /> },
    {
      title: "加入时间",
      dataIndex: "joinedAt",
      render: (value: string) => (
        <Typography.Text type="secondary">{formatDateTime(value)}</Typography.Text>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 200,
      render: (_, record) => (
        <Space size={4}>
          {record.role === "admin" ? (
            <Button size="small" type="link" onClick={() => handleChangeRole(record, "member")}>
              取消管理员
            </Button>
          ) : (
            <Button size="small" type="link" onClick={() => handleChangeRole(record, "admin")}>
              设为管理员
            </Button>
          )}
          <Button danger size="small" type="link" onClick={() => handleRemove(record)}>
            移除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div className="tt-toolbar-row">
        <Typography.Text type="secondary">
          共 {members.length} 位成员，成员账号由平台管理员创建
        </Typography.Text>
        <Button icon={<PlusOutlined />} onClick={() => setAddOpen(true)} type="primary">
          添加成员
        </Button>
      </div>
      <Table<TeamMember>
        className="tt-table"
        columns={columns}
        dataSource={members}
        loading={loading}
        pagination={false}
        rowKey="userId"
        size="middle"
      />
      <Modal
        cancelText="取消"
        confirmLoading={adding}
        okText="添加"
        onCancel={() => setAddOpen(false)}
        onOk={() => void handleAdd()}
        open={addOpen}
        title="添加成员"
        width={420}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="用户名"
            name="username"
            rules={[{ required: true, message: "请输入用户名" }]}
          >
            <Input maxLength={32} placeholder="对方在 TeamTerminal 的用户名" />
          </Form.Item>
        </Form>
        {addError ? <Alert showIcon type="error" message={addError} /> : null}
      </Modal>
    </div>
  );
}
