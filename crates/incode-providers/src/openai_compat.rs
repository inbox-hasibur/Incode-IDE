use async_trait::async_trait;
use futures::StreamExt;
use incode_core::{
    AgentModel, ChatMessage, CompletionRequest, IncodeError, MessageRole, ModelStreamEvent,
    Result, TokenUsage, ToolCall, ToolDefinition,
};
use reqwest::Client;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use tokio::sync::mpsc;

/// OpenRouter and OpenAI-compatible streaming provider (Claude, GPT, DeepSeek, Qwen, Ollama, LM Studio).
#[derive(Clone)]
pub struct OpenAiCompatProvider {
    http: Client,
    provider_tag: String,
    base_url: String,
    api_key: Option<String>,
    model: String,
    context_window: usize,
}

impl OpenAiCompatProvider {
    pub fn openrouter(api_key: impl Into<String>, model: impl Into<String>) -> Result<Self> {
        Self::new(
            "openrouter",
            "https://openrouter.ai/api/v1",
            Some(api_key.into()),
            model,
            200_000,
        )
    }

    pub fn new(
        provider_tag: impl Into<String>,
        base_url: impl Into<String>,
        api_key: Option<String>,
        model: impl Into<String>,
        context_window: usize,
    ) -> Result<Self> {
        let http = Client::builder()
            .build()
            .map_err(|e| IncodeError::Provider {
                provider: "openai-compat".into(),
                message: e.to_string(),
            })?;
        Ok(Self {
            http,
            provider_tag: provider_tag.into(),
            base_url: base_url.into().trim_end_matches('/').to_string(),
            api_key: api_key.filter(|k| !k.trim().is_empty()),
            model: model.into(),
            context_window,
        })
    }
}

#[derive(Default)]
struct PendingToolAcc {
    id: String,
    name: String,
    args_json: String,
}

#[async_trait]
impl AgentModel for OpenAiCompatProvider {
    fn label(&self) -> String {
        format!("{}:{}", self.provider_tag, self.model)
    }

    fn context_window_tokens(&self) -> usize {
        self.context_window
    }

    async fn stream_completion(
        &self,
        request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        let url = format!("{}/chat/completions", self.base_url);
        let mut messages = Vec::with_capacity(request.messages.len() + 1);
        messages.push(json!({
            "role": "system",
            "content": request.system_prompt
        }));
        for msg in &request.messages {
            messages.push(encode_openai_message(msg));
        }

        let mut body = json!({
            "model": self.model,
            "messages": messages,
            "stream": true,
            "temperature": request.temperature.unwrap_or(0.2),
            "max_tokens": request.max_tokens.unwrap_or(4096)
        });

        if !request.tools.is_empty() {
            body["tools"] = json!(encode_openai_tools(&request.tools));
        }

        let mut req_builder = self.http.post(url).json(&body);
        if let Some(key) = &self.api_key {
            req_builder = req_builder.bearer_auth(key);
        }
        if self.provider_tag == "openrouter" {
            req_builder = req_builder
                .header("HTTP-Referer", "https://github.com/inbox-hasibur/Incode-IDE")
                .header("X-Title", "Incode IDE");
        }

        let resp = req_builder
            .send()
            .await
            .map_err(|e| IncodeError::Provider {
                provider: self.label(),
                message: e.to_string(),
            })?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(IncodeError::Provider {
                provider: self.label(),
                message: format!("HTTP {status}: {text}"),
            });
        }

        let mut stream = resp.bytes_stream();
        let mut buf = String::new();
        let mut pending_tools: BTreeMap<usize, PendingToolAcc> = BTreeMap::new();

        while let Some(chunk_res) = stream.next().await {
            let bytes = chunk_res.map_err(|e| IncodeError::Provider {
                provider: self.label(),
                message: e.to_string(),
            })?;
            buf.push_str(&String::from_utf8_lossy(&bytes));

            while let Some(nl_pos) = buf.find('\n') {
                let line = buf[..nl_pos].trim().to_string();
                buf.drain(..=nl_pos);
                if let Some(data) = line.strip_prefix("data:") {
                    let payload = data.trim();
                    if payload.is_empty() || payload == "[DONE]" {
                        continue;
                    }
                    if let Ok(val) = serde_json::from_str::<Value>(payload) {
                        process_openai_chunk(&val, &mut pending_tools, &tx).await;
                    }
                }
            }
        }

