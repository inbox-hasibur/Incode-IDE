use crate::llama_local::FallbackToolParser;
use async_trait::async_trait;
use incode_core::{
    AgentModel, CompletionRequest, IncodeError, ModelStreamEvent, Result,
};
use serde_json::json;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

/// Wraps any local or PRoot CLI AI agent binary via stdin/stdout JSON-line streaming.
#[derive(Clone)]
pub struct CliSubprocessProvider {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub working_dir: Option<PathBuf>,
    pub context_window: usize,
}

impl CliSubprocessProvider {
    pub fn new(
        name: impl Into<String>,
        command: impl Into<String>,
        args: Vec<String>,
        working_dir: Option<PathBuf>,
    ) -> Self {
        Self {
            name: name.into(),
            command: command.into(),
            args,
            working_dir,
            context_window: 64_000,
        }
    }
}

#[async_trait]
impl AgentModel for CliSubprocessProvider {
    fn label(&self) -> String {
        format!("cli:{}", self.name)
    }

    fn context_window_tokens(&self) -> usize {
        self.context_window
    }

    async fn stream_completion(
        &self,
        request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        let mut cmd = Command::new(&self.command);
        cmd.args(&self.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if let Some(dir) = &self.working_dir {
            cmd.current_dir(dir);
        }

        let mut child = cmd.spawn().map_err(|e| IncodeError::Provider {
            provider: self.label(),
            message: format!("failed to spawn CLI agent `{}`: {e}", self.command),
        })?;

        let payload = json!({
            "protocol": "incode.cli.v1",
            "system_prompt": request.system_prompt,
            "messages": request.messages,
            "tools": request.tools,
        });

        if let Some(mut stdin) = child.stdin.take() {
            let line = format!("{payload}\n");
            stdin
                .write_all(line.as_bytes())
                .await
                .map_err(|e| IncodeError::Provider {
                    provider: self.label(),
                    message: format!("failed writing stdin: {e}"),
                })?;
            stdin.shutdown().await.ok();
        }

        let stdout = child.stdout.take().ok_or_else(|| IncodeError::Provider {
            provider: self.label(),
            message: "CLI process missing stdout".into(),
        })?;

        let mut reader = BufReader::new(stdout).lines();
        let mut raw_text_acc = String::new();
        let mut emitted_structured_tools = false;

        while let Some(line) = reader.next_line().await.map_err(|e| IncodeError::Provider {
            provider: self.label(),
            message: e.to_string(),
        })? {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(event) = serde_json::from_str::<ModelStreamEvent>(trimmed) {
                if matches!(event, ModelStreamEvent::ToolCall(_)) {
                    emitted_structured_tools = true;
                }
                let is_done = matches!(event, ModelStreamEvent::Finished);
                let _ = tx.send(event).await;
                if is_done {
                    break;
                }
            } else {
                raw_text_acc.push_str(&line);
                raw_text_acc.push('\n');
            }
        }

        if !raw_text_acc.is_empty() {
            let (clean_text, parsed_tools) = FallbackToolParser::extract(&raw_text_acc);
            if !clean_text.is_empty() {
                let _ = tx
                    .send(ModelStreamEvent::TextDelta { text: clean_text })
                    .await;
            }
            if !emitted_structured_tools {
                for tc in parsed_tools {
                    let _ = tx.send(ModelStreamEvent::ToolCall(tc)).await;
                }
            }
        }

        let status = child.wait().await.map_err(|e| IncodeError::Provider {
            provider: self.label(),
            message: e.to_string(),
        })?;
        if !status.success() {
            return Err(IncodeError::Provider {
                provider: self.label(),
                message: format!("CLI agent exited with status {status}"),
            });
        }

        let _ = tx.send(ModelStreamEvent::Finished).await;
        Ok(())
    }
}
