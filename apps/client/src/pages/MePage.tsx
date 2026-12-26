/** 个人中心：修改密码、服务器地址、版本与关于。 */

import { ApiOutlined, InfoCircleOutlined } from "@ant-design/icons";
import { changePasswordSchema, collectZodIssues } from "@tt/shared";
import { Alert, App, Button, Card, Form, Input, Space, Typography } from "antd";
import { useState } from "react";
import { useNavigate } from "react-router";
import { APP_VERSION, getApi } from "../api/session";
import { useAppState } from "../state/AppStateContext";

interface ChangePasswordFormValues {
  oldPassword: string;
  newPassword: string;
  confirm: string;
}

export function MePage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { user, serverUrl } = useAppState();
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

  return (
    <div style={{ padding: 24, maxWidth: 640 }}>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          个人中心
        </Typography.Title>

        <Card title="修改密码">
          <Form form={form} layout="vertical" style={{ maxWidth: 360 }}>
            <Form.Item
              label="当前密码"
              name="oldPassword"
              rules={[{ required: true, message: "请输入当前密码" }]}
            >
              <Input.Password autoComplete="current-password" />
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
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            {formError ? (
              <Alert showIcon type="error" message={formError} style={{ marginBottom: 12 }} />
            ) : null}
            <Button loading={submitting} onClick={() => void handleChangePassword()} type="primary">
              保存
            </Button>
          </Form>
        </Card>

        <Card title="服务器">
          <Space direction="vertical" size={8}>
            <Space size={8}>
              <ApiOutlined />
              <Typography.Text>{serverUrl ?? "未配置"}</Typography.Text>
            </Space>
            <Button onClick={() => navigate("/setup")}>更换服务器</Button>
          </Space>
        </Card>

        <Card title="关于">
          <Space direction="vertical" size={8}>
            <Space size={8}>
              <InfoCircleOutlined />
              <Typography.Text>TeamTerminal 客户端 v{APP_VERSION}</Typography.Text>
            </Space>
            <Typography.Text type="secondary">
              团队远程 Linux 终端管理器。连接信息保存在服务器上，客户端直接 SSH 连接目标主机；
              取用连接信息会在服务器留下连接记录。
            </Typography.Text>
            {user ? (
              <Typography.Text type="secondary">
                当前账号：{user.displayName || user.username}（{user.username}）
              </Typography.Text>
            ) : null}
          </Space>
        </Card>
      </Space>
    </div>
  );
}
