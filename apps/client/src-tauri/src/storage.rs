//! 配置与已知主机指纹的文件存储。
//!
//! 文件都放在应用配置目录（正式环境由 Tauri 的 `app_config_dir` 提供，
//! 测试可传临时目录），Unix 下敏感文件权限为 0600。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// `config.json` 的内容。
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppConfig {
    /// server 的基础地址，如 `http://127.0.0.1:3000`。
    pub server_url: Option<String>,
    /// 登录 server 的令牌。
    pub token: Option<String>,
}

/// `known_hosts.json` 里的一条记录，键为 `"<address>:<port>"`。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostEntry {
    /// 主机密钥算法名，如 `ssh-ed25519`。
    pub key_type: String,
    /// SHA256 指纹，形如 `SHA256:<base64>`。
    pub fingerprint: String,
}

/// 应用配置文件路径。
pub fn config_path(dir: &Path) -> PathBuf {
    dir.join("config.json")
}

/// 已知主机文件路径。
pub fn known_hosts_path(dir: &Path) -> PathBuf {
    dir.join("known_hosts.json")
}

/// 读取应用配置；文件不存在时返回默认值。
pub fn load_config(dir: &Path) -> Result<AppConfig, String> {
    let path = config_path(dir);
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|e| format!("解析 config.json 失败：{e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AppConfig::default()),
        Err(e) => Err(format!("读取 config.json 失败：{e}")),
    }
}

/// 写入应用配置（0600）。
pub fn save_config(dir: &Path, config: &AppConfig) -> Result<(), String> {
    create_dir(dir)?;
    let raw = serde_json::to_string_pretty(config).map_err(|e| format!("序列化配置失败：{e}"))?;
    write_private_file(&config_path(dir), &raw)
}

/// 更新 `server_url`；传 `None` 表示清除。
pub fn set_server_url(dir: &Path, url: Option<String>) -> Result<(), String> {
    let mut config = load_config(dir)?;
    config.server_url = url;
    save_config(dir, &config)
}

/// 更新 `token`；传 `None` 表示清除。
pub fn set_token(dir: &Path, token: Option<String>) -> Result<(), String> {
    let mut config = load_config(dir)?;
    config.token = token;
    save_config(dir, &config)
}

/// 读取 known_hosts；文件不存在时返回空表。
pub fn load_known_hosts(path: &Path) -> Result<HashMap<String, KnownHostEntry>, String> {
    match fs::read_to_string(path) {
        Ok(raw) => {
            serde_json::from_str(&raw).map_err(|e| format!("解析 known_hosts.json 失败：{e}"))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(e) => Err(format!("读取 known_hosts.json 失败：{e}")),
    }
}

/// 写入 known_hosts（0600）。
pub fn save_known_hosts(
    path: &Path,
    hosts: &HashMap<String, KnownHostEntry>,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        create_dir(parent)?;
    }
    let raw =
        serde_json::to_string_pretty(hosts).map_err(|e| format!("序列化 known_hosts 失败：{e}"))?;
    write_private_file(path, &raw)
}

fn create_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败：{e}"))
}

/// 写入敏感文件，Unix 下设置 0600 权限。
fn write_private_file(path: &Path, contents: &str) -> Result<(), String> {
    fs::write(path, contents).map_err(|e| format!("写入 {} 失败：{e}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("设置文件权限失败：{e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let config = AppConfig {
            server_url: Some("http://127.0.0.1:3000".into()),
            token: Some("secret-token".into()),
        };
        save_config(dir.path(), &config).unwrap();
        let loaded = load_config(dir.path()).unwrap();
        assert_eq!(loaded.server_url.as_deref(), Some("http://127.0.0.1:3000"));
        assert_eq!(loaded.token.as_deref(), Some("secret-token"));
    }

    #[test]
    fn config_missing_file_is_default() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = load_config(dir.path()).unwrap();
        assert!(loaded.server_url.is_none());
        assert!(loaded.token.is_none());
    }

    #[test]
    fn config_update_keeps_other_field() {
        let dir = tempfile::tempdir().unwrap();
        set_server_url(dir.path(), Some("http://example.com".into())).unwrap();
        set_token(dir.path(), Some("t".into())).unwrap();
        set_token(dir.path(), None).unwrap();
        let loaded = load_config(dir.path()).unwrap();
        assert_eq!(loaded.server_url.as_deref(), Some("http://example.com"));
        assert!(loaded.token.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn sensitive_files_are_0600() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        set_token(dir.path(), Some("t".into())).unwrap();
        let mode = fs::metadata(config_path(dir.path()))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
        let hosts = HashMap::from([(
            "h:22".to_string(),
            KnownHostEntry {
                key_type: "ssh-ed25519".into(),
                fingerprint: "SHA256:abc".into(),
            },
        )]);
        save_known_hosts(&known_hosts_path(dir.path()), &hosts).unwrap();
        let mode = fs::metadata(known_hosts_path(dir.path()))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn known_hosts_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = known_hosts_path(dir.path());
        let mut hosts = load_known_hosts(&path).unwrap();
        assert!(hosts.is_empty());
        hosts.insert(
            "host:22".to_string(),
            KnownHostEntry {
                key_type: "ssh-ed25519".into(),
                fingerprint: "SHA256:xyz".into(),
            },
        );
        save_known_hosts(&path, &hosts).unwrap();
        let loaded = load_known_hosts(&path).unwrap();
        assert_eq!(loaded["host:22"].fingerprint, "SHA256:xyz");
    }
}
