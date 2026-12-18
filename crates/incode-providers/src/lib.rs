pub mod cli_agent;
pub mod gemini;
mod http_retry;
pub mod llama_local;
pub mod openai_compat;
pub mod registry;

pub use cli_agent::CliSubprocessProvider;
pub use gemini::GeminiProvider;
pub use llama_local::{
    FallbackToolParser, GgufModelManager, GgufModelSpec, InstalledGgufModel, LlamaServerManager,
    LlamaServerStatus, LocalLlamaProvider, curated_gguf_models, detect_llama_server_bin,
};
pub use openai_compat::OpenAiCompatProvider;
pub use registry::{BrainProfile, ProviderKind, ProviderRegistry};
