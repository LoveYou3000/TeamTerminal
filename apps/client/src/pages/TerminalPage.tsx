/**
 * 终端页：xterm.js + SSH。
 * 流程：取连接信息 → fit 计算尺寸 → transport.connect；
 * 事件驱动：connected 聚焦、host-key 弹确认、closed 显示横幅并可重连。
 * 离开页面时断开会话并上报访问结束（各一次）。
 */

import {
  ArrowLeftOutlined,
  CodeOutlined,
  PoweroffOutlined,
  ReloadOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { SshEvent, Terminal as TerminalInfo } from "@tt/shared";
import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";
import { Alert, App, Button, Space, Spin, Tag, Typography } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { getApi } from "../api/session";
import { PermissionTag } from "../components/Badges";
import { chooseSshTransport, newSessionId } from "../ssh";

type Phase = "connecting" | "connected" | "closed";

const STATUS_LABELS: Record<Phase, string> = {
  connecting: "正在连接…",
  connected: "已连接",
  closed: "已断开",
};

/** 终端配色（深色），背景色与 styles.css 的 --tt-term-bg 一致。 */
const TERM_BG = "#0d1117";
const XTERM_THEME: ITheme = {
  background: TERM_BG,
  foreground: "#c9d1d9",
  cursor: "#58a6ff",
  cursorAccent: TERM_BG,
  selectionBackground: "rgba(56, 139, 253, 0.4)",
  black: "#484f58",
  red: "#ff7b72",
  green: "#7ee787",
  yellow: "#e3b341",
  blue: "#79c0ff",
  magenta: "#d2a8ff",
  cyan: "#56d4dd",
  white: "#b1bac4",
  brightBlack: "#6e7681",
  brightRed: "#ffa197",
  brightGreen: "#56d364",
  brightYellow: "#e3b341",
  brightBlue: "#a5d6ff",
  brightMagenta: "#dcbdfb",
  brightCyan: "#b3f0ff",
  brightWhite: "#f0f6fc",
};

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
      fontFamily:
        "'JetBrains Mono', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
      fontSize: 13,
      scrollback: 5000,
      theme: XTERM_THEME,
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
            {meta?.name ?? "终端"}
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
          <span className={`tt-status tt-status--${phase}`}>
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
      {error ? <Alert banner showIcon type="error" message={error} /> : null}
      {phase === "closed" ? (
        <Alert
          banner
          showIcon
          type="warning"
          message={`连接已断开：${closedMessage || "未知原因"}`}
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
      <div ref={hostRef} className="tt-term-host" />
    </div>
  );
}
