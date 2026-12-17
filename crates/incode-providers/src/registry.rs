use crate::cli_agent::CliSubprocessProvider;
use crate::gemini::GeminiProvider;
use crate::llama_local::{GgufModelSpec, LocalLlamaProvider, curated_gguf_models};
use crate::openai_compat::OpenAiCompatProvider;
use incode_core::{AgentModel, IncodeError, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

/// High-level provider selection persisted in user preferences (secrets stored separately).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    GeminiFree,
    OpenRouter,
    OpenAiCompatible,
    CliSubprocess,
    LocalLlamaCpp,
}

/// Non-secret profile describing an AI brain users can switch to in one tap.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainProfile {
    pub id: String,
    pub display_name: String,
    pub kind: ProviderKind,
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    pub context_window: usize,
    pub is_free_or_offline: bool,
}

/// Manages configured AI brains, credentials (by provider key), and model instantiation.
#[derive(Default)]
pub struct ProviderRegistry {
    pub active_brain_id: String,
    pub profiles: Vec<BrainProfile>,
    pub secrets: HashMap<String, String>,
    pub working_dir: Option<PathBuf>,
}

impl ProviderRegistry {
    pub fn with_defaults() -> Self {
        let profiles = vec![
            BrainProfile {
                id: "gemini-free".into(),
                display_name: "Gemini 2.5 Flash (Free Tier)".into(),
                kind: ProviderKind::GeminiFree,
                model: "gemini-2.5-flash".into(),
                base_url: None,
                command: None,
                args: Vec::new(),
                context_window: 1_000_000,
                is_free_or_offline: true,
            },
            BrainProfile {
                id: "openrouter-claude".into(),
                display_name: "OpenRouter · Claude Sonnet 4".into(),
                kind: ProviderKind::OpenRouter,
                model: "anthropic/claude-sonnet-4".into(),
                base_url: Some("https://openrouter.ai/api/v1".into()),
                command: None,
                args: Vec::new(),
                context_window: 200_000,
                is_free_or_offline: false,
            },
            BrainProfile {
                id: "openrouter-deepseek".into(),
                display_name: "OpenRouter · DeepSeek R1 (Free/Low-Cost)".into(),
                kind: ProviderKind::OpenRouter,
                model: "deepseek/deepseek-r1:free".into(),
                base_url: Some("https://openrouter.ai/api/v1".into()),
                command: None,
                args: Vec::new(),
                context_window: 128_000,
                is_free_or_offline: true,
            },
            BrainProfile {
                id: "local-ollama".into(),
                display_name: "LAN / Ollama (OpenAI Compatible)".into(),
                kind: ProviderKind::OpenAiCompatible,
                model: "qwen2.5-coder:7b".into(),
                base_url: Some("http://127.0.0.1:11434/v1".into()),
                command: None,
                args: Vec::new(),
                context_window: 32_768,
                is_free_or_offline: true,
            },
            BrainProfile {
                id: "local-llamacpp".into(),
                display_name: "On-Device llama.cpp (Qwen2.5-Coder 1.5B)".into(),
                kind: ProviderKind::LocalLlamaCpp,
                model: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf".into(),
                base_url: Some("http://127.0.0.1:8080/v1".into()),
                command: None,
                args: Vec::new(),
                context_window: 16_384,
                is_free_or_offline: true,
            },
        ];

        Self {
            active_brain_id: "gemini-free".into(),
            profiles,
            secrets: HashMap::new(),
            working_dir: None,
        }
    }

    pub fn set_secret(&mut self, key_name: impl Into<String>, value: impl Into<String>) {
        let val = value.into().trim().to_string();
        let key = key_name.into();
        if val.is_empty() {
            self.secrets.remove(&key);
        } else {
            self.secrets.insert(key, val);
        }
    }

    pub fn upsert_profile(&mut self, profile: BrainProfile) {
        if let Some(existing) = self.profiles.iter_mut().find(|p| p.id == profile.id) {
            *existing = profile;
        } else {
            self.profiles.push(profile);
        }
    }

    pub fn select_brain(&mut self, brain_id: &str) -> Result<&BrainProfile> {
        let idx = self
            .profiles
            .iter()
            .position(|p| p.id == brain_id)
            .ok_or_else(|| IncodeError::NotFound(format!("brain profile `{brain_id}`")))?;
        self.active_brain_id = brain_id.to_string();
        Ok(&self.profiles[idx])
    }

    pub fn active_profile(&self) -> Result<&BrainProfile> {
        self.profiles
            .iter()
            .find(|p| p.id == self.active_brain_id)
            .ok_or_else(|| IncodeError::NotFound(format!("active brain `{}`", self.active_brain_id)))
    }

    pub fn build_active_model(&self) -> Result<Arc<dyn AgentModel>> {
        let profile = self.active_profile()?;
        self.build_model(profile)
    }

    pub fn build_model(&self, profile: &BrainProfile) -> Result<Arc<dyn AgentModel>> {
        match profile.kind {
            ProviderKind::GeminiFree => {
                let key = self
                    .secrets
                    .get("gemini_api_key")
                    .cloned()
                    .or_else(|| std::env::var("GEMINI_API_KEY").ok())
                    .unwrap_or_default();
                let p = match &profile.base_url {
                    Some(base) => GeminiProvider::with_base_url(base, key, &profile.model)?,
                    None => GeminiProvider::new(key, &profile.model)?,
                };
                Ok(Arc::new(p))
            }
            ProviderKind::OpenRouter => {
                let key = self
                    .secrets
                    .get("openrouter_api_key")
                    .cloned()
                    .or_else(|| std::env::var("OPENROUTER_API_KEY").ok())
                    .ok_or_else(|| IncodeError::Provider {
                        provider: "openrouter".into(),
                        message: "OpenRouter API key is not configured".into(),
                    })?;
                let base = profile
                    .base_url
                    .as_deref()
                    .unwrap_or("https://openrouter.ai/api/v1");
                Ok(Arc::new(OpenAiCompatProvider::new(
                    "openrouter",
                    base,
                    Some(key),
                    &profile.model,
                    profile.context_window,
                )?))
            }
            ProviderKind::OpenAiCompatible => {
                let key = self
                    .secrets
                    .get("custom_openai_api_key")
                    .cloned()
                    .or_else(|| std::env::var("OPENAI_API_KEY").ok());
                let base = profile
                    .base_url
                    .as_deref()
                    .unwrap_or("http://127.0.0.1:11434/v1");
                Ok(Arc::new(OpenAiCompatProvider::new(
                    "openai-compat",
                    base,
                    key,
                    &profile.model,
                    profile.context_window,
                )?))
            }
            ProviderKind::CliSubprocess => {
                let cmd = profile.command.clone().ok_or_else(|| IncodeError::Provider {
                    provider: profile.id.clone(),
                    message: "CLI command path is missing".into(),
                })?;
                Ok(Arc::new(CliSubprocessProvider::new(
                    &profile.id,
                    cmd,
                    profile.args.clone(),
                    self.working_dir.clone(),
                )))
            }
            ProviderKind::LocalLlamaCpp => {
                if let Some(url) = &profile.base_url {
                    Ok(Arc::new(LocalLlamaProvider::via_local_server(
                        &profile.model,
                        url,
                        profile.context_window,
                    )))
                } else {
                    Ok(Arc::new(LocalLlamaProvider::from_gguf_path(
                        &profile.model,
                        profile.model.clone(),
                        profile.context_window,
                    )))
                }
            }
        }
    }

    pub fn gguf_catalog(&self) -> Vec<GgufModelSpec> {
        curated_gguf_models()
    }
}
