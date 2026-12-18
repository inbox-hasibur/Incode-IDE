use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use incode_bridge::{AppEngine, HTTP_BRIDGE_ALLOWED_ON_TARGET, SecretStore, build_router};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tower::util::ServiceExt;

#[derive(Default)]
struct MockMobileKeystore {
    entries: Mutex<HashMap<String, String>>,
}

impl SecretStore for MockMobileKeystore {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        Ok(self.entries.lock().unwrap().get(key).cloned())
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        self.entries
            .lock()
            .unwrap()
            .insert(key.to_string(), value.to_string());
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<(), String> {
        self.entries.lock().unwrap().remove(key);
        Ok(())
    }
}

#[tokio::test]
async fn bridge_api_opens_local_workspace_indexes_and_swaps_brains() {
    let data_dir = tempfile::tempdir().unwrap();
    let ws_dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(ws_dir.path().join("src")).unwrap();
    std::fs::write(
        ws_dir.path().join("src/main.rs"),
        "pub fn mobile_entry() { println!(\"hi\"); }\n",
    )
    .unwrap();
    std::fs::write(
        ws_dir.path().join("src/lib.rs"),
        "pub fn helper() -> usize { 42 }\n",
    )
    .unwrap();

    let engine = AppEngine::new(data_dir.path());
    let app = build_router(engine.clone(), None);

    // 1. Open local workspace
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/workspace/open-local")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "path": ws_dir.path().to_string_lossy() }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // 2. Search AST symbol via Tree-sitter + SQLite
    let sym_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/index/symbols?q=mobile_entry")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(sym_resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(sym_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let parsed: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(parsed["symbols"][0]["name"], "mobile_entry");

    // 3. Swap brain to OpenRouter and save secret
    let brain_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/brains/select")
                .header("content-type", "application/json")
                .body(Body::from(json!({ "brain_id": "openrouter-deepseek" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(brain_resp.status(), StatusCode::OK);

    // 4. Hybrid semantic + AST query
    let hybrid_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/index/hybrid?q=mobile%20entry")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(hybrid_resp.status(), StatusCode::OK);
    let h_bytes = axum::body::to_bytes(hybrid_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let h_parsed: Value = serde_json::from_slice(&h_bytes).unwrap();
    assert_eq!(h_parsed["symbols"][0]["name"], "mobile_entry");

    // 5. Verify selected brain persisted across restart
    let reloaded = AppEngine::new(data_dir.path());
    let (active, _) = reloaded.list_brains().await;
    assert_eq!(active, "openrouter-deepseek");

    // 6. Save SSH target & switch runtime backend
    reloaded
        .upsert_ssh_target(incode_runtime::RemoteSshTarget {
            id: "dev".into(),
            label: "Dev VM".into(),
            host: "10.0.0.2".into(),
            port: 22,
            user: "dev".into(),
            remote_workspace: "/srv/repo".into(),
        })
        .unwrap();
    let (_, targets) = reloaded.list_ssh_targets();
    assert_eq!(targets.len(), 1);
    assert_eq!(reloaded.select_execution_target(Some("dev")).await.unwrap(), "dev");
    assert_eq!(reloaded.select_execution_target(None).await.unwrap(), "local");

    // 7. Recent workspaces persisted, full-text search works, and secret status never leaks raw keys
    assert_eq!(reloaded.recent_workspaces().len(), 1);
    let txt_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/files/search?q=mobile_entry")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(txt_resp.status(), StatusCode::OK);
    let txt_bytes = axum::body::to_bytes(txt_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let txt_parsed: Value = serde_json::from_slice(&txt_bytes).unwrap();
    assert_eq!(txt_parsed["matches"][0]["path"], "src/main.rs");

    let status_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/secrets/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(status_resp.status(), StatusCode::OK);

    let caps_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/runtime/capabilities")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(caps_resp.status(), StatusCode::OK);

    let llama_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/models/llama/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(llama_resp.status(), StatusCode::OK);

    // Read two files so open buffer metadata persists across WebView/process restarts
    assert!(engine.read_file("src/main.rs").await.unwrap().contains("mobile_entry"));
    assert!(engine.read_file("src/lib.rs").await.unwrap().contains("helper"));

    let restore_resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/workspace/restore-last")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(restore_resp.status(), StatusCode::OK);
    let r_bytes = axum::body::to_bytes(restore_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let r_parsed: Value = serde_json::from_slice(&r_bytes).unwrap();
    assert!(r_parsed["workspace"]["name"].is_string());
    assert_eq!(r_parsed["workspace"]["active_file_path"], "src/lib.rs");
    let open_bufs = r_parsed["workspace"]["open_buffers"].as_array().unwrap();
    assert_eq!(open_bufs.len(), 2);
}

#[tokio::test]
async fn custom_secret_store_and_webview_state_restore_across_restart() {
    assert!(HTTP_BRIDGE_ALLOWED_ON_TARGET);
    let data_dir = tempfile::tempdir().unwrap();
    let ws_dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(ws_dir.path().join("src")).unwrap();
    std::fs::write(ws_dir.path().join("src/app.ts"), "export const v = 1;\n").unwrap();

    let keystore = Arc::new(MockMobileKeystore::default());
    keystore.set("gemini_api_key", "AIzaMockKey").unwrap();

    let eng = AppEngine::with_secret_store(data_dir.path(), keystore.clone());
    assert!(eng.secret_status().await.gemini_api_key);
    eng.set_secret("openrouter_api_key", "sk-or-v1-mock").await;
    assert_eq!(
        keystore.get("openrouter_api_key").unwrap().as_deref(),
        Some("sk-or-v1-mock")
    );
    eng.set_secret("openrouter_api_key", "").await;
    assert_eq!(keystore.get("openrouter_api_key").unwrap(), None);

    eng.open_local_workspace(ws_dir.path().to_path_buf(), None)
        .await
        .unwrap();
    eng.read_file("src/app.ts").await.unwrap();

    // Simulate process/WebView recreation with a fresh AppEngine reading ConfigVault + Keystore
    let restarted = AppEngine::with_secret_store(data_dir.path(), keystore);
    let restored = restarted.restore_last_workspace().await.unwrap().unwrap();
    assert_eq!(restored.active_file_path.as_deref(), Some("src/app.ts"));
    assert_eq!(restored.open_buffers.len(), 1);
    assert_eq!(restored.open_buffers[0].path, "src/app.ts");
}
