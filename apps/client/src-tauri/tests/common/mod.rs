//! 集成测试共用的辅助：拉起假主机、连接、收集事件、轮询等待。
//!
//! `tests/*.rs` 里 `mod common;` 后使用。放在 `mod.rs` 里是为了让 cargo 不把它当成测试文件；
//! 每个测试文件只用得到其中一部分，所以不警告未使用。

// 每个集成测试 crate 都把整个模块编一遍，没被那个文件用到的函数不该报 dead_code。
#![allow(dead_code)]

use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use teamterminal_lib::ssh::{AuthKind, SshConnectParams, SshCore, SshEvent, SshSink};

pub const HOST: &str = "127.0.0.1";
pub const PORT: u16 = 2222;
/// 仓库根目录（apps/client/src-tauri 往上三级）。
pub const REPO_ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../..");
/// 各阶段等待上限。
pub const WAIT: Duration = Duration::from_secs(45);

// ---------------------------------------------------------------------------
// 假主机的启动与清理
// ---------------------------------------------------------------------------

/// 假主机的子进程，以及当前有多少个测试在用它。
///
/// 同一个测试文件里的用例是并行跑的：先结束的用例不能把别人还在用的假主机杀掉，
/// 所以按使用计数，最后一个用例退出时才停。
#[derive(Default)]
struct SshdState {
    child: Option<Child>,
    users: usize,
}

static SSHD: std::sync::OnceLock<std::sync::Mutex<SshdState>> = std::sync::OnceLock::new();

fn sshd_state() -> &'static std::sync::Mutex<SshdState> {
    SSHD.get_or_init(|| std::sync::Mutex::new(SshdState::default()))
}

/// 用完假主机的凭据：drop 时归还使用计数。
pub struct SshdGuard;

impl Drop for SshdGuard {
    fn drop(&mut self) {
        let mut state = sshd_state().lock().unwrap();
        state.users = state.users.saturating_sub(1);
        if state.users == 0 {
            if let Some(mut child) = state.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn port_open() -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], PORT));
    std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok()
}

