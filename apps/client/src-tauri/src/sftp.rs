//! SFTP 核心：在终端的 SSH 连接上开 `sftp` 子系统通道，浏览远端目录、上传、下载。
//!
//! 与 `ssh.rs` 一样不依赖 Tauri：传输的进度与结果通过 [`TransferSink`] 回调交付，
//! Tauri 命令层（`commands.rs`）只是薄封装，便于单元与集成测试。
//!
//! 一个终端会话至多一个 SFTP 会话，复用终端那条连接（见 [`SshCore::open_channel`]）：
//! 不用二次握手，也不用在前端保留凭据；终端会话结束时它一起结束。

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use russh::client::Msg;
use russh::ChannelMsg;
use russh_sftp::client::error::Error as SftpError;
use russh_sftp::client::fs::{DirEntry, File};
use russh_sftp::client::{Config as SftpConfig, SftpSession};
use russh_sftp::protocol::{FileAttributes, OpenFlags, StatusCode};
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

use crate::ssh::SshCore;

/// 每次读写的块大小；russh-sftp 内部再拆成更小的包并发发出。
const CHUNK: usize = 128 * 1024;
/// 进度回传的最小间隔，免得大文件时刷爆 IPC。
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);
/// 单个 SFTP 请求（open / stat / readdir…）等回复的超时。
const REQUEST_TIMEOUT_SECS: u64 = 30;
/// 等 subsystem 请求回复的超时。
const SUBSYSTEM_TIMEOUT: Duration = Duration::from_secs(15);
/// 下载中途的临时文件后缀，写完再改名成目标。
const PART_SUFFIX: &str = ".part";
/// 传到一半失败后，清理远端残留文件最多等这么久（连接已经断了就别卡着）。
const CLEANUP_TIMEOUT: Duration = Duration::from_secs(5);

// ---------------------------------------------------------------------------
// 契约类型：与 packages/shared/src/sftp.ts 严格一致
// ---------------------------------------------------------------------------

/// 目录里的一项，对应 `SftpEntry`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpEntry {
    pub name: String,
    /// 远端完整路径。
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    /// 字节数；目录为 0。
    pub size: u64,
    /// 修改时间（Unix 毫秒）；服务器没给时为 None。
    pub modified: Option<u64>,
    /// `rwxr-xr-x` 形式；服务器没给时为 None。
    pub permissions: Option<String>,
}

/// 传输事件，对应 `SftpTransferEvent`，tag 字段为 `type`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum SftpTransferEvent {
    Progress {
        transfer_id: String,
        transferred: u64,
        total: u64,
    },
    Done {
        transfer_id: String,
    },
    Failed {
        transfer_id: String,
        message: String,
    },
    /// 用户取消。每个传输以 done / failed / cancelled 之一结束，且只发一次。
    Cancelled {
        transfer_id: String,
    },
}

/// SFTP 核心向外交付传输事件的抽象，正式实现包装 Tauri Channel。
pub trait TransferSink: Send + Sync + 'static {
    fn event(&self, event: SftpTransferEvent);
}

impl dyn TransferSink {
    fn progress(&self, transfer_id: &str, transferred: u64, total: u64) {
        self.event(SftpTransferEvent::Progress {
            transfer_id: transfer_id.to_string(),
            transferred,
            total,
        });
    }
}

// ---------------------------------------------------------------------------
// 错误文案
// ---------------------------------------------------------------------------

/// SFTP 错误文案。服务器给的说明通常更具体（如 `Directory not empty`），有就带上。
fn describe(error: SftpError) -> String {
    match error {
        SftpError::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => "文件或目录不存在".to_string(),
            StatusCode::PermissionDenied => "没有权限".to_string(),
            _ if !status.error_message.is_empty() => status.error_message,
            _ => "操作失败".to_string(),
        },
        SftpError::Timeout => "服务器没有响应".to_string(),
        SftpError::IO(message) => format!("连接错误：{message}"),
        other => format!("SFTP 错误：{other}"),
    }
}

/// 远端文件读写返回的是 io::Error，里面包着 SFTP 的错误；拆出来给更具体的文案。
fn describe_io(error: io::Error) -> String {
    match error
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<SftpError>())
    {
        Some(inner) => describe(inner.clone()),
        None => error.to_string(),
    }
}

// ---------------------------------------------------------------------------
// SFTP 核心
// ---------------------------------------------------------------------------

