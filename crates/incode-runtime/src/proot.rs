use futures::StreamExt;
use incode_core::{IncodeError, Result};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tokio::io::AsyncWriteExt;

/// Modular ARM64 Linux toolchain packages downloadable inside Android PRoot mode.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolchainPack {
    pub id: String,
    pub display_name: String,
    pub binaries: Vec<String>,
    pub approx_size_mb: usize,
    pub arch: String,
}

/// Persisted metadata for an installed PRoot toolchain bundle.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledToolchain {
    pub id: String,
    pub archive_path: String,
    pub sha256: String,
    pub size_bytes: u64,
}

/// Returns supported downloadable ARM64 Linux toolchain packs for Android PRoot.
pub fn available_toolchains() -> Vec<ToolchainPack> {
    vec![
        ToolchainPack {
            id: "python-arm64".into(),
            display_name: "Python 3.12 + pip".into(),
            binaries: vec!["python3".into(), "pip".into()],
            approx_size_mb: 38,
            arch: "aarch64".into(),
        },
        ToolchainPack {
            id: "node-arm64".into(),
            display_name: "Node.js 22 LTS + npm".into(),
            binaries: vec!["node".into(), "npm".into()],
            approx_size_mb: 52,
            arch: "aarch64".into(),
        },
        ToolchainPack {
            id: "clang-arm64".into(),
            display_name: "Clang / LLVM + lld + make".into(),
            binaries: vec!["clang".into(), "clang++".into(), "make".into()],
            approx_size_mb: 145,
            arch: "aarch64".into(),
        },
        ToolchainPack {
            id: "rust-arm64".into(),
            display_name: "Rust (rustc + cargo)".into(),
            binaries: vec!["rustc".into(), "cargo".into()],
            approx_size_mb: 240,
            arch: "aarch64".into(),
        },
    ]
}

/// Manages Android PRoot rootfs packs (download, SHA-256 verification, install registry, removal).
#[derive(Clone)]
pub struct PRootBootstrapManager {
    base_dir: PathBuf,
    http: Client,
}

impl PRootBootstrapManager {
    pub fn new(base_dir: impl AsRef<Path>) -> Result<Self> {
        let dir = base_dir.as_ref().to_path_buf();
        std::fs::create_dir_all(dir.join("packs"))?;
        std::fs::create_dir_all(dir.join("rootfs"))?;
        let http = Client::builder()
            .build()
            .map_err(|e| IncodeError::Runtime(e.to_string()))?;
        Ok(Self {
            base_dir: dir,
            http,
        })
    }

    pub fn list_installed(&self) -> Result<Vec<InstalledToolchain>> {
        let manifest = self.base_dir.join("toolchains.json");
        if !manifest.exists() {
            return Ok(Vec::new());
        }
        let raw = std::fs::read_to_string(manifest)?;
        Ok(serde_json::from_str(&raw).unwrap_or_default())
    }

    /// Downloads a toolchain pack archive, verifies optional SHA-256, and registers it locally.
    pub async fn install_pack(
        &self,
        pack_id: &str,
        download_url: &str,
        expected_sha256: Option<&str>,
    ) -> Result<InstalledToolchain> {
        let safe_id = sanitize_pack_id(pack_id)?;
        let archive_path = self.base_dir.join("packs").join(format!("{safe_id}.tar.gz"));
        let part_path = self
            .base_dir
            .join("packs")
            .join(format!("{safe_id}.tar.gz.part"));

        let resp = self
            .http
            .get(download_url)
            .send()
            .await
            .map_err(|e| IncodeError::Runtime(format!("toolchain download failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(IncodeError::Runtime(format!(
                "toolchain download HTTP {}",
                resp.status()
            )));
        }

