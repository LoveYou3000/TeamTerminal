/** 服务器地址设置页：测试连接并保存；保存后跳登录页。 */

import { ApiOutlined } from "@ant-design/icons";
import { createApiClient, normalizeBaseUrl } from "@tt/shared";
import { Alert, App, Button, Card, Form, Input, Space, Typography } from "antd";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useAppState } from "../state/AppStateContext";
import { getServerUrl } from "../storage";

export function SetupPage() {
  const { message } = App.useApp();
  const { serverUrl, changeServer } = useAppState();
  const navigate = useNavigate();
  const [address, setAddress] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getServerUrl().then((stored) => {
      if (!cancelled) {
        setAddress(stored ?? "");
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function normalize(): string | null {
    try {
      return normalizeBaseUrl(address);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "地址无效");
      return null;
    }
  }

  async function handleTest(): Promise<void> {
    setError(null);
    const normalized = normalize();
    if (!normalized) {
      return;
    }
    setTesting(true);
    try {
      // 用一次性客户端探测，不影响当前会话。
      const health = await createApiClient({ baseUrl: normalized }).health();
      message.success(`连接成功：${health.name} v${health.version}`);
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "连接失败");
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(): Promise<void> {
    setError(null);
    const normalized = normalize();
    if (!normalized) {
      return;
    }
    setSaving(true);
    try {
      await changeServer(normalized);
      message.success("服务器地址已保存");
      navigate("/login", { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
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
      <Card style={{ width: 460 }}>
        <Space direction="vertical" size={4} style={{ width: "100%", marginBottom: 16 }}>
          <Typography.Title level={4} style={{ marginBottom: 0 }}>
            连接服务器
          </Typography.Title>
          <Typography.Text type="secondary">
            填写 TeamTerminal 服务器地址，例如 192.168.1.10:8080
          </Typography.Text>
        </Space>
        <Form layout="vertical">
          <Form.Item label="服务器地址">
            <Input
              addonBefore={<ApiOutlined />}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="http://192.168.1.10:8080"
              value={address}
            />
          </Form.Item>
          {error ? (
            <Alert showIcon type="error" message={error} style={{ marginBottom: 12 }} />
          ) : null}
          <Space>
            <Button loading={testing} onClick={() => void handleTest()}>
              测试连接
            </Button>
            <Button loading={saving} type="primary" onClick={() => void handleSave()}>
              保存并继续
            </Button>
          </Space>
        </Form>
        {serverUrl ? (
          <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
            当前地址：{serverUrl}
          </Typography.Paragraph>
        ) : null}
      </Card>
    </div>
  );
}
