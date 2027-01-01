//! SFTP 集成测试：在 `scripts/dev/fake-sshd.ts` 的假主机上走通文件面板的完整流程。
//!
//! 假主机把 sftp 子系统交给系统的 sftp-server，所以这里操作的是本机当前用户的真实文件；
//! 全部放在一个临时目录里，测试结束后删除。
//!
//! 覆盖：打开（复用终端连接）→ mkdir → 上传 → 列目录 → exists → 下载（含覆盖 / 拒绝覆盖）
//! → rename → remove（空目录可删、非空拒绝）→ 关闭；传输中途取消；SFTP 随终端会话结束。

mod common;

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use common::{
    connect_terminal, disconnect_terminal, ensure_sshd, temp_dir, temp_known_hosts, wait_for,
    wait_for_async, TestSink,
};
use teamterminal_lib::sftp::{SftpCore, SftpTransferEvent, TransferSink};
use teamterminal_lib::ssh::SshCore;

/// 收集传输事件的 sink。
#[derive(Default)]
struct TestTransferSink {
    events: std::sync::Mutex<Vec<SftpTransferEvent>>,
}

impl TransferSink for TestTransferSink {
    fn event(&self, event: SftpTransferEvent) {
        self.events.lock().unwrap().push(event);
    }
}

impl TestTransferSink {
    fn of(&self, transfer_id: &str) -> Vec<SftpTransferEvent> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|event| match event {
                SftpTransferEvent::Progress {
                    transfer_id: id, ..
                }
                | SftpTransferEvent::Done { transfer_id: id }
                | SftpTransferEvent::Failed {
                    transfer_id: id, ..
                }
                | SftpTransferEvent::Cancelled { transfer_id: id } => id == transfer_id,
            })
            .cloned()
            .collect()
    }

    /// 结束事件（done / failed / cancelled）；还没结束时为 None。
    fn outcome(&self, transfer_id: &str) -> Option<SftpTransferEvent> {
        self.of(transfer_id)
            .into_iter()
            .find(|event| !matches!(event, SftpTransferEvent::Progress { .. }))
    }

    /// 已经传了超过 `bytes` 的进度事件。
    fn progressed_past(&self, transfer_id: &str, bytes: u64) -> Option<()> {
        self.of(transfer_id).iter().any(|event| {
            matches!(event, SftpTransferEvent::Progress { transferred, .. } if *transferred > bytes)
        }).then_some(())
    }
}

/// 确定性伪随机内容：避免全零文件在传输或存储层被特殊处理，掩盖损坏。
fn pattern_bytes(len: usize) -> Vec<u8> {
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut out = Vec::with_capacity(len);
    while out.len() < len {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        out.extend_from_slice(&state.to_le_bytes());
    }
    out.truncate(len);
    out
}

/// 远端路径按 SFTP 的习惯是字符串；这里都是本机路径，直接转。
fn remote_path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// 连上终端并打开 SFTP，返回 (会话 id, sink, SFTP 家目录)。
async fn open_terminal_with_sftp(
    ssh: &SshCore,
    sftp: &SftpCore,
    session_id: &str,
) -> (Arc<TestSink>, String) {
    let sink = Arc::new(TestSink::default());
    connect_terminal(ssh, session_id, sink.clone(), temp_known_hosts(session_id)).await;
    let home = sftp.open(ssh, session_id).await.expect("sftp_open 应成功");
    (sink, home)
}