/// 一个终端会话的 SFTP 会话。
struct SftpConnection {
    session: Arc<SftpSession>,
    /// 登录后的家目录（绝对路径），面板第一次打开时显示它。
    home: String,
}

/// 进行中的传输：按 transfer_id 存放取消标志；结束时由传输任务自己移除。
type Transfers = Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>;

/// SFTP 核心：管理各终端会话的 SFTP 会话和进行中的传输。
#[derive(Default)]
pub struct SftpCore {
    /// 按终端会话标识（sessionId）存放的 SFTP 会话。
    sessions: Arc<Mutex<HashMap<String, SftpConnection>>>,
    transfers: Transfers,
    /// 同一会话同时只开一个 SFTP 会话（面板连点两次不该开两条通道）。
    opening: Mutex<()>,
}

impl SftpCore {
    pub fn new() -> Self {
        Self::default()
    }

    async fn session(&self, session_id: &str) -> Result<Arc<SftpSession>, String> {
        self.sessions
            .lock()
            .await
            .get(session_id)
            .map(|connection| connection.session.clone())
            .ok_or_else(|| format!("终端 {session_id} 的 SFTP 会话未打开"))
    }

    /// 在终端会话上打开 SFTP，返回家目录路径。已经打开的直接复用。
    ///
    /// 终端会话结束后 SFTP 会话随之移除；在此之前传输会因通道断开而失败。
    pub async fn open(&self, ssh: &SshCore, session_id: &str) -> Result<String, String> {
        // 先订阅会话结束的信号再去开通道：中间会话就结束的话，清理任务会马上跑到。
        let mut closed = ssh
            .session_closed(session_id)
            .await
            .ok_or_else(|| format!("会话 {session_id} 不存在"))?;

        let _guard = self.opening.lock().await;
        if let Some(home) = self
            .sessions
            .lock()
            .await
            .get(session_id)
            .map(|connection| connection.home.clone())
        {
            return Ok(home);
        }

        let channel = ssh.open_channel(session_id).await?;
        let session = Arc::new(start_sftp(channel).await?);
        let home = session.canonicalize(".").await.map_err(describe)?;
        self.sessions.lock().await.insert(
            session_id.to_string(),
            SftpConnection {
                session,
                home: home.clone(),
            },
        );

        let sessions = self.sessions.clone();
        let watched = session_id.to_string();
        tokio::spawn(async move {
            // 信号置位或发送端被丢弃都算会话结束。
            let _ = closed.changed().await;
            if let Some(connection) = sessions.lock().await.remove(&watched) {
                let _ = connection.session.close().await;
            }
        });
        Ok(home)
    }

    /// 列出目录：目录在前，同类按名称，界面拿来就能显示。
    pub async fn list(&self, session_id: &str, path: &str) -> Result<Vec<SftpEntry>, String> {
        let session = self.session(session_id).await?;
        let path = if path.is_empty() { "." } else { path };
        let entries = session.read_dir(path).await.map_err(describe)?;
        let mut entries: Vec<SftpEntry> = entries
            .filter(|entry| entry.file_name() != "." && entry.file_name() != "..")
            .map(to_entry)
            .collect();
        sort_entries(&mut entries);
        Ok(entries)
    }

    pub async fn mkdir(&self, session_id: &str, path: &str) -> Result<(), String> {
        self.session(session_id)
            .await?
            .create_dir(path)
            .await
            .map_err(describe)
    }

    pub async fn rename(&self, session_id: &str, from: &str, to: &str) -> Result<(), String> {
        self.session(session_id)
            .await?
            .rename(from, to)
            .await
            .map_err(describe)
    }

    /// 目标是否已存在。上传前用它判断要不要问「覆盖」。
    pub async fn exists(&self, session_id: &str, path: &str) -> Result<bool, String> {
        match self.session(session_id).await?.metadata(path).await {
            Ok(_) => Ok(true),
            Err(SftpError::Status(status)) if status.status_code == StatusCode::NoSuchFile => {
                Ok(false)
            }
            Err(error) => Err(describe(error)),
        }
    }

