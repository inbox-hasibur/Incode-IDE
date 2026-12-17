use incode_bridge::{AppEngine, build_router};
use std::path::PathBuf;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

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
