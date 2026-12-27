/**
 * 终端页：显示当前标签对应的终端。
 * xterm 实例和 SSH 连接由 TerminalSessionsProvider 持有，这里只负责把它的宿主元素挪进视图、
 * 渲染头部和状态提示；离开页面时连接不断（见 TerminalSessionsContext）。
 */

import {
  ArrowLeftOutlined,
  CodeOutlined,
  PoweroffOutlined,
  ReloadOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { Alert, Button, Space, Spin, Tag, Typography } from "antd";
import { useEffect, useRef } from "react";
import { useNavigate, useParams } from "react-router";
import { PermissionTag } from "../components/Badges";
import { useTerminalSessions } from "../state/TerminalSessionsContext";
import type { TerminalPhase } from "../terminal/TerminalSession";

const STATUS_LABELS: Record<TerminalPhase, string> = {
  connecting: "正在连接…",
  connected: "已连接",
  closed: "已断开",
};

export function TerminalPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { sessions, openTerminalById, reconnect, disconnect, attach } = useTerminalSessions();
  const session = sessions.find((item) => item.terminalId === id) ?? null;
  const areaRef = useRef<HTMLDivElement | null>(null);

  // 直接进入 #/terminal/:id（刷新后、或标签已关闭的旧地址）：没有会话就开一个。
  // 只在路由参数变化时执行：关闭当前标签后这里会先短暂出现「没有会话」的状态，不能在那时重建。
  useEffect(() => {
    if (id) {
      openTerminalById(id);
    }
  }, [id, openTerminalById]);

  // 进入时把这个终端挪进视图，离开时挪回停放区。只依赖 id：状态快照更新不该触发重新挂载。
  const activeTerminalId = session?.terminalId ?? null;
  useEffect(() => {
    const area = areaRef.current;
    if (!area || !activeTerminalId) {
      return;
    }
    return attach(activeTerminalId, area);
  }, [activeTerminalId, attach]);

  function handleDisconnect(): void {
    if (id) {
      disconnect(id);
    }
  }

  function handleReconnect(): void {
    if (id) {
      reconnect(id);
    }
  }

  const phase = session?.phase ?? "connecting";
  const meta = session?.meta ?? null;

  return (
    <div className="tt-term">
      <div className="tt-term-header">
        <div className="tt-term-header-main">
          <Button
            aria-label="返回"
            icon={<ArrowLeftOutlined />}
            onClick={() => void navigate("/")}
          />
          <span className="tt-term-icon">
            <CodeOutlined />
          </span>
          <Typography.Title className="tt-term-title" level={5}>
            {session?.name ?? "终端"}
          </Typography.Title>
          {meta ? (
            <>
              <Typography.Text code>{`${meta.address}:${meta.port}`}</Typography.Text>
              <Tag bordered={false} icon={<UserOutlined />}>
                {meta.username}
              </Tag>
              <PermissionTag permission={meta.myPermission} />
            </>
          ) : null}
        </div>
        <Space>
          <span className={`tt-status tt-status--${phase} tt-phase--${phase}`}>
            <span className="tt-status-dot" />
            {STATUS_LABELS[phase]}
          </span>
          <Button
            disabled={phase !== "connected"}
            icon={<PoweroffOutlined />}
            onClick={handleDisconnect}
          >
            断开
          </Button>
          <Button
            disabled={phase === "connecting"}
            icon={<ReloadOutlined />}
            onClick={handleReconnect}
          >
            重新连接
          </Button>
        </Space>
      </div>
      {session?.error ? <Alert banner showIcon type="error" message={session.error} /> : null}
      {phase === "closed" ? (
        <Alert
          banner
          showIcon
          type="warning"
          message={`连接已断开：${session?.closedMessage || "未知原因"}`}
          action={
            <Button size="small" type="primary" onClick={handleReconnect}>
              重新连接
            </Button>
          }
        />
      ) : null}
      {phase === "connecting" ? (
        <div className="tt-term-overlay">
          <Spin size="small" />
          <span>正在连接…</span>
        </div>
      ) : null}
      <div className="tt-term-area" ref={areaRef} />
    </div>
  );
}
