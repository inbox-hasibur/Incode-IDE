use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Modular ARM64 Linux toolchain packages downloadable inside Android PRoot mode.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolchainPack {
    pub id: String,
    pub display_name: String,
    pub binaries: Vec<String>,
    pub approx_size_mb: usize,
    pub arch: String,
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
