/**
 * 终端页：xterm.js + SSH。
 * 流程：取连接信息 → fit 计算尺寸 → transport.connect；
 * 事件驱动：connected 聚焦、host-key 弹确认、closed 显示横幅并可重连。
 * 离开页面时断开会话并上报访问结束（各一次）。
 */

import {
  ArrowLeftOutlined,
  PoweroffOutlined,
  ReloadOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { SshEvent, Terminal as TerminalInfo } from "@tt/shared";
import { PERMISSION_LABELS } from "@tt/shared";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { Alert, App, Button, Flex, Space, Spin, Tag, Typography } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { getApi } from "../api/session";
import { chooseSshTransport, newSessionId } from "../ssh";

type Phase = "connecting" | "connected" | "closed";

/**
 * 让终端填满容器。FitAddon 按小数行高算行数，而渲染时每行像素会取整，
 * 实际高度可能比容器多出几像素，放不下时逐行回退。
 */
function fitToHost(term: Terminal, fit: FitAddon, host: HTMLElement): void {
  fit.fit();
  const element = term.element;
  if (!element) {
    return;
  }
  const style = getComputedStyle(host);
  const available =
    host.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  for (let attempt = 0; attempt < 4 && term.rows > 1; attempt += 1) {
    if (element.getBoundingClientRect().height <= available) {
      break;
    }
    term.resize(term.cols, term.rows - 1);
  }
}

export function TerminalPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { modal } = App.useApp();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const transportRef = useRef<ReturnType<typeof chooseSshTransport> | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const accessRef = useRef<{ accessId: string; ended: boolean } | null>(null);
  const endedRef = useRef(false);
  /** 是否已收到 connected 事件；连接建立前不发 resize。 */
  const connectedRef = useRef(false);
  /** 连接序号，见 connect()。 */
  const connectSeqRef = useRef(0);

  const [meta, setMeta] = useState<TerminalInfo | null>(null);
  const [phase, setPhase] = useState<Phase>("connecting");
  const [closedMessage, setClosedMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  /** 上报访问结束：无论 closed 还是离开页面，整个生命周期只调一次。 */
  const endAccess = useCallback(() => {
    if (endedRef.current) {
      return;
    }
    const access = accessRef.current;
    if (!access) {
      return;
    }
    endedRef.current = true;
    void getApi()
      .endTerminalAccess(access.accessId)
      .catch(() => {
        // 上报失败不影响界面
      });
  }, []);

  const handleEvent = useCallback(
    (expectedSessionId: string) => (event: SshEvent) => {
      // 忽略旧会话的事件（重连后残留）。
      if (event.sessionId !== expectedSessionId || event.sessionId !== sessionIdRef.current) {
        return;
      }
      switch (event.type) {
        case "connected": {
          connectedRef.current = true;
          setPhase("connected");
          setError(null);
          termRef.current?.focus();
          break;
        }
        case "host-key": {
          modal.confirm({
            title: "无法确认主机真实性",
            content: (
              <div>
                <p style={{ margin: 0 }}>
                  首次连接该主机，无法确认它的真实性。请核对指纹后决定是否继续。
                </p>
                <p style={{ margin: "8px 0 0" }}>
                  主机密钥类型：<Typography.Text code>{event.keyType}</Typography.Text>
                </p>
                <p style={{ margin: "4px 0 0" }}>
                  指纹：<Typography.Text code>{event.fingerprint}</Typography.Text>
                </p>
              </div>
            ),
            okText: "信任并继续",
            cancelText: "拒绝",
            onOk: () => {
              const sessionId = sessionIdRef.current;
              if (sessionId) {
                void transportRef.current?.trustHostKey(sessionId, true);
              }
            },
            onCancel: () => {
              const sessionId = sessionIdRef.current;
              if (sessionId) {
                void transportRef.current?.trustHostKey(sessionId, false);
              }
            },
          });
          break;
        }
        case "error": {
          setError(event.message);
          break;
        }
        case "closed": {
          connectedRef.current = false;
          setPhase("closed");
          setClosedMessage(event.message);
          endAccess();
          break;
        }
      }
    },
    [modal, endAccess],
  );

  /** 连接（或重连）：重新取连接信息，建立新会话。 */
  const connect = useCallback(async () => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) {
      return;
    }
    // 每次连接一个序号：等待取连接信息期间如果又发起了新连接或离开了页面，本次作废。
    const seq = ++connectSeqRef.current;
    // 先给旧会话的访问记录结账（幂等），再断开旧会话。
    endAccess();
    const previousSessionId = sessionIdRef.current;
    connectedRef.current = false;
    if (previousSessionId) {
      void transportRef.current?.disconnect(previousSessionId).catch(() => {});
      sessionIdRef.current = null;
    }
    endedRef.current = false;
    accessRef.current = null;
    setPhase("connecting");
    setError(null);
    setClosedMessage("");
    term.reset();

    try {
      const transport = chooseSshTransport();
      transportRef.current = transport;
      try {
        const { terminal: info } = await getApi().getTerminal(id);
        setMeta(info);
      } catch {
        // 元信息拿不到不阻塞连接，仅影响头部展示。
        setMeta(null);
      }
      const { credential } = await getApi().getTerminalCredential(id);
      if (seq !== connectSeqRef.current) {
        // 已作废：刚记下的连接记录立即结束，不建立会话。
        void getApi()
          .endTerminalAccess(credential.accessId)
          .catch(() => {});
        return;
      }
      accessRef.current = { accessId: credential.accessId, ended: false };

      const host = hostRef.current;
      try {
        if (host) {
          fitToHost(term, fit, host);
        } else {
          fit.fit();
        }
      } catch {
        // 容器尺寸异常时跳过，后续 ResizeObserver 会再触发。
      }
      const sessionId = newSessionId();
      sessionIdRef.current = sessionId;
      await transport.connect(
        {
          sessionId,
          address: credential.address,
          port: credential.port,
          username: credential.username,
          authKind: credential.authKind,
          secret: credential.secret,
          passphrase: credential.passphrase,
          cols: term.cols,
          rows: term.rows,
        },
        (data) => {
          termRef.current?.write(data);
        },
        handleEvent(sessionId),
      );
    } catch (cause) {
      if (seq !== connectSeqRef.current) {
        return;
      }
      setPhase("closed");
      setClosedMessage(cause instanceof Error ? cause.message : "无法发起连接");
      endAccess();
    }
  }, [id, handleEvent, endAccess]);

  // 挂载时创建 xterm 实例与 ResizeObserver；卸载时清理会话与访问记录。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
      fontSize: 13,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;

    const encoder = new TextEncoder();
    term.onData((data) => {
      const sessionId = sessionIdRef.current;
      if (sessionId) {
        void transportRef.current?.write(sessionId, encoder.encode(data)).catch(() => {});
      }
    });

    let frame = 0;
    let lastCols = 0;
    let lastRows = 0;
    const applySize = () => {
      frame = 0;
      try {
        fitToHost(term, fit, host);
      } catch {
        return;
      }
      // 尺寸没变就不发，避免 fit → 布局变化 → 再次触发监听的循环。
      if (term.cols === lastCols && term.rows === lastRows) {
        return;
      }
      lastCols = term.cols;
      lastRows = term.rows;
      const activeSessionId = sessionIdRef.current;
      if (activeSessionId && connectedRef.current && term.cols > 0 && term.rows > 0) {
        void transportRef.current?.resize(activeSessionId, term.cols, term.rows).catch(() => {});
      }
    };
    // ResizeObserver 回调里直接改布局会触发
    // "ResizeObserver loop completed with undelivered notifications"，推迟到下一帧处理。
    const observer = new ResizeObserver(() => {
      if (frame) {
        return;
      }
      frame = requestAnimationFrame(applySize);
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      if (frame) {
        cancelAnimationFrame(frame);
      }
      // 让还在等待取连接信息的流程作废。
      connectSeqRef.current += 1;
      const sessionId = sessionIdRef.current;
      if (sessionId) {
        void transportRef.current?.disconnect(sessionId).catch(() => {});
        sessionIdRef.current = null;
      }
      endAccess();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [endAccess]);

  // 首次连接。
  useEffect(() => {
    void connect();
  }, [connect]);

  function handleDisconnect(): void {
    const sessionId = sessionIdRef.current;
    if (sessionId) {
      void transportRef.current?.disconnect(sessionId).catch(() => {});
    }
  }

  function handleReconnect(): void {
    void connect();
  }

  const permissionTag = meta ? (
    <Tag color={meta.myPermission === "rw" ? "green" : "default"}>
      {PERMISSION_LABELS[meta.myPermission]}
    </Tag>
  ) : null;

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", position: "relative" }}>
      <Flex
        align="center"
        justify="space-between"
        gap={12}
        style={{
          padding: "10px 16px",
          borderBottom: "1px solid rgba(5,5,5,0.06)",
          background: "#fff",
          flexWrap: "wrap",
        }}
      >
        <Space>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate("/")}>
            返回
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {meta?.name ?? "终端"}
          </Typography.Title>
          {meta ? (
            <>
              <Typography.Text type="secondary">{`${meta.address}:${meta.port}`}</Typography.Text>
              <Tag icon={<UserOutlined />}>{meta.username}</Tag>
              {permissionTag}
            </>
          ) : null}
        </Space>
        <Space>
          <Button icon={<PoweroffOutlined />} onClick={handleDisconnect}>
            断开
          </Button>
          <Button icon={<ReloadOutlined />} onClick={handleReconnect}>
            重新连接
          </Button>
        </Space>
      </Flex>
      {error ? <Alert showIcon type="error" message={error} style={{ borderRadius: 0 }} /> : null}
      {phase === "closed" ? (
        <Alert
          showIcon
          type="warning"
          message={`连接已断开：${closedMessage || "未知原因"}`}
          action={
            <Button size="small" type="primary" onClick={handleReconnect}>
              重新连接
            </Button>
          }
          style={{ borderRadius: 0 }}
        />
      ) : null}
      {phase === "connecting" ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 64,
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
            zIndex: 10,
          }}
        >
          <Space>
            <Spin size="small" />
            <Typography.Text type="secondary">正在连接…</Typography.Text>
          </Space>
        </div>
      ) : null}
      <div
        ref={hostRef}
        style={{ flex: 1, minHeight: 0, padding: 8, background: "#000", overflow: "hidden" }}
      />
    </div>
  );
}
