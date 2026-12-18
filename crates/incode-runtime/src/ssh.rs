use crate::proot::RemoteSshTarget;
use crate::runner::run_captured_command;
use async_trait::async_trait;
use incode_core::{IncodeError, Result, TerminalRunner};
use tokio::process::Command;

/// Runs bounded workspace commands on a remote dev machine via OpenSSH (`ssh`).
/// Enables code execution and builds for iOS devices and heavy Android offloads.
#[derive(Debug, Clone)]
pub struct RemoteSshExecutor {
    pub target: RemoteSshTarget,
    pub identity_file: Option<String>,
}

impl RemoteSshExecutor {
    pub fn new(target: RemoteSshTarget, identity_file: Option<String>) -> Result<Self> {
        validate_ssh_target(&target)?;
        Ok(Self {
            target,
            identity_file: identity_file.filter(|s| !s.trim().is_empty()),
        })
    }

    /// Builds sanitized OpenSSH CLI arguments for executing `command` inside `remote_workspace`.
    pub fn build_ssh_args(&self, command: &str) -> Vec<String> {
        let mut args = vec![
            "-o".into(),
            "BatchMode=yes".into(),
            "-o".into(),
            "ConnectTimeout=10".into(),
            "-p".into(),
            self.target.port.to_string(),
        ];

        if let Some(key) = &self.identity_file {
            args.push("-i".into());
            args.push(key.clone());
        }

        args.push(format!("{}@{}", self.target.user.trim(), self.target.host.trim()));
        let escaped_ws = posix_single_quote(&self.target.remote_workspace);
        let escaped_cmd = posix_single_quote(command);
        args.push(format!("cd {escaped_ws} && /bin/sh -lc {escaped_cmd}"));
        args
    }
}

#[async_trait]
impl TerminalRunner for RemoteSshExecutor {
    async fn run_command(&self, command: &str, timeout_secs: u64) -> Result<(i32, String)> {
        let mut cmd = Command::new("ssh");
        cmd.args(self.build_ssh_args(command));
        run_captured_command(cmd, timeout_secs).await
    }
}

fn validate_ssh_target(target: &RemoteSshTarget) -> Result<()> {
    let host = target.host.trim();
    let user = target.user.trim();
    if host.is_empty() || user.is_empty() {
        return Err(IncodeError::Runtime("SSH host and user are required".into()));
    }
    if host.starts_with('-') || user.starts_with('-') {
        return Err(IncodeError::InvalidPath("invalid SSH host/user".into()));
    }
    if target.port == 0 {
        return Err(IncodeError::Runtime("SSH port must be greater than 0".into()));
    }
    Ok(())
}

fn posix_single_quote(raw: &str) -> String {
    let mut out = String::from("'");
    for ch in raw.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}
