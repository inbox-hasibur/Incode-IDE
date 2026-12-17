use incode_bridge::{AppEngine, WorkspaceInfo};
use incode_core::{
    AgentContextSnapshot, ApprovalPolicy, DiffReport, DirtyChange, FileEntry,
};
use incode_git::{GitBranchInfo, GitStatusEntry};
use incode_index::{AstSymbol, IndexStats, IndexedSymbol};
use incode_providers::{BrainProfile, GgufModelSpec};
use incode_runtime::ToolchainPack;
use std::path::PathBuf;
use tauri::{Emitter, Manager, State};

struct TauriAppState {
    engine: AppEngine,
}

#[tauri::command]
async fn workspace_info(state: State<'_, TauriAppState>) -> Result<Option<WorkspaceInfo>, String> {
    state.engine.workspace_info().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_local_workspace(
    state: State<'_, TauriAppState>,
    path: String,
) -> Result<WorkspaceInfo, String> {
    state
        .engine
        .open_local_workspace(PathBuf::from(path), None)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_github_repo(
    state: State<'_, TauriAppState>,
    owner: String,
    repo: String,
    branch: Option<String>,
    local_clone: bool,
    shallow: bool,
) -> Result<WorkspaceInfo, String> {
    if local_clone {
        state
            .engine
            .open_github_local_clone(&owner, &repo, branch.as_deref(), shallow)
            .await
            .map_err(|e| e.to_string())
    } else {
        state
            .engine
            .open_github_direct(&owner, &repo, branch.as_deref())
            .await
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn upgrade_direct_to_local(
    state: State<'_, TauriAppState>,
) -> Result<WorkspaceInfo, String> {
    state
        .engine
        .upgrade_direct_to_local()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_files(state: State<'_, TauriAppState>) -> Result<Vec<FileEntry>, String> {
    state.engine.list_files().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_file(state: State<'_, TauriAppState>, path: String) -> Result<String, String> {
    state
        .engine
        .read_file(&path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn write_file(
    state: State<'_, TauriAppState>,
    path: String,
    content: String,
) -> Result<Vec<AstSymbol>, String> {
    state
        .engine
        .write_file(&path, &content)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn dirty_changes(state: State<'_, TauriAppState>) -> Result<Vec<DirtyChange>, String> {
    state.engine.dirty_changes().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn dirty_diff(
    state: State<'_, TauriAppState>,
    path: String,
) -> Result<DiffReport, String> {
    state
        .engine
        .dirty_diff(&path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn index_workspace(state: State<'_, TauriAppState>) -> Result<IndexStats, String> {
    state
        .engine
        .index_workspace()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search_symbols(
    state: State<'_, TauriAppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<IndexedSymbol>, String> {
    state
        .engine
        .search_symbols(&query, limit.unwrap_or(30))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn context_snapshot(
    state: State<'_, TauriAppState>,
) -> Result<AgentContextSnapshot, String> {
    state
        .engine
        .context_snapshot()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_status(state: State<'_, TauriAppState>) -> Result<Vec<GitStatusEntry>, String> {
    state.engine.git_status().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_diff_text(state: State<'_, TauriAppState>) -> Result<String, String> {
    state.engine.git_diff_text().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_branches(state: State<'_, TauriAppState>) -> Result<Vec<GitBranchInfo>, String> {
    state.engine.git_branches().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_commit_and_push(
    state: State<'_, TauriAppState>,
    message: String,
    target_branch: Option<String>,
    push: bool,
) -> Result<String, String> {
    state
        .engine
        .git_commit_and_optional_push(&message, target_branch.as_deref(), push)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_brains(
    state: State<'_, TauriAppState>,
) -> Result<(String, Vec<BrainProfile>), String> {
    Ok(state.engine.list_brains().await)
}

#[tauri::command]
async fn select_brain(
    state: State<'_, TauriAppState>,
    brain_id: String,
) -> Result<BrainProfile, String> {
    state
        .engine
        .select_brain(&brain_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_secret(
    state: State<'_, TauriAppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.engine.set_secret(&key, &value).await;
    Ok(())
}

#[tauri::command]
async fn run_agent_prompt(
    state: State<'_, TauriAppState>,
    prompt: String,
    active_file: Option<String>,
    cursor_line: Option<usize>,
) -> Result<String, String> {
    state
        .engine
        .run_agent_prompt(&prompt, active_file, cursor_line)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn apply_pending_patch(
    state: State<'_, TauriAppState>,
    proposal_id: String,
) -> Result<DiffReport, String> {
    state
        .engine
        .apply_pending_patch(&proposal_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn rollback_snapshot(state: State<'_, TauriAppState>) -> Result<Option<String>, String> {
    state
        .engine
        .rollback_snapshot()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_approval_policy(
    state: State<'_, TauriAppState>,
    policy: ApprovalPolicy,
) -> Result<(), String> {
    state
        .engine
        .set_approval_policy(policy)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn gguf_catalog(state: State<'_, TauriAppState>) -> Result<Vec<GgufModelSpec>, String> {
    Ok(state.engine.gguf_catalog().await)
}

#[tauri::command]
async fn toolchains(state: State<'_, TauriAppState>) -> Result<Vec<ToolchainPack>, String> {
    Ok(state.engine.toolchains())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from(".incode-data"));
            let engine = AppEngine::new(data_dir);

            let mut rx = engine.subscribe_events();
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Ok(ev) = rx.recv().await {
                    let _ = handle.emit("agent-event", ev);
                }
            });

            app.manage(TauriAppState { engine });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            workspace_info,
            open_local_workspace,
            open_github_repo,
            upgrade_direct_to_local,
            list_files,
            read_file,
            write_file,
            dirty_changes,
            dirty_diff,
            index_workspace,
            search_symbols,
            context_snapshot,
            git_status,
            git_diff_text,
            git_branches,
            git_commit_and_push,
            list_brains,
            select_brain,
            set_secret,
            run_agent_prompt,
            apply_pending_patch,
            rollback_snapshot,
            set_approval_policy,
            gguf_catalog,
            toolchains,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Incode IDE Tauri shell");
}
