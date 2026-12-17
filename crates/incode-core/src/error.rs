use thiserror::Error;

/// Canonical result type across Incode IDE core crates.
pub type Result<T> = std::result::Result<T, IncodeError>;

/// Unified error taxonomy for VFS, diffs, context memory, providers, Git, indexing, and runtime.
#[derive(Debug, Error)]
pub enum IncodeError {
    #[error("file or resource not found: {0}")]
    NotFound(String),

    #[error("invalid workspace path: {0}")]
    InvalidPath(String),

    #[error("diff conflict: {0}")]
    DiffConflict(String),

    #[error("action requires user approval: {0}")]
    ApprovalRequired(String),

    #[error("provider error ({provider}): {message}")]
    Provider { provider: String, message: String },

    #[error("git error: {0}")]
    Git(String),

    #[error("index error: {0}")]
    Index(String),

    #[error("runtime error: {0}")]
    Runtime(String),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}
