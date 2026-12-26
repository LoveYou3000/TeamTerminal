//! Tauri 命令层：SSH 核心与文件存储的薄封装。
//!
//! 参数名在 JS 侧为 camelCase，Rust 侧 snake_case，由 Tauri 自动转换；
//! 命令名与 `packages/shared/src/ssh.ts` 的 `TAURI_COMMANDS` 保持一致。

use std::sync::Arc;

use serde::Serialize;
use serde_bytes::ByteBuf;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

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
// 配置与令牌
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerUrlPayload {
    url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenPayload {
    token: Option<String>,
}

/// 读取 server 地址。
#[tauri::command]
pub fn get_server_url(app: AppHandle) -> Result<ServerUrlPayload, String> {
    Ok(ServerUrlPayload {
        url: load_config(&app)?.server_url,
    })
}

/// 保存 server 地址；空字符串表示清除。
#[tauri::command]
pub fn set_server_url(app: AppHandle, url: String) -> Result<(), String> {
    let normalized = normalize_server_url(&url)?;
    storage::set_server_url(&app_config_dir(&app)?, normalized)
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

/// 规范化 server 地址：trim 后允许为空（清除），否则要求 http(s) 前缀并去掉末尾斜杠。
fn normalize_server_url(raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let has_scheme = trimmed.starts_with("http://") || trimmed.starts_with("https://");
    if !has_scheme {
        return Err("server 地址必须以 http:// 或 https:// 开头".into());
    }
    Ok(Some(trimmed.trim_end_matches('/').to_string()))
}
