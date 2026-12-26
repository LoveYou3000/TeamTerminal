/** 基于 Tauri IPC 的 SSH 实现（Rust 侧负责真正的 SSH 连接）。 */

import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  SshConnectParams,
  SshEvent,
  SshEventHandler,
  SshOutputHandler,
  SshTransport,
} from "@tt/shared";
import { TAURI_COMMANDS } from "@tt/shared";

/** Tauri 回传的输出可能是 ArrayBuffer / TypedArray / 普通数组，统一转成 Uint8Array。 */
function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    return Uint8Array.from(data, (byte) => Number(byte));
  }
  if (typeof data === "string") {
    return new TextEncoder().encode(data);
  }
  return new Uint8Array(0);
}

export const tauriTransport: SshTransport = {
  async connect(
    params: SshConnectParams,
    onOutput: SshOutputHandler,
    onEvent: SshEventHandler,
  ): Promise<void> {
    const outputChannel = new Channel<unknown>();
    outputChannel.onmessage = (data) => {
      onOutput(toUint8Array(data));
    };
    const eventChannel = new Channel<SshEvent>();
    eventChannel.onmessage = (event) => {
      onEvent(event);
    };
    await invoke(TAURI_COMMANDS.connect, {
      params,
      onOutput: outputChannel,
      onEvent: eventChannel,
    });
  },

  write(sessionId: string, data: Uint8Array): Promise<void> {
    return invoke(TAURI_COMMANDS.write, { sessionId, data });
  },

  resize(sessionId: string, cols: number, rows: number): Promise<void> {
    return invoke(TAURI_COMMANDS.resize, { sessionId, cols, rows });
  },

  trustHostKey(sessionId: string, accept: boolean): Promise<void> {
    return invoke(TAURI_COMMANDS.trust, { sessionId, accept });
  },

  disconnect(sessionId: string): Promise<void> {
    return invoke(TAURI_COMMANDS.disconnect, { sessionId });
  },
};
