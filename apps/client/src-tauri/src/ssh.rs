//! SSH 核心实现：连接、TOFU 主机指纹校验、会话管理。
//!
//! 该模块不依赖 Tauri：输出与事件通过 [`SshSink`] 回调交付，
//! Tauri 命令层（`commands.rs`）只是薄封装，便于单元与集成测试。
//!
//! 已连接的会话还能在同一条连接上再开通道（[`SshCore::open_channel`]），
//! SFTP 子系统（`sftp.rs`）靠它复用终端的连接，不必二次握手。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use russh::client::{self, Handle, Msg};
use russh::keys::{
    decode_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate,
};
use russh::{ChannelMsg, Disconnect, Error as RusshError};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot, watch, Mutex};

use crate::storage::{self, KnownHostEntry};

/// request_pty 使用的 TERM 值。
const TERM: &str = "xterm-256color";
/// 整个握手（TCP + KEX，包含等待用户确认指纹）的超时。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(300);
/// 认证与通道建立的超时。
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// 等待用户对主机指纹做出决定的最长时间。
const TRUST_TIMEOUT: Duration = Duration::from_secs(240);
/// 在已连接的会话上再开一个通道的超时。
const CHANNEL_OPEN_TIMEOUT: Duration = Duration::from_secs(15);
/// 保活间隔；连续无响应次数超过 keepalive_max 后断开。
const KEEPALIVE_INTERVAL: Duration = Duration::from_secs(15);

// ---------------------------------------------------------------------------
// 契约类型：与 packages/shared/src/ssh.ts 严格一致
// ---------------------------------------------------------------------------

/// 连接参数，对应 `SshConnectParams`。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectParams {
    /// 由界面生成的连接标识。
    pub session_id: String,
    pub address: String,
    pub port: u16,
    pub username: String,
    pub auth_kind: AuthKind,
    /// 密码或私钥内容（绝不写入日志与错误信息）。
    #[serde(default)]
    pub secret: String,
    /// 私钥口令。
    #[serde(default)]
    pub passphrase: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

/// 认证方式，对应 `authKind: "password" | "private_key"`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthKind {
    Password,
    PrivateKey,
}

/// 会话事件，对应 `SshEvent`，tag 字段为 `type`。
#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum SshEvent {
    Connected {
        session_id: String,
    },
    /// 首次连接遇到未知主机指纹，等待 `ssh_trust` 回应。
    HostKey {
        session_id: String,
        fingerprint: String,
        key_type: String,
    },
    Error {
        session_id: String,
        message: String,
    },
    /// 连接结束；每个会话至多触发一次。
    Closed {
        session_id: String,
        message: String,
    },
}

// ---------------------------------------------------------------------------
// 事件与输出回调
// ---------------------------------------------------------------------------

/// SSH 核心向外交付输出与事件的抽象，正式实现包装 Tauri Channel。
pub trait SshSink: Send + Sync + 'static {
    /// 终端输出（二进制）。
    fn output(&self, data: Vec<u8>);
    /// 会话事件。
    fn event(&self, event: SshEvent);
}

/// 单个会话的事件发送器，保证 `closed` 至多发一次。
#[derive(Clone)]
pub struct EventSender {
    session_id: String,
    sink: Arc<dyn SshSink>,
    closed_sent: Arc<AtomicBool>,
}

impl EventSender {
    pub fn new(session_id: String, sink: Arc<dyn SshSink>) -> Self {
        Self {
            session_id,
            sink,
            closed_sent: Arc::new(AtomicBool::new(false)),
        }
    }

    /// 会话标识。
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    /// `closed` 是否已经发出。
    pub fn is_closed(&self) -> bool {
        self.closed_sent.load(Ordering::SeqCst)
    }

    fn connected(&self) {
        self.emit(SshEvent::Connected {
            session_id: self.session_id.clone(),
        });
    }

    fn host_key(&self, fingerprint: &str, key_type: &str) {
        self.emit(SshEvent::HostKey {
            session_id: self.session_id.clone(),
            fingerprint: fingerprint.to_string(),
            key_type: key_type.to_string(),
        });
    }

    pub fn error(&self, message: impl Into<String>) {
        self.emit(SshEvent::Error {
            session_id: self.session_id.clone(),
            message: message.into(),
        });
    }

