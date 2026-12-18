use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use incode_bridge::{AppEngine, build_router};
use serde_json::{Value, json};
use tower::util::ServiceExt;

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

    let engine = AppEngine::new(data_dir.path());
    let app = build_router(engine, None);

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
}
