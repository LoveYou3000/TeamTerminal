/**
 * 开发用的 SSH 中继：让 client 界面能在普通浏览器里调试。
 *
 *   bun run dev:relay                # ws://127.0.0.1:2422/ssh
 *
 * 浏览器不能直接开 TCP 连接，所以由它代为连接目标主机并转发数据。
 * 它只为开发服务：不校验主机指纹，只监听回环地址，不记录任何内容。
 */

import type { RelayClientMessage, RelayServerMessage, SshConnectParams } from "@tt/shared";
import { RELAY_URL } from "@tt/shared";
import type { ClientChannel, ConnectConfig, HostVerifier } from "ssh2";
import { Client } from "ssh2";

interface RelayState {
  client: Client | null;
  stream: ClientChannel | null;
  finished: boolean;
}

const acceptAnyHost: HostVerifier = () => true;

function send(ws: Bun.ServerWebSocket<RelayState>, message: RelayServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function finish(ws: Bun.ServerWebSocket<RelayState>, message: RelayServerMessage): void {
  const state = ws.data;
  if (state.finished) {
    return;
  }
  state.finished = true;
  send(ws, message);
  state.stream?.close();
  state.client?.end();
  state.stream = null;
  state.client = null;
  ws.close();
}

function connect(ws: Bun.ServerWebSocket<RelayState>, params: SshConnectParams): void {
  const state = ws.data;
  const config: ConnectConfig = {
    host: params.address,
    port: params.port,
    username: params.username,
    readyTimeout: 15_000,
    hostVerifier: acceptAnyHost,
    keepaliveInterval: 15_000,
  };
  if (params.authKind === "password") {
    config.password = params.secret;
  } else {
    config.privateKey = params.secret;
    if (params.passphrase) {
      config.passphrase = params.passphrase;
    }
  }

  const client = new Client();
  state.client = client;

  client.on("error", (error) => finish(ws, { type: "error", message: error.message }));
  client.on("close", () => finish(ws, { type: "closed", message: "连接已关闭" }));
  client.on("ready", () => {
    client.shell(
      { term: "xterm-256color", cols: params.cols, rows: params.rows },
      (error, stream) => {
        if (error) {
          finish(ws, { type: "error", message: error.message });
          return;
        }
        state.stream = stream;
        stream.on("data", (data: Buffer) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(data);
          }
        });
        stream.on("close", () => finish(ws, { type: "closed", message: "远程会话已结束" }));
        stream.stderr.on("data", (data: Buffer) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(data);
          }
        });
        send(ws, { type: "connected" });
      },
    );
  });
  client.connect(config);
}

const server = Bun.serve<RelayState>({
  hostname: "127.0.0.1",
  port: 2422,
  fetch(request, upgradeServer) {
    const isSsh = new URL(request.url).pathname === "/ssh";
    if (isSsh) {
      upgradeServer.upgrade(request, { data: { client: null, stream: null, finished: false } });
      return undefined as never;
    }
    return new Response("Not found", { status: 404 });
  },
  websocket: {
    message(ws, message) {
      if (typeof message !== "string") {
        return;
      }
      let parsed: RelayClientMessage;
      try {
        parsed = JSON.parse(message) as RelayClientMessage;
      } catch {
        finish(ws, { type: "error", message: "无效的控制消息" });
        return;
      }
      const state = ws.data;
      switch (parsed.type) {
        case "connect":
          connect(ws, parsed.params);
          break;
        case "write":
          state.stream?.write(Buffer.from(parsed.data, "base64"));
          break;
        case "resize":
          state.stream?.setWindow(parsed.rows, parsed.cols, 0, 0);
          break;
        case "disconnect":
          finish(ws, { type: "closed", message: "已断开连接" });
          break;
      }
    },
    close(ws) {
      const state = ws.data;
      state.stream?.close();
      state.client?.end();
    },
  },
});

void server;
console.log(`[relay] 开发中继已启动：${RELAY_URL}`);
console.log("[relay] 仅供开发调试，不校验主机指纹。Ctrl+C 退出。");
