use crate::context::{AgentContextStore, CapsuleInput, ContextCapsule, SecretRedactor};
use crate::diff::{DiffReport, apply_search_replace, compute_diff};
use crate::error::{IncodeError, Result};
use crate::vfs::VfsProvider;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::{RwLock, mpsc};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Role of a message in the normalized conversation history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessageRole {
    System,
    User,
    Assistant,
    Tool,
}

/// Canonical conversation message passed across brain swaps.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub role: MessageRole,
    pub content: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<ToolCall>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_label: Option<String>,
}

impl ChatMessage {
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            role: MessageRole::User,
            content: content.into(),
            tool_calls: Vec::new(),
            tool_call_id: None,
            tool_name: None,
            provider_label: None,
        }
    }

    pub fn assistant(
        content: impl Into<String>,
        tool_calls: Vec<ToolCall>,
        provider_label: Option<String>,
    ) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            role: MessageRole::Assistant,
            content: content.into(),
            tool_calls,
            tool_call_id: None,
            tool_name: None,
            provider_label,
        }
    }

    pub fn tool_result(
        tool_call_id: impl Into<String>,
        tool_name: impl Into<String>,
        content: impl Into<String>,
    ) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            role: MessageRole::Tool,
            content: content.into(),
            tool_calls: Vec::new(),
            tool_call_id: Some(tool_call_id.into()),
            tool_name: Some(tool_name.into()),
            provider_label: None,
        }
    }
}

/// Normalized tool definition sent to any ModelProvider.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolDefinition {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

/// Normalized tool invocation parsed from Gemini, OpenRouter, CLI, or llama.cpp.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

/// Token usage report returned by a provider turn.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TokenUsage {
    pub input_tokens: usize,
    pub output_tokens: usize,
}

/// Events emitted by a ModelProvider during a single completion turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ModelStreamEvent {
    ReasoningDelta { text: String },
    TextDelta { text: String },
    ToolCall(ToolCall),
    Usage(TokenUsage),
    Finished,
}

/// Provider-agnostic completion request constructed by `AgentRunner`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompletionRequest {
    pub system_prompt: String,
    pub messages: Vec<ChatMessage>,
    pub tools: Vec<ToolDefinition>,
    pub max_tokens: Option<usize>,
    pub temperature: Option<f32>,
}

/// Minimal provider interface implemented in `incode-providers` and consumed by `AgentRunner`.
#[async_trait]
pub trait AgentModel: Send + Sync {
    fn label(&self) -> String;
    fn context_window_tokens(&self) -> usize;
    async fn stream_completion(
        &self,
        request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()>;
}

/// Read-only AST symbol & dependency lookup hook implemented by `incode-index`.
#[async_trait]
pub trait SymbolLookup: Send + Sync {
    async fn search_symbols(&self, query: &str, limit: usize) -> Result<Vec<String>>;
    async fn file_dependencies(&self, _path: &str) -> Result<Vec<String>> {
        Ok(Vec::new())
    }
}

/// Terminal execution hook implemented by `incode-runtime`.
#[async_trait]
pub trait TerminalRunner: Send + Sync {
    async fn run_command(&self, command: &str, timeout_secs: u64) -> Result<(i32, String)>;
}

/// Controls whether file mutations / terminal execution require user confirmation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalPolicy {
    /// Automatically applies file edits in the active workspace; still guards shell commands unless allowlisted.
    AutoApplyEdits,
    /// Proposes diff cards and waits for explicit apply (safe default for untrusted prompts).
    ProposeDiffs,
    /// Allows all tools including `run_terminal` without prompting.
    FullAutonomous,
}

/// Captures file content prior to an agent edit so users can roll back cleanly.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileSnapshot {
    pub path: String,
    pub previous_content: Option<String>,
}

