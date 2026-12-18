use crate::engine::AppEngine;
use axum::{
    Json, Router,
    extract::{
        Query, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use futures::{SinkExt, StreamExt};
use incode_core::{ApprovalPolicy, IncodeError};
use incode_providers::BrainProfile;
use serde::Deserialize;
use serde_json::json;
use std::path::PathBuf;
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;

struct ApiError(IncodeError);

impl From<IncodeError> for ApiError {
    fn from(value: IncodeError) -> Self {
        Self(value)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            IncodeError::NotFound(_) => StatusCode::NOT_FOUND,
            IncodeError::InvalidPath(_) => StatusCode::BAD_REQUEST,
            IncodeError::ApprovalRequired(_) => StatusCode::FORBIDDEN,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({ "error": self.0.to_string() }))).into_response()
    }
}

type ApiResult<T> = std::result::Result<Json<T>, ApiError>;

#[derive(Deserialize)]
pub struct OpenLocalReq {
    pub path: String,
}

#[derive(Deserialize)]
pub struct OpenGitHubReq {
    pub owner: String,
    pub repo: String,
    pub branch: Option<String>,
    #[serde(default)]
    pub local_clone: bool,
    #[serde(default = "default_true")]
    pub shallow: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
pub struct PathQuery {
    pub path: String,
}

#[derive(Deserialize)]
pub struct WriteFileReq {
    pub path: String,
    pub content: String,
}

#[derive(Deserialize)]
pub struct SearchQuery {
    pub q: String,
    pub limit: Option<usize>,
}

#[derive(Deserialize)]
pub struct CommitReq {
    pub message: String,
    pub target_branch: Option<String>,
    #[serde(default)]
    pub push: bool,
}

#[derive(Deserialize)]
pub struct SelectBrainReq {
    pub brain_id: String,
}

#[derive(Deserialize)]
pub struct SecretReq {
    pub key: String,
    pub value: String,
}

#[derive(Deserialize)]
pub struct PromptReq {
    pub prompt: String,
    pub active_file: Option<String>,
    pub cursor_line: Option<usize>,
}

#[derive(Deserialize)]
pub struct ProposalReq {
    pub proposal_id: String,
}

#[derive(Deserialize)]
pub struct PolicyReq {
    pub policy: ApprovalPolicy,
}

#[derive(Deserialize)]
pub struct CheckoutReq {
    pub branch: String,
    #[serde(default)]
    pub create: bool,
}

#[derive(Deserialize)]
pub struct OAuthStartReq {
    pub client_id: String,
}

#[derive(Deserialize)]
pub struct OAuthPollReq {
    pub client_id: String,
    pub device_code: String,
}

#[derive(Deserialize)]
pub struct GgufDownloadReq {
    pub url: String,
    pub filename: String,
    pub expected_sha256: Option<String>,
}

#[derive(Deserialize)]
pub struct GgufDeleteReq {
    pub filename: String,
}

#[derive(Deserialize)]
pub struct LlamaStartReq {
    pub filename: String,
    #[serde(default = "default_llama_port")]
    pub port: u16,
    #[serde(default = "default_llama_ctx")]
    pub ctx_size: usize,
}

fn default_llama_port() -> u16 {
    8080
}

fn default_llama_ctx() -> usize {
    16_384
}

#[derive(Deserialize)]
pub struct ToolchainInstallReq {
    pub pack_id: String,
    pub url: String,
    pub expected_sha256: Option<String>,
}

#[derive(Deserialize)]
pub struct ToolchainRemoveReq {
    pub pack_id: String,
}

#[derive(Deserialize)]
pub struct SelectRuntimeReq {
    pub ssh_target_id: Option<String>,
}

/// Builds the Axum HTTP + WebSocket API router serving optional static UI assets.
pub fn build_router(engine: AppEngine, ui_dist: Option<PathBuf>) -> Router {
    let api = Router::new()
        .route("/api/health", get(|| async { Json(json!({ "ok": true })) }))
        .route("/api/workspace", get(get_workspace))
        .route("/api/workspace/recent", get(recent_workspaces))
        .route("/api/workspace/restore-last", post(restore_last_workspace))
        .route("/api/workspace/open-local", post(open_local))
        .route("/api/workspace/open-github", post(open_github))
        .route("/api/workspace/upgrade-local", post(upgrade_local))
        .route("/api/files", get(list_files))
        .route("/api/files/read", get(read_file))
        .route("/api/files/write", post(write_file))
        .route("/api/files/delete", post(delete_file))
        .route("/api/files/revert", post(revert_file))
        .route("/api/files/search", get(search_text))
        .route("/api/files/dirty", get(dirty_changes))
        .route("/api/files/diff", get(dirty_diff))
        .route("/api/index/rebuild", post(rebuild_index))
        .route("/api/index/symbols", get(search_symbols))
        .route("/api/index/hybrid", get(search_hybrid))
        .route("/api/index/file-symbols", get(file_symbols))
        .route("/api/index/edges", get(file_edges))
        .route("/api/context", get(get_context))
        .route("/api/git/status", get(git_status))
        .route("/api/git/diff", get(git_diff))
        .route("/api/git/branches", get(git_branches))
        .route("/api/git/checkout", post(git_checkout))
        .route("/api/git/pull", post(git_pull))
        .route("/api/git/commits", get(git_commits))
        .route("/api/git/commit", post(git_commit))
        .route("/api/git/commit-draft", get(git_commit_draft))
        .route("/api/git/oauth/start", post(oauth_start))
        .route("/api/git/oauth/poll", post(oauth_poll))
        .route("/api/brains", get(list_brains))
        .route("/api/brains/select", post(select_brain))
        .route("/api/brains/upsert", post(upsert_brain))
        .route("/api/secrets", post(set_secret))
        .route("/api/secrets/status", get(secret_status))
        .route("/api/models/gguf", get(gguf_catalog))
        .route("/api/models/gguf/installed", get(gguf_installed))
        .route("/api/models/gguf/download", post(gguf_download))
        .route("/api/models/gguf/delete", post(gguf_delete))
        .route("/api/models/llama/status", get(llama_status))
        .route("/api/models/llama/start", post(llama_start))
        .route("/api/models/llama/stop", post(llama_stop))
        .route("/api/runtime/capabilities", get(runtime_capabilities))
        .route("/api/runtime/toolchains", get(toolchains))
        .route("/api/runtime/toolchains/installed", get(toolchains_installed))
        .route("/api/runtime/toolchains/install", post(toolchain_install))
        .route("/api/runtime/toolchains/remove", post(toolchain_remove))
        .route("/api/runtime/ssh", get(list_ssh).post(upsert_ssh))
        .route("/api/runtime/select", post(select_runtime))
        .route("/api/agent/prompt", post(run_prompt))
        .route("/api/agent/cancel", post(cancel_agent))
        .route("/api/agent/history", get(chat_history))
        .route("/api/agent/clear", post(clear_chat_history))
        .route("/api/agent/pending-patches", get(pending_patches))
        .route("/api/agent/apply-patch", post(apply_patch))
        .route("/api/agent/reject-patch", post(reject_patch))
        .route("/api/agent/rollback", post(rollback))
        .route("/api/agent/policy", post(set_policy))
        .route("/ws/agent", get(ws_agent_events))
        .route("/ws/terminal", get(ws_terminal))
        .with_state(engine)
        .layer(CorsLayer::permissive());

    match ui_dist {
        Some(dir) if dir.exists() => api.fallback_service(ServeDir::new(dir)),
        _ => api,
    }
}

async fn get_workspace(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let info = eng.workspace_info().await?;
    Ok(Json(json!({ "workspace": info })))
}

async fn recent_workspaces(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    Ok(Json(json!({ "recent": eng.recent_workspaces() })))
}

async fn restore_last_workspace(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let info = eng.restore_last_workspace().await?;
    Ok(Json(json!({ "workspace": info })))
}

async fn open_local(
    State(eng): State<AppEngine>,
    Json(req): Json<OpenLocalReq>,
) -> ApiResult<serde_json::Value> {
    let info = eng
        .open_local_workspace(PathBuf::from(req.path), None)
        .await?;
    Ok(Json(json!({ "workspace": info })))
}

async fn open_github(
    State(eng): State<AppEngine>,
    Json(req): Json<OpenGitHubReq>,
) -> ApiResult<serde_json::Value> {
    let info = if req.local_clone {
        eng.open_github_local_clone(&req.owner, &req.repo, req.branch.as_deref(), req.shallow)
            .await?
    } else {
        eng.open_github_direct(&req.owner, &req.repo, req.branch.as_deref())
            .await?
    };
    Ok(Json(json!({ "workspace": info })))
}

async fn upgrade_local(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let info = eng.upgrade_direct_to_local().await?;
    Ok(Json(json!({ "workspace": info })))
}

async fn list_files(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let files = eng.list_files().await?;
    Ok(Json(json!({ "files": files })))
}

async fn read_file(
    State(eng): State<AppEngine>,
    Query(q): Query<PathQuery>,
) -> ApiResult<serde_json::Value> {
    let content = eng.read_file(&q.path).await?;
    let symbols = eng.file_symbols(&q.path).await.unwrap_or_default();
    Ok(Json(json!({ "path": q.path, "content": content, "symbols": symbols })))
}

async fn write_file(
    State(eng): State<AppEngine>,
    Json(req): Json<WriteFileReq>,
) -> ApiResult<serde_json::Value> {
    let symbols = eng.write_file(&req.path, &req.content).await?;
    Ok(Json(json!({ "ok": true, "symbols": symbols })))
}

async fn delete_file(
    State(eng): State<AppEngine>,
    Json(req): Json<PathQuery>,
) -> ApiResult<serde_json::Value> {
    eng.delete_file(&req.path).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn revert_file(
    State(eng): State<AppEngine>,
    Json(req): Json<PathQuery>,
) -> ApiResult<serde_json::Value> {
    let content = eng.revert_file(&req.path).await?;
    let symbols = eng.file_symbols(&req.path).await.unwrap_or_default();
    Ok(Json(json!({ "path": req.path, "content": content, "symbols": symbols })))
}

async fn search_text(
    State(eng): State<AppEngine>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<serde_json::Value> {
    let matches = eng.search_text(&q.q, q.limit.unwrap_or(40)).await?;
    Ok(Json(json!({ "matches": matches })))
}

async fn dirty_changes(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let changes = eng.dirty_changes().await?;
    Ok(Json(json!({ "changes": changes })))
}

async fn dirty_diff(
    State(eng): State<AppEngine>,
    Query(q): Query<PathQuery>,
) -> ApiResult<serde_json::Value> {
    let report = eng.dirty_diff(&q.path).await?;
    Ok(Json(json!({ "diff": report })))
}

async fn rebuild_index(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let stats = eng.index_workspace().await?;
    Ok(Json(json!({ "stats": stats })))
}

async fn search_symbols(
    State(eng): State<AppEngine>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<serde_json::Value> {
    let symbols = eng.search_symbols(&q.q, q.limit.unwrap_or(30)).await?;
    Ok(Json(json!({ "symbols": symbols })))
}

async fn search_hybrid(
    State(eng): State<AppEngine>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<serde_json::Value> {
    let symbols = eng.search_hybrid(&q.q, q.limit.unwrap_or(30)).await?;
    Ok(Json(json!({ "symbols": symbols })))
}

async fn file_symbols(
    State(eng): State<AppEngine>,
    Query(q): Query<PathQuery>,
) -> ApiResult<serde_json::Value> {
    let symbols = eng.file_symbols(&q.path).await?;
    Ok(Json(json!({ "symbols": symbols })))
}

async fn file_edges(
    State(eng): State<AppEngine>,
    Query(q): Query<PathQuery>,
) -> ApiResult<serde_json::Value> {
    let edges = eng.file_edges(&q.path).await?;
    Ok(Json(json!({ "edges": edges })))
}

async fn get_context(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let snap = eng.context_snapshot().await?;
    Ok(Json(json!({ "context": snap })))
}

async fn git_status(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let entries = eng.git_status().await?;
    Ok(Json(json!({ "entries": entries })))
}

async fn git_diff(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let diff = eng.git_diff_text().await?;
    Ok(Json(json!({ "diff": diff })))
}

async fn git_branches(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let branches = eng.git_branches().await?;
    Ok(Json(json!({ "branches": branches })))
}

async fn git_commits(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let commits = eng.git_recent_commits().await?;
    Ok(Json(json!({ "commits": commits })))
}

async fn git_commit(
    State(eng): State<AppEngine>,
    Json(req): Json<CommitReq>,
) -> ApiResult<serde_json::Value> {
    let msg = eng
        .git_commit_and_optional_push(&req.message, req.target_branch.as_deref(), req.push)
        .await?;
    Ok(Json(json!({ "message": msg })))
}

async fn git_checkout(
    State(eng): State<AppEngine>,
    Json(req): Json<CheckoutReq>,
) -> ApiResult<serde_json::Value> {
    let info = eng.git_checkout(&req.branch, req.create).await?;
    Ok(Json(json!({ "workspace": info })))
}

async fn git_pull(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let message = eng.git_pull().await?;
    Ok(Json(json!({ "message": message })))
}

async fn git_commit_draft(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let message = eng.generate_commit_message().await?;
    Ok(Json(json!({ "message": message })))
}

async fn oauth_start(
    State(eng): State<AppEngine>,
    Json(req): Json<OAuthStartReq>,
) -> ApiResult<serde_json::Value> {
    let start = eng.oauth_device_start(&req.client_id).await?;
    Ok(Json(json!(start)))
}

async fn oauth_poll(
    State(eng): State<AppEngine>,
    Json(req): Json<OAuthPollReq>,
) -> ApiResult<serde_json::Value> {
    let res = eng.oauth_device_poll(&req.client_id, &req.device_code).await?;
    Ok(Json(json!(res)))
}

async fn list_brains(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let (active, profiles) = eng.list_brains().await;
    Ok(Json(json!({ "active_brain_id": active, "profiles": profiles })))
}

async fn select_brain(
    State(eng): State<AppEngine>,
    Json(req): Json<SelectBrainReq>,
) -> ApiResult<serde_json::Value> {
    let profile = eng.select_brain(&req.brain_id).await?;
    Ok(Json(json!({ "active": profile })))
}

async fn upsert_brain(
    State(eng): State<AppEngine>,
    Json(profile): Json<BrainProfile>,
) -> ApiResult<serde_json::Value> {
    eng.upsert_brain(profile).await;
    Ok(Json(json!({ "ok": true })))
}

async fn set_secret(
    State(eng): State<AppEngine>,
    Json(req): Json<SecretReq>,
) -> ApiResult<serde_json::Value> {
    eng.set_secret(&req.key, &req.value).await;
    Ok(Json(json!({ "ok": true })))
}

async fn secret_status(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let status = eng.secret_status().await;
    Ok(Json(json!({ "status": status })))
}

async fn gguf_catalog(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let models = eng.gguf_catalog().await;
    Ok(Json(json!({ "models": models })))
}

async fn gguf_installed(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let installed = eng.gguf_installed()?;
    Ok(Json(json!({ "installed": installed })))
}

async fn gguf_download(
    State(eng): State<AppEngine>,
    Json(req): Json<GgufDownloadReq>,
) -> ApiResult<serde_json::Value> {
    let (model, sha256) = eng
        .gguf_download(&req.url, &req.filename, req.expected_sha256.as_deref())
        .await?;
    Ok(Json(json!({ "installed": model, "sha256": sha256 })))
}

async fn gguf_delete(
    State(eng): State<AppEngine>,
    Json(req): Json<GgufDeleteReq>,
) -> ApiResult<serde_json::Value> {
    let deleted = eng.gguf_delete(&req.filename)?;
    Ok(Json(json!({ "deleted": deleted })))
}

async fn llama_status(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    Ok(Json(json!({ "status": eng.llama_status() })))
}

async fn llama_start(
    State(eng): State<AppEngine>,
    Json(req): Json<LlamaStartReq>,
) -> ApiResult<serde_json::Value> {
    let status = eng.llama_start(&req.filename, req.port, req.ctx_size).await?;
    Ok(Json(json!({ "status": status })))
}

async fn llama_stop(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let stopped = eng.llama_stop().await?;
    Ok(Json(json!({ "stopped": stopped })))
}

async fn toolchains(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    Ok(Json(json!({ "toolchains": eng.toolchains() })))
}

async fn runtime_capabilities(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    Ok(Json(json!({ "capabilities": eng.runtime_capabilities() })))
}

async fn toolchains_installed(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let installed = eng.toolchain_installed()?;
    Ok(Json(json!({ "installed": installed })))
}

async fn toolchain_install(
    State(eng): State<AppEngine>,
    Json(req): Json<ToolchainInstallReq>,
) -> ApiResult<serde_json::Value> {
    let installed = eng
        .toolchain_install(&req.pack_id, &req.url, req.expected_sha256.as_deref())
        .await?;
    Ok(Json(json!({ "installed": installed })))
}

async fn toolchain_remove(
    State(eng): State<AppEngine>,
    Json(req): Json<ToolchainRemoveReq>,
) -> ApiResult<serde_json::Value> {
    let removed = eng.toolchain_remove(&req.pack_id)?;
    Ok(Json(json!({ "removed": removed })))
}

async fn list_ssh(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let (active, targets) = eng.list_ssh_targets();
    Ok(Json(json!({ "active_ssh_target_id": active, "targets": targets })))
}

async fn upsert_ssh(
    State(eng): State<AppEngine>,
    Json(target): Json<incode_runtime::RemoteSshTarget>,
) -> ApiResult<serde_json::Value> {
    eng.upsert_ssh_target(target)?;
    Ok(Json(json!({ "ok": true })))
}

async fn select_runtime(
    State(eng): State<AppEngine>,
    Json(req): Json<SelectRuntimeReq>,
) -> ApiResult<serde_json::Value> {
    let active = eng
        .select_execution_target(req.ssh_target_id.as_deref())
        .await?;
    Ok(Json(json!({ "active": active })))
}

async fn run_prompt(
    State(eng): State<AppEngine>,
    Json(req): Json<PromptReq>,
) -> ApiResult<serde_json::Value> {
    let reply = eng
        .run_agent_prompt(&req.prompt, req.active_file, req.cursor_line)
        .await?;
    Ok(Json(json!({ "reply": reply })))
}

async fn cancel_agent(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let cancelled = eng.cancel_agent().await?;
    Ok(Json(json!({ "cancelled": cancelled })))
}

async fn chat_history(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let history = eng.chat_history().await?;
    Ok(Json(json!({ "history": history })))
}

async fn clear_chat_history(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    eng.clear_chat_history().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn pending_patches(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let patches = eng.pending_patches().await?;
    Ok(Json(json!({ "patches": patches })))
}

async fn apply_patch(
    State(eng): State<AppEngine>,
    Json(req): Json<ProposalReq>,
) -> ApiResult<serde_json::Value> {
    let report = eng.apply_pending_patch(&req.proposal_id).await?;
    Ok(Json(json!({ "report": report })))
}

async fn reject_patch(
    State(eng): State<AppEngine>,
    Json(req): Json<ProposalReq>,
) -> ApiResult<serde_json::Value> {
    let rejected = eng.reject_pending_patch(&req.proposal_id).await?;
    Ok(Json(json!({ "rejected": rejected })))
}

async fn rollback(State(eng): State<AppEngine>) -> ApiResult<serde_json::Value> {
    let path = eng.rollback_snapshot().await?;
    Ok(Json(json!({ "reverted_path": path })))
}

async fn set_policy(
    State(eng): State<AppEngine>,
    Json(req): Json<PolicyReq>,
) -> ApiResult<serde_json::Value> {
    eng.set_approval_policy(req.policy).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn ws_agent_events(
    ws: WebSocketUpgrade,
    State(eng): State<AppEngine>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_agent_ws(socket, eng))
}

async fn handle_agent_ws(mut socket: WebSocket, eng: AppEngine) {
    let mut rx = eng.subscribe_events();
    while let Ok(ev) = rx.recv().await {
        let Ok(payload) = serde_json::to_string(&ev) else {
            continue;
        };
        if socket.send(Message::Text(payload.into())).await.is_err() {
            break;
        }
    }
}

async fn ws_terminal(ws: WebSocketUpgrade, State(eng): State<AppEngine>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_terminal_ws(socket, eng))
}

async fn handle_terminal_ws(socket: WebSocket, eng: AppEngine) {
    let work_dir = {
        let guard = eng.workspace.read().await;
        guard
            .as_ref()
            .and_then(|w| w.local_path.clone())
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
    };

    let Ok((session_id, mut out_rx)) = eng.terminal_mgr.spawn_shell(&work_dir).await else {
        return;
    };

    let (mut ws_tx, mut ws_rx) = socket.split();
    let mgr = eng.terminal_mgr.clone();
    let sid = session_id.clone();

    let send_task = tokio::spawn(async move {
        while let Ok(chunk) = out_rx.recv().await {
            if ws_tx.send(Message::Text(chunk.into())).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = ws_rx.next().await {
        match msg {
            Message::Text(txt) => {
                if let Ok(ctrl) = serde_json::from_str::<serde_json::Value>(&txt)
                    && ctrl.get("type").and_then(|v| v.as_str()) == Some("resize")
                {
                    let cols = ctrl.get("cols").and_then(|v| v.as_u64()).unwrap_or(80) as u16;
                    let rows = ctrl.get("rows").and_then(|v| v.as_u64()).unwrap_or(24) as u16;
                    let _ = mgr.resize(&sid, cols, rows).await;
                    continue;
                }
                let _ = mgr.send_input(&sid, &txt).await;
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    send_task.abort();
    let _ = eng.terminal_mgr.kill(&session_id).await;
}
