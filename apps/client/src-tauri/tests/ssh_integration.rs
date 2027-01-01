//! SSH 核心集成测试：连接 `scripts/dev/fake-sshd.ts` 提供的假 SSH 主机。
//!
//! 覆盖完整生命周期：TOFU 首次信任 / echo 读写 / resize / 断开，以及
//! 已知主机跳过确认、用户拒绝指纹两种分支。
//!
//! 若 127.0.0.1:2222 没有假主机在运行，测试会自动以子进程方式启动
//! `bun scripts/dev/fake-sshd.ts`，并在测试结束时将其终止。

mod common;

use std::sync::Arc;

use common::{connect_params, ensure_sshd, temp_known_hosts, wait_for, TestSink};
use teamterminal_lib::ssh::{SshCore, SshEvent};

// ---------------------------------------------------------------------------
// 用例专属的等待工具
// ---------------------------------------------------------------------------

fn find_event(events: &[SshEvent], pred: impl Fn(&SshEvent) -> bool) -> Option<SshEvent> {
    events.iter().find(|e| pred(e)).cloned()
}

fn host_key_info(event: &SshEvent) -> Option<(String, String)> {
    match event {
        SshEvent::HostKey {
            fingerprint,
            key_type,
            ..
        } => Some((fingerprint.clone(), key_type.clone())),
        _ => None,
    }
}

fn connected_of(session_id: &str) -> impl Fn(&SshEvent) -> bool + '_ {
    move |e| matches!(e, SshEvent::Connected { session_id: s, .. } if s == session_id)
}

fn closed_of(session_id: &str) -> impl Fn(&SshEvent) -> bool + '_ {
    move |e| matches!(e, SshEvent::Closed { session_id: s, .. } if s == session_id)
}

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

/// 完整生命周期：
/// A) 首次连接 → host-key 事件 → trust(true) → connected → echo RUST-PONG
///    → resize → disconnect → closed；
/// B) 同一 known_hosts 再次连接 → 不再询问指纹，直接 connected；
/// C) 全新 known_hosts → host-key 事件 → trust(false) → closed 且无 connected。
#[tokio::test(flavor = "multi_thread")]
async fn ssh_session_lifecycle() {
    let _sshd = ensure_sshd();
    let core = SshCore::new();

    // --- 场景 A：首次连接，信任指纹并完成一次命令往返 ---
    let known_hosts_a = temp_known_hosts("a");
    let sink_a = Arc::new(TestSink::default());
    core.connect(
        connect_params("sess-a"),
        sink_a.clone(),
        known_hosts_a.clone(),
    )
    .await
    .expect("ssh_connect 应接受参数");

    // 未知主机：先收到 host-key 事件。
    let (fingerprint, key_type) = wait_for(
        || sink_a.events().iter().find_map(host_key_info),
        "host-key 事件",
    )
    .await;
    assert_eq!(key_type, "ssh-ed25519");
    assert!(
        fingerprint.starts_with("SHA256:"),
        "指纹应为 SHA256:<base64> 形式：{fingerprint}"
    );

    core.trust("sess-a", true)
        .await
        .expect("ssh_trust(accept) 应路由成功");

    wait_for(
        || {
            sink_a
                .events()
                .iter()
                .find(|e| connected_of("sess-a")(e))
                .cloned()
        },
        "connected 事件",
    )
    .await;

    core.write("sess-a", b"echo RUST-PONG\n".to_vec())
        .await
        .expect("ssh_write 应成功");
    wait_for(
        || sink_a.output_text().contains("RUST-PONG").then_some(()),
        "包含 RUST-PONG 的输出",
    )
    .await;

    core.resize("sess-a", 120, 40)
        .await
        .expect("ssh_resize 应成功");

    core.disconnect("sess-a")
        .await
        .expect("ssh_disconnect 应成功");
    let closed_a = wait_for(
        || {
            sink_a
                .events()
                .iter()
                .find(|e| closed_of("sess-a")(e))
                .cloned()
        },
        "closed 事件",
    )
    .await;
    let SshEvent::Closed { message, .. } = &closed_a else {
        panic!("应为 closed 事件");
    };
    println!("场景 A 结束消息：{message}");

    // --- 场景 B：同一 known_hosts 再次连接，不再询问指纹 ---
    let sink_b = Arc::new(TestSink::default());
    core.connect(
        connect_params("sess-b"),
        sink_b.clone(),
        known_hosts_a.clone(),
    )
    .await
    .expect("ssh_connect 应接受参数");

    let events_b = wait_for(
        || {
            let events = sink_b.events();
            find_event(&events, connected_of("sess-b")).map(|_| events)
        },
        "场景 B 的 connected 事件",
    )
    .await;
    assert!(
        find_event(&events_b, |e| host_key_info(e).is_some()).is_none(),
        "已知主机不应再发 host-key 事件：{events_b:?}"
    );
    core.disconnect("sess-b")
        .await
        .expect("ssh_disconnect 应成功");
    wait_for(
        || {
            sink_b
                .events()
                .iter()
                .find(|e| closed_of("sess-b")(e))
                .cloned()
        },
        "场景 B 的 closed 事件",
    )
    .await;

    // --- 场景 C：全新 known_hosts，用户拒绝指纹 ---
    let known_hosts_c = temp_known_hosts("c");
    let sink_c = Arc::new(TestSink::default());
    core.connect(connect_params("sess-c"), sink_c.clone(), known_hosts_c)
        .await
        .expect("ssh_connect 应接受参数");

    wait_for(
        || {
            sink_c
                .events()
                .iter()
                .find(|e| host_key_info(e).is_some())
                .cloned()
        },
        "场景 C 的 host-key 事件",
    )
    .await;

    core.trust("sess-c", false)
        .await
        .expect("ssh_trust(reject) 应路由成功");
    let closed_c = wait_for(
        || {
            sink_c
                .events()
                .iter()
                .find(|e| closed_of("sess-c")(e))
                .cloned()
        },
        "场景 C 的 closed 事件",
    )
    .await;
    let events_c = sink_c.events();
    assert!(
        find_event(&events_c, connected_of("sess-c")).is_none(),
        "拒绝指纹后不应出现 connected"
    );
    let SshEvent::Closed {
        message: c_message, ..
    } = &closed_c
    else {
        panic!("应为 closed 事件");
    };
    println!("场景 C 结束消息：{c_message}");

    // 会话结束后，写操作应报错而不是挂起。
    let err = core
        .write("sess-a", b"late\n".to_vec())
        .await
        .expect_err("会话结束后 write 应失败");
    println!("会话结束后 write 错误：{err}");
}

/// 对不存在会话的各命令应返回错误而非 panic。
#[tokio::test(flavor = "multi_thread")]
async fn commands_on_missing_session_fail() {
    let core = SshCore::new();
    assert!(core.write("nope", vec![1]).await.is_err());
    assert!(core.resize("nope", 80, 24).await.is_err());
    assert!(core.trust("nope", true).await.is_err());
    assert!(core.disconnect("nope").await.is_err());
    assert!(core.open_channel("nope").await.is_err());
    assert!(core.session_closed("nope").await.is_none());
}
