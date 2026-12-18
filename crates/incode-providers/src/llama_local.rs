use crate::openai_compat::OpenAiCompatProvider;
use async_trait::async_trait;
use futures::StreamExt;
use incode_core::{
    AgentModel, CompletionRequest, IncodeError, ModelStreamEvent, Result, ToolCall, ToolDefinition,
};
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use tokio::io::AsyncWriteExt;
use tokio::process::{Child, Command};
use tokio::sync::mpsc;
use uuid::Uuid;

/// Curated offline GGUF coding models suitable for ARM64 phones with 6–12 GB RAM.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GgufModelSpec {
    pub id: String,
    pub display_name: String,
    pub filename: String,
    pub download_url: String,
    pub approx_size_mb: usize,
    pub min_ram_gb: usize,
    pub context_window: usize,
}

/// Returns curated offline coding models for the in-app GGUF Model Manager.
pub fn curated_gguf_models() -> Vec<GgufModelSpec> {
    vec![
        GgufModelSpec {
            id: "qwen2.5-coder-1.5b-q4".into(),
            display_name: "Qwen2.5-Coder 1.5B Instruct (Q4_K_M)".into(),
            filename: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf".into(),
            download_url: "https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf".into(),
            approx_size_mb: 1120,
            min_ram_gb: 4,
            context_window: 16_384,
        },
        GgufModelSpec {
            id: "qwen2.5-coder-3b-q4".into(),
            display_name: "Qwen2.5-Coder 3B Instruct (Q4_K_M)".into(),
            filename: "qwen2.5-coder-3b-instruct-q4_k_m.gguf".into(),
            download_url: "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf".into(),
            approx_size_mb: 1980,
            min_ram_gb: 6,
            context_window: 32_768,
        },
    ]
}

/// Parses `<tool_call>{...}</tool_call>` blocks emitted by local GGUF or CLI models
/// when native OpenAI/Gemini JSON tool calling isn't available.
pub struct FallbackToolParser;

impl FallbackToolParser {
    /// Generates prompt instructions teaching small quantized models how to invoke IDE tools.
    pub fn build_tool_prompt_suffix(tools: &[ToolDefinition]) -> String {
        if tools.is_empty() {
            return String::new();
        }
        let specs = tools
            .iter()
            .map(|t| format!("- `{}`: {} | schema: {}", t.name, t.description, t.parameters))
            .collect::<Vec<_>>()
            .join("\n");
        format!(
            "\n\n## Available Tools\nTo call a tool, emit one or more XML blocks:\n\
             <tool_call>{{\"name\":\"tool_name\",\"arguments\":{{...}}}}</tool_call>\n{specs}"
        )
    }

    /// Generates a minimal GBNF grammar snippet constraining `<tool_call>` JSON payloads in `llama.cpp`.
    pub fn gbnf_tool_grammar() -> &'static str {
        r#"root ::= text-or-tool+
text-or-tool ::= "<tool_call>" ws object ws "</tool_call>" | [^\n<]+ "\n"?
ws ::= [ \t\n\r]*"#
    }

    /// Extracts `<tool_call>{...}</tool_call>` blocks and returns remaining prose + parsed calls.
    pub fn extract(raw: &str) -> (String, Vec<ToolCall>) {
        static RE: OnceLock<Regex> = OnceLock::new();
        let re = RE.get_or_init(|| {
            Regex::new(r"(?s)<tool_call>\s*(\{.*?\})\s*</tool_call>").unwrap()
        });

        let mut calls = Vec::new();
        for caps in re.captures_iter(raw) {
            if let Some(json_str) = caps.get(1).map(|m| m.as_str())
                && let Ok(val) = serde_json::from_str::<Value>(json_str)
                && let Some(name) = val.get("name").and_then(|v| v.as_str())
            {
                let args = val.get("arguments").cloned().unwrap_or_else(|| json!({}));
                calls.push(ToolCall {
                    id: format!("local_{}", Uuid::new_v4().simple()),
                    name: name.to_string(),
                    arguments: args,
                });
            }
        }

        let clean = re.replace_all(raw, "").trim().to_string();
        (clean, calls)
    }
}

/// Offline zero-login provider backed by a local `llama.cpp` runtime (`llama-server` or native FFI).
#[derive(Clone)]
pub struct LocalLlamaProvider {
    pub model_name: String,
    pub model_path: Option<String>,
    pub server_url: Option<String>,
    pub context_window: usize,
}

impl LocalLlamaProvider {
    pub fn via_local_server(
        model_name: impl Into<String>,
        server_url: impl Into<String>,
        context_window: usize,
    ) -> Self {
        Self {
            model_name: model_name.into(),
            model_path: None,
            server_url: Some(server_url.into()),
            context_window,
        }
    }

