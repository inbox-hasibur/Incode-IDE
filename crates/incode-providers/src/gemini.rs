use async_trait::async_trait;
use futures::StreamExt;
use incode_core::{
    AgentModel, ChatMessage, CompletionRequest, IncodeError, MessageRole, ModelStreamEvent,
    Result, TokenUsage, ToolCall, ToolDefinition,
};
use reqwest::Client;
use serde_json::{Value, json};
use tokio::sync::mpsc;
use uuid::Uuid;

/// Google Gemini API Free Tier provider (Default brain via Google AI Studio).
#[derive(Clone)]
pub struct GeminiProvider {
    http: Client,
    api_key: String,
    model: String,
    base_url: String,
    context_window: usize,
}

impl GeminiProvider {
    pub fn new(api_key: impl Into<String>, model: impl Into<String>) -> Result<Self> {
        Self::with_base_url(
            "https://generativelanguage.googleapis.com",
            api_key,
            model,
        )
    }

    pub fn with_base_url(
        base_url: impl Into<String>,
        api_key: impl Into<String>,
        model: impl Into<String>,
    ) -> Result<Self> {
        let key = api_key.into().trim().to_string();
        if key.is_empty() {
            return Err(IncodeError::Provider {
                provider: "gemini".into(),
                message: "Google AI Studio API key is required".into(),
            });
        }
        let http = Client::builder()
            .build()
            .map_err(|e| IncodeError::Provider {
                provider: "gemini".into(),
                message: e.to_string(),
            })?;
        let model_name = model.into();
        let context_window = if model_name.contains("1.5") || model_name.contains("2.") || model_name.contains("3") {
            1_000_000
        } else {
            128_000
        };
        Ok(Self {
            http,
            api_key: key,
            model: model_name,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            context_window,
        })
    }
}

#[async_trait]
impl AgentModel for GeminiProvider {
    fn label(&self) -> String {
        format!("gemini:{}", self.model)
    }

    fn context_window_tokens(&self) -> usize {
        self.context_window
    }

    async fn stream_completion(
        &self,
        request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        let url = format!(
            "{}/v1beta/models/{}:streamGenerateContent?alt=sse&key={}",
            self.base_url, self.model, self.api_key
        );

        let contents = encode_gemini_contents(&request.messages);
        let mut body = json!({
            "system_instruction": {
                "parts": [{ "text": request.system_prompt }]
            },
            "contents": contents,
            "generationConfig": {
                "temperature": request.temperature.unwrap_or(0.2),
                "maxOutputTokens": request.max_tokens.unwrap_or(4096)
            }
        });

        if !request.tools.is_empty() {
            body["tools"] = json!([{
                "functionDeclarations": encode_gemini_tools(&request.tools)
            }]);
        }

        let resp = self
            .http
            .post(url)
            .json(&body)
            .send()
            .await
            .map_err(|e| IncodeError::Provider {
                provider: self.label(),
                message: e.to_string(),
            })?;

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(IncodeError::Provider {
                provider: self.label(),
                message: format!("HTTP {status}: {err_body}"),
            });
        }

        let mut stream = resp.bytes_stream();
        let mut buf = String::new();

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
                        parse_gemini_chunk(&val, &tx).await;
                    }
                }
            }
        }

        if let Some(data) = buf.trim().strip_prefix("data:")
            && let Ok(val) = serde_json::from_str::<Value>(data.trim())
        {
            parse_gemini_chunk(&val, &tx).await;
        }

        let _ = tx.send(ModelStreamEvent::Finished).await;
        Ok(())
    }
}

async fn parse_gemini_chunk(val: &Value, tx: &mpsc::Sender<ModelStreamEvent>) {
    if let Some(parts) = val
        .pointer("/candidates/0/content/parts")
        .and_then(|v| v.as_array())
    {
        for part in parts {
            if let Some(text) = part.get("text").and_then(|v| v.as_str())
                && !text.is_empty()
            {
                let is_thought = part
                    .get("thought")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if is_thought {
                    let _ = tx
                        .send(ModelStreamEvent::ReasoningDelta {
                            text: text.to_string(),
                        })
                        .await;
                } else {
                    let _ = tx
                        .send(ModelStreamEvent::TextDelta {
                            text: text.to_string(),
                        })
                        .await;
                }
            }

            if let Some(fc) = part.get("functionCall")
                && let Some(name) = fc.get("name").and_then(|v| v.as_str())
            {
                let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                let _ = tx
                    .send(ModelStreamEvent::ToolCall(ToolCall {
                        id: format!("call_{}", Uuid::new_v4().simple()),
                        name: name.to_string(),
                        arguments: args,
                    }))
                    .await;
            }
        }
    }

    if let Some(usage) = val.get("usageMetadata") {
        let input_tokens = usage
            .get("promptTokenCount")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;
        let output_tokens = usage
            .get("candidatesTokenCount")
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

fn encode_gemini_tools(tools: &[ToolDefinition]) -> Vec<Value> {
    tools
        .iter()
        .map(|t| {
            json!({
                "name": t.name,
                "description": t.description,
                "parameters": t.parameters
            })
        })
        .collect()
}

fn encode_gemini_contents(messages: &[ChatMessage]) -> Vec<Value> {
    let mut contents = Vec::new();
    for msg in messages {
        match msg.role {
            MessageRole::System | MessageRole::User => {
                contents.push(json!({
                    "role": "user",
                    "parts": [{ "text": msg.content }]
                }));
            }
            MessageRole::Assistant => {
                let mut parts = Vec::new();
                if !msg.content.is_empty() {
                    parts.push(json!({ "text": msg.content }));
                }
                for tc in &msg.tool_calls {
                    parts.push(json!({
                        "functionCall": {
                            "name": tc.name,
                            "args": tc.arguments
                        }
                    }));
                }
                if !parts.is_empty() {
                    contents.push(json!({
                        "role": "model",
                        "parts": parts
                    }));
                }
            }
            MessageRole::Tool => {
                let name = msg.tool_name.clone().unwrap_or_else(|| "tool".into());
                contents.push(json!({
                    "role": "user",
                    "parts": [{
                        "functionResponse": {
                            "name": name,
                            "response": { "result": msg.content }
                        }
                    }]
                }));
            }
        }
    }
    contents
}