/// Events pushed live to the Mobile UI during an agent turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentEvent {
    TurnStarted {
        turn_id: String,
        provider: String,
        capsule_tokens: usize,
    },
    UsageUpdated {
        input_tokens: usize,
        output_tokens: usize,
        context_window: usize,
    },
    ReasoningDelta {
        text: String,
    },
    TextDelta {
        text: String,
    },
    ToolStarted {
        call_id: String,
        name: String,
        arguments: Value,
    },
    ToolFinished {
        call_id: String,
        name: String,
        output_preview: String,
        ok: bool,
    },
    DiffProposed {
        proposal_id: String,
        report: DiffReport,
        applied: bool,
    },
    BrainSwapped {
        from_provider: String,
        to_provider: String,
        capsule_tokens: usize,
    },
    TurnFinished {
        turn_id: String,
        final_text: String,
        steps_used: usize,
    },
    Error {
        message: String,
    },
}

/// Pending diff proposed when `ApprovalPolicy::ProposeDiffs` is active.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingPatch {
    pub id: String,
    pub path: String,
    pub new_content: String,
    pub report: DiffReport,
}

/// Canonical IDE tools exposed identically across all AI providers.
pub fn canonical_tools(include_terminal: bool) -> Vec<ToolDefinition> {
    let mut tools = vec![
        ToolDefinition {
            name: "read_file".into(),
            description: "Read UTF-8 text from a workspace file, optionally restricted to a 1-based line range.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Relative workspace file path" },
                    "start_line": { "type": "integer", "description": "Optional 1-based start line" },
                    "end_line": { "type": "integer", "description": "Optional 1-based inclusive end line" }
                },
                "required": ["path"]
            }),
        },
        ToolDefinition {
            name: "apply_diff".into(),
            description: "Apply an exact search-and-replace edit to an existing workspace file.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "search": { "type": "string", "description": "Exact existing snippet to replace" },
                    "replace": { "type": "string", "description": "Replacement snippet" },
                    "replace_all": { "type": "boolean", "default": false }
                },
                "required": ["path", "search", "replace"]
            }),
        },
        ToolDefinition {
            name: "write_file".into(),
            description: "Create or overwrite a workspace file with full content.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"]
            }),
        },
        ToolDefinition {
            name: "list_dir".into(),
            description: "List workspace files, optionally filtered by path prefix.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "prefix": { "type": "string" }
                }
            }),
        },
        ToolDefinition {
            name: "search_text".into(),
            description: "Search loaded or local workspace files for a text substring.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "default": 25 }
                },
                "required": ["query"]
            }),
        },
        ToolDefinition {
            name: "search_ast".into(),
            description: "Search Tree-sitter extracted AST symbols (functions, structs, classes, imports).".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "default": 25 }
                },
                "required": ["query"]
            }),
        },
        ToolDefinition {
            name: "file_dependencies".into(),
            description: "List imports, use statements, and #include dependency edges for a file.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" }
                },
                "required": ["path"]
            }),
        },
        ToolDefinition {
            name: "git_status".into(),
            description: "List uncommitted or dirty files in the workspace.".into(),
            parameters: json!({
                "type": "object",
                "properties": {}
            }),
        },
        ToolDefinition {
            name: "git_diff".into(),
            description: "Inspect uncommitted changes in the workspace.".into(),
            parameters: json!({
                "type": "object",
                "properties": {}
            }),
        },
    ];

    if include_terminal {
        tools.push(ToolDefinition {
            name: "run_terminal".into(),
            description: "Execute a build, test, or shell command in the workspace runtime and capture output.".into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string" },
                    "timeout_secs": { "type": "integer", "default": 30 }
                },
                "required": ["command"]
            }),
        });
    }

    tools
}

/// Orchestrates conversation state, `.agent-context/`, tool execution, and Brain Swaps.
pub struct AgentSession {
    pub workspace_name: String,
    pub vfs: Arc<dyn VfsProvider>,
    pub context_store: Arc<RwLock<AgentContextStore>>,
    pub history: Arc<RwLock<Vec<ChatMessage>>>,
    pub pending_patches: Arc<RwLock<HashMap<String, PendingPatch>>>,
    pub snapshots: Arc<RwLock<Vec<FileSnapshot>>>,
    pub symbol_lookup: Option<Arc<dyn SymbolLookup>>,
    pub terminal_runner: Arc<RwLock<Option<Arc<dyn TerminalRunner>>>>,
    pub approval_policy: Arc<RwLock<ApprovalPolicy>>,
    pub active_provider_label: Arc<RwLock<String>>,
    cancel_token: Arc<StdMutex<CancellationToken>>,
}

