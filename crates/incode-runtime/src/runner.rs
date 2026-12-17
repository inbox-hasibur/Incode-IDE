use crate::proot::PRootConfig;
use async_trait::async_trait;
use incode_core::{IncodeError, Result, TerminalRunner};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{RwLock, broadcast, mpsc};
use uuid::Uuid;

/// Execution mode for `LocalShellExecutor`.
#[derive(Debug, Clone)]
pub enum ExecutionBackend {
    NativeHostShell,
    AndroidPRoot(PRootConfig),
}

/// Runs bounded commands in the active workspace and captures output for `run_terminal`.
#[derive(Clone)]
pub struct LocalShellExecutor {
    working_dir: PathBuf,
    backend: ExecutionBackend,
}

impl LocalShellExecutor {
    pub fn native(working_dir: impl AsRef<Path>) -> Self {
        Self {
            working_dir: working_dir.as_ref().to_path_buf(),
            backend: ExecutionBackend::NativeHostShell,
        }
    }

    pub fn proot(working_dir: impl AsRef<Path>, cfg: PRootConfig) -> Self {
        Self {
            working_dir: working_dir.as_ref().to_path_buf(),
            backend: ExecutionBackend::AndroidPRoot(cfg),
        }
    }
}

#[async_trait]
impl TerminalRunner for LocalShellExecutor {
    async fn run_command(&self, command: &str, timeout_secs: u64) -> Result<(i32, String)> {
        let mut cmd = match &self.backend {
            ExecutionBackend::NativeHostShell => build_host_shell_cmd(command, &self.working_dir),
            ExecutionBackend::AndroidPRoot(cfg) => {
                let (bin, args, envs) = cfg.build_command_args(command);
                let mut c = Command::new(bin);
                c.args(args);
                for (k, v) in envs {
                    c.env(k, v);
                }
                c
            }
        };

        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| IncodeError::Runtime(format!("failed to spawn shell command: {e}")))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let run_fut = async move {
            let mut out_buf = Vec::new();
            let mut err_buf = Vec::new();
            if let Some(mut s) = stdout {
                let _ = s.read_to_end(&mut out_buf).await;
            }
            if let Some(mut e) = stderr {
                let _ = e.read_to_end(&mut err_buf).await;
            }
            let status = child.wait().await?;
            Ok::<_, std::io::Error>((status.code().unwrap_or(-1), out_buf, err_buf))
        };

        let (code, out_bytes, err_bytes) =
            tokio::time::timeout(std::time::Duration::from_secs(timeout_secs.max(1)), run_fut)
                .await
                .map_err(|_| {
                    IncodeError::Runtime(format!("command timed out after {timeout_secs}s"))
                })?
                .map_err(IncodeError::Io)?;

        let mut combined = String::from_utf8_lossy(&out_bytes).into_owned();
        let err_str = String::from_utf8_lossy(&err_bytes);
        if !err_str.trim().is_empty() {
            if !combined.is_empty() && !combined.ends_with('\n') {
                combined.push('\n');
            }
            combined.push_str(&err_str);
        }

        // Bound output so compiler dumps do not overflow mobile context budgets.
        const MAX_OUTPUT_CHARS: usize = 12_000;
        if combined.chars().count() > MAX_OUTPUT_CHARS {
            let tail: String = combined
                .chars()
                .rev()
                .take(MAX_OUTPUT_CHARS)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            combined = format!("...[truncated earlier output]\n{tail}");
        }

        Ok((code, combined))
    }
}

/// Interactive streaming shell session handle connected to `xterm.js`.
struct InteractiveSession {
    stdin_tx: mpsc::Sender<String>,
    output_tx: broadcast::Sender<String>,
    child: Arc<RwLock<Option<Child>>>,
}

/// Manages live interactive terminal sessions for the UI.
#[derive(Clone, Default)]
pub struct TerminalSessionManager {
    sessions: Arc<RwLock<HashMap<String, InteractiveSession>>>,
}

impl TerminalSessionManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn spawn_shell(
        &self,
        working_dir: impl AsRef<Path>,
    ) -> Result<(String, broadcast::Receiver<String>)> {
        let session_id = Uuid::new_v4().to_string();
        let mut cmd = build_interactive_shell_cmd(working_dir.as_ref());
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| IncodeError::Runtime(format!("failed to start interactive shell: {e}")))?;

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| IncodeError::Runtime("missing stdin on shell".into()))?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let (stdin_tx, mut stdin_rx) = mpsc::channel::<String>(64);
        let (output_tx, output_rx) = broadcast::channel::<String>(256);
        let child_arc = Arc::new(RwLock::new(Some(child)));

        tokio::spawn(async move {
            while let Some(data) = stdin_rx.recv().await {
                if stdin.write_all(data.as_bytes()).await.is_err() {
                    break;
                }
                let _ = stdin.flush().await;
            }
        });

        if let Some(out) = stdout {
            let tx = output_tx.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(out);
                let mut buf = [0u8; 2048];
                while let Ok(n) = reader.read(&mut buf).await {
                    if n == 0 {
                        break;
                    }
                    let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let _ = tx.send(chunk);
                }
            });
        }

        if let Some(err) = stderr {
            let tx = output_tx.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(err).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let _ = tx.send(format!("{line}\r\n"));
                }
            });
        }

        self.sessions.write().await.insert(
            session_id.clone(),
            InteractiveSession {
                stdin_tx,
                output_tx,
                child: child_arc,
            },
        );

        Ok((session_id, output_rx))
    }

    pub async fn send_input(&self, session_id: &str, data: &str) -> Result<()> {
        let guard = self.sessions.read().await;
        let sess = guard
            .get(session_id)
            .ok_or_else(|| IncodeError::NotFound(format!("terminal session `{session_id}`")))?;
        sess.stdin_tx
            .send(data.to_string())
            .await
            .map_err(|e| IncodeError::Runtime(e.to_string()))
    }

    pub async fn subscribe(&self, session_id: &str) -> Result<broadcast::Receiver<String>> {
        let guard = self.sessions.read().await;
        let sess = guard
            .get(session_id)
            .ok_or_else(|| IncodeError::NotFound(format!("terminal session `{session_id}`")))?;
        Ok(sess.output_tx.subscribe())
    }

    pub async fn kill(&self, session_id: &str) -> Result<()> {
        if let Some(sess) = self.sessions.write().await.remove(session_id)
            && let Some(mut child) = sess.child.write().await.take()
        {
            let _ = child.kill().await;
        }
        Ok(())
    }
}

fn build_host_shell_cmd(command: &str, working_dir: &Path) -> Command {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoLogo", "-NoProfile", "-Command", command])
            .current_dir(working_dir);
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", command]).current_dir(working_dir);
        cmd
    }
}

fn build_interactive_shell_cmd(working_dir: &Path) -> Command {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("cmd.exe");
        cmd.arg("/Q").current_dir(working_dir);
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-i").current_dir(working_dir);
        cmd
    }
}