    /// 发送 `closed`；重复调用只会发送一次，返回本次是否真的发送。
    pub fn closed_once(&self, message: impl Into<String>) -> bool {
        if self.closed_sent.swap(true, Ordering::SeqCst) {
            return false;
        }
        self.emit(SshEvent::Closed {
            session_id: self.session_id.clone(),
            message: message.into(),
        });
        true
    }

    fn emit(&self, event: SshEvent) {
        self.sink.event(event);
    }

    fn output(&self, data: Vec<u8>) {
        self.sink.output(data);
    }
}

// ---------------------------------------------------------------------------
// 主机指纹（TOFU）
// ---------------------------------------------------------------------------

/// 对主机指纹的判定结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostKeyDecision {
    /// 与已知记录一致，直接放行。
    Trusted,
    /// 与已知记录不一致：疑似中间人攻击，直接拒绝。
    Mismatch,
    /// 未知主机：需要用户决定。
    Unknown,
}

/// 纯函数：比对已存储的记录与本次呈现的指纹。
pub fn classify_host_key(stored: Option<&KnownHostEntry>, fingerprint: &str) -> HostKeyDecision {
    match stored {
        None => HostKeyDecision::Unknown,
        Some(entry) if entry.fingerprint == fingerprint => HostKeyDecision::Trusted,
        Some(_) => HostKeyDecision::Mismatch,
    }
}

/// known_hosts 的键：`"<address>:<port>"`。
fn known_hosts_key(address: &str, port: u16) -> String {
    format!("{address}:{port}")
}

/// 从文件读取某主机的已存指纹。
fn load_stored_host_key(
    path: &Path,
    address: &str,
    port: u16,
) -> Result<Option<KnownHostEntry>, String> {
    let hosts = storage::load_known_hosts(path)?;
    Ok(hosts.get(&known_hosts_key(address, port)).cloned())
}

/// 把新信任的主机写回文件。
fn record_trusted_host(
    path: &Path,
    address: &str,
    port: u16,
    entry: KnownHostEntry,
) -> Result<(), String> {
    let mut hosts = storage::load_known_hosts(path)?;
    hosts.insert(known_hosts_key(address, port), entry);
    storage::save_known_hosts(path, &hosts)
}

// ---------------------------------------------------------------------------
// 会话管理
// ---------------------------------------------------------------------------

/// `ssh_trust` / `ssh_disconnect` 等传给会话任务的指令。
enum ControlCommand {
    Disconnect(String),
    /// 在这条连接上再开一个通道，结果通过 oneshot 交回（SFTP 用）。
    OpenChannel(oneshot::Sender<Result<russh::Channel<Msg>, String>>),
}

/// 一个会话在会话表中的条目。
pub struct SessionEntry {
    /// shell 通道的写端；连接建立成功后才有值。
    writer: Mutex<Option<russh::ChannelWriteHalf<Msg>>>,
    /// 主机指纹确认通道。
    trust: Mutex<Option<oneshot::Sender<bool>>>,
    /// 向会话任务发控制指令。
    control: mpsc::UnboundedSender<ControlCommand>,
    /// 会话结束时置为 true；依赖这条连接的东西（如 SFTP）靠它收尾。
    closed: watch::Sender<bool>,
}

/// SSH 核心：管理所有活跃会话。
#[derive(Default)]
pub struct SshCore {
    sessions: Arc<Mutex<HashMap<String, Arc<SessionEntry>>>>,
}

impl SshCore {
    pub fn new() -> Self {
        Self::default()
    }