    /// 删除文件或空目录。不递归：非空目录服务器会拒绝，误删的代价太大。
    pub async fn remove(&self, session_id: &str, path: &str) -> Result<(), String> {
        let session = self.session(session_id).await?;
        // 用 lstat 判断：指向目录的符号链接也要按文件删（删的是链接本身）。
        let attrs = session.symlink_metadata(path).await.map_err(describe)?;
        let file_type = attrs.file_type();
        let result = if file_type.is_dir() {
            session.remove_dir(path).await
        } else {
            session.remove_file(path).await
        };
        result.map_err(describe)
    }

    /// 开始下载，立即返回；之后的结果通过 `sink` 通知。
    ///
    /// 远端先下载到 `<local_path>.part`，写完再改名成目标；中途取消或失败会删掉临时文件。
    pub async fn download(
        &self,
        session_id: &str,
        remote_path: &str,
        local_path: PathBuf,
        overwrite: bool,
        transfer_id: &str,
        sink: Arc<dyn TransferSink>,
    ) -> Result<(), String> {
        let session = self.session(session_id).await?;
        if local_path.as_os_str().is_empty() {
            return Err("本地路径不能为空".into());
        }
        // 文件夹不支持递归下载：先 stat 给个明确的错误，而不是下载出一个空文件。
        let attrs = session.metadata(remote_path).await.map_err(describe)?;
        if attrs.file_type().is_dir() {
            return Err("暂不支持下载文件夹".into());
        }
        if !overwrite && Path::new(&local_path).exists() {
            return Err("本地已存在同名文件".into());
        }

        let cancel = self.register(transfer_id).await;
        let transfers = self.transfers.clone();
        let transfer_id = transfer_id.to_string();
        let remote_path = remote_path.to_string();
        tokio::spawn(async move {
            let outcome = download_loop(
                &session,
                &remote_path,
                &local_path,
                &transfer_id,
                &cancel,
                sink.as_ref(),
            )
            .await;
            finish_transfer(outcome, &transfer_id, sink.as_ref());
            transfers.lock().await.remove(&transfer_id);
        });
        Ok(())
    }

    /// 开始上传，立即返回；之后的结果通过 `sink` 通知。
    ///
    /// 远端文件按覆盖方式直写；中途取消或失败会尽量删掉传了一半的文件。
    pub async fn upload(
        &self,
        session_id: &str,
        local_path: PathBuf,
        remote_path: &str,
        transfer_id: &str,
        sink: Arc<dyn TransferSink>,
    ) -> Result<(), String> {
        let session = self.session(session_id).await?;
        if remote_path.trim().is_empty() {
            return Err("远端路径不能为空".into());
        }
        let meta = tokio::fs::metadata(&local_path)
            .await
            .map_err(|e| format!("无法打开本地文件：{e}"))?;
        if !meta.is_file() {
            return Err("暂不支持上传文件夹".into());
        }

        let cancel = self.register(transfer_id).await;
        let transfers = self.transfers.clone();
        let transfer_id = transfer_id.to_string();
        let remote_path = remote_path.to_string();
        tokio::spawn(async move {
            let outcome = upload_loop(
                &session,
                &local_path,
                &remote_path,
                &transfer_id,
                &cancel,
                sink.as_ref(),
            )
            .await;
            finish_transfer(outcome, &transfer_id, sink.as_ref());
            transfers.lock().await.remove(&transfer_id);
        });
        Ok(())
    }

    /// 取消传输。已经结束的传输会报错，调用方可以忽略。
    pub async fn cancel(&self, transfer_id: &str) -> Result<(), String> {
        match self.transfers.lock().await.get(transfer_id) {
            Some(cancel) => {
                cancel.store(true, Ordering::SeqCst);
                Ok(())
            }
            None => Err(format!("传输 {transfer_id} 不存在或已结束")),
        }
    }

    /// 关闭会话的 SFTP 通道。没打开过时什么也不做；它上面的传输会因通道断开而失败。
    pub async fn close(&self, session_id: &str) -> Result<(), String> {
        if let Some(connection) = self.sessions.lock().await.remove(session_id) {
            let _ = connection.session.close().await;
        }
        Ok(())
    }

    async fn register(&self, transfer_id: &str) -> Arc<AtomicBool> {
        let cancel = Arc::new(AtomicBool::new(false));
        self.transfers
            .lock()
            .await
            .insert(transfer_id.to_string(), cancel.clone());
        cancel
    }
}

/// 目录在前，同类按名称。
fn sort_entries(entries: &mut [SftpEntry]) {
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
}