    pub fn from_gguf_path(
        model_name: impl Into<String>,
        gguf_path: impl Into<String>,
        context_window: usize,
    ) -> Self {
        Self {
            model_name: model_name.into(),
            model_path: Some(gguf_path.into()),
            server_url: None,
            context_window,
        }
    }
}

#[async_trait]
impl AgentModel for LocalLlamaProvider {
    fn label(&self) -> String {
        format!("llama.cpp:{}", self.model_name)
    }

    fn context_window_tokens(&self) -> usize {
        self.context_window
    }

    async fn stream_completion(
        &self,
        mut request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        if let Some(url) = &self.server_url {
            request
                .system_prompt
                .push_str(&FallbackToolParser::build_tool_prompt_suffix(&request.tools));
            let tools_backup = std::mem::take(&mut request.tools);
            let compat = OpenAiCompatProvider::new(
                "llama.cpp",
                url,
                None,
                &self.model_name,
                self.context_window,
            )?;

            let (inner_tx, mut inner_rx) = mpsc::channel(64);
            let mut raw_acc = String::new();
            let stream_fut = compat.stream_completion(request, inner_tx);
            let collect_fut = async {
                while let Some(ev) = inner_rx.recv().await {
                    if let ModelStreamEvent::TextDelta { text } = &ev {
                        raw_acc.push_str(text);
                    }
                    if !matches!(ev, ModelStreamEvent::Finished) {
                        let _ = tx.send(ev).await;
                    }
                }
            };
            let (res, _) = tokio::join!(stream_fut, collect_fut);
            res?;

            if !tools_backup.is_empty() {
                let (_, parsed) = FallbackToolParser::extract(&raw_acc);
                for tc in parsed {
                    let _ = tx.send(ModelStreamEvent::ToolCall(tc)).await;
                }
            }
            let _ = tx.send(ModelStreamEvent::Finished).await;
            return Ok(());
        }

        // Direct native C++ FFI requires CMake/NDK `llama-native` feature; surface actionable message if absent.
        let path_desc = self
            .model_path
            .as_deref()
            .unwrap_or("(no GGUF path configured)");
        Err(IncodeError::Provider {
            provider: self.label(),
            message: format!(
                "Direct in-process llama.cpp FFI is disabled on this build (model: {path_desc}). \
                 Either compile with Android NDK/CMake llama-native glue or start `llama-server` and connect via LocalLlamaProvider::via_local_server."
            ),
        })
    }
}

/// Metadata for a GGUF file currently installed on local device storage.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledGgufModel {
    pub filename: String,
    pub path: String,
    pub size_bytes: u64,
}

/// Manages local GGUF model downloads, SHA-256 verification, and storage cleanup.
#[derive(Clone)]
pub struct GgufModelManager {
    models_dir: PathBuf,
    http: Client,
}

impl GgufModelManager {
    pub fn new(models_dir: impl AsRef<Path>) -> Result<Self> {
        let dir = models_dir.as_ref().to_path_buf();
        std::fs::create_dir_all(&dir)?;
        let http = Client::builder().build().map_err(|e| IncodeError::Provider {
            provider: "gguf-manager".into(),
            message: e.to_string(),
        })?;
        Ok(Self {
            models_dir: dir,
            http,
        })
    }