    async fn entry(&self, session_id: &str) -> Result<Arc<SessionEntry>, String> {
        self.sessions
            .lock()
            .await
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("会话 {session_id} 不存在"))
    }

    /// 发起连接。返回 `Ok` 只代表参数被接受；结果通过事件通知。
    ///
    /// `known_hosts_path` 是 TOFU 记录文件（正式环境在应用配置目录下）。
    pub async fn connect(
        &self,
        params: SshConnectParams,
        sink: Arc<dyn SshSink>,
        known_hosts_path: PathBuf,
    ) -> Result<(), String> {
        validate_params(&params)?;
        {
            let sessions = self.sessions.lock().await;
            if sessions.contains_key(&params.session_id) {
                return Err(format!("会话 {} 已存在", params.session_id));
            }
        }

        let events = EventSender::new(params.session_id.clone(), sink);
        let (trust_tx, trust_rx) = oneshot::channel();
        let (control_tx, control_rx) = mpsc::unbounded_channel();
        let (closed_tx, _) = watch::channel(false);
        let entry = Arc::new(SessionEntry {
            writer: Mutex::new(None),
            trust: Mutex::new(Some(trust_tx)),
            control: control_tx,
            closed: closed_tx,
        });
        self.sessions
            .lock()
            .await
            .insert(params.session_id.clone(), entry);

        let sessions = self.sessions.clone();
        tokio::spawn(session_task(SessionContext {
            sessions,
            params,
            events,
            trust_rx,
            known_hosts_path,
            control_rx,
        }));
        Ok(())
    }

    /// 向会话写入数据。
    pub async fn write(&self, session_id: &str, data: Vec<u8>) -> Result<(), String> {
        let entry = self.entry(session_id).await?;
        let guard = entry.writer.lock().await;
        let writer = guard
            .as_ref()
            .ok_or_else(|| format!("会话 {session_id} 尚未就绪"))?;
        writer
            .data_bytes(Bytes::from(data))
            .await
            .map_err(|e| format!("写入失败：{e}"))
    }

    /// 调整远程终端窗口大小。
    pub async fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let entry = self.entry(session_id).await?;
        let guard = entry.writer.lock().await;
        let writer = guard
            .as_ref()
            .ok_or_else(|| format!("会话 {session_id} 尚未就绪"))?;
        writer
            .window_change(u32::from(cols), u32::from(rows), 0, 0)
            .await
            .map_err(|e| format!("调整窗口失败：{e}"))
    }

    /// 回应主机指纹确认。
    pub async fn trust(&self, session_id: &str, accept: bool) -> Result<(), String> {
        let entry = self.entry(session_id).await?;
        let sender = entry
            .trust
            .lock()
            .await
            .take()
            .ok_or_else(|| format!("会话 {session_id} 没有待确认的主机指纹"))?;
        sender
            .send(accept)
            .map_err(|_| format!("会话 {session_id} 已结束，无法回应指纹确认"))
    }

    /// 主动断开会话。
    pub async fn disconnect(&self, session_id: &str) -> Result<(), String> {
        let entry = self.entry(session_id).await?;
        entry
            .control
            .send(ControlCommand::Disconnect("已主动断开连接".to_string()))
            .map_err(|_| format!("会话 {session_id} 已结束"))
    }

    /// 在已连接的会话上再开一个通道（SFTP 子系统用）。
    ///
    /// 通道随会话一起结束；调用方只拿到通道，不接触这条连接的句柄和凭据。
    pub async fn open_channel(&self, session_id: &str) -> Result<russh::Channel<Msg>, String> {
        let entry = self.entry(session_id).await?;
        if entry.writer.lock().await.is_none() {
            return Err(format!("会话 {session_id} 尚未就绪"));
        }
        let (reply, result) = oneshot::channel();
        entry
            .control
            .send(ControlCommand::OpenChannel(reply))
            .map_err(|_| format!("会话 {session_id} 已结束"))?;
        result
            .await
            .map_err(|_| format!("会话 {session_id} 已结束"))?
    }

    /// 订阅会话结束的信号（[`SessionEntry::closed`]）；会话不存在时为 `None`。
    pub async fn session_closed(&self, session_id: &str) -> Option<watch::Receiver<bool>> {
        self.sessions
            .lock()
            .await
            .get(session_id)
            .map(|entry| entry.closed.subscribe())
    }
}

