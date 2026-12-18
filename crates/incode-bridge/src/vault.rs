use incode_git::RepoMode;
use incode_providers::BrainProfile;
use incode_runtime::RemoteSshTarget;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Summary of a previously opened workspace persisted for quick 1-tap switching.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentWorkspace {
    pub name: String,
    pub mode: RepoMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
}

/// Non-secret user preferences persisted in `<data_dir>/config.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PersistedConfig {
    pub active_brain_id: Option<String>,
    #[serde(default)]
    pub custom_profiles: Vec<BrainProfile>,
    pub github_oauth_client_id: Option<String>,
    #[serde(default)]
    pub ssh_targets: Vec<RemoteSshTarget>,
    pub active_ssh_target_id: Option<String>,
    #[serde(default)]
    pub recent_workspaces: Vec<RecentWorkspace>,
}

/// App-private secret store persisted under `<data_dir>/vault.json` (never inside repo workspaces).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PersistedSecrets {
    #[serde(default)]
    pub entries: HashMap<String, String>,
}

#[derive(Clone)]
pub struct ConfigVault {
    data_dir: PathBuf,
}

impl ConfigVault {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        let dir = data_dir.as_ref().to_path_buf();
        let _ = std::fs::create_dir_all(&dir);
        Self { data_dir: dir }
    }

    pub fn load_config(&self) -> PersistedConfig {
        let path = self.data_dir.join("config.json");
        std::fs::read_to_string(path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    pub fn save_config(&self, cfg: &PersistedConfig) {
        if let Ok(json) = serde_json::to_string_pretty(cfg) {
            let _ = std::fs::write(self.data_dir.join("config.json"), json);
        }
    }

    pub fn load_secrets(&self) -> PersistedSecrets {
        let path = self.data_dir.join("vault.json");
        std::fs::read_to_string(path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    pub fn save_secret(&self, key: &str, value: &str) {
        let mut secrets = self.load_secrets();
        let trimmed = value.trim().to_string();
        if trimmed.is_empty() {
            secrets.entries.remove(key);
        } else {
            secrets.entries.insert(key.to_string(), trimmed);
        }
        let path = self.data_dir.join("vault.json");
        if let Ok(json) = serde_json::to_string_pretty(&secrets) {
            let _ = std::fs::write(&path, json);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
        }
    }
}
