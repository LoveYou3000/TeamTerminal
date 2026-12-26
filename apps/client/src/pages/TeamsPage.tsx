/** 我的团队：我加入的团队列表，可创建团队、切换团队、进入管理页。 */

import { CodeOutlined, PlusOutlined, SettingOutlined, TeamOutlined } from "@ant-design/icons";
import type { TeamCreateInput } from "@tt/shared";
import { collectZodIssues, teamCreateSchema } from "@tt/shared";
import { Alert, App, Button, Card, Empty, Form, Input, Modal, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { getApi } from "../api/session";
import { RoleTag } from "../components/Badges";
import { NameAvatar } from "../components/NameAvatar";
import { PageHeader } from "../components/PageHeader";
import { useSession } from "../state/SessionContext";

interface TeamFormValues {
  name: string;
  description?: string;
}

export function TeamsPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { teams, teamsLoading, refreshTeams, switchTeam, currentTeamId } = useSession();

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

  function enterTeam(teamId: string): void {
    switchTeam(teamId);
    void navigate("/");
  }

  return (
    <div className="tt-page">
      <PageHeader
        extra={
          <Button icon={<PlusOutlined />} type="primary" onClick={openCreate}>
            创建团队
          </Button>
        }
        subtitle={
          teams.length === 0
            ? "创建团队后即可保存终端，并邀请成员加入"
            : `共 ${teams.length} 个团队，点击卡片即可切换`
        }
        title="我的团队"
      />

      {teams.length === 0 && !teamsLoading ? (
        <Card className="tt-card" styles={{ body: { padding: 0 } }}>
          <div className="tt-empty">
            <Empty
              description="你还没有加入任何团队。创建一个团队，再让成员加入吧。"
              image={Empty.PRESENTED_IMAGE_SIMPLE}
            >
              <Button icon={<PlusOutlined />} type="primary" onClick={openCreate}>
                创建团队
              </Button>
            </Empty>
          </div>
        </Card>
      ) : (
        <div className="tt-team-grid">
          {teams.map((team) => {
            const active = team.id === currentTeamId;
            return (
              <Card
                className={active ? "tt-team-card tt-team-card--active" : "tt-team-card"}
                hoverable
                key={team.id}
                styles={{ body: { padding: 20 } }}
                onClick={() => enterTeam(team.id)}
              >
                <div className="tt-team-card-head">
                  <NameAvatar name={team.name} size={42} />
                  <div className="tt-team-card-title">
                    <div className="tt-team-card-name">{team.name}</div>
                    <div>
                      <RoleTag role={team.myRole} />
                    </div>
                  </div>
                  {active ? <span className="tt-team-card-current">当前团队</span> : null}
                </div>
                <Typography.Paragraph
                  className="tt-team-card-desc"
                  ellipsis={{ rows: 2 }}
                  type="secondary"
                >
                  {team.description || "暂无描述"}
                </Typography.Paragraph>
                <div className="tt-team-card-stats">
                  <span>
                    <TeamOutlined />
                    {team.memberCount} 位成员
                  </span>
                  <span>
                    <CodeOutlined />
                    {team.terminalCount} 个终端
                  </span>
                </div>
                <div className="tt-team-card-foot">
                  <Typography.Text className="tt-team-card-hint" type="secondary">
                    {active ? "正在查看这个团队" : "点击切换到该团队"}
                  </Typography.Text>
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
              </Card>
            );
          })}
          <Card
            className="tt-team-card tt-team-card--new"
            hoverable
            onClick={openCreate}
            styles={{ body: { padding: 20 } }}
          >
            <PlusOutlined />
            创建新团队
          </Card>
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
