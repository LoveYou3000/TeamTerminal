/** 终端详情抽屉：展示全部字段；密码 / 私钥需点击「显示」才调接口获取。 */

import { CodeOutlined, PoweroffOutlined } from "@ant-design/icons";
import type { Terminal, TerminalCredential } from "@tt/shared";
import { App, Button, Descriptions, Drawer, Space, Spin, Tag, Typography } from "antd";
import { useState } from "react";
import { getApi } from "../api/session";
import { formatDateTime } from "../lib/format";
import { PermissionTag } from "./Badges";

const AUTH_KIND_LABELS = { password: "密码", private_key: "私钥" } as const;

export interface TerminalDetailDrawerProps {
  terminal: Terminal | null;
  open: boolean;
  onClose: () => void;
  onConnect: (terminal: Terminal) => void;
}

export function TerminalDetailDrawer({
  terminal,
  open,
  onClose,
  onConnect,
}: TerminalDetailDrawerProps) {
  const { message } = App.useApp();
  const [credential, setCredential] = useState<TerminalCredential | null>(null);
  const [loading, setLoading] = useState(false);
  const [revealed, setRevealed] = useState(false);

  // 切换终端或关闭时清掉已取到的连接信息（React 官方推荐的 props 变化时调整状态写法）。
  const terminalKey = open ? (terminal?.id ?? null) : null;
  const [lastKey, setLastKey] = useState<string | null>(terminalKey);
  if (lastKey !== terminalKey) {
    setLastKey(terminalKey);
    if (credential !== null) {
      setCredential(null);
    }
    if (revealed) {
      setRevealed(false);
    }
  }

  async function handleReveal(): Promise<void> {
    if (!terminal || loading) {
      return;
    }
    setLoading(true);
    try {
      const { credential: fetched } = await getApi().getTerminalCredential(terminal.id);
      setCredential(fetched);
      setRevealed(true);
    } catch (error) {
      setRevealed(false);
      message.error(error instanceof Error ? error.message : "获取连接信息失败");
    } finally {
      setLoading(false);
    }
  }

  const secretText = revealed && credential ? credential.secret : "••••••";
  const isKey = (terminal?.authKind ?? "password") === "private_key";

  return (
    <Drawer
      footer={
        terminal ? (
          <Button
            block
            icon={<PoweroffOutlined />}
            size="large"
            type="primary"
            onClick={() => onConnect(terminal)}
          >
            连接
          </Button>
        ) : null
      }
      onClose={onClose}
      open={open}
      title="终端详情"
      width={560}
    >
      {terminal ? (
        <>
          <div className="tt-drawer-hero">
            <span className="tt-term-icon">
              <CodeOutlined />
            </span>
            <div className="tt-drawer-hero-text">
              <div className="tt-drawer-hero-name">{terminal.name}</div>
              <Typography.Text className="tt-drawer-hero-sub" code>
                {`${terminal.address}:${terminal.port}`}
              </Typography.Text>
            </div>
          </div>
          <Descriptions
            bordered
            className="tt-desc"
            column={1}
            // WebKit 的自动表格布局会把中文标签折成两行（「认证方 / 式」），这里固定不换行
            labelStyle={{ whiteSpace: "nowrap" }}
            items={[
              { key: "username", label: "用户名", children: terminal.username },
              {
                key: "authKind",
                label: "认证方式",
                children: AUTH_KIND_LABELS[terminal.authKind],
              },
              {
                key: "secret",
                label: isKey ? "私钥" : "密码",
                children: (
                  <Space direction="vertical" style={{ width: "100%" }} size={4}>
                    {isKey && revealed && credential ? (
                      <Typography.Paragraph
                        copyable
                        style={{ marginBottom: 0, maxWidth: 380, whiteSpace: "pre-wrap" }}
                      >
                        <Typography.Text code style={{ fontSize: 12, wordBreak: "break-all" }}>
                          {secretText}
                        </Typography.Text>
                      </Typography.Paragraph>
                    ) : (
                      <Typography.Text code>{secretText}</Typography.Text>
                    )}
                    {revealed && credential?.passphrase ? (
                      <Typography.Text type="secondary">
                        口令：{credential.passphrase}
                      </Typography.Text>
                    ) : null}
                    <Button
                      disabled={revealed}
                      loading={loading}
                      size="small"
                      onClick={() => void handleReveal()}
                    >
                      {revealed ? "已显示" : "显示"}
                    </Button>
                  </Space>
                ),
              },
              {
                key: "tags",
                label: "标签",
                children:
                  terminal.tags.length > 0 ? (
                    <Space size={[4, 4]} wrap>
                      {terminal.tags.map((tag) => (
                        <Tag bordered={false} key={tag.id}>
                          {tag.name}
                        </Tag>
                      ))}
                    </Space>
                  ) : (
                    "-"
                  ),
              },
              { key: "notes", label: "备注", children: terminal.notes || "-" },
              {
                key: "creator",
                label: "创建人",
                children: terminal.createdBy.displayName || terminal.createdBy.username,
              },
              {
                key: "permission",
                label: "我的权限",
                children: <PermissionTag permission={terminal.myPermission} />,
              },
              { key: "updated", label: "更新时间", children: formatDateTime(terminal.updatedAt) },
            ]}
            size="small"
          />
        </>
      ) : (
        <Spin />
      )}
    </Drawer>
  );
}
