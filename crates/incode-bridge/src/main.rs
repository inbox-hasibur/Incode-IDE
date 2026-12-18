#[cfg(not(any(target_os = "android", target_os = "ios")))]
use incode_bridge::{AppEngine, build_router};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::path::PathBuf;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tokio::net::TcpListener;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tracing_subscriber::EnvFilter;

#[cfg(any(target_os = "android", target_os = "ios"))]
fn main() -> anyhow::Result<()> {
    anyhow::bail!(
        "incode-bridge localhost HTTP/WS server is disabled on Android and iOS; use Tauri 2.0 IPC"
    );
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env().add_directive("info".parse()?))
        .init();

    let port: u16 = std::env::var("INCODE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(4173);

    let data_dir = std::env::var("INCODE_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(".incode-data"));

    let engine = AppEngine::new(data_dir);

    // Auto-open current directory when INCODE_WORKSPACE is provided (or current dir if Cargo.toml exists)
    if let Ok(ws_path) = std::env::var("INCODE_WORKSPACE") {
        let _ = engine.open_local_workspace(PathBuf::from(ws_path), None).await;
    }

    let ui_dist = PathBuf::from("ui/dist");
    let app = build_router(engine, Some(ui_dist));

    let addr = format!("127.0.0.1:{port}");
    let listener = TcpListener::bind(&addr).await?;
    tracing::info!("Incode IDE bridge listening on http://{addr}");
    axum::serve(listener, app).await?;
    Ok(())
}