    pub fn list_installed(&self) -> Result<Vec<InstalledGgufModel>> {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&self.models_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("gguf")
                && let Ok(meta) = entry.metadata()
            {
                let filename = entry.file_name().to_string_lossy().into_owned();
                out.push(InstalledGgufModel {
                    filename,
                    path: path.display().to_string(),
                    size_bytes: meta.len(),
                });
            }
        }
        out.sort_by(|a, b| a.filename.cmp(&b.filename));
        Ok(out)
    }

    /// Streams a GGUF file to disk, verifies optional SHA-256, and returns the installed record.
    pub async fn download_and_verify(
        &self,
        url: &str,
        filename: &str,
        expected_sha256: Option<&str>,
    ) -> Result<(InstalledGgufModel, String)> {
        let safe_name = sanitize_gguf_filename(filename)?;
        let final_path = self.models_dir.join(&safe_name);
        let part_path = self.models_dir.join(format!("{safe_name}.part"));

        let resp = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| IncodeError::Provider {
                provider: "gguf-manager".into(),
                message: e.to_string(),
            })?;
        if !resp.status().is_success() {
            return Err(IncodeError::Provider {
                provider: "gguf-manager".into(),
                message: format!("download failed with HTTP {}", resp.status()),
            });
        }

        let mut file = tokio::fs::File::create(&part_path).await?;
        let mut hasher = Sha256::new();
        let mut stream = resp.bytes_stream();
        let mut total_bytes = 0_u64;

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| IncodeError::Provider {
                provider: "gguf-manager".into(),
                message: e.to_string(),
            })?;
            hasher.update(&chunk);
            file.write_all(&chunk).await?;
            total_bytes += chunk.len() as u64;
        }
        file.flush().await?;
        drop(file);

        let actual_sha = hex::encode(hasher.finalize());
        if let Some(expected) = expected_sha256
            && !expected.eq_ignore_ascii_case(&actual_sha)
        {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(IncodeError::Provider {
                provider: "gguf-manager".into(),
                message: format!(
                    "SHA-256 mismatch for {safe_name}: expected {expected}, got {actual_sha}"
                ),
            });
        }

        if final_path.exists() {
            tokio::fs::remove_file(&final_path).await?;
        }
        tokio::fs::rename(&part_path, &final_path).await?;

        Ok((
            InstalledGgufModel {
                filename: safe_name,
                path: final_path.display().to_string(),
                size_bytes: total_bytes,
            },
            actual_sha,
        ))
    }

    pub fn delete_model(&self, filename: &str) -> Result<bool> {
        let safe_name = sanitize_gguf_filename(filename)?;
        let target = self.models_dir.join(safe_name);
        if target.exists() {
            std::fs::remove_file(target)?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub fn resolve_model_path(&self, filename: &str) -> Result<PathBuf> {
        let safe_name = sanitize_gguf_filename(filename)?;
        let target = self.models_dir.join(&safe_name);
        if !target.exists() {
            return Err(IncodeError::NotFound(format!(
                "GGUF model `{safe_name}` is not installed"
            )));
        }
        Ok(target)
    }
}

/// Runtime status of the local `llama-server` child process.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlamaServerStatus {
    pub running: bool,
    pub model_filename: Option<String>,
    pub port: u16,
    pub base_url: Option<String>,
    pub pid: Option<u32>,
    pub binary_found: bool,
}

struct RunningLlamaServer {
    child: Child,
    model_filename: String,
    port: u16,
}

/// Manages a local `llama-server` subprocess for zero-login offline GGUF inference.
#[derive(Clone, Default)]
pub struct LlamaServerManager {
    inner: Arc<Mutex<Option<RunningLlamaServer>>>,
}

impl LlamaServerManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn status(&self) -> LlamaServerStatus {
        let binary_found = detect_llama_server_bin().is_some();
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(proc_ref) = guard.as_mut() {
            match proc_ref.child.try_wait() {
                Ok(None) => {
                    return LlamaServerStatus {
                        running: true,
                        model_filename: Some(proc_ref.model_filename.clone()),
                        port: proc_ref.port,
                        base_url: Some(format!("http://127.0.0.1:{}/v1", proc_ref.port)),
                        pid: proc_ref.child.id(),
                        binary_found,
                    };
                }
                _ => {
                    *guard = None;
                }
            }
        }
        LlamaServerStatus {
            running: false,
            model_filename: None,
            port: 8080,
            base_url: None,
            pid: None,
            binary_found,
        }
    }

    pub async fn start(
        &self,
        gguf_path: &Path,
        model_filename: &str,
        port: u16,
        ctx_size: usize,
    ) -> Result<LlamaServerStatus> {
        let _ = self.stop().await;
        let bin = detect_llama_server_bin().ok_or_else(|| IncodeError::Provider {
            provider: "llama.cpp".into(),
            message: "`llama-server` binary was not found in PATH. Install llama.cpp or connect a running server URL.".into(),
        })?;

        let mut cmd = Command::new(bin);
        cmd.args([
            "-m",
            &gguf_path.display().to_string(),
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--ctx-size",
            &ctx_size.max(2048).to_string(),
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);

        let child = cmd.spawn().map_err(|e| IncodeError::Provider {
            provider: "llama.cpp".into(),
            message: format!("failed to launch llama-server: {e}"),
        })?;

        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some(RunningLlamaServer {
                child,
                model_filename: model_filename.to_string(),
                port,
            });
        }
        Ok(self.status())
    }

    pub async fn stop(&self) -> Result<bool> {
        let taken = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.take()
        };
        let Some(mut running) = taken else {
            return Ok(false);
        };
        let _ = running.child.kill().await;
        Ok(true)
    }
}

/// Checks `PATH` for a `llama-server` binary.
pub fn detect_llama_server_bin() -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    let names: &[&str] = if cfg!(windows) {
        &["llama-server.exe", "llama-server.cmd"]
    } else {
        &["llama-server"]
    };
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn sanitize_gguf_filename(name: &str) -> Result<String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || !trimmed.ends_with(".gguf")
    {
        return Err(IncodeError::InvalidPath(format!(
            "invalid GGUF model filename `{name}`"
        )));
    }
    Ok(trimmed.to_string())
}
