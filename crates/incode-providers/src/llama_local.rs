use crate::openai_compat::OpenAiCompatProvider;
use async_trait::async_trait;
use incode_core::{
    AgentModel, CompletionRequest, IncodeError, ModelStreamEvent, Result, ToolCall, ToolDefinition,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::OnceLock;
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