        let mut file = tokio::fs::File::create(&part_path).await?;
        let mut hasher = Sha256::new();
        let mut stream = resp.bytes_stream();
        let mut total = 0_u64;

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| IncodeError::Runtime(e.to_string()))?;
            hasher.update(&chunk);
            file.write_all(&chunk).await?;
            total += chunk.len() as u64;
        }
        file.flush().await?;
        drop(file);

        let actual_sha = hex::encode(hasher.finalize());
        if let Some(expected) = expected_sha256
            && !expected.eq_ignore_ascii_case(&actual_sha)
        {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(IncodeError::Runtime(format!(
                "toolchain SHA-256 mismatch for {safe_id}: expected {expected}, got {actual_sha}"
            )));
        }

        if archive_path.exists() {
            tokio::fs::remove_file(&archive_path).await?;
        }
        tokio::fs::rename(&part_path, &archive_path).await?;

        let record = InstalledToolchain {
            id: safe_id.clone(),
            archive_path: archive_path.display().to_string(),
            sha256: actual_sha,
            size_bytes: total,
        };

        let mut all = self.list_installed()?;
        all.retain(|p| p.id != safe_id);
        all.push(record.clone());
        all.sort_by(|a, b| a.id.cmp(&b.id));
        std::fs::write(
            self.base_dir.join("toolchains.json"),
            serde_json::to_string_pretty(&all)?,
        )?;
        Ok(record)
    }

    pub fn remove_pack(&self, pack_id: &str) -> Result<bool> {
        let safe_id = sanitize_pack_id(pack_id)?;
        let archive = self.base_dir.join("packs").join(format!("{safe_id}.tar.gz"));
        if archive.exists() {
            std::fs::remove_file(archive)?;
        }
        let mut all = self.list_installed()?;
        let before = all.len();
        all.retain(|p| p.id != safe_id);
        std::fs::write(
            self.base_dir.join("toolchains.json"),
            serde_json::to_string_pretty(&all)?,
        )?;
        Ok(all.len() < before)
    }
}

fn sanitize_pack_id(id: &str) -> Result<String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(IncodeError::InvalidPath(format!(
            "invalid toolchain pack id `{id}`"
        )));
    }
    Ok(trimmed.to_string())
}

/// Builds a sandboxed `proot` invocation for Android local Linux compilation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PRootConfig {
    pub proot_bin: PathBuf,
    pub rootfs_dir: PathBuf,
    pub tmp_dir: PathBuf,
    pub workspace_dir: PathBuf,
}

impl PRootConfig {
    /// Generates the CLI argument vector and environment variables for `proot`.
    pub fn build_command_args(&self, shell_command: &str) -> (PathBuf, Vec<String>, Vec<(String, String)>) {
        let ws_bind = format!("{}:/workspace", self.workspace_dir.display());
        let args = vec![
            "-0".into(),
            "-r".into(),
            self.rootfs_dir.display().to_string(),
            "-b".into(),
            "/dev".into(),
            "-b".into(),
            "/proc".into(),
            "-b".into(),
            ws_bind,
            "-w".into(),
            "/workspace".into(),
            "/bin/sh".into(),
            "-lc".into(),
            shell_command.to_string(),
        ];

        let env = vec![
            ("HOME".into(), "/root".into()),
            ("TERM".into(), "xterm-256color".into()),
            ("PATH".into(), "/usr/local/bin:/usr/bin:/bin".into()),
            ("PROOT_TMP_DIR".into(), self.tmp_dir.display().to_string()),
        ];

        (self.proot_bin.clone(), args, env)
    }
}

/// Remote SSH target used for iOS terminal execution and heavy Android build offload.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteSshTarget {
    pub id: String,
    pub label: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub remote_workspace: String,
}

/// Host/device execution toolchain availability flags.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeCapabilities {
    pub os: String,
    pub arch: String,
    pub has_git: bool,
    pub has_ssh: bool,
    pub has_proot: bool,
    pub has_python: bool,
    pub has_node: bool,
    pub has_rustc: bool,
    pub has_clang: bool,
    pub has_llama_server: bool,
}

/// Probes PATH for available runtime, compiler, SSH, PRoot, and local LLM binaries.
pub fn detect_runtime_capabilities() -> RuntimeCapabilities {
    RuntimeCapabilities {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        has_git: binary_exists_on_path(&["git"]),
        has_ssh: binary_exists_on_path(&["ssh"]),
        has_proot: binary_exists_on_path(&["proot"]),
        has_python: binary_exists_on_path(&["python3", "python"]),
        has_node: binary_exists_on_path(&["node"]),
        has_rustc: binary_exists_on_path(&["rustc"]),
        has_clang: binary_exists_on_path(&["clang", "gcc"]),
        has_llama_server: binary_exists_on_path(&["llama-server"]),
    }
}

fn binary_exists_on_path(names: &[&str]) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ""] } else { &[""] };
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            for ext in exts {
                if dir.join(format!("{name}{ext}")).is_file() {
                    return true;
                }
            }
        }
    }
    false
}
