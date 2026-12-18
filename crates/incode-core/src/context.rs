use crate::error::Result;
use crate::vfs::DirtyChange;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Scrubs credentials, API keys, and PEM blocks from text before persisting or sending to models.
pub struct SecretRedactor;

impl SecretRedactor {
    pub fn scrub(input: &str) -> String {
        static PATTERNS: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
        let patterns = PATTERNS.get_or_init(|| {
            vec![
                (
                    Regex::new(r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----").unwrap(),
                    "[REDACTED_PRIVATE_KEY]",
                ),
                (
                    Regex::new(r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b").unwrap(),
                    "[REDACTED_GITHUB_TOKEN]",
                ),
                (
                    Regex::new(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b").unwrap(),
                    "[REDACTED_GITHUB_PAT]",
                ),
                (
                    Regex::new(r"\bAIza[0-9A-Za-z_-]{25,}\b").unwrap(),
                    "[REDACTED_GOOGLE_API_KEY]",
                ),
                (
                    Regex::new(r"\bsk-or-v1-[A-Za-z0-9]{20,}\b").unwrap(),
                    "[REDACTED_OPENROUTER_KEY]",
                ),
                (
                    Regex::new(r"\bsk-[A-Za-z0-9_-]{20,}\b").unwrap(),
                    "[REDACTED_API_KEY]",
                ),
                (
                    Regex::new(r"\bAKIA[0-9A-Z]{16}\b").unwrap(),
                    "[REDACTED_AWS_KEY]",
                ),
            ]
        });

        let mut sanitized = input.to_string();
        for (re, replacement) in patterns {
            sanitized = re.replace_all(&sanitized, *replacement).into_owned();
        }
        sanitized
    }
}

/// Persisted snapshot of `.agent-context/` kept inside the project or app metadata directory.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AgentContextSnapshot {
    pub architecture_md: String,
    pub session_ledger_md: String,
    pub git_summary_txt: String,
}

/// Manages `.agent-context/` files on disk or in-memory for seamless model swaps.
#[derive(Debug, Clone)]
pub struct AgentContextStore {
    context_dir: Option<PathBuf>,
    in_memory: AgentContextSnapshot,
}

impl AgentContextStore {
    /// Stores context purely in memory (useful for ephemeral sessions or tests).
    pub fn memory_only() -> Self {
        Self {
            context_dir: None,
            in_memory: AgentContextSnapshot::default(),
        }
    }

    /// Binds `.agent-context/` to `<base_dir>/.agent-context/`.
    pub fn at_base_dir(base_dir: impl AsRef<Path>) -> Result<Self> {
        let dir = base_dir.as_ref().join(".agent-context");
        std::fs::create_dir_all(&dir)?;
        let mut store = Self {
            context_dir: Some(dir),
            in_memory: AgentContextSnapshot::default(),
        };
        store.reload()?;
        Ok(store)
    }

    pub fn reload(&mut self) -> Result<()> {
        let Some(dir) = &self.context_dir else {
            return Ok(());
        };
        self.in_memory.architecture_md =
            std::fs::read_to_string(dir.join("architecture.md")).unwrap_or_default();
        self.in_memory.session_ledger_md =
            std::fs::read_to_string(dir.join("session_ledger.md")).unwrap_or_default();
        self.in_memory.git_summary_txt =
            std::fs::read_to_string(dir.join("git_summary.txt")).unwrap_or_default();
        Ok(())
    }

    pub fn snapshot(&self) -> &AgentContextSnapshot {
        &self.in_memory
    }

    pub fn set_architecture(&mut self, content: &str) -> Result<()> {
        let clean = SecretRedactor::scrub(content);
        self.in_memory.architecture_md = clean.clone();
        if let Some(dir) = &self.context_dir {
            std::fs::write(dir.join("architecture.md"), clean)?;
        }
        Ok(())
    }

    pub fn set_git_summary(&mut self, content: &str) -> Result<()> {
        let clean = SecretRedactor::scrub(content);
        self.in_memory.git_summary_txt = clean.clone();
        if let Some(dir) = &self.context_dir {
            std::fs::write(dir.join("git_summary.txt"), clean)?;
        }
        Ok(())
    }

    pub fn append_ledger_entry(&mut self, provider_label: &str, entry: &str) -> Result<()> {
        let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
        let sanitized = SecretRedactor::scrub(entry);
        let block = format!("\n### [{timestamp}] ({provider_label})\n{sanitized}\n");
        self.in_memory.session_ledger_md.push_str(&block);

        // Keep ledger bounded to prevent unbounded growth across long mobile sessions.
        const MAX_LEDGER_CHARS: usize = 16_000;
        if self.in_memory.session_ledger_md.len() > MAX_LEDGER_CHARS {
            let trim_idx = self.in_memory.session_ledger_md.len() - MAX_LEDGER_CHARS;
            let safe_start = self.in_memory.session_ledger_md[trim_idx..]
                .find("\n### ")
                .map(|off| trim_idx + off)
                .unwrap_or(trim_idx);
            self.in_memory.session_ledger_md = format!(
                "<!-- older ledger turns compacted -->\n{}",
                &self.in_memory.session_ledger_md[safe_start..]
            );
        }

        if let Some(dir) = &self.context_dir {
            std::fs::write(
                dir.join("session_ledger.md"),
                &self.in_memory.session_ledger_md,
            )?;
        }
        Ok(())
    }

    /// Persists redacted conversation history JSON inside `.agent-context/chat_history.json`.
    pub fn save_chat_history_json(&self, raw_json: &str) -> Result<()> {
        if let Some(dir) = &self.context_dir {
            let clean = SecretRedactor::scrub(raw_json);
            std::fs::write(dir.join("chat_history.json"), clean)?;
        }
        Ok(())
    }

    /// Loads persisted conversation history JSON from `.agent-context/chat_history.json` if present.
    pub fn load_chat_history_json(&self) -> Option<String> {
        self.context_dir
            .as_ref()
            .and_then(|dir| std::fs::read_to_string(dir.join("chat_history.json")).ok())
    }
}

/// Estimates token usage conservatively (~4 chars/token) for context budget packing.
pub fn estimate_tokens(text: &str) -> usize {
    text.chars().count().div_ceil(4)
}

/// Input parameters used to compile a bounded Context Capsule on every turn & Brain Swap.
#[derive(Debug, Clone)]
pub struct CapsuleInput<'a> {
    pub workspace_name: &'a str,
    pub workspace_mode: &'a str,
    pub active_provider: &'a str,
    pub token_budget: usize,
    pub context: &'a AgentContextSnapshot,
    pub active_file: Option<(&'a str, &'a str, Option<usize>)>,
    pub ast_hits: &'a [String],
    pub dirty_changes: &'a [DirtyChange],
}

/// Compiled system prompt capsule injected consistently across model providers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextCapsule {
    pub system_prompt: String,
    pub estimated_tokens: usize,
}