fn find_bun() -> Option<PathBuf> {
    if let Ok(path_env) = std::env::var("PATH") {
        let from_path = std::env::split_paths(&path_env)
            .map(|dir| dir.join("bun"))
            .find(|candidate| candidate.is_file());
        if let Some(found) = from_path {
            return Some(found);
        }
    }
    // bun 不在测试进程的 PATH 里时，尝试常见安装位置。
    if let Ok(home) = std::env::var("HOME") {
        let candidate = std::path::Path::new(&home).join(".bun/bin/bun");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// 确保假主机可用：已在运行（本进程起的或外面起的）则复用，否则启动一个子进程并等待端口就绪。
pub fn ensure_sshd() -> SshdGuard {
    let mut state = sshd_state().lock().unwrap();
    state.users += 1;
    if port_open() {
        return SshdGuard;
    }

    let bun = find_bun().expect("找不到 bun，无法启动假主机");
    let mut child = Command::new(bun)
        .arg("scripts/dev/fake-sshd.ts")
        .current_dir(REPO_ROOT)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("启动假主机失败");

    let deadline = Instant::now() + Duration::from_secs(30);
    while !port_open() {
        if Instant::now() > deadline {
            let _ = child.kill();
            panic!("假主机 30 秒内未在 127.0.0.1:{PORT} 就绪");
        }
        if let Ok(Some(status)) = child.try_wait() {
            panic!("假主机进程提前退出（status={status}，请检查 ssh-keygen 是否可用）");
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    state.child = Some(child);
    SshdGuard
}

// ---------------------------------------------------------------------------
// 临时目录
// ---------------------------------------------------------------------------

/// 每个场景一个独立的临时目录（按时间戳隔离），测试结束时调用方自己清理。
pub fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "teamterminal-test-{tag}-{}-{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 场景独立的 known_hosts 文件（放在自己的临时目录里）。
pub fn temp_known_hosts(tag: &str) -> PathBuf {
    temp_dir(tag).join("known_hosts.json")
}

// ---------------------------------------------------------------------------
// SSH 会话
// ---------------------------------------------------------------------------

pub fn connect_params(session_id: &str) -> SshConnectParams {
    SshConnectParams {
        session_id: session_id.to_string(),
        address: HOST.to_string(),
        port: PORT,
        username: "tester".into(),
        auth_kind: AuthKind::Password,
        secret: "x".into(),
        passphrase: None,
        cols: 80,
        rows: 24,
    }
}

/// 收集输出与事件的最小 sink。
#[derive(Default)]
pub struct TestSink {
    outputs: std::sync::Mutex<Vec<Vec<u8>>>,
    events: std::sync::Mutex<Vec<SshEvent>>,
}

impl SshSink for TestSink {
    fn output(&self, data: Vec<u8>) {
        self.outputs.lock().unwrap().push(data);
    }

    fn event(&self, event: SshEvent) {
        self.events.lock().unwrap().push(event);
    }
}

impl TestSink {
    pub fn events(&self) -> Vec<SshEvent> {
        self.events.lock().unwrap().clone()
    }

    pub fn output_text(&self) -> String {
        let outputs = self.outputs.lock().unwrap();
        String::from_utf8_lossy(&outputs.concat()).into_owned()
    }

    fn connected(&self, session_id: &str) -> bool {
        self.events().iter().any(
            |event| matches!(event, SshEvent::Connected { session_id: s, .. } if s == session_id),
        )
    }
}

// ---------------------------------------------------------------------------
// 等待
// ---------------------------------------------------------------------------

/// 轮询直到 `check` 返回 Some 或超时。
pub async fn wait_for<T>(mut check: impl FnMut() -> Option<T>, what: &str) -> T {
    let deadline = Instant::now() + WAIT;
    loop {
        if let Some(value) = check() {
            return value;
        }
        if Instant::now() > deadline {
            panic!("等待超时：{what}");
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// 同 [`wait_for`]，但检查本身要 await（例如发一条 SFTP 命令看它是否已报错）。
pub async fn wait_for_async<T, Fut>(mut check: impl FnMut() -> Fut, what: &str) -> T
where
    Fut: std::future::Future<Output = Option<T>>,
{
    let deadline = Instant::now() + WAIT;
    loop {
        if let Some(value) = check().await {
            return value;
        }
        if Instant::now() > deadline {
            panic!("等待超时：{what}");
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// 连接假主机并信任指纹，等到 `connected` 后返回 sink。
///
/// 第一次连接会收到 host-key 事件，这里一律信任（假主机不校验真实性）。
pub async fn connect_terminal(
    ssh: &SshCore,
    session_id: &str,
    sink: Arc<TestSink>,
    known_hosts: PathBuf,
) {
    ssh.connect(connect_params(session_id), sink.clone(), known_hosts)
        .await
        .expect("ssh_connect 应接受参数");

    // 未知主机：先收到 host-key 事件再信任；已知主机则直接连上。
    tokio::time::timeout(WAIT, async {
        loop {
            let events = sink.events();
            if events.iter().any(
                |event| matches!(event, SshEvent::HostKey { session_id: s, .. } if s == session_id),
            ) {
                break;
            }
            if sink.connected(session_id) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("等待 host-key / connected 事件超时");
    if !sink.connected(session_id) {
        ssh.trust(session_id, true)
            .await
            .expect("ssh_trust(accept) 应路由成功");
    }

    wait_for(
        || sink.connected(session_id).then_some(()),
        "connected 事件",
    )
    .await;
}

/// 断开会话并等到 `closed`。
pub async fn disconnect_terminal(ssh: &SshCore, session_id: &str, sink: &TestSink) {
    ssh.disconnect(session_id)
        .await
        .expect("ssh_disconnect 应成功");
    wait_for(
        || {
            sink.events().iter().any(|event| {
                matches!(event, SshEvent::Closed { session_id: s, .. } if s == session_id)
            })
            .then_some(())
        },
        "closed 事件",
    )
    .await;
}
