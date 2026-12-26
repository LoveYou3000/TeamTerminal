/** 个人中心：修改密码、版本与关于。 */

import { changePasswordSchema, collectZodIssues } from "@tt/shared";
import { Alert, App, Button, Card, Form, Input, Tag, Typography } from "antd";
import { useState } from "react";
import { APP_VERSION, getApi } from "../api/session";
import { AppLogo } from "../components/AppLogo";
import { NameAvatar } from "../components/NameAvatar";
import { PageHeader } from "../components/PageHeader";
import { formatDateTime } from "../lib/format";
import { useAppState } from "../state/AppStateContext";

interface ChangePasswordFormValues {
  oldPassword: string;
  newPassword: string;
  confirm: string;
}

export function MePage() {
  const { message } = App.useApp();
  const { user } = useAppState();
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form] = Form.useForm<ChangePasswordFormValues>();

  async function handleChangePassword(): Promise<void> {
    if (submitting) {
      return;
    }
    const values = await form.validateFields().catch(() => null);
    if (!values) {
      return;
    }
    setFormError(null);
    if (values.newPassword !== values.confirm) {
      setFormError("两次输入的新密码不一致");
      return;
    }
    const parsed = changePasswordSchema.safeParse({
      oldPassword: values.oldPassword,
      newPassword: values.newPassword,
    });
    if (!parsed.success) {
      setFormError(collectZodIssues(parsed.error)[0] ?? "表单校验失败");
      return;
    }
    setSubmitting(true);
    try {
      await getApi().changePassword(parsed.data);
      message.success("密码已修改");
      form.resetFields();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "修改失败");
    } finally {
      setSubmitting(false);
    }
  }

  const displayName = user?.displayName || user?.username || "";

  return (
    <div className="tt-page tt-page--narrow">
      <PageHeader subtitle="管理你的账号与登录密码" title="个人中心" />
      <div className="tt-stack">
        {user ? (
          <Card className="tt-card">
            <div className="tt-profile">
              <NameAvatar name={displayName} shape="circle" size={64} />
              <div>
                <div className="tt-profile-name">{displayName}</div>
                <div className="tt-profile-meta">
                  <span>@{user.username}</span>
                  {user.isPlatformAdmin ? (
                    <Tag bordered={false} color="warning">
                      平台管理员
                    </Tag>
                  ) : null}
                  <span className="tt-dot-sep">·</span>
                  <span>创建于 {formatDateTime(user.createdAt)}</span>
                </div>
              </div>
            </div>
          </Card>
        ) : null}

        <div className="tt-grid-2">
          <Card className="tt-card" title="修改密码">
            <Form form={form} layout="vertical">
              <Form.Item
                label="当前密码"
                name="oldPassword"
                rules={[{ required: true, message: "请输入当前密码" }]}
              >
                <Input.Password autoComplete="current-password" placeholder="请输入当前密码" />
              </Form.Item>
              <Form.Item
                label="新密码"
                name="newPassword"
                rules={[{ required: true, message: "请输入新密码" }]}
              >
                <Input.Password autoComplete="new-password" placeholder="至少 6 位" />
              </Form.Item>
              <Form.Item
                label="确认新密码"
                name="confirm"
                rules={[{ required: true, message: "请再次输入新密码" }]}
              >
                <Input.Password autoComplete="new-password" placeholder="再次输入新密码" />
              </Form.Item>
              {formError ? (
                <Alert showIcon type="error" message={formError} style={{ marginBottom: 16 }} />
              ) : null}
              <Button
                loading={submitting}
                onClick={() => void handleChangePassword()}
                type="primary"
              >
                保存新密码
              </Button>
            </Form>
          </Card>

          <Card className="tt-card" title="关于">
            <div className="tt-about">
              <div className="tt-about-head">
                <AppLogo size={40} />
                <div>
                  <div className="tt-about-name">TeamTerminal</div>
                  <Typography.Text type="secondary">客户端 v{APP_VERSION}</Typography.Text>
                </div>
              </div>
              <Typography.Paragraph style={{ marginBottom: 0 }} type="secondary">
                团队远程 Linux 终端管理器。连接信息保存在服务器上，客户端直接 SSH 连接目标主机；
                取用连接信息会在服务器留下连接记录。
              </Typography.Paragraph>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
