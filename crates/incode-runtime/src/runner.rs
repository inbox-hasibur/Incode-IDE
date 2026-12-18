use crate::proot::PRootConfig;
use async_trait::async_trait;
use incode_core::{IncodeError, Result, TerminalRunner};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::{RwLock, broadcast, mpsc};
use uuid::Uuid;

#[cfg(not(target_os = "ios"))]
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
#[cfg(not(target_os = "ios"))]
use std::io::{Read, Write};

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
        let cmd = match &self.backend {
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

        run_captured_command(cmd, timeout_secs).await
    }
}

/// Executes a pre-configured Tokio command with timeout and bounded output capture.
pub async fn run_captured_command(mut cmd: Command, timeout_secs: u64) -> Result<(i32, String)> {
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
            .map_err(|_| IncodeError::Runtime(format!("command timed out after {timeout_secs}s")))?
            .map_err(IncodeError::Io)?;

    Ok((code, format_captured_output(&out_bytes, &err_bytes)))
}

/// Combines stdout/stderr safely and keeps at most the trailing 12,000 characters.
pub(crate) fn format_captured_output(out_bytes: &[u8], err_bytes: &[u8]) -> String {
    let mut combined = String::from_utf8_lossy(out_bytes).into_owned();
    let err_str = String::from_utf8_lossy(err_bytes);
    if !err_str.trim().is_empty() {
        if !combined.is_empty() && !combined.ends_with('\n') {
            combined.push('\n');
        }
        combined.push_str(&err_str);
    }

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
    combined
}

/// Interactive streaming PTY session handle connected to `xterm.js`.
struct InteractiveSession {
    stdin_tx: mpsc::UnboundedSender<String>,
    output_tx: broadcast::Sender<String>,
    #[cfg(not(target_os = "ios"))]
    master: Arc<StdMutex<Box<dyn MasterPty + Send>>>,
    #[cfg(not(target_os = "ios"))]
    child: Arc<StdMutex<Box<dyn portable_pty::Child + Send + Sync>>>,
}

/// Manages live interactive OS PTY terminal sessions (`ConPTY` on Windows, `openpty` on Unix/Android).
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
        #[cfg(target_os = "ios")]
        {
            let _ = working_dir;
            return Err(IncodeError::Runtime(
                "Local PTY execution is unsupported on iOS; use Remote SSH execution instead."
                    .into(),
            ));
        }

        #[cfg(not(target_os = "ios"))]
        {
            let session_id = Uuid::new_v4().to_string();
            let dir = working_dir.as_ref().to_path_buf();

            let pty_system = native_pty_system();
            let pair = pty_system
                .openpty(PtySize {
                    rows: 24,
                    cols: 80,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| IncodeError::Runtime(format!("failed to allocate PTY: {e}")))?;

            let mut cmd = build_pty_command(&dir);
            cmd.env("TERM", "xterm-256color");

            let child = pair
                .slave
                .spawn_command(cmd)
                .map_err(|e| IncodeError::Runtime(format!("failed to spawn PTY shell: {e}")))?;
            drop(pair.slave);

            let mut reader = pair
                .master
                .try_clone_reader()
                .map_err(|e| IncodeError::Runtime(format!("failed to clone PTY reader: {e}")))?;
            let mut writer = pair
                .master
                .take_writer()
                .map_err(|e| IncodeError::Runtime(format!("failed to acquire PTY writer: {e}")))?;

            let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
            let (output_tx, output_rx) = broadcast::channel::<String>(256);

            let out_tx_clone = output_tx.clone();
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                            let _ = out_tx_clone.send(chunk);
                        }
                    }
                }
            });

            std::thread::spawn(move || {
                while let Some(data) = stdin_rx.blocking_recv() {
                    if writer.write_all(data.as_bytes()).is_err() {
                        break;
                    }
                    let _ = writer.flush();
                }
            });

            self.sessions.write().await.insert(
                session_id.clone(),
                InteractiveSession {
                    stdin_tx,
                    output_tx,
                    master: Arc::new(StdMutex::new(pair.master)),
                    child: Arc::new(StdMutex::new(child)),
                },
            );

            Ok((session_id, output_rx))
        }
    }

    pub async fn send_input(&self, session_id: &str, data: &str) -> Result<()> {
        let guard = self.sessions.read().await;
        let sess = guard
            .get(session_id)
            .ok_or_else(|| IncodeError::NotFound(format!("terminal session `{session_id}`")))?;
        sess.stdin_tx
            .send(data.to_string())
            .map_err(|e| IncodeError::Runtime(e.to_string()))
    }

    pub async fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<()> {
        #[cfg(target_os = "ios")]
        {
            let _ = (session_id, cols, rows);
            return Ok(());
        }
        #[cfg(not(target_os = "ios"))]
        {
            let guard = self.sessions.read().await;
            let sess = guard.get(session_id).ok_or_else(|| {
                IncodeError::NotFound(format!("terminal session `{session_id}`"))
            })?;
            let master = sess
                .master
                .lock()
                .map_err(|e| IncodeError::Runtime(e.to_string()))?;
            master
                .resize(PtySize {
                    rows: rows.max(4),
                    cols: cols.max(10),
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| IncodeError::Runtime(e.to_string()))
        }
    }

    pub async fn subscribe(&self, session_id: &str) -> Result<broadcast::Receiver<String>> {
        let guard = self.sessions.read().await;
        let sess = guard
            .get(session_id)
            .ok_or_else(|| IncodeError::NotFound(format!("terminal session `{session_id}`")))?;
        Ok(sess.output_tx.subscribe())
    }

    pub async fn kill(&self, session_id: &str) -> Result<()> {
        #[cfg(not(target_os = "ios"))]
        if let Some(sess) = self.sessions.write().await.remove(session_id)
            && let Ok(mut child) = sess.child.lock()
        {
            let _ = child.kill();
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

#[cfg(not(target_os = "ios"))]
fn build_pty_command(working_dir: &Path) -> CommandBuilder {
    #[cfg(target_os = "windows")]
    let mut cmd = CommandBuilder::new("cmd.exe");
    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        CommandBuilder::new(shell)
    };
    cmd.cwd(working_dir);
    cmd
}