/// 把 readdir 的一项转成契约类型；路径由 russh-sftp 按 `/` 拼好。
fn to_entry(entry: DirEntry) -> SftpEntry {
    let attrs: FileAttributes = entry.metadata();
    let file_type = attrs.file_type();
    SftpEntry {
        name: entry.file_name(),
        path: entry.path(),
        is_dir: file_type.is_dir(),
        is_symlink: file_type.is_symlink(),
        size: attrs.size.unwrap_or(0),
        modified: attrs.mtime.map(|secs| u64::from(secs) * 1000),
        permissions: attrs.permissions.map(format_permissions),
    }
}

/// 把权限位排成 `rwxr-xr-x`。
fn format_permissions(mode: u32) -> String {
    const BITS: [(u32, char); 9] = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    BITS.iter()
        .map(|&(bit, on)| if mode & bit != 0 { on } else { '-' })
        .collect()
}

// ---------------------------------------------------------------------------
// 建立 SFTP 会话
// ---------------------------------------------------------------------------

/// 在新开的通道上请求 `sftp` 子系统并完成协议初始化。
async fn start_sftp(mut channel: russh::Channel<Msg>) -> Result<SftpSession, String> {
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("请求 sftp 子系统失败：{e}"))?;

    tokio::time::timeout(SUBSYSTEM_TIMEOUT, async {
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Success) => break Ok(()),
                Some(ChannelMsg::Failure) => break Err("服务器不支持 sftp 子系统".to_string()),
                Some(ChannelMsg::Close) | None => {
                    break Err("连接在打开 sftp 时被关闭".to_string());
                }
                // 子系统回复之前不该有别的东西；真有的话也先丢掉，等 Success。
                Some(_) => {}
            }
        }
    })
    .await
    .map_err(|_| "打开 sftp 子系统超时".to_string())??;

    let mut config = SftpConfig::default();
    config.request_timeout_secs = REQUEST_TIMEOUT_SECS;
    SftpSession::new_with_config(channel.into_stream(), config)
        .await
        .map_err(|e| format!("初始化 sftp 失败：{}", describe(e)))
}

// ---------------------------------------------------------------------------
// 传输任务
// ---------------------------------------------------------------------------

/// 传输提前结束的原因。
enum TransferStop {
    Cancelled,
    Failed(String),
}

fn cancelled(cancel: &AtomicBool) -> Result<(), TransferStop> {
    if cancel.load(Ordering::SeqCst) {
        Err(TransferStop::Cancelled)
    } else {
        Ok(())
    }
}

/// 传输任务收尾：按结果发一次结束事件（取消来晚了、其实已经传完的按 done 算）。
fn finish_transfer(outcome: Result<(), TransferStop>, transfer_id: &str, sink: &dyn TransferSink) {
    let transfer_id = transfer_id.to_string();
    let event = match outcome {
        Ok(()) => SftpTransferEvent::Done { transfer_id },
        Err(TransferStop::Cancelled) => SftpTransferEvent::Cancelled { transfer_id },
        Err(TransferStop::Failed(message)) => SftpTransferEvent::Failed {
            transfer_id,
            message,
        },
    };
    sink.event(event);
}

async fn download_loop(
    sftp: &SftpSession,
    remote: &str,
    local: &Path,
    transfer_id: &str,
    cancel: &AtomicBool,
    sink: &dyn TransferSink,
) -> Result<(), TransferStop> {
    let mut file = sftp
        .open_with_flags(remote, OpenFlags::READ)
        .await
        .map_err(|e| TransferStop::Failed(describe(e)))?;
    let total = file
        .metadata()
        .await
        .map(|m| m.size.unwrap_or(0))
        .unwrap_or(0);

    let part = part_path(local);
    let outcome = pull_remote(&mut file, &part, total, transfer_id, cancel, sink).await;
    drop(file);
    match outcome {
        Ok(()) => replace_file(&part, local)
            .await
            .map_err(|e| TransferStop::Failed(format!("写入本地文件失败：{e}"))),
        Err(stop) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(stop)
        }
    }
}

