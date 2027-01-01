//! TeamTerminal 桌面客户端的 Rust 侧：
//! SSH 连接（russh）、SFTP 文件传输（russh-sftp，复用 SSH 连接）、主机指纹 TOFU 校验、登录令牌存储。

mod commands;
pub mod sftp;
pub mod ssh;
pub mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(ssh::SshCore::new())
        .manage(sftp::SftpCore::new())
        .invoke_handler(tauri::generate_handler![
            commands::ssh_connect,
            commands::ssh_write,
            commands::ssh_resize,
            commands::ssh_trust,
            commands::ssh_disconnect,
            commands::ssh_sftp_open,
            commands::ssh_sftp_list,
            commands::ssh_sftp_mkdir,
            commands::ssh_sftp_rename,
            commands::ssh_sftp_remove,
            commands::ssh_sftp_exists,
            commands::ssh_sftp_download,
            commands::ssh_sftp_upload,
            commands::ssh_sftp_cancel,
            commands::ssh_sftp_close,
            commands::load_token,
            commands::save_token,
            commands::clear_token,
        ])
        .run(tauri::generate_context!())
        .expect("TeamTerminal 启动失败");
}
