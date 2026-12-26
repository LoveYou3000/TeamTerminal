/** 登录页：用户名 + 密码。 */

import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { loginSchema } from "@tt/shared";
import type { InputRef } from "antd";
import { Alert, App, Button, Form, Input } from "antd";
import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { APP_VERSION, getApi, loginWithToken } from "../api/session";
import { AppLogo } from "../components/AppLogo";
import { useAppState } from "../state/AppStateContext";

interface LoginFormValues {
  username: string;
  password: string;
}

export function LoginPage() {
  const { message } = App.useApp();
  const { user, setUser } = useAppState();
  const navigate = useNavigate();
  const usernameRef = useRef<InputRef>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 登录失败时让卡片抖一下，动画结束后复位。 */
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    usernameRef.current?.focus();
  }, []);

  // 已登录直接进首页。
  if (user) {
    return <Navigate to="/" replace />;
  }

  function fail(text: string): void {
    setError(text);
    setShaking(true);
  }

  async function handleSubmit(values: LoginFormValues): Promise<void> {
    setError(null);
    const parsed = loginSchema.safeParse({ ...values, client: "client" });
    if (!parsed.success) {
      fail(parsed.error.issues[0]?.message ?? "请检查输入");
      return;
    }
    setSubmitting(true);
    try {
      const response = await getApi().login(parsed.data);
      if (!response.token) {
        fail("服务器未返回登录令牌");
        return;
      }
      await loginWithToken(response.token);
      setUser(response.user);
      message.success(`欢迎回来，${response.user.displayName || response.user.username}`);
      navigate("/", { replace: true });
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="tt-login">
      <div
        className={shaking ? "tt-login-card tt-login-card--shake" : "tt-login-card"}
        onAnimationEnd={() => setShaking(false)}
      >
        <div className="tt-login-brand">
          <AppLogo size={48} />
          <div>
            <div className="tt-login-name">TeamTerminal</div>
            <div className="tt-login-slogan">团队远程 Linux 终端管理器</div>
          </div>
        </div>
        <div className="tt-login-heading">登录</div>
        <div className="tt-login-hint">使用管理员分配的账号登录</div>
        <Form
          layout="vertical"
          requiredMark={false}
          size="large"
          onFinish={(values) => void handleSubmit(values)}
        >
          <Form.Item name="username" rules={[{ required: true, message: "请输入用户名" }]}>
            <Input
              autoComplete="username"
              placeholder="用户名"
              prefix={<UserOutlined />}
              ref={usernameRef}
            />
          </Form.Item>
          <Form.Item name="password" rules={[{ required: true, message: "请输入密码" }]}>
            <Input.Password
              autoComplete="current-password"
              placeholder="密码"
              prefix={<LockOutlined />}
            />
          </Form.Item>
          {error ? (
            <Alert showIcon type="error" message={error} className="tt-login-error" />
          ) : null}
          <Button block loading={submitting} htmlType="submit" type="primary">
            登录
          </Button>
        </Form>
        <div className="tt-login-footer">TeamTerminal 客户端 · v{APP_VERSION}</div>
      </div>
    </div>
  );
}