/// 从远端逐块读、写进本地临时文件，按节流回传进度。
async fn pull_remote(
    remote: &mut File,
    part: &Path,
    total: u64,
    transfer_id: &str,
    cancel: &AtomicBool,
    sink: &dyn TransferSink,
) -> Result<(), TransferStop> {
    let mut local = tokio::fs::File::create(part)
        .await
        .map_err(|e| TransferStop::Failed(format!("无法创建本地文件：{e}")))?;
    let mut buffer = vec![0u8; CHUNK];
    let mut transferred = 0u64;
    let mut last = Instant::now();
    sink.progress(transfer_id, 0, total);

    loop {
        cancelled(cancel)?;
        let n = remote
            .read(&mut buffer)
            .await
            .map_err(|e| TransferStop::Failed(describe_io(e)))?;
        if n == 0 {
            break;
        }
        local
            .write_all(&buffer[..n])
            .await
            .map_err(|e| TransferStop::Failed(format!("写入本地文件失败：{e}")))?;
        transferred += n as u64;
        if last.elapsed() >= PROGRESS_INTERVAL {
            sink.progress(transfer_id, transferred, total);
            last = Instant::now();
        }
    }
    // 刷到磁盘尽力即可；失败也会在 rename 时暴露。
    let _ = local.sync_all().await;
    sink.progress(transfer_id, transferred, total);
    Ok(())
}

async fn upload_loop(
    sftp: &SftpSession,
    local: &Path,
    remote: &str,
    transfer_id: &str,
    cancel: &AtomicBool,
    sink: &dyn TransferSink,
) -> Result<(), TransferStop> {
    let mut local = tokio::fs::File::open(local)
        .await
        .map_err(|e| TransferStop::Failed(format!("无法打开本地文件：{e}")))?;
    let total = local.metadata().await.map(|m| m.len()).unwrap_or(0);
    let mut file = sftp
        .open_with_flags(
            remote,
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| TransferStop::Failed(describe(e)))?;

    let outcome = push_local(&mut local, &mut file, total, transfer_id, cancel, sink).await;
    match outcome {
        // close 会等到所有写入和关闭本身都被服务器确认。
        Ok(()) => file
            .close()
            .await
            .map_err(|e| TransferStop::Failed(format!("服务器没有确认写入：{}", describe_io(e)))),
        Err(stop) => {
            drop(file);
            // 传了一半的文件是坏的，尽量删掉；连接已经断了就别等太久。
            let _ = tokio::time::timeout(CLEANUP_TIMEOUT, sftp.remove_file(remote)).await;
            Err(stop)
        }
    }
}

/// 从本地逐块读、写进远端文件，按节流回传进度。
async fn push_local(
    local: &mut tokio::fs::File,
    remote: &mut File,
    total: u64,
    transfer_id: &str,
    cancel: &AtomicBool,
    sink: &dyn TransferSink,
) -> Result<(), TransferStop> {
    let mut buffer = vec![0u8; CHUNK];
    let mut transferred = 0u64;
    let mut last = Instant::now();
    sink.progress(transfer_id, 0, total);

    loop {
        cancelled(cancel)?;
        let n = local
            .read(&mut buffer)
            .await
            .map_err(|e| TransferStop::Failed(format!("读取本地文件失败：{e}")))?;
        if n == 0 {
            break;
        }
        remote
            .write_all(&buffer[..n])
            .await
            .map_err(|e| TransferStop::Failed(describe_io(e)))?;
        transferred += n as u64;
        if last.elapsed() >= PROGRESS_INTERVAL {
            sink.progress(transfer_id, transferred, total);
            last = Instant::now();
        }
    }
    sink.progress(transfer_id, transferred, total);
    Ok(())
}

fn part_path(local: &Path) -> PathBuf {
    let mut os = local.as_os_str().to_os_string();
    os.push(PART_SUFFIX);
    PathBuf::from(os)
}

