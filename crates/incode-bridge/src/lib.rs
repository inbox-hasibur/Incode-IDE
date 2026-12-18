pub mod engine;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod server;
pub mod vault;

/// Standalone localhost HTTP/WS bridge is only permitted on desktop/dev hosts (mobile uses Tauri IPC).
pub const HTTP_BRIDGE_ALLOWED_ON_TARGET: bool = !cfg!(any(target_os = "android", target_os = "ios"));

pub use engine::{ActiveWorkspace, AppEngine, WorkspaceInfo};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use server::build_router;
pub use vault::{
    ConfigVault, KNOWN_SECRET_KEYS, OpenBufferSnapshot, PersistedConfig, PersistedSecrets,
    RecentWorkspace, SecretStatus, SecretStore, WorkspaceViewState,
};