fn validate_params(params: &SshConnectParams) -> Result<(), String> {
    if params.session_id.trim().is_empty() {
        return Err("sessionId 不能为空".into());
    }
    if params.address.trim().is_empty() {
        return Err("address 不能为空".into());
    }
    if params.username.trim().is_empty() {
        return Err("username 不能为空".into());
    }
    if params.cols == 0 || params.rows == 0 {
        return Err("cols/rows 必须大于 0".into());
    }
    match params.auth_kind {
        AuthKind::Password if params.secret.is_empty() => {
            return Err("密码不能为空".into());
        }
        AuthKind::PrivateKey if params.secret.trim().is_empty() => {
            return Err("私钥内容不能为空".into());
        }
        _ => {}
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 会话任务
// ---------------------------------------------------------------------------

struct SessionContext {
    sessions: Arc<Mutex<HashMap<String, Arc<SessionEntry>>>>,
    params: SshConnectParams,
    events: EventSender,
    trust_rx: oneshot::Receiver<bool>,
    known_hosts_path: PathBuf,
    control_rx: mpsc::UnboundedReceiver<ControlCommand>,
}

/// 连接建立成功后的产物。
struct Established {
    handle: Handle<ClientHandler>,
    channel: russh::Channel<Msg>,
}

async fn session_task(ctx: SessionContext) {
    let SessionContext {
        sessions,
        params,
        events,
        trust_rx,
        known_hosts_path,
        mut control_rx,
    } = ctx;

    let established = establish(&params, &events, trust_rx, &known_hosts_path).await;
    let established = match established {
        Ok(value) => value,
        Err(message) => {
            // 指纹被拒/超时等场景已在 handler 里发过 closed，这里避免重复 error。
            if !events.is_closed() {
                events.error(&message);
            }
            finish(&sessions, &params.session_id, &events, "连接失败").await;
            return;
        }
    };

    let mut handle = Box::pin(established.handle);
    let (mut reader, writer) = established.channel.split();
    {
        let sessions = sessions.lock().await;
        if let Some(entry) = sessions.get(&params.session_id) {
            *entry.writer.lock().await = Some(writer);
        }
    }
    events.connected();

    let end_message: String = loop {
        tokio::select! {
            biased;

            cmd = control_rx.recv() => match cmd {
                Some(ControlCommand::Disconnect(reason)) => {
                    let _ = handle.disconnect(Disconnect::ByApplication, "", "").await;
                    break reason;
                }
                // SFTP 来要通道：开完交回去，继续转发。等待确认的这一个来回里
                // 终端输出会晚一点送到（通道那边有缓冲，不会丢）。
                Some(ControlCommand::OpenChannel(reply)) => {
                    let result =
                        tokio::time::timeout(CHANNEL_OPEN_TIMEOUT, handle.channel_open_session())
                            .await
                            .map_err(|_| "打开通道超时".to_string())
                            .and_then(|opened| {
                                opened.map_err(|e| format!("打开通道失败：{e}"))
                            });
                    let _ = reply.send(result);
                }
                // 所有入口都被丢弃：会话表已清空，直接结束。
                None => {
                    break "会话已终止".to_string();
                }
            },

            msg = reader.wait() => match msg {
                Some(ChannelMsg::Data { data }) => events.output(data.to_vec()),
                Some(ChannelMsg::ExtendedData { data, .. }) => events.output(data.to_vec()),
                // EOF 之后再等 Close；Close 或读端关闭意味着会话结束。
                Some(ChannelMsg::Close) | None => {
                    break "远程主机关闭了会话".to_string();
                }
                Some(_) => {}
            },

            res = &mut handle => {
                break match res {
                    Ok(()) => "连接已结束".to_string(),
                    Err(RusshError::Disconnect | RusshError::HUP) => "远程主机关闭了连接".to_string(),
                    Err(e) => format!("连接错误：{e}"),
                };
            }
        }
    };

    finish(&sessions, &params.session_id, &events, &end_message).await;
}

/// 统一收尾：从会话表移除条目、通知依赖这条连接的东西，并保证发出一次 `closed`。
async fn finish(
    sessions: &Arc<Mutex<HashMap<String, Arc<SessionEntry>>>>,
    session_id: &str,
    events: &EventSender,
    message: &str,
) {
    if let Some(entry) = sessions.lock().await.remove(session_id) {
        entry.closed.send_replace(true);
    }
    events.closed_once(message);
}

/// 完成 TCP + KEX（含指纹校验）+ 认证 + pty/shell 请求。
async fn establish(
    params: &SshConnectParams,
    events: &EventSender,
    trust_rx: oneshot::Receiver<bool>,
    known_hosts_path: &Path,
) -> Result<Established, String> {
    let config = Arc::new(client_config());
    let handler = ClientHandler {
        address: params.address.clone(),
        port: params.port,
        events: events.clone(),
        known_hosts_path: known_hosts_path.to_path_buf(),
        trust_rx: Some(trust_rx),
    };

    let connect_future = client::connect(config, (params.address.clone(), params.port), handler);
    let mut handle = tokio::time::timeout(CONNECT_TIMEOUT, connect_future)
        .await
        .map_err(|_| "连接超时".to_string())?
        .map_err(|e| describe_handshake_error(e))?;

    authenticate(&mut handle, params).await?;

    let mut channel = tokio::time::timeout(REQUEST_TIMEOUT, handle.channel_open_session())
        .await
        .map_err(|_| "打开通道超时".to_string())?
        .map_err(|e| format!("打开通道失败：{e}"))?;

    channel
        .request_pty(
            true,
            TERM,
            u32::from(params.cols),
            u32::from(params.rows),
            0,
            0,
            &[],
        )
        .await
        .map_err(|e| format!("请求终端失败：{e}"))?;
    wait_channel_ready(&mut channel, events).await?;

    channel
        .request_shell(true)
        .await
        .map_err(|e| format!("请求 shell 失败：{e}"))?;
    wait_channel_ready(&mut channel, events).await?;

    Ok(Established { handle, channel })
}

/// 客户端配置：保活 + nodelay。
fn client_config() -> client::Config {
    let mut config = client::Config::default();
    config.keepalive_interval = Some(KEEPALIVE_INTERVAL);
    config.keepalive_max = 4;
    config.nodelay = true;
    config
}

/// 执行密码或私钥认证。
async fn authenticate(
    handle: &mut Handle<ClientHandler>,
    params: &SshConnectParams,
) -> Result<(), String> {
    let auth = tokio::time::timeout(REQUEST_TIMEOUT, async {
        match params.auth_kind {
            AuthKind::Password => handle
                .authenticate_password(&params.username, params.secret.as_str())
                .await
                .map_err(|e| format!("密码认证失败：{e}")),
            AuthKind::PrivateKey => {
                // 私钥解析错误只包含格式信息，不包含密钥内容本身。
                let key = decode_secret_key(&params.secret, params.passphrase.as_deref())
                    .map_err(|e| format!("解析私钥失败：{e}"))?;
                let hash = handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|e| format!("协商签名算法失败：{e}"))?
                    .flatten();
                handle
                    .authenticate_publickey(
                        &params.username,
                        PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                    )
                    .await
                    .map_err(|e| format!("公钥认证失败：{e}"))
            }
        }
    })
    .await
    .map_err(|_| "认证超时".to_string())??;

    if auth.success() {
        Ok(())
    } else {
        Err("认证失败：服务器拒绝了提供的凭据".to_string())
    }
}

/// 等待 pty/shell 请求的回复；期间到达的数据先转发给界面。
async fn wait_channel_ready(
    channel: &mut russh::Channel<Msg>,
    events: &EventSender,
) -> Result<(), String> {
    loop {
        match channel.wait().await {
            Some(ChannelMsg::Success) => return Ok(()),
            Some(ChannelMsg::Failure) => return Err("服务器拒绝了终端请求".to_string()),
            Some(ChannelMsg::Data { data }) => events.output(data.to_vec()),
            Some(ChannelMsg::ExtendedData { data, .. }) => events.output(data.to_vec()),
            Some(ChannelMsg::Close) | None => return Err("连接在建立会话时被关闭".to_string()),
            Some(_) => {}
        }
    }
}

/// 握手失败的错误文案；不包含任何凭据信息。
fn describe_handshake_error(error: RusshError) -> String {
    match error {
        RusshError::UnknownKey => "主机指纹校验未通过".to_string(),
        RusshError::Disconnect | RusshError::HUP => "远程主机关闭了连接".to_string(),
        RusshError::ConnectionTimeout => "连接超时".to_string(),
        RusshError::KeepaliveTimeout => "保活超时".to_string(),
        other => format!("连接失败：{other}"),
    }
}

// ---------------------------------------------------------------------------
// russh 客户端 Handler：TOFU 判定
// ---------------------------------------------------------------------------

struct ClientHandler {
    address: String,
    port: u16,
    events: EventSender,
    known_hosts_path: PathBuf,
    trust_rx: Option<oneshot::Receiver<bool>>,
}

impl client::Handler for ClientHandler {
    type Error = RusshError;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key: &PublicKey = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key,
            PublicKeyOrCertificate::Certificate(_) => {
                let message = "服务器提供了 SSH 证书，当前版本暂不支持".to_string();
                self.events.error(&message);
                self.events.closed_once(message);
                return Ok(false);
            }
        };

        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let key_type = key.algorithm().as_str().to_string();
        let stored = load_stored_host_key(&self.known_hosts_path, &self.address, self.port)
            .map_err(|e| RusshError::IO(std::io::Error::other(e)))?;

        match classify_host_key(stored.as_ref(), &fingerprint) {
            HostKeyDecision::Trusted => Ok(true),

            HostKeyDecision::Mismatch => {
                let expected = stored.map(|entry| entry.fingerprint).unwrap_or_default();
                let message = format!(
                    "主机 {}:{} 的指纹不匹配（已知 {}，本次 {fingerprint}），可能存在中间人攻击，连接已中止",
                    self.address, self.port, expected
                );
                self.events.error(message);
                self.events.closed_once("主机指纹不匹配，连接已中止");
                Ok(false)
            }

            HostKeyDecision::Unknown => {
                self.events.host_key(&fingerprint, &key_type);
                match self.trust_rx.take() {
                    Some(rx) => match tokio::time::timeout(TRUST_TIMEOUT, rx).await {
                        Ok(Ok(true)) => {
                            let entry = KnownHostEntry {
                                key_type: key_type.clone(),
                                fingerprint: fingerprint.clone(),
                            };
                            match record_trusted_host(
                                &self.known_hosts_path,
                                &self.address,
                                self.port,
                                entry,
                            ) {
                                Ok(()) => Ok(true),
                                Err(e) => {
                                    self.events.error(format!("保存主机指纹失败：{e}"));
                                    self.events.closed_once("保存主机指纹失败，连接已中止");
                                    Ok(false)
                                }
                            }
                        }
                        Ok(Ok(false)) => {
                            self.events.closed_once("您拒绝了该主机指纹，连接已中止");
                            Ok(false)
                        }
                        Ok(Err(_)) => {
                            self.events.closed_once("会话已取消");
                            Ok(false)
                        }
                        Err(_) => {
                            self.events.closed_once("等待指纹确认超时，连接已中止");
                            Ok(false)
                        }
                    },
                    None => {
                        self.events.closed_once("会话已取消");
                        Ok(false)
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use russh::client::Handler as _;

    /// 固定的测试公钥（本地 ssh-keygen 生成，仅用于测试）。
    const KEY_A: &str =
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOPtH1pUleFyXHfUJvqFW/WU3bk7GjuwQH1wiQ1L8EqP";
    /// 另一把不同的公钥。
    const KEY_B: &str =
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHgSPwNilMJYod/zWTc7JBxzrILXtWLwoVDmbc+CtKGL";

    fn key_fingerprint(key: &str) -> String {
        PublicKey::from_openssh(key)
            .unwrap()
            .fingerprint(HashAlg::Sha256)
            .to_string()
    }

    /// 收集事件的最小 sink。
    #[derive(Default)]
    struct CollectSink {
        events: std::sync::Mutex<Vec<SshEvent>>,
        outputs: std::sync::Mutex<Vec<Vec<u8>>>,
    }

    impl SshSink for CollectSink {
        fn output(&self, data: Vec<u8>) {
            self.outputs.lock().unwrap().push(data);
        }
        fn event(&self, event: SshEvent) {
            self.events.lock().unwrap().push(event);
        }
    }

    fn make_handler(path: &Path, address: &str, port: u16) -> ClientHandler {
        let (_, trust_rx) = oneshot::channel();
        ClientHandler {
            address: address.to_string(),
            port,
            events: EventSender::new("s1".into(), Arc::new(CollectSink::default())),
            known_hosts_path: path.to_path_buf(),
            trust_rx: Some(trust_rx),
        }
    }

    async fn presented(key: &str) -> PublicKeyOrCertificate {
        PublicKeyOrCertificate::PublicKey {
            key: PublicKey::from_openssh(key).unwrap(),
            hash_alg: None,
        }
    }

    /// 事件类型与 ssh.ts 的 JSON 形状一致。
    #[test]
    fn event_serialization_matches_contract() {
        let events = [
            SshEvent::Connected {
                session_id: "s1".into(),
            },
            SshEvent::HostKey {
                session_id: "s1".into(),
                fingerprint: "SHA256:abc".into(),
                key_type: "ssh-ed25519".into(),
            },
            SshEvent::Error {
                session_id: "s1".into(),
                message: "boom".into(),
            },
            SshEvent::Closed {
                session_id: "s1".into(),
                message: "done".into(),
            },
        ];
        let expected = [
            r#"{"type":"connected","sessionId":"s1"}"#,
            r#"{"type":"host-key","sessionId":"s1","fingerprint":"SHA256:abc","keyType":"ssh-ed25519"}"#,
            r#"{"type":"error","sessionId":"s1","message":"boom"}"#,
            r#"{"type":"closed","sessionId":"s1","message":"done"}"#,
        ];
        for (event, json) in events.iter().zip(expected) {
            assert_eq!(serde_json::to_string(event).unwrap(), json);
        }
    }

    #[test]
    fn connect_params_deserialization_matches_contract() {
        let raw = serde_json::json!({
            "sessionId": "s1",
            "address": "127.0.0.1",
            "port": 2222,
            "username": "tester",
            "authKind": "password",
            "secret": "x",
            "passphrase": null,
            "cols": 80,
            "rows": 24
        });
        let params: SshConnectParams = serde_json::from_value(raw).unwrap();
        assert_eq!(params.session_id, "s1");
        assert_eq!(params.auth_kind, AuthKind::Password);
        assert_eq!(params.cols, 80);
        assert_eq!(params.rows, 24);
        assert!(params.passphrase.is_none());
    }

    #[test]
    fn closed_is_emitted_only_once() {
        let sink = Arc::new(CollectSink::default());
        let sender = EventSender::new("s1".into(), sink.clone());
        assert!(sender.closed_once("first"));
        assert!(!sender.closed_once("second"));
        let events = sink.events.lock().unwrap();
        assert_eq!(events.len(), 1);
    }

    /// 指纹判定：接受（一致）/ 拒绝（用户否决）/ 不匹配（MITM 疑似）。
    #[tokio::test]
    async fn host_key_accept_then_persisted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("known_hosts.json");
        let mut handler = make_handler(&path, "host.example", 22);
        let (trust_tx, trust_rx) = oneshot::channel();
        handler.trust_rx = Some(trust_rx);
        trust_tx.send(true).unwrap();

        let accepted = handler
            .check_server_key(&presented(KEY_A).await)
            .await
            .unwrap();
        assert!(accepted);

        // 记录已写入，第二次直接放行且不再询问。
        let stored = load_stored_host_key(&path, "host.example", 22)
            .unwrap()
            .unwrap();
        assert_eq!(stored.key_type, "ssh-ed25519");
        assert_eq!(stored.fingerprint, key_fingerprint(KEY_A));
        let mut handler2 = make_handler(&path, "host.example", 22);
        assert!(handler2
            .check_server_key(&presented(KEY_A).await)
            .await
            .unwrap());
    }

    #[tokio::test]
    async fn host_key_reject_by_user() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("known_hosts.json");
        let mut handler = make_handler(&path, "host.example", 22);
        let (trust_tx, trust_rx) = oneshot::channel();
        handler.trust_rx = Some(trust_rx);
        trust_tx.send(false).unwrap();

        let accepted = handler
            .check_server_key(&presented(KEY_A).await)
            .await
            .unwrap();
        assert!(!accepted);
        // 拒绝后不落盘，且已发出 closed。
        assert!(load_stored_host_key(&path, "host.example", 22)
            .unwrap()
            .is_none());
        assert!(handler.events.is_closed());
    }

    #[tokio::test]
    async fn host_key_mismatch_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("known_hosts.json");
        // 预先记录 KEY_A。
        let hosts = HashMap::from([(
            known_hosts_key("host.example", 22),
            KnownHostEntry {
                key_type: "ssh-ed25519".into(),
                fingerprint: key_fingerprint(KEY_A),
            },
        )]);
        storage::save_known_hosts(&path, &hosts).unwrap();

        let mut handler = make_handler(&path, "host.example", 22);
        // 服务器这次给出了不同的密钥：必须拒绝。
        let accepted = handler
            .check_server_key(&presented(KEY_B).await)
            .await
            .unwrap();
        assert!(!accepted);
        assert!(handler.events.is_closed());
    }

    #[test]
    fn classify_covers_three_cases() {
        let entry = KnownHostEntry {
            key_type: "ssh-ed25519".into(),
            fingerprint: "SHA256:same".into(),
        };
        assert_eq!(
            classify_host_key(None, "SHA256:x"),
            HostKeyDecision::Unknown
        );
        assert_eq!(
            classify_host_key(Some(&entry), "SHA256:same"),
            HostKeyDecision::Trusted
        );
        assert_eq!(
            classify_host_key(Some(&entry), "SHA256:other"),
            HostKeyDecision::Mismatch
        );
    }
}
