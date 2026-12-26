/** 登录页：用户名 + 密码；展示当前服务器地址并提供「更换」。 */

import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { loginSchema } from "@tt/shared";
import { Alert, App, Button, Card, Form, Input, Space, Typography } from "antd";
import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { getApi, loginWithToken } from "../api/session";
import { useAppState } from "../state/AppStateContext";

interface LoginFormValues {
  username: string;
  password: string;
}

export function LoginPage() {
  const { message } = App.useApp();
  const { serverUrl, user, setUser } = useAppState();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 已登录直接进首页。
  if (user) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(values: LoginFormValues): Promise<void> {
    setError(null);
    const parsed = loginSchema.safeParse({ ...values, client: "client" });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "请检查输入");
      return;
    }
    if (!serverUrl) {
      navigate("/setup", { replace: true });
      return;
    }
    setSubmitting(true);
    try {
      const response = await getApi().login(parsed.data);
      if (!response.token) {
        setError("服务器未返回登录令牌");
        return;
      }
      await loginWithToken(response.token);
      setUser(response.user);
      message.success(`欢迎回来，${response.user.displayName || response.user.username}`);
      navigate("/", { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <Card style={{ width: 400 }}>
        <Space direction="vertical" size={4} style={{ width: "100%", marginBottom: 16 }}>
          <Typography.Title level={4} style={{ marginBottom: 0 }}>
            登录 TeamTerminal
          </Typography.Title>
          <Space size={4}>
            <Typography.Text type="secondary">服务器：</Typography.Text>
            <Typography.Text>{serverUrl ?? "未配置"}</Typography.Text>
            <Button size="small" type="link" onClick={() => navigate("/setup")}>
              更换
            </Button>
          </Space>
        </Space>
        <Form layout="vertical" onFinish={(values) => void handleSubmit(values)}>
          <Form.Item name="username" rules={[{ required: true, message: "请输入用户名" }]}>
            <Input autoComplete="username" placeholder="用户名" prefix={<UserOutlined />} />
          </Form.Item>
          <Form.Item name="password" rules={[{ required: true, message: "请输入密码" }]}>
            <Input.Password
              autoComplete="current-password"
              placeholder="密码"
              prefix={<LockOutlined />}
            />
          </Form.Item>
          {error ? (
            <Alert showIcon type="error" message={error} style={{ marginBottom: 12 }} />
          ) : null}
          <Button block loading={submitting} htmlType="submit" type="primary">
            登录
          </Button>
        </Form>
      </Card>
    </div>
  );
}