#[tokio::test(flavor = "multi_thread")]
async fn sftp_roundtrip() {
    let _sshd = ensure_sshd();
    let ssh = SshCore::new();
    let sftp = SftpCore::new();
    let (sink, home) = open_terminal_with_sftp(&ssh, &sftp, "sftp-a").await;
    assert!(home.starts_with('/'), "家目录应为绝对路径：{home}");
    // 再开一次复用同一条通道，返回同一个家目录。
    assert_eq!(sftp.open(&ssh, "sftp-a").await.unwrap(), home);

    // 本地文件放 dir，远端操作都在 dir/upload 里（顺便测 mkdir）。
    let dir = temp_dir("sftp-roundtrip");
    let remote_dir = dir.join("remote");
    let remote_dir_str = remote_path(&remote_dir);
    sftp.mkdir("sftp-a", &remote_dir_str)
        .await
        .expect("mkdir 应成功");

    // --- 上传：3 MiB 多一点，不是整块大小，验证尾部处理 ---
    let payload = pattern_bytes(3 * 1024 * 1024 + 12_345);
    let local_upload = dir.join("upload.bin");
    std::fs::write(&local_upload, &payload).unwrap();
    let remote_file = remote_dir.join("upload.bin");
    let remote_file_str = remote_path(&remote_file);
    let up = Arc::new(TestTransferSink::default());
    sftp.upload(
        "sftp-a",
        local_upload.clone(),
        &remote_file_str,
        "t-up",
        up.clone(),
    )
    .await
    .expect("upload 应开始");
    let outcome = wait_for(|| up.outcome("t-up"), "上传结束事件").await;
    assert!(
        matches!(outcome, SftpTransferEvent::Done { .. }),
        "上传应以 done 结束：{outcome:?}"
    );
    assert_eq!(
        std::fs::read(&remote_file).unwrap(),
        payload,
        "远端内容应与本地一致"
    );
    // 进度单调递增，最后一个 progress 等于 total。
    let progress: Vec<(u64, u64)> = up
        .of("t-up")
        .iter()
        .filter_map(|event| match event {
            SftpTransferEvent::Progress {
                transferred, total, ..
            } => Some((*transferred, *total)),
            _ => None,
        })
        .collect();
    assert!(
        progress.len() >= 2,
        "至少有开头和结尾两个进度：{progress:?}"
    );
    assert!(
        progress.windows(2).all(|pair| pair[0].0 <= pair[1].0),
        "进度应单调递增：{progress:?}"
    );
    let (last_transferred, last_total) = *progress.last().unwrap();
    assert_eq!(last_total, payload.len() as u64);
    assert_eq!(last_transferred, last_total);

    // --- 列目录：目录在前，同类按名称；属性来自服务器 ---
    let sub = remote_dir.join("sub");
    sftp.mkdir("sftp-a", &remote_path(&sub))
        .await
        .expect("mkdir sub 应成功");
    let entries = sftp.list("sftp-a", &remote_dir_str).await.unwrap();
    let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, ["sub", "upload.bin"]);
    let uploaded = entries.iter().find(|e| e.name == "upload.bin").unwrap();
    assert!(!uploaded.is_dir);
    assert!(!uploaded.is_symlink);
    assert_eq!(uploaded.size, payload.len() as u64);
    assert_eq!(uploaded.path, remote_file_str);
    assert!(uploaded.modified.is_some(), "服务器应返回修改时间");
    assert!(
        uploaded
            .permissions
            .as_deref()
            .is_some_and(|p| p.len() == 9),
        "权限应为 9 个字符：{:?}",
        uploaded.permissions
    );
    assert!(entries.iter().find(|e| e.name == "sub").unwrap().is_dir);

    // --- exists ---
    assert!(sftp.exists("sftp-a", &remote_file_str).await.unwrap());
    assert!(!sftp
        .exists("sftp-a", &remote_path(&remote_dir.join("nope")))
        .await
        .unwrap());

    // --- 下载到另一路径，逐字节比较；临时文件已改名 ---
    let local_download = dir.join("download.bin");
    let down = Arc::new(TestTransferSink::default());
    sftp.download(
        "sftp-a",
        &remote_file_str,
        local_download.clone(),
        false,
        "t-down",
        down.clone(),
    )
    .await
    .expect("download 应开始");
    let outcome = wait_for(|| down.outcome("t-down"), "下载结束事件").await;
    assert!(
        matches!(outcome, SftpTransferEvent::Done { .. }),
        "{outcome:?}"
    );
    assert_eq!(std::fs::read(&local_download).unwrap(), payload);
    assert!(
        !dir.join("download.bin.part").exists(),
        "下载完成后临时文件应已改名"
    );

    // 目标已存在：不覆盖时拒绝开始，覆盖时允许。
    let err = sftp
        .download(
            "sftp-a",
            &remote_file_str,
            local_download.clone(),
            false,
            "t-dup",
            down.clone(),
        )
        .await
        .expect_err("不覆盖时下载应被拒绝");
    assert!(err.contains("已存在"), "{err}");
    assert!(down.outcome("t-dup").is_none(), "被拒绝的下载不应有事件");
    sftp.download(
        "sftp-a",
        &remote_file_str,
        local_download.clone(),
        true,
        "t-over",
        down.clone(),
    )
    .await
    .expect("覆盖下载应开始");
    wait_for(|| down.outcome("t-over"), "覆盖下载结束事件").await;

    // 文件夹：两个方向都明确拒绝。
    let err = sftp
        .download(
            "sftp-a",
            &remote_dir_str,
            dir.join("x"),
            true,
            "t-dir",
            down.clone(),
        )
        .await
        .expect_err("下载文件夹应被拒绝");
    assert!(err.contains("文件夹"), "{err}");
    let err = sftp
        .upload(
            "sftp-a",
            remote_dir.clone(),
            &format!("{remote_dir_str}/x"),
            "t-udir",
            down.clone(),
        )
        .await
        .expect_err("上传文件夹应被拒绝");
    assert!(err.contains("文件夹"), "{err}");

    // --- rename ---
    let renamed = remote_dir.join("renamed.bin");
    sftp.rename("sftp-a", &remote_file_str, &remote_path(&renamed))
        .await
        .expect("rename 应成功");
    assert!(sftp.exists("sftp-a", &remote_path(&renamed)).await.unwrap());
    assert!(!sftp.exists("sftp-a", &remote_file_str).await.unwrap());

    // --- remove：文件可删；非空目录拒绝；空目录可删 ---
    sftp.remove("sftp-a", &remote_path(&renamed))
        .await
        .expect("remove 文件应成功");
    assert!(!renamed.exists());
    let nested = sub.join("nested");
    sftp.mkdir("sftp-a", &remote_path(&nested))
        .await
        .expect("mkdir nested 应成功");
    assert!(
        sftp.remove("sftp-a", &remote_path(&sub)).await.is_err(),
        "非空目录不应被删除"
    );
    assert!(nested.exists(), "删除失败不应动目录里的东西");
    sftp.remove("sftp-a", &remote_path(&nested))
        .await
        .expect("remove 空目录应成功");
    sftp.remove("sftp-a", &remote_path(&sub))
        .await
        .expect("remove 空目录应成功");
    assert!(!sub.exists());
    // 不存在的路径：报错。
    assert!(sftp
        .remove("sftp-a", &remote_path(&remote_dir.join("ghost")))
        .await
        .is_err());

    // --- 终端会话不受影响：开过 SFTP 通道后 shell 照常 ---
    ssh.write("sftp-a", b"echo AFTER-SFTP\n".to_vec())
        .await
        .expect("ssh_write 应成功");
    wait_for(
        || sink.output_text().contains("AFTER-SFTP").then_some(()),
        "SFTP 之后的终端输出",
    )
    .await;

    // --- 关闭后各命令报错 ---
    sftp.close("sftp-a").await.expect("close 应成功");
    assert!(sftp.list("sftp-a", &remote_dir_str).await.is_err());
    assert!(sftp.close("sftp-a").await.is_ok(), "重复关闭是空操作");

    disconnect_terminal(&ssh, "sftp-a", &sink).await;
    std::fs::remove_dir_all(&dir).unwrap();
}

