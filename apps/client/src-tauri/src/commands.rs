//! Tauri 命令层：SSH 核心、SFTP 核心与文件存储的薄封装。
//!
//! 参数名在 JS 侧为 camelCase，Rust 侧 snake_case，由 Tauri 自动转换；
//! 命令名与 `packages/shared/src/ssh.ts` 的 `TAURI_COMMANDS` 保持一致。

use std::sync::Arc;

use serde::Serialize;
use serde_bytes::ByteBuf;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::sftp::{SftpCore, SftpEntry, SftpTransferEvent, TransferSink};
use crate::ssh::{SshConnectParams, SshCore, SshEvent, SshSink};
use crate::storage::{self, AppConfig};

/// 把 Tauri Channel 包装成 SSH 核心的回调。
struct IpcSshSink {
    output: Channel<ByteBuf>,
    events: Channel<SshEvent>,
}

impl SshSink for IpcSshSink {
    fn output(&self, data: Vec<u8>) {
        let _ = self.output.send(ByteBuf::from(data));
    }

    fn event(&self, event: SshEvent) {
        let _ = self.events.send(event);
    }
}

/// 把 Tauri Channel 包装成 SFTP 核心的回调。
struct IpcTransferSink(Channel<SftpTransferEvent>);

impl TransferSink for IpcTransferSink {
    fn event(&self, event: SftpTransferEvent) {
        let _ = self.0.send(event);
    }
}

// ---------------------------------------------------------------------------
// SSH 命令
// ---------------------------------------------------------------------------

/// 发起 SSH 连接。`Ok` 只代表参数被接受，结果通过 `on_event` 通知。
#[tauri::command]
pub async fn ssh_connect(
    app: AppHandle,
    state: State<'_, SshCore>,
    params: SshConnectParams,
    on_output: Channel<ByteBuf>,
    on_event: Channel<SshEvent>,
) -> Result<(), String> {
    let known_hosts = known_hosts_path(&app)?;
    let sink = Arc::new(IpcSshSink {
        output: on_output,
        events: on_event,
    });
    state.connect(params, sink, known_hosts).await
}

/// 向会话写入终端数据。
#[tauri::command]
pub async fn ssh_write(
    state: State<'_, SshCore>,
    session_id: String,
    data: Vec<u8>,
) -> Result<(), String> {
    state.write(&session_id, data).await
}

/// 调整远程终端大小。
#[tauri::command]
pub async fn ssh_resize(
    state: State<'_, SshCore>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.resize(&session_id, cols, rows).await
}

/// 回应 host-key 事件（accept=true 信任并继续）。
#[tauri::command]
pub async fn ssh_trust(
    state: State<'_, SshCore>,
    session_id: String,
    accept: bool,
) -> Result<(), String> {
    state.trust(&session_id, accept).await
}

/// 主动断开会话。
#[tauri::command]
pub async fn ssh_disconnect(state: State<'_, SshCore>, session_id: String) -> Result<(), String> {
    state.disconnect(&session_id).await
}

// ---------------------------------------------------------------------------
// SFTP 命令：都在终端会话（sessionId）的连接上工作
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpOpenPayload {
    /// 登录后的家目录（绝对路径）。
    home: String,
}

/// 打开 SFTP 会话并返回家目录；已经打开的直接复用。
#[tauri::command]
pub async fn ssh_sftp_open(
    ssh: State<'_, SshCore>,
    state: State<'_, SftpCore>,
    session_id: String,
) -> Result<SftpOpenPayload, String> {
    let home = state.open(&ssh, &session_id).await?;
    Ok(SftpOpenPayload { home })
}

/// 列出目录：目录在前，同类按名称。
#[tauri::command]
pub async fn ssh_sftp_list(
    state: State<'_, SftpCore>,
    session_id: String,
    path: String,
) -> Result<Vec<SftpEntry>, String> {
    state.list(&session_id, &path).await
}

#[tauri::command]
pub async fn ssh_sftp_mkdir(
    state: State<'_, SftpCore>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    state.mkdir(&session_id, &path).await
}

#[tauri::command]
pub async fn ssh_sftp_rename(
    state: State<'_, SftpCore>,
    session_id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    state.rename(&session_id, &from, &to).await
}

/// 删除文件或空目录（不递归）。
#[tauri::command]
pub async fn ssh_sftp_remove(
    state: State<'_, SftpCore>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    state.remove(&session_id, &path).await
}

#[tauri::command]
pub async fn ssh_sftp_exists(
    state: State<'_, SftpCore>,
    session_id: String,
    path: String,
) -> Result<bool, String> {
    state.exists(&session_id, &path).await
}

/// 开始下载。`Ok` 只代表传输已经开始，进度与结果通过 `on_event` 通知。
#[tauri::command]
pub async fn ssh_sftp_download(
    state: State<'_, SftpCore>,
    session_id: String,
    remote_path: String,
    local_path: String,
    overwrite: bool,
    transfer_id: String,
    on_event: Channel<SftpTransferEvent>,
) -> Result<(), String> {
    state
        .download(
            &session_id,
            &remote_path,
            local_path.into(),
            overwrite,
            &transfer_id,
            Arc::new(IpcTransferSink(on_event)),
        )
        .await
}

/// 开始上传。`Ok` 只代表传输已经开始，进度与结果通过 `on_event` 通知。
#[tauri::command]
pub async fn ssh_sftp_upload(
    state: State<'_, SftpCore>,
    session_id: String,
    local_path: String,
    remote_path: String,
    transfer_id: String,
    on_event: Channel<SftpTransferEvent>,
) -> Result<(), String> {
    state
        .upload(
            &session_id,
            local_path.into(),
            &remote_path,
            &transfer_id,
            Arc::new(IpcTransferSink(on_event)),
        )
        .await
}

#[tauri::command]
pub async fn ssh_sftp_cancel(
    state: State<'_, SftpCore>,
    transfer_id: String,
) -> Result<(), String> {
    state.cancel(&transfer_id).await
}

/// 关闭 SFTP 会话；没打开过时什么也不做。
#[tauri::command]
pub async fn ssh_sftp_close(state: State<'_, SftpCore>, session_id: String) -> Result<(), String> {
    state.close(&session_id).await
}

// ---------------------------------------------------------------------------
// 登录令牌（服务器地址在打包时固定，不在这里保存）
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenPayload {
    token: Option<String>,
}

/// 读取登录令牌。
#[tauri::command]
pub fn load_token(app: AppHandle) -> Result<TokenPayload, String> {
    Ok(TokenPayload {
        token: load_config(&app)?.token,
    })
}

/// 保存登录令牌；空字符串表示清除。
#[tauri::command]
pub fn save_token(app: AppHandle, token: String) -> Result<(), String> {
    let token = token.trim().to_string();
    let value = if token.is_empty() { None } else { Some(token) };
    storage::set_token(&app_config_dir(&app)?, value)
}

/// 清除登录令牌。
#[tauri::command]
pub fn clear_token(app: AppHandle) -> Result<(), String> {
    storage::set_token(&app_config_dir(&app)?, None)
}

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------

fn app_config_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("无法确定应用配置目录：{e}"))
}

fn known_hosts_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(storage::known_hosts_path(&app_config_dir(app)?))
}

fn load_config(app: &AppHandle) -> Result<AppConfig, String> {
    storage::load_config(&app_config_dir(app)?)
}