impl AgentSession {
    pub fn new(
        workspace_name: impl Into<String>,
        vfs: Arc<dyn VfsProvider>,
        context_store: AgentContextStore,
    ) -> Self {
        let initial_history: Vec<ChatMessage> = context_store
            .load_chat_history_json()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

        Self {
            workspace_name: workspace_name.into(),
            vfs,
            context_store: Arc::new(RwLock::new(context_store)),
            history: Arc::new(RwLock::new(initial_history)),
            pending_patches: Arc::new(RwLock::new(HashMap::new())),
            snapshots: Arc::new(RwLock::new(Vec::new())),
            symbol_lookup: None,
            terminal_runner: Arc::new(RwLock::new(None)),
            approval_policy: Arc::new(RwLock::new(ApprovalPolicy::AutoApplyEdits)),
            active_provider_label: Arc::new(RwLock::new("unselected".into())),
            cancel_token: Arc::new(StdMutex::new(CancellationToken::new())),
        }
    }

    /// Immediately cancels the active `CancellationToken`, aborting in-flight streams and awaited tools.
    pub fn cancel_turn(&self) {
        self.cancel_token
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .cancel();
    }

    pub fn with_symbol_lookup(mut self, lookup: Arc<dyn SymbolLookup>) -> Self {
        self.symbol_lookup = Some(lookup);
        self
    }

    pub fn with_terminal_runner(mut self, runner: Arc<dyn TerminalRunner>) -> Self {
        self.terminal_runner = Arc::new(RwLock::new(Some(runner)));
        self
    }

    pub async fn set_terminal_runner(&self, runner: Option<Arc<dyn TerminalRunner>>) {
        *self.terminal_runner.write().await = runner;
    }

    /// Clears conversation history and queued patches while keeping workspace architecture and index intact.
    pub async fn clear_history(&self) -> Result<()> {
        self.history.write().await.clear();
        self.pending_patches.write().await.clear();
        self.snapshots.write().await.clear();
        let ctx = self.context_store.write().await;
        ctx.save_chat_history_json("[]")?;
        Ok(())
    }

    /// Compiles a fresh Context Capsule and records a Brain Swap ledger marker when switching models.
    pub async fn notify_brain_swap(
        &self,
        new_provider: &dyn AgentModel,
        active_file: Option<(&str, &str, Option<usize>)>,
        event_tx: Option<&mpsc::Sender<AgentEvent>>,
    ) -> Result<ContextCapsule> {
        let from_provider = {
            let mut guard = self.active_provider_label.write().await;
            let prev = guard.clone();
            *guard = new_provider.label();
            prev
        };

        if from_provider != new_provider.label() {
            let mut ctx = self.context_store.write().await;
            ctx.append_ledger_entry(
                &new_provider.label(),
                &format!("Brain swapped from `{from_provider}` to `{}`.", new_provider.label()),
            )?;
        }

        let capsule = self
            .build_capsule(new_provider, active_file, "")
            .await?;

        if let Some(tx) = event_tx {
            let _ = tx
                .send(AgentEvent::BrainSwapped {
                    from_provider,
                    to_provider: new_provider.label(),
                    capsule_tokens: capsule.estimated_tokens,
                })
                .await;
        }

        Ok(capsule)
    }

    pub async fn build_capsule(
        &self,
        model: &dyn AgentModel,
        active_file: Option<(&str, &str, Option<usize>)>,
        prompt_hint: &str,
    ) -> Result<ContextCapsule> {
        let dirty = self.vfs.dirty_changes().await?;
        let ast_hits = if let Some(lookup) = &self.symbol_lookup {
            if prompt_hint.trim().is_empty() {
                Vec::new()
            } else {
                lookup.search_symbols(prompt_hint, 12).await.unwrap_or_default()
            }
        } else {
            Vec::new()
        };

        let ctx_guard = self.context_store.read().await;
        let budget = (model.context_window_tokens() / 3).clamp(1500, 16_000);
        let mode_label = format!("{:?}", self.vfs.mode());
        let label = model.label();

        Ok(ContextCapsule::compile(CapsuleInput {
            workspace_name: &self.workspace_name,
            workspace_mode: &mode_label,
            active_provider: &label,
            token_budget: budget,
            context: ctx_guard.snapshot(),
            active_file,
            ast_hits: &ast_hits,
            dirty_changes: &dirty,
        }))
    }