/// 上传中途取消：以 cancelled 结束，远端不留传了一半的文件。
#[tokio::test(flavor = "multi_thread")]
async fn sftp_upload_cancel_cleans_up() {
    let _sshd = ensure_sshd();
    let ssh = SshCore::new();
    let sftp = SftpCore::new();
    let (sink, _home) = open_terminal_with_sftp(&ssh, &sftp, "sftp-cancel").await;

    let dir = temp_dir("sftp-cancel");
    // 稀疏文件：512 MiB 但不占磁盘，读出来全是零；够大，保证取消时还在传。
    let local = dir.join("big.bin");
    let file = std::fs::File::create(&local).unwrap();
    file.set_len(512 * 1024 * 1024).unwrap();
    drop(file);
    let remote = remote_path(&dir.join("remote.bin"));

    let events = Arc::new(TestTransferSink::default());
    sftp.upload("sftp-cancel", local, &remote, "t-cancel", events.clone())
        .await
        .expect("upload 应开始");
    wait_for(
        || events.progressed_past("t-cancel", 1024 * 1024),
        "上传进度超过 1 MiB",
    )
    .await;
    sftp.cancel("t-cancel").await.expect("cancel 应路由成功");
    let outcome = wait_for(|| events.outcome("t-cancel"), "取消后的结束事件").await;
    assert!(
        matches!(outcome, SftpTransferEvent::Cancelled { .. }),
        "应以 cancelled 结束：{outcome:?}"
    );
    // 残留清理是尽力而为，但本机应当很快。
    wait_for(
        || (!Path::new(&remote).exists()).then_some(()),
        "远端残留文件被删除",
    )
    .await;
    // 已经结束的传输再取消：报错而不是 panic。
    assert!(sftp.cancel("t-cancel").await.is_err());
    // 取消传输不影响会话：之后的操作照常。
    assert!(sftp.exists("sftp-cancel", ".").await.unwrap());

    disconnect_terminal(&ssh, "sftp-cancel", &sink).await;
    std::fs::remove_dir_all(&dir).unwrap();
}

