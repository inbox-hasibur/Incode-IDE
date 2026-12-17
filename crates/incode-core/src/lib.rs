pub mod agent;
pub mod context;
pub mod diff;
pub mod error;
pub mod vfs;

pub use agent::{
    AgentEvent, AgentModel, AgentSession, ApprovalPolicy, ChatMessage, CompletionRequest,
    MessageRole, ModelStreamEvent, PendingPatch, SymbolLookup, TerminalRunner, TokenUsage,
    ToolCall, ToolDefinition, canonical_tools,
};
pub use context::{AgentContextSnapshot, AgentContextStore, ContextCapsule, SecretRedactor};
pub use diff::{DiffReport, apply_search_replace, compute_diff};
pub use error::{IncodeError, Result};
pub use vfs::{
    BlobLoader, DirtyChange, DirtyKind, FileEntry, LocalVfs, RamVfs, TextMatch, VfsMode,
    VfsProvider, normalize_rel_path, sha256_hex,
};