    /// Runs a multi-step ReAct loop using the supplied `AgentModel`.
    pub async fn run_user_prompt(
        &self,
        model: &dyn AgentModel,
        user_prompt: &str,
        active_file_path: Option<&str>,
        cursor_line: Option<usize>,
        max_steps: usize,
        event_tx: mpsc::Sender<AgentEvent>,
    ) -> Result<String> {
        let turn_token = CancellationToken::new();
        *self
            .cancel_token
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = turn_token.clone();
        let turn_id = Uuid::new_v4().to_string();
        let label = model.label();
        {
            let prev = self.active_provider_label.read().await.clone();
            if prev != label {
                *self.active_provider_label.write().await = label.clone();
                let mut ctx = self.context_store.write().await;
                ctx.append_ledger_entry(
                    &label,
                    &format!("Switched active brain from `{prev}` to `{label}`."),
                )?;
            }
        }

        let clean_prompt = SecretRedactor::scrub(user_prompt);
        {
            let mut hist = self.history.write().await;
            hist.push(ChatMessage::user(clean_prompt.clone()));
        }

        let active_content = match active_file_path {
            Some(path) => self.vfs.read_file(path).await.ok().map(|c| (path, c)),
            None => None,
        };
        let active_ref = active_content
            .as_ref()
            .map(|(p, c)| (*p, c.as_str(), cursor_line));

        let capsule = self.build_capsule(model, active_ref, &clean_prompt).await?;
        let _ = event_tx
            .send(AgentEvent::TurnStarted {
                turn_id: turn_id.clone(),
                provider: label.clone(),
                capsule_tokens: capsule.estimated_tokens,
            })
            .await;
        let _ = event_tx
            .send(AgentEvent::UsageUpdated {
                input_tokens: capsule.estimated_tokens,
                output_tokens: 0,
                context_window: model.context_window_tokens(),
            })
            .await;

        let has_terminal = self.terminal_runner.read().await.is_some();
        let tools = canonical_tools(has_terminal);
        let mut final_text = String::new();
        let mut steps_used = 0usize;

        'react: for step in 0..max_steps.max(1) {
            if turn_token.is_cancelled() {
                break;
            }
            steps_used = step + 1;
            let messages = {
                let hist = self.history.read().await;
                let tail_start = hist.len().saturating_sub(24);
                hist[tail_start..].to_vec()
            };

            let req = CompletionRequest {
                system_prompt: capsule.system_prompt.clone(),
                messages,
                tools: tools.clone(),
                max_tokens: Some(4096),
                temperature: Some(0.2),
            };

            let (stream_tx, mut stream_rx) = mpsc::channel(64);
            let mut step_text = String::new();
            let mut step_tools = Vec::new();

            let ctx_win = model.context_window_tokens();
            let stream_fut = model.stream_completion(req, stream_tx);
            let collect_fut = async {
                while let Some(ev) = stream_rx.recv().await {
                    match ev {
                        ModelStreamEvent::ReasoningDelta { text } => {
                            let _ = event_tx.send(AgentEvent::ReasoningDelta { text }).await;
                        }
                        ModelStreamEvent::TextDelta { text } => {
                            step_text.push_str(&text);
                            let _ = event_tx.send(AgentEvent::TextDelta { text }).await;
                        }
                        ModelStreamEvent::ToolCall(tc) => {
                            step_tools.push(tc);
                        }
                        ModelStreamEvent::Usage(u) => {
                            let _ = event_tx
                                .send(AgentEvent::UsageUpdated {
                                    input_tokens: u.input_tokens,
                                    output_tokens: u.output_tokens,
                                    context_window: ctx_win,
                                })
                                .await;
                        }
                        ModelStreamEvent::Finished => {}
                    }
                }
            };

            let stream_cancelled = tokio::select! {
                biased;
                _ = turn_token.cancelled() => true,
                (res, _) = async { tokio::join!(stream_fut, collect_fut) } => {
                    if let Err(err) = res {
                        let msg = err.to_string();
                        let _ = event_tx
                            .send(AgentEvent::Error {
                                message: msg.clone(),
                            })
                            .await;
                        return Err(err);
                    }
                    false
                }
            };

            if stream_cancelled {
                if !step_text.trim().is_empty() {
                    let mut hist = self.history.write().await;
                    hist.push(ChatMessage::assistant(
                        step_text.clone(),
                        Vec::new(),
                        Some(label.clone()),
                    ));
                    final_text = step_text;
                }
                break 'react;
            }

            {
                let mut hist = self.history.write().await;
                hist.push(ChatMessage::assistant(
                    step_text.clone(),
                    step_tools.clone(),
                    Some(label.clone()),
                ));
            }

            if step_tools.is_empty() {
                final_text = step_text;
                break;
            }

            for tc in step_tools {
                if turn_token.is_cancelled() {
                    break 'react;
                }
                let _ = event_tx
                    .send(AgentEvent::ToolStarted {
                        call_id: tc.id.clone(),
                        name: tc.name.clone(),
                        arguments: tc.arguments.clone(),
                    })
                    .await;

                let is_file_write = matches!(tc.name.as_str(), "apply_diff" | "write_file");
                let exec_res = if is_file_write {
                    Some(self.execute_tool(&tc, &event_tx).await)
                } else {
                    tokio::select! {
                        biased;
                        _ = turn_token.cancelled() => None,
                        res = self.execute_tool(&tc, &event_tx) => Some(res),
                    }
                };

                let Some(tool_outcome) = exec_res else {
                    let _ = event_tx
                        .send(AgentEvent::ToolFinished {
                            call_id: tc.id.clone(),
                            name: tc.name.clone(),
                            output_preview: "Cancelled by user.".into(),
                            ok: false,
                        })
                        .await;
                    break 'react;
                };

                let (ok, output) = match tool_outcome {
                    Ok(out) => (true, out),
                    Err(e) => (false, format!("Error: {e}")),
                };

                let scrubbed_out = SecretRedactor::scrub(&output);
                let preview: String = scrubbed_out.chars().take(240).collect();
                let _ = event_tx
                    .send(AgentEvent::ToolFinished {
                        call_id: tc.id.clone(),
                        name: tc.name.clone(),
                        output_preview: preview,
                        ok,
                    })
                    .await;

                let mut hist = self.history.write().await;
                hist.push(ChatMessage::tool_result(tc.id, tc.name, scrubbed_out));
            }

            final_text = step_text;
        }