impl ContextCapsule {
    /// Builds a prioritized context capsule respecting the target model's context window.
    pub fn compile(input: CapsuleInput<'_>) -> Self {
        let mut sections = Vec::new();
        let mut used_tokens = 0usize;

        let header = format!(
            "You are Incode IDE's coding agent operating inside workspace `{}` (mode: {}, active brain: {}).\n\
             Always inspect files or AST symbols before editing, make minimal targeted patches via `apply_diff`, and explain verified changes concisely.",
            input.workspace_name, input.workspace_mode, input.active_provider
        );
        used_tokens += estimate_tokens(&header);
        sections.push(header);

        let mut push_bounded = |title: &str, body: &str, max_share_tokens: usize| {
            let trimmed = body.trim();
            if trimmed.is_empty() || used_tokens >= input.token_budget {
                return;
            }
            let remaining = input.token_budget.saturating_sub(used_tokens);
            let allowed_tokens = remaining.min(max_share_tokens);
            let max_chars = allowed_tokens.saturating_mul(4);
            if max_chars < 64 {
                return;
            }
            let clean = SecretRedactor::scrub(trimmed);
            let slice: String = if clean.chars().count() > max_chars {
                let mut s: String = clean.chars().take(max_chars - 24).collect();
                s.push_str("\n...[truncated for budget]");
                s
            } else {
                clean
            };
            let block = format!("## {title}\n{slice}");
            used_tokens += estimate_tokens(&block);
            sections.push(block);
        };

        push_bounded(
            "Project Architecture (.agent-context/architecture.md)",
            &input.context.architecture_md,
            input.token_budget / 4,
        );

        push_bounded(
            "Session Continuity Ledger (.agent-context/session_ledger.md)",
            &input.context.session_ledger_md,
            input.token_budget / 4,
        );

        if let Some((path, content, cursor_line)) = input.active_file {
            let snippet = extract_cursor_window(content, cursor_line, 120);
            let label = match cursor_line {
                Some(line) => format!("Active Editor File: {path} (around line {line})"),
                None => format!("Active Editor File: {path}"),
            };
            push_bounded(&label, &snippet, input.token_budget / 4);
        }

        if !input.dirty_changes.is_empty() {
            let summary = input
                .dirty_changes
                .iter()
                .map(|c| format!("- {:?}: {}", c.kind, c.path))
                .collect::<Vec<_>>()
                .join("\n");
            push_bounded("Uncommitted Workspace Changes", &summary, input.token_budget / 8);
        }

        if !input.context.git_summary_txt.is_empty() {
            push_bounded(
                "Git Summary",
                &input.context.git_summary_txt,
                input.token_budget / 8,
            );
        }

        if !input.ast_hits.is_empty() {
            let ast_block = input.ast_hits.join("\n");
            push_bounded(
                "Relevant AST Symbols",
                &ast_block,
                input.token_budget / 6,
            );
        }

        let system_prompt = sections.join("\n\n");
        let estimated_tokens = estimate_tokens(&system_prompt);
        Self {
            system_prompt,
            estimated_tokens,
        }
    }
}

fn extract_cursor_window(content: &str, cursor_line: Option<usize>, radius: usize) -> String {
    let lines: Vec<&str> = content.lines().collect();
    if lines.len() <= radius * 2 {
        return lines
            .iter()
            .enumerate()
            .map(|(i, l)| format!("{:>4} | {l}", i + 1))
            .collect::<Vec<_>>()
            .join("\n");
    }
    let center = cursor_line.unwrap_or(1).saturating_sub(1).min(lines.len() - 1);
    let start = center.saturating_sub(radius);
    let end = (center + radius).min(lines.len());
    lines[start..end]
        .iter()
        .enumerate()
        .map(|(idx, l)| format!("{:>4} | {l}", start + idx + 1))
        .collect::<Vec<_>>()
        .join("\n")
}
