use crate::proot::RemoteSshTarget;
use crate::runner::format_captured_output;
use async_trait::async_trait;
use incode_core::{IncodeError, Result, TerminalRunner};
use russh::keys::{
    PrivateKey, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key, load_secret_key,
};
use russh::{ChannelMsg, Disconnect, client};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

/// Pure-Rust SSH authentication mechanism used on mobile and desktop sandboxes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SshAuth {
    Password {
        password: String,
    },
    PrivateKeyPem {
        pem: String,
        #[serde(default)]
        passphrase: Option<String>,
    },
    IdentityFile {
        path: String,
        #[serde(default)]
        passphrase: Option<String>,
    },
}

/// Pure-Rust (`russh`) SSH executor implementing `TerminalRunner` without external `ssh` binaries.
/// Enables remote command execution and builds on Android/iOS sandboxes.
#[derive(Debug, Clone)]
pub struct RemoteSshExecutor {
    pub target: RemoteSshTarget,
    pub identity_file: Option<String>,
    pub auth: Option<SshAuth>,
}

struct IncodeSshClientHandler;

impl client::Handler for IncodeSshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        Ok(true)
    }
}

impl RemoteSshExecutor {
    pub fn new(target: RemoteSshTarget, identity_file: Option<String>) -> Result<Self> {
        validate_ssh_target(&target)?;
        let clean_id = identity_file.filter(|s| !s.trim().is_empty());
        let auth = clean_id.as_ref().map(|p| SshAuth::IdentityFile {
            path: p.clone(),
            passphrase: None,
        });
        Ok(Self {
            target,
            identity_file: clean_id,
            auth,
        })
    }

    pub fn with_auth(mut self, auth: SshAuth) -> Self {
        self.auth = Some(auth);
        self
    }

    /// Formats the sanitized remote command executing inside `target.remote_workspace`.
    pub fn build_remote_shell_command(&self, command: &str) -> String {
        let escaped_ws = posix_single_quote(&self.target.remote_workspace);
        let escaped_cmd = posix_single_quote(command);
        format!("cd {escaped_ws} && /bin/sh -lc {escaped_cmd}")
    }

    /// Builds sanitized SSH invocation flags & command preview for diagnostics and tests.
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
        args.push(self.build_remote_shell_command(command));
        args
    }

    async fn execute_russh(
        &self,
        command: &str,
        timeout: Duration,
        exec_direct_shell: bool,
    ) -> Result<(i32, String)> {
        let mut cfg = client::Config::default();
        cfg.inactivity_timeout = Some(timeout.max(Duration::from_secs(10)));
        let cfg = Arc::new(cfg);

        let host = self.target.host.trim().to_string();
        let port = self.target.port;
        let user = self.target.user.trim().to_string();

        let mut session = client::connect(cfg, (host.as_str(), port), IncodeSshClientHandler)
            .await
            .map_err(|e| IncodeError::Runtime(format!("SSH connect to {host}:{port} failed: {e}")))?;

        let authenticated = self.authenticate_session(&mut session, &user).await?;
        if !authenticated {
            return Err(IncodeError::Runtime(format!(
                "SSH authentication rejected for {user}@{host}:{port}"
            )));
        }

        let mut channel = session
            .channel_open_session()
            .await
            .map_err(|e| IncodeError::Runtime(format!("SSH channel open failed: {e}")))?;

        let remote_cmd = if exec_direct_shell {
            command.to_string()
        } else {
            self.build_remote_shell_command(command)
        };
        channel
            .exec(true, remote_cmd.as_bytes())
            .await
            .map_err(|e| IncodeError::Runtime(format!("SSH exec failed: {e}")))?;

        let mut out_bytes = Vec::new();
        let mut err_bytes = Vec::new();
        let mut exit_code: i32 = 0;

        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => out_bytes.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, ext } => {
                    if ext == 1 {
                        err_bytes.extend_from_slice(&data);
                    } else {
                        out_bytes.extend_from_slice(&data);
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => exit_code = exit_status as i32,
                ChannelMsg::Close => break,
                _ => {}
            }
        }

        let _ = session
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;

        Ok((exit_code, format_captured_output(&out_bytes, &err_bytes)))
    }

    async fn authenticate_session(
        &self,
        session: &mut client::Handle<IncodeSshClientHandler>,
        user: &str,
    ) -> Result<bool> {
        match &self.auth {
            Some(SshAuth::Password { password }) => {
                let res = session
                    .authenticate_password(user, password)
                    .await
                    .map_err(|e| IncodeError::Runtime(format!("SSH password auth error: {e}")))?;
                Ok(res.success())
            }
            Some(SshAuth::PrivateKeyPem { pem, passphrase }) => {
                let key = decode_secret_key(pem, passphrase.as_deref())
                    .map_err(|e| IncodeError::Runtime(format!("invalid SSH private key PEM: {e}")))?;
                auth_with_private_key(session, user, key).await
            }
            Some(SshAuth::IdentityFile { path, passphrase }) => {
                let key = load_secret_key(path, passphrase.as_deref()).map_err(|e| {
                    IncodeError::Runtime(format!("failed to load SSH key `{path}`: {e}"))
                })?;
                auth_with_private_key(session, user, key).await
            }
            None => {
                for candidate in default_ssh_key_candidates() {
                    if candidate.is_file()
                        && let Ok(key) = load_secret_key(&candidate, None)
                    {
                        return auth_with_private_key(session, user, key).await;
                    }
                }
                Err(IncodeError::Runtime(
                    "SSH credentials required: attach SshAuth password or private key PEM/file"
                        .into(),
                ))
            }
        }
    }

    /// Executes a raw payload directly against an SSH exec channel without wrapping in `/bin/sh -lc`
    /// (useful for minimal embedded servers or tests).
    pub async fn run_raw_exec(&self, command: &str, timeout_secs: u64) -> Result<(i32, String)> {
        let dur = Duration::from_secs(timeout_secs.max(1));
        tokio::time::timeout(dur, self.execute_russh(command, dur, true))
            .await
            .map_err(|_| IncodeError::Runtime(format!("SSH command timed out after {timeout_secs}s")))?
    }
}

async fn auth_with_private_key(
    session: &mut client::Handle<IncodeSshClientHandler>,
    user: &str,
    key: PrivateKey,
) -> Result<bool> {
    let hash_alg = session
        .best_supported_rsa_hash()
        .await
        .ok()
        .flatten()
        .flatten();
    let res = session
        .authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg))
        .await
        .map_err(|e| IncodeError::Runtime(format!("SSH key auth error: {e}")))?;
    Ok(res.success())
}

fn default_ssh_key_candidates() -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) else {
        return Vec::new();
    };
    let ssh_dir = PathBuf::from(home).join(".ssh");
    vec![ssh_dir.join("id_ed25519"), ssh_dir.join("id_rsa")]
}

#[async_trait]
impl TerminalRunner for RemoteSshExecutor {
    async fn run_command(&self, command: &str, timeout_secs: u64) -> Result<(i32, String)> {
        let dur = Duration::from_secs(timeout_secs.max(1));
        tokio::time::timeout(dur, self.execute_russh(command, dur, false))
            .await
            .map_err(|_| IncodeError::Runtime(format!("SSH command timed out after {timeout_secs}s")))?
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
