//! TeamTerminal 桌面客户端的 Rust 侧：
//! SSH 连接（russh）、主机指纹 TOFU 校验、配置与令牌存储。

mod commands;
pub mod ssh;
pub mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ssh::SshCore::new())
        .invoke_handler(tauri::generate_handler![
            commands::ssh_connect,
            commands::ssh_write,
            commands::ssh_resize,
            commands::ssh_trust,
            commands::ssh_disconnect,
            commands::get_server_url,
            commands::set_server_url,
            commands::load_token,
            commands::save_token,
            commands::clear_token,
        ])
        .run(tauri::generate_context!())
        .expect("TeamTerminal 启动失败");
}
