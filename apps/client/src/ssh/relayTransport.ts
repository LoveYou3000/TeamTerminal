/**
 * 开发用的 SSH 实现：普通浏览器不能直接开 TCP，改走开发中继的 WebSocket。
 * 协议见 packages/shared/src/relay.ts；中继不校验主机指纹，也不会发 host-key 事件。
 */

import type {
  RelayServerMessage,
  SshConnectParams,
  SshEventHandler,
  SshOutputHandler,
  SshTransport,
} from "@tt/shared";
import { encodeBinary, RELAY_URL } from "@tt/shared";

interface RelaySession {
  ws: WebSocket;
  finished: boolean;
  onOutput: SshOutputHandler;
  onEvent: SshEventHandler;
}

const sessions = new Map<string, RelaySession>();

function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(0);
}

/** 结束会话：closed 事件只发一次。 */
function finishSession(sessionId: string, message: string): void {
  const session = sessions.get(sessionId);
  if (!session || session.finished) {
    return;
  }
  session.finished = true;
  session.onEvent({ type: "closed", sessionId, message });
  session.ws.close();
  sessions.delete(sessionId);
}

export const relayTransport: SshTransport = {
  connect(params: SshConnectParams, onOutput, onEvent): Promise<void> {
    const { sessionId } = params;
    let ws: WebSocket;
    try {
      ws = new WebSocket(RELAY_URL);
    } catch (error) {
      onEvent({
        type: "error",
        sessionId,
        message: `无法打开开发中继：${error instanceof Error ? error.message : String(error)}`,
      });
      onEvent({ type: "closed", sessionId, message: "开发中继不可用" });
      return Promise.resolve();
    }
    ws.binaryType = "arraybuffer";

    const session: RelaySession = { ws, finished: false, onOutput, onEvent };
    sessions.set(sessionId, session);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "connect", params }));
    };

    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") {
        let message: RelayServerMessage;
        try {
          message = JSON.parse(event.data) as RelayServerMessage;
        } catch {
          return;
        }
        switch (message.type) {
          case "connected":
            onEvent({ type: "connected", sessionId });
            break;
          case "error":
            onEvent({ type: "error", sessionId, message: message.message });
            break;
          case "closed":
            finishSession(sessionId, message.message);
            break;
        }
        return;
      }
      // 二进制帧是终端输出。
      onOutput(toUint8Array(event.data));
    };

    ws.onerror = () => {
      if (!session.finished) {
        onEvent({
          type: "error",
          sessionId,
          message: "无法连接开发中继，请先在仓库根目录运行 bun run dev:relay",
        });
      }
    };

    ws.onclose = () => {
      finishSession(sessionId, "与开发中继的连接已断开");
    };

    return Promise.resolve();
  },

  async write(sessionId: string, data: Uint8Array): Promise<void> {
    const session = sessions.get(sessionId);
    if (!session || session.finished || session.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    session.ws.send(JSON.stringify({ type: "write", data: encodeBinary(data) }));
  },

  async resize(sessionId: string, cols: number, rows: number): Promise<void> {
    const session = sessions.get(sessionId);
    if (!session || session.finished || session.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    session.ws.send(JSON.stringify({ type: "resize", cols, rows }));
  },

  // 中继不产生 host-key 事件，无需处理。
  async trustHostKey(): Promise<void> {},

  disconnect(sessionId: string): Promise<void> {
    const session = sessions.get(sessionId);
    if (!session) {
      return Promise.resolve();
    }
    if (!session.finished && session.ws.readyState === WebSocket.OPEN) {
      session.ws.send(JSON.stringify({ type: "disconnect" }));
    }
    finishSession(sessionId, "已断开连接");
    return Promise.resolve();
  },
};