/// 终端会话结束后 SFTP 会话随之移除，之后不能再打开。
#[tokio::test(flavor = "multi_thread")]
async fn sftp_ends_with_terminal_session() {
    let _sshd = ensure_sshd();
    let ssh = SshCore::new();
    let sftp = SftpCore::new();
    let (sink, _home) = open_terminal_with_sftp(&ssh, &sftp, "sftp-end").await;
    assert!(sftp.list("sftp-end", ".").await.is_ok());

    disconnect_terminal(&ssh, "sftp-end", &sink).await;
    wait_for_async(
        || async { sftp.list("sftp-end", ".").await.is_err().then_some(()) },
        "SFTP 会话随终端会话移除",
    )
    .await;
    assert!(sftp.open(&ssh, "sftp-end").await.is_err());
}

/// 还没就绪（指纹待确认）或根本不存在的会话上不能打开 SFTP。
#[tokio::test(flavor = "multi_thread")]
async fn sftp_open_requires_connected_session() {
    let _sshd = ensure_sshd();
    let ssh = SshCore::new();
    let sftp = SftpCore::new();
    assert!(sftp.open(&ssh, "nope").await.is_err());

    // 连接后不回应指纹：会话一直停在那里，没有可用连接。
    let sink = Arc::new(TestSink::default());
    ssh.connect(
        common::connect_params("sftp-pending"),
        sink.clone(),
        temp_known_hosts("sftp-pending"),
    )
    .await
    .expect("ssh_connect 应接受参数");
    let err = sftp
        .open(&ssh, "sftp-pending")
        .await
        .expect_err("未就绪的会话不应打开 SFTP");
    assert!(err.contains("尚未就绪"), "{err}");
    ssh.disconnect("sftp-pending").await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
}
