import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { loginSchema } from "@tt/shared";
import { Alert, Button, Card, Form, Input, Typography } from "antd";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, getErrorMessage } from "../api/client";
import { useAuth } from "../auth";
import { validateWithSchema } from "../utils/validate";

interface LoginFormValues {
  username?: string;
  password?: string;
}

export function LoginPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 已登录（cookie 会话仍有效）时直接进入首页
  useEffect(() => {
    if (user !== null) {
      navigate("/", { replace: true });
      return;
    }
    let cancelled = false;
    api
      .me()
      .then((res) => {
        if (!cancelled) {
          setUser(res.user);
        }
      })
      .catch(() => {
        // 未登录或会话已失效，停留在登录页
      });
    return () => {
      cancelled = true;
    };
  }, [user, setUser, navigate]);

  const handleFinish = async (values: LoginFormValues) => {
    const parsed = validateWithSchema(loginSchema, {
      username: values.username ?? "",
      password: values.password ?? "",
      client: "web",
    });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.login(parsed.data);
      setUser(res.user);
      navigate("/", { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <Card style={{ width: 360 }}>
        <Typography.Title level={4} style={{ marginBottom: 4, textAlign: "center" }}>
          TeamTerminal
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ textAlign: "center" }}>
          平台管理后台
        </Typography.Paragraph>
        {error ? (
          <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />
        ) : null}
        <Form<LoginFormValues> layout="vertical" onFinish={(values) => void handleFinish(values)}>
          <Form.Item name="username" label="用户名" required>
            <Input autoComplete="username" placeholder="用户名" prefix={<UserOutlined />} />
          </Form.Item>
          <Form.Item name="password" label="密码" required>
            <Input.Password
              autoComplete="current-password"
              placeholder="密码"
              prefix={<LockOutlined />}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>
            登录
          </Button>
        </Form>
      </Card>
    </div>
  );
}