        if turn_token.is_cancelled() {
            if final_text.is_empty() {
                final_text = "[Stopped by user]".into();
            } else {
                final_text.push_str("\n[Stopped by user]");
            }
        }

        {
            let hist_snapshot = {
                let hist = self.history.read().await;
                let tail = hist.len().saturating_sub(60);
                serde_json::to_string(&hist[tail..]).ok()
            };
            let mut ctx = self.context_store.write().await;
            let summary = format!(
                "User asked: {}\nOutcome: {}",
                clean_prompt.chars().take(200).collect::<String>(),
                final_text.chars().take(300).collect::<String>()
            );
            ctx.append_ledger_entry(&label, &summary)?;
            if let Some(hist_json) = hist_snapshot {
                let _ = ctx.save_chat_history_json(&hist_json);
            }
        }

        let _ = event_tx
            .send(AgentEvent::TurnFinished {
                turn_id,
                final_text: final_text.clone(),
                steps_used,
            })
            .await;

        Ok(final_text)
    }

    /// Applies a previously proposed diff card when `ApprovalPolicy::ProposeDiffs` was enabled.
    pub async fn apply_pending_patch(&self, proposal_id: &str) -> Result<DiffReport> {
        let patch = self
            .pending_patches
            .write()
            .await
            .remove(proposal_id)
            .ok_or_else(|| IncodeError::NotFound(format!("proposal {proposal_id}")))?;
        self.record_snapshot(&patch.path).await;
        self.vfs.write_file(&patch.path, &patch.new_content).await?;
        Ok(patch.report)
    }

    /// Discards a proposed diff card without modifying workspace files.
    pub async fn reject_pending_patch(&self, proposal_id: &str) -> Result<bool> {
        Ok(self.pending_patches.write().await.remove(proposal_id).is_some())
    }

    /// Lists all pending proposed diff cards awaiting review.
    pub async fn list_pending_patches(&self) -> Vec<PendingPatch> {
        self.pending_patches.read().await.values().cloned().collect()
    }

    /// Rolls back all file edits recorded in the session snapshot stack.
    pub async fn rollback_last_snapshot(&self) -> Result<Option<String>> {
        let snap = self.snapshots.write().await.pop();
        let Some(snap) = snap else {
            return Ok(None);
        };
        match snap.previous_content {
            Some(prev) => self.vfs.write_file(&snap.path, &prev).await?,
            None => {
                let _ = self.vfs.delete_file(&snap.path).await;
            }
        }
        Ok(Some(snap.path))
    }

    async fn record_snapshot(&self, path: &str) {
        let previous = self.vfs.read_file(path).await.ok();
        self.snapshots.write().await.push(FileSnapshot {
            path: path.to_string(),
            previous_content: previous,
        });
    }

    async fn execute_tool(
        &self,
        tc: &ToolCall,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) -> Result<String> {
        match tc.name.as_str() {
            "read_file" => {
                let path = arg_str(&tc.arguments, "path")?;
                let content = self.vfs.read_file(path).await?;
                let start = tc
                    .arguments
                    .get("start_line")
                    .and_then(|v| v.as_u64())
                    .map(|v| v.max(1) as usize);
                let end = tc
                    .arguments
                    .get("end_line")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize);
                Ok(slice_lines(&content, start, end))
            }
            "list_dir" => {
                let prefix = tc
                    .arguments
                    .get("prefix")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let entries = self.vfs.list_files().await?;
                let filtered: Vec<String> = entries
                    .into_iter()
                    .filter(|e| prefix.is_empty() || e.path.starts_with(prefix))
                    .take(200)
                    .map(|e| format!("{} ({} bytes{})", e.path, e.size, if e.dirty { ", dirty" } else { "" }))
                    .collect();
                Ok(filtered.join("\n"))
            }
            "search_text" => {
                let query = arg_str(&tc.arguments, "query")?;
                let limit = tc
                    .arguments
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(25) as usize;
                let hits = self.vfs.search_text(query, limit.min(50)).await?;
                if hits.is_empty() {
                    Ok("No matches found.".into())
                } else {
                    Ok(hits
                        .into_iter()
                        .map(|h| format!("{}:{}: {}", h.path, h.line, h.preview))
                        .collect::<Vec<_>>()
                        .join("\n"))
                }
            }
            "search_ast" => {
                let query = arg_str(&tc.arguments, "query")?;
                let limit = tc
                    .arguments
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(25) as usize;
                let Some(lookup) = &self.symbol_lookup else {
                    return Ok("AST index not initialized for this workspace.".into());
                };
                let hits = lookup.search_symbols(query, limit.min(50)).await?;
                if hits.is_empty() {
                    Ok("No matching AST symbols found.".into())
                } else {
                    Ok(hits.join("\n"))
                }
            }
            "file_dependencies" => {
                let path = arg_str(&tc.arguments, "path")?;
                let Some(lookup) = &self.symbol_lookup else {
                    return Ok("AST index not initialized for this workspace.".into());
                };
                let deps = lookup.file_dependencies(path).await?;
                if deps.is_empty() {
                    Ok(format!("No extracted dependency edges for `{path}`."))
                } else {
                    Ok(deps.join("\n"))
                }
            }
            "git_status" => {
                let dirty = self.vfs.dirty_changes().await?;
                if dirty.is_empty() {
                    Ok("Working tree is clean.".into())
                } else {
                    Ok(dirty
                        .into_iter()
                        .map(|d| format!("[{:?}] {}", d.kind, d.path))
                        .collect::<Vec<_>>()
                        .join("\n"))
                }
            }
            "apply_diff" => {
                let path = arg_str(&tc.arguments, "path")?;
                let search = arg_str(&tc.arguments, "search")?;
                let replace = arg_str(&tc.arguments, "replace")?;
                let replace_all = tc
                    .arguments
                    .get("replace_all")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let original = self.vfs.read_file(path).await?;
                let updated = apply_search_replace(&original, search, replace, replace_all)?;
                self.handle_file_mutation(path, &original, &updated, event_tx)
                    .await
            }
            "write_file" => {
                let path = arg_str(&tc.arguments, "path")?;
                let content = arg_str(&tc.arguments, "content")?;
                let original = self.vfs.read_file(path).await.unwrap_or_default();
                self.handle_file_mutation(path, &original, content, event_tx)
                    .await
            }
            "git_diff" => {
                let dirty = self.vfs.dirty_changes().await?;
                if dirty.is_empty() {
                    return Ok("Working tree is clean.".into());
                }
                let diffs = dirty
                    .into_iter()
                    .map(|c| {
                        compute_diff(
                            &c.path,
                            c.original.as_deref().unwrap_or(""),
                            c.current.as_deref().unwrap_or(""),
                        )
                        .unified_diff
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                Ok(diffs)
            }
            "run_terminal" => {
                let command = arg_str(&tc.arguments, "command")?;
                let policy = *self.approval_policy.read().await;
                if policy != ApprovalPolicy::FullAutonomous {
                    return Err(IncodeError::ApprovalRequired(format!(
                        "run_terminal `{command}` requires FullAutonomous policy or manual execution"
                    )));
                }
                let runner = self
                    .terminal_runner
                    .read()
                    .await
                    .clone()
                    .ok_or_else(|| IncodeError::Runtime("terminal runner not configured".into()))?;
                let timeout = tc
                    .arguments
                    .get("timeout_secs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(30)
                    .min(120);
                let (code, output) = runner.run_command(command, timeout).await?;
                Ok(format!("Exit code: {code}\n{output}"))
            }
            other => Err(IncodeError::Runtime(format!("unknown tool `{other}`"))),
        }
    }

    async fn handle_file_mutation(
        &self,
        path: &str,
        original: &str,
        updated: &str,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) -> Result<String> {
        let report = compute_diff(path, original, updated);
        let proposal_id = Uuid::new_v4().to_string();
        let policy = *self.approval_policy.read().await;

        match policy {
            ApprovalPolicy::ProposeDiffs => {
                self.pending_patches.write().await.insert(
                    proposal_id.clone(),
                    PendingPatch {
                        id: proposal_id.clone(),
                        path: path.to_string(),
                        new_content: updated.to_string(),
                        report: report.clone(),
                    },
                );
                let _ = event_tx
                    .send(AgentEvent::DiffProposed {
                        proposal_id: proposal_id.clone(),
                        report: report.clone(),
                        applied: false,
                    })
                    .await;
                Ok(format!(
                    "Proposed diff `{proposal_id}` for `{path}` (+{} -{}). Waiting for user confirmation.",
                    report.additions, report.deletions
                ))
            }
            ApprovalPolicy::AutoApplyEdits | ApprovalPolicy::FullAutonomous => {
                self.record_snapshot(path).await;
                self.vfs.write_file(path, updated).await?;
                let _ = event_tx
                    .send(AgentEvent::DiffProposed {
                        proposal_id,
                        report: report.clone(),
                        applied: true,
                    })
                    .await;
                Ok(format!(
                    "Applied edit to `{path}` (+{} -{}).",
                    report.additions, report.deletions
                ))
            }
        }
    }
}

fn arg_str<'a>(val: &'a Value, key: &str) -> Result<&'a str> {
    val.get(key)
        .and_then(|v| v.as_str())
        .ok_or_else(|| IncodeError::Runtime(format!("missing string argument `{key}`")))
}

fn slice_lines(content: &str, start_line: Option<usize>, end_line: Option<usize>) -> String {
    let lines: Vec<&str> = content.lines().collect();
    if lines.is_empty() {
        return String::new();
    }
    let start = start_line.unwrap_or(1).saturating_sub(1).min(lines.len() - 1);
    let end = end_line.unwrap_or(start + 250).min(lines.len());
    lines[start..end]
        .iter()
        .enumerate()
        .map(|(i, l)| format!("{:>4} | {l}", start + i + 1))
        .collect::<Vec<_>>()
        .join("\n")
}
