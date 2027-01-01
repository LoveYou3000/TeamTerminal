/** 基于 Tauri IPC 的 SFTP 实现（Rust 侧在终端会话的连接上开 sftp 子系统通道，见 src-tauri/src/sftp.rs）。 */

import { Channel, invoke } from "@tauri-apps/api/core";
import type { SftpEntry, SftpTransferEvent, SftpTransport } from "@tt/shared";
import { TAURI_COMMANDS } from "@tt/shared";

export const tauriSftpTransport: SftpTransport = {
  open(sessionId) {
    return invoke<{ home: string }>(TAURI_COMMANDS.sftpOpen, { sessionId });
  },

  list(sessionId, path) {
    return invoke<SftpEntry[]>(TAURI_COMMANDS.sftpList, { sessionId, path });
  },

  mkdir(sessionId, path) {
    return invoke(TAURI_COMMANDS.sftpMkdir, { sessionId, path });
  },

  rename(sessionId, from, to) {
    return invoke(TAURI_COMMANDS.sftpRename, { sessionId, from, to });
  },

  remove(sessionId, path) {
    return invoke(TAURI_COMMANDS.sftpRemove, { sessionId, path });
  },

  exists(sessionId, path) {
    return invoke<boolean>(TAURI_COMMANDS.sftpExists, { sessionId, path });
  },

  download(sessionId, remotePath, localPath, overwrite, transferId, onEvent) {
    const channel = new Channel<SftpTransferEvent>();
    channel.onmessage = onEvent;
    return invoke(TAURI_COMMANDS.sftpDownload, {
      sessionId,
      remotePath,
      localPath,
      overwrite,
      transferId,
      onEvent: channel,
    });
  },

  upload(sessionId, localPath, remotePath, transferId, onEvent) {
    const channel = new Channel<SftpTransferEvent>();
    channel.onmessage = onEvent;
    return invoke(TAURI_COMMANDS.sftpUpload, {
      sessionId,
      localPath,
      remotePath,
      transferId,
      onEvent: channel,
    });
  },

  cancel(transferId) {
    return invoke(TAURI_COMMANDS.sftpCancel, { transferId });
  },

  close(sessionId) {
    return invoke(TAURI_COMMANDS.sftpClose, { sessionId });
  },
};