        for (_, acc) in pending_tools {
            let parsed_args = serde_json::from_str::<Value>(&acc.args_json)
                .unwrap_or_else(|_| json!({ "raw": acc.args_json }));
            if !acc.name.is_empty() {
                let _ = tx
                    .send(ModelStreamEvent::ToolCall(ToolCall {
                        id: if acc.id.is_empty() {
                            "call_0".into()
                        } else {
                            acc.id
                        },
                        name: acc.name,
                        arguments: parsed_args,
                    }))
                    .await;
            }
        }

        let _ = tx.send(ModelStreamEvent::Finished).await;
        Ok(())
    }
}

async fn process_openai_chunk(
    val: &Value,
    pending_tools: &mut BTreeMap<usize, PendingToolAcc>,
    tx: &mpsc::Sender<ModelStreamEvent>,
) {
    if let Some(delta) = val.pointer("/choices/0/delta") {
        if let Some(reasoning) = delta
            .get("reasoning_content")
            .or_else(|| delta.get("reasoning"))
            .and_then(|v| v.as_str())
            && !reasoning.is_empty()
        {
            let _ = tx
                .send(ModelStreamEvent::ReasoningDelta {
                    text: reasoning.to_string(),
                })
                .await;
        }

        if let Some(content) = delta.get("content").and_then(|v| v.as_str())
            && !content.is_empty()
        {
            let _ = tx
                .send(ModelStreamEvent::TextDelta {
                    text: content.to_string(),
                })
                .await;
        }

        if let Some(tc_arr) = delta.get("tool_calls").and_then(|v| v.as_array()) {
            for item in tc_arr {
                let idx = item.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                let acc = pending_tools.entry(idx).or_default();
                if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                    acc.id = id.to_string();
                }
                if let Some(name) = item.pointer("/function/name").and_then(|v| v.as_str()) {
                    acc.name.push_str(name);
                }
                if let Some(args) = item.pointer("/function/arguments").and_then(|v| v.as_str()) {
                    acc.args_json.push_str(args);
                }
            }
        }
    }

    if let Some(usage) = val.get("usage") {
        let input_tokens = usage
            .get("prompt_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;
        let output_tokens = usage
            .get("completion_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;
        let _ = tx
            .send(ModelStreamEvent::Usage(TokenUsage {
                input_tokens,
                output_tokens,
            }))
            .await;
    }
}

fn encode_openai_tools(tools: &[ToolDefinition]) -> Vec<Value> {
    tools
        .iter()
        .map(|t| {
            json!({
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters
                }
            })
        })
        .collect()
}

fn encode_openai_message(msg: &ChatMessage) -> Value {
    match msg.role {
        MessageRole::System => json!({ "role": "system", "content": msg.content }),
        MessageRole::User => json!({ "role": "user", "content": msg.content }),
        MessageRole::Assistant => {
            if msg.tool_calls.is_empty() {
                json!({ "role": "assistant", "content": msg.content })
            } else {
                let calls: Vec<Value> = msg
                    .tool_calls
                    .iter()
                    .map(|tc| {
                        json!({
                            "id": tc.id,
                            "type": "function",
                            "function": {
                                "name": tc.name,
                                "arguments": tc.arguments.to_string()
                            }
                        })
                    })
                    .collect();
                json!({
                    "role": "assistant",
                    "content": if msg.content.is_empty() { Value::Null } else { json!(msg.content) },
                    "tool_calls": calls
                })
            }
        }
        MessageRole::Tool => json!({
            "role": "tool",
            "tool_call_id": msg.tool_call_id.clone().unwrap_or_else(|| "call_0".into()),
            "content": msg.content
        }),
    }
}
