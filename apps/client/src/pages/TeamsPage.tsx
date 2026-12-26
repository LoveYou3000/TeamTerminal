/** 我的团队：我加入的团队列表，可创建团队、切换团队、进入管理页。 */

import { PlusOutlined, SettingOutlined } from "@ant-design/icons";
import type { TeamCreateInput } from "@tt/shared";
import { collectZodIssues, teamCreateSchema } from "@tt/shared";
import { Alert, App, Button, Card, Empty, Form, Input, Modal, Space, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { getApi } from "../api/session";
import { RoleTag } from "../components/Badges";
import { useSession } from "../state/SessionContext";

interface TeamFormValues {
  name: string;
  description?: string;
}

export function TeamsPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { teams, teamsLoading, refreshTeams, switchTeam } = useSession();

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form] = Form.useForm<TeamFormValues>();

  const openCreate = useCallback(() => {
    setFormError(null);
    form.setFieldsValue({ name: "", description: "" });
    setCreateOpen(true);
  }, [form]);

  useEffect(() => {
    if (!createOpen) {
      form.resetFields();
    }
  }, [createOpen, form]);

  async function handleCreate(): Promise<void> {
    if (saving) {
      return;
    }
    const values = await form.validateFields().catch(() => null);
    if (!values) {
      return;
    }
    setFormError(null);
    const parsed = teamCreateSchema.safeParse({
      name: values.name,
      description: values.description ?? "",
    });
    if (!parsed.success) {
      setFormError(collectZodIssues(parsed.error)[0] ?? "表单校验失败");
      return;
    }
    setSaving(true);
    try {
      const input: TeamCreateInput = parsed.data;
      const { team } = await getApi().createTeam(input);
      message.success(`团队「${team.name}」已创建`);
      setCreateOpen(false);
      await refreshTeams();
      switchTeam(team.id);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "创建失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ padding: 24 }}>
      <Space
        align="center"
        style={{ marginBottom: 16, width: "100%", justifyContent: "space-between" }}
      >
        <Typography.Title level={4} style={{ margin: 0 }}>
          我的团队
        </Typography.Title>
        <Button icon={<PlusOutlined />} type="primary" onClick={openCreate}>
          创建团队
        </Button>
      </Space>
      {teams.length === 0 && !teamsLoading ? (
        <Empty description="你还没有加入任何团队。创建一个团队，再让成员加入吧。">
          <Button icon={<PlusOutlined />} type="primary" onClick={openCreate}>
            创建团队
          </Button>
        </Empty>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: 16,
          }}
        >
          {teams.map((team) => (
            <Card
              key={team.id}
              hoverable
              onClick={() => {
                switchTeam(team.id);
                void navigate("/");
              }}
              styles={{ body: { padding: 16 } }}
              title={team.name}
            >
              <Space direction="vertical" size={8} style={{ width: "100%" }}>
                <Space size={8}>
                  <RoleTag role={team.myRole} />
                  <Typography.Text type="secondary">成员 {team.memberCount}</Typography.Text>
                  <Typography.Text type="secondary">终端 {team.terminalCount}</Typography.Text>
                </Space>
                {team.description ? (
                  <Typography.Paragraph
                    type="secondary"
                    style={{ marginBottom: 0 }}
                    ellipsis={{ rows: 2 }}
                  >
                    {team.description}
                  </Typography.Paragraph>
                ) : null}
                <div>
                  {team.myRole === "admin" ? (
                    <Button
                      icon={<SettingOutlined />}
                      size="small"
                      onClick={(event) => {
                        event.stopPropagation();
                        void navigate(`/teams/${team.id}/settings`);
                      }}
                    >
                      管理
                    </Button>
                  ) : null}
                </div>
              </Space>
            </Card>
          ))}
        </div>
      )}
      <Modal
        cancelText="取消"
        confirmLoading={saving}
        okText="创建"
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
        open={createOpen}
        title="创建团队"
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="团队名称"
            name="name"
            rules={[{ required: true, message: "请输入团队名称" }]}
          >
            <Input maxLength={64} placeholder="例如：平台组" />
          </Form.Item>
          <Form.Item label="描述" name="description">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} placeholder="可选" />
          </Form.Item>
        </Form>
        {formError ? <Alert showIcon type="error" message={formError} /> : null}
      </Modal>
    </div>
  );
}
