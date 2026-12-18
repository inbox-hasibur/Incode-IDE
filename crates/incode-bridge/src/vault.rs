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

/// Snapshot metadata for an open editor tab persisted across WebView process kills.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenBufferSnapshot {
    pub path: String,
    #[serde(default)]
    pub dirty: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsaved_content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor_line: Option<usize>,
}

/// Per-workspace open buffer state stored in `<data_dir>/config.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceViewState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_file_path: Option<String>,
    #[serde(default)]
    pub open_buffers: Vec<OpenBufferSnapshot>,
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
    #[serde(default)]
    pub workspace_states: HashMap<String, WorkspaceViewState>,
}

/// Boolean presence flags for stored credentials without exposing secret values.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretStatus {
    pub gemini_api_key: bool,
    pub openrouter_api_key: bool,
    pub custom_openai_api_key: bool,
    pub github_token: bool,
}

/// Canonical credential keys supported across Desktop vaults and Mobile Keystore/Keychain adapters.
pub const KNOWN_SECRET_KEYS: &[&str] = &[
    "gemini_api_key",
    "openrouter_api_key",
    "custom_openai_api_key",
    "github_token",
];

/// Abstraction over app-private secret storage (`ConfigVault` on desktop/dev, Keystore/Keychain on mobile).
pub trait SecretStore: Send + Sync {
    fn get(&self, key: &str) -> Result<Option<String>, String>;
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
    fn delete(&self, key: &str) -> Result<(), String>;

    fn status(&self) -> Result<SecretStatus, String> {
        let has = |k: &str| {
            self.get(k)
                .ok()
                .flatten()
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false)
        };
        Ok(SecretStatus {
            gemini_api_key: has("gemini_api_key"),
            openrouter_api_key: has("openrouter_api_key"),
            custom_openai_api_key: has("custom_openai_api_key"),
            github_token: has("github_token"),
        })
    }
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

    pub fn workspace_state(&self, workspace_key: &str) -> WorkspaceViewState {
        self.load_config()
            .workspace_states
            .get(workspace_key)
            .cloned()
            .unwrap_or_default()
    }

    pub fn save_workspace_state(&self, workspace_key: &str, state: WorkspaceViewState) {
        let mut cfg = self.load_config();
        cfg.workspace_states.insert(workspace_key.to_string(), state);
        self.save_config(&cfg);
    }

    pub fn load_secrets(&self) -> PersistedSecrets {
        let path = self.data_dir.join("vault.json");
        std::fs::read_to_string(path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    pub fn save_secret(&self, key: &str, value: &str) {
        let _ = SecretStore::set(self, key, value);
    }

    fn write_secrets(&self, secrets: &PersistedSecrets) -> Result<(), String> {
        let path = self.data_dir.join("vault.json");
        let json = serde_json::to_string_pretty(secrets).map_err(|e| e.to_string())?;
        std::fs::write(&path, json).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

impl SecretStore for ConfigVault {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        Ok(self.load_secrets().entries.get(key).cloned())
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        let trimmed = value.trim().to_string();
        if trimmed.is_empty() {
            return self.delete(key);
        }
        let mut secrets = self.load_secrets();
        secrets.entries.insert(key.to_string(), trimmed);
        self.write_secrets(&secrets)
    }

    fn delete(&self, key: &str) -> Result<(), String> {
        let mut secrets = self.load_secrets();
        secrets.entries.remove(key);
        self.write_secrets(&secrets)
    }

    fn status(&self) -> Result<SecretStatus, String> {
        let secrets = self.load_secrets();
        let has = |k: &str| {
            secrets
                .entries
                .get(k)
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false)
        };
        Ok(SecretStatus {
            gemini_api_key: has("gemini_api_key"),
            openrouter_api_key: has("openrouter_api_key"),
            custom_openai_api_key: has("custom_openai_api_key"),
            github_token: has("github_token"),
        })
    }
}
