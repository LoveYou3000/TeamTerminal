/** 标签栏：列出已打开的终端，点击切换，× 关闭。没有打开的终端时不渲染。 */

import { CloseOutlined } from "@ant-design/icons";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { terminalPath, useTerminalSessions } from "../state/TerminalSessionsContext";

export function TerminalTabs() {
  const { sessions, activeId, closeTerminal } = useTerminalSessions();
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement | null>(null);

  // 切换到的标签在可视范围外时滚进来。
  useEffect(() => {
    if (!activeId || !listRef.current) {
      return;
    }
    listRef.current
      .querySelector(`[data-terminal-id="${activeId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  if (sessions.length === 0) {
    return null;
  }

  return (
    <div className="tt-tabs">
      <div className="tt-tabs-list" ref={listRef} role="tablist">
        {sessions.map((session) => {
          const isActive = session.terminalId === activeId;
          const detail = session.meta
            ? `${session.name} · ${session.meta.address}:${session.meta.port} · ${session.meta.username}`
            : session.name;
          return (
            <div
              className={`tt-tab tt-phase--${session.phase}${isActive ? " tt-tab--active" : ""}`}
              data-terminal-id={session.terminalId}
              key={session.terminalId}
              onAuxClick={(event) => {
                // 中键关闭
                if (event.button === 1) {
                  event.preventDefault();
                  closeTerminal(session.terminalId);
                }
              }}
            >
              <button
                aria-selected={isActive}
                className="tt-tab-btn"
                onClick={() => void navigate(terminalPath(session.terminalId))}
                role="tab"
                title={detail}
                type="button"
              >
                <span className="tt-status-dot" />
                <span className="tt-tab-name">{session.name}</span>
              </button>
              <button
                aria-label={`关闭 ${session.name}`}
                className="tt-tab-close"
                onClick={() => closeTerminal(session.terminalId)}
                title="关闭"
                type="button"
              >
                <CloseOutlined />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