/// 用临时文件替换目标：Unix 上 rename 直接覆盖；Windows 上 rename 不能覆盖已有文件，先删。
async fn replace_file(part: &Path, local: &Path) -> io::Result<()> {
    #[cfg(windows)]
    if local.exists() {
        tokio::fs::remove_file(local).await?;
    }
    tokio::fs::rename(part, local).await
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    /// 事件类型与 sftp.ts 的 JSON 形状一致。
    #[test]
    fn transfer_event_serialization_matches_contract() {
        let events = [
            SftpTransferEvent::Progress {
                transfer_id: "t1".into(),
                transferred: 10,
                total: 100,
            },
            SftpTransferEvent::Done {
                transfer_id: "t1".into(),
            },
            SftpTransferEvent::Failed {
                transfer_id: "t1".into(),
                message: "boom".into(),
            },
            SftpTransferEvent::Cancelled {
                transfer_id: "t1".into(),
            },
        ];
        let expected = [
            r#"{"type":"progress","transferId":"t1","transferred":10,"total":100}"#,
            r#"{"type":"done","transferId":"t1"}"#,
            r#"{"type":"failed","transferId":"t1","message":"boom"}"#,
            r#"{"type":"cancelled","transferId":"t1"}"#,
        ];
        for (event, json) in events.iter().zip(expected) {
            assert_eq!(serde_json::to_string(event).unwrap(), json);
        }
    }

    #[test]
    fn entry_serialization_matches_contract() {
        let entry = SftpEntry {
            name: "a.txt".into(),
            path: "/tmp/a.txt".into(),
            is_dir: false,
            is_symlink: false,
            size: 12,
            modified: Some(1_700_000_000_000),
            permissions: Some("rw-r--r--".into()),
        };
        assert_eq!(
            serde_json::to_string(&entry).unwrap(),
            r#"{"name":"a.txt","path":"/tmp/a.txt","isDir":false,"isSymlink":false,"size":12,"modified":1700000000000,"permissions":"rw-r--r--"}"#
        );
    }

    #[test]
    fn permissions_are_formatted_like_ls() {
        assert_eq!(format_permissions(0o100644), "rw-r--r--");
        assert_eq!(format_permissions(0o40755), "rwxr-xr-x");
        assert_eq!(format_permissions(0), "---------");
    }

    /// 目录在前，同类按名称，不区分大小写时也稳定。
    #[test]
    fn entries_sort_dirs_first_then_by_name() {
        let entry = |name: &str, is_dir: bool| SftpEntry {
            name: name.into(),
            path: format!("/{name}"),
            is_dir,
            is_symlink: false,
            size: 0,
            modified: None,
            permissions: None,
        };
        let mut entries = vec![
            entry("b.txt", false),
            entry("zdir", true),
            entry("a.txt", false),
            entry("adir", true),
        ];
        sort_entries(&mut entries);
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["adir", "zdir", "a.txt", "b.txt"]);
    }

    #[test]
    fn part_path_keeps_extension() {
        assert_eq!(
            part_path(Path::new("/tmp/a.tar.gz")),
            PathBuf::from("/tmp/a.tar.gz.part")
        );
    }

    /// 服务器给的状态码映射成固定文案；带说明的失败原样透出说明。
    #[test]
    fn status_errors_are_described() {
        let status = |code: StatusCode, message: &str| {
            SftpError::Status(russh_sftp::protocol::Status {
                id: 0,
                status_code: code,
                error_message: message.into(),
                language_tag: String::new(),
            })
        };
        assert_eq!(
            describe(status(StatusCode::NoSuchFile, "")),
            "文件或目录不存在"
        );
        assert_eq!(
            describe(status(StatusCode::PermissionDenied, "")),
            "没有权限"
        );
        assert_eq!(
            describe(status(StatusCode::Failure, "Directory not empty")),
            "Directory not empty"
        );
        assert_eq!(describe(status(StatusCode::Failure, "")), "操作失败");
        assert_eq!(describe(SftpError::Timeout), "服务器没有响应");
    }

    /// 远端读写错误里包着的 SFTP 状态能拆出来。
    #[test]
    fn io_errors_unwrap_sftp_status() {
        let inner = SftpError::Status(russh_sftp::protocol::Status {
            id: 0,
            status_code: StatusCode::PermissionDenied,
            error_message: String::new(),
            language_tag: String::new(),
        });
        let error = io::Error::other(inner);
        assert_eq!(describe_io(error), "没有权限");
        assert_eq!(describe_io(io::Error::other("plain")), "plain");
    }

    /// 不存在的会话 / 传输上各命令应返回错误而非 panic。
    #[tokio::test]
    async fn commands_on_missing_session_fail() {
        let core = SftpCore::new();
        assert!(core.list("nope", ".").await.is_err());
        assert!(core.mkdir("nope", "/x").await.is_err());
        assert!(core.rename("nope", "/a", "/b").await.is_err());
        assert!(core.remove("nope", "/a").await.is_err());
        assert!(core.exists("nope", "/a").await.is_err());
        assert!(core.cancel("nope").await.is_err());
        // 没打开过的会话关闭是空操作。
        assert!(core.close("nope").await.is_ok());
    }
}
