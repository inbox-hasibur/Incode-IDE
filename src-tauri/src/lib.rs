use incode_bridge::{AppEngine, RecentWorkspace, SecretStatus, SecretStore, WorkspaceInfo};
use incode_core::{
    AgentContextSnapshot, ApprovalPolicy, ChatMessage, DiffReport, DirtyChange, FileEntry,
    PendingPatch, TextMatch,
};
use incode_git::{
    DeviceFlowStart, GitBranchInfo, GitCommitSummary, GitStatusEntry, OAuthPollResult,
};
use incode_index::{AstEdge, AstSymbol, IndexStats, IndexedSymbol};
use incode_providers::{BrainProfile, GgufModelSpec, InstalledGgufModel, LlamaServerStatus};
use incode_runtime::{
    InstalledToolchain, RemoteSshTarget, RuntimeCapabilities, ToolchainPack,
};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

struct TauriAppState {
    engine: AppEngine,
}

#[derive(Clone, Serialize)]
struct TerminalChunkEvent {
    session_id: String,
    data: String,
}

#[tauri::command]
async fn workspace_info(state: State<'_, TauriAppState>) -> Result<Option<WorkspaceInfo>, String> {
    state.engine.workspace_info().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn recent_workspaces(state: State<'_, TauriAppState>) -> Result<Vec<RecentWorkspace>, String> {
    Ok(state.engine.recent_workspaces())
}

#[tauri::command]
async fn restore_last_workspace(
    state: State<'_, TauriAppState>,
) -> Result<Option<WorkspaceInfo>, String> {
    state
        .engine
        .restore_last_workspace()
        .await
        .map_err(|e| e.to_string())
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
async fn file_symbols(
    state: State<'_, TauriAppState>,
    path: String,
) -> Result<Vec<AstSymbol>, String> {
    state
        .engine
        .file_symbols(&path)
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
async fn delete_file(state: State<'_, TauriAppState>, path: String) -> Result<(), String> {
    state
        .engine
        .delete_file(&path)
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
        .search_hybrid(&query, limit.unwrap_or(30))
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
async fn git_checkout(
    state: State<'_, TauriAppState>,
    branch: String,
    create: bool,
) -> Result<WorkspaceInfo, String> {
    state
        .engine
        .git_checkout(&branch, create)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_pull(state: State<'_, TauriAppState>) -> Result<String, String> {
    state.engine.git_pull().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_recent_commits(
    state: State<'_, TauriAppState>,
) -> Result<Vec<GitCommitSummary>, String> {
    state
        .engine
        .git_recent_commits()
        .await
        .map_err(|e| e.to_string())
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
async fn git_commit_draft(state: State<'_, TauriAppState>) -> Result<String, String> {
    state
        .engine
        .generate_commit_message()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn oauth_device_start(
    state: State<'_, TauriAppState>,
    client_id: String,
) -> Result<DeviceFlowStart, String> {
    state
        .engine
        .oauth_device_start(&client_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn oauth_device_poll(
    state: State<'_, TauriAppState>,
    client_id: String,
    device_code: String,
) -> Result<OAuthPollResult, String> {
    state
        .engine
        .oauth_device_poll(&client_id, &device_code)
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
async fn upsert_brain(
    state: State<'_, TauriAppState>,
    profile: BrainProfile,
) -> Result<(), String> {
    state.engine.upsert_brain(profile).await;
    Ok(())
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
async fn chat_history(state: State<'_, TauriAppState>) -> Result<Vec<ChatMessage>, String> {
    state.engine.chat_history().await.map_err(|e| e.to_string())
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
async fn gguf_installed(
    state: State<'_, TauriAppState>,
) -> Result<Vec<InstalledGgufModel>, String> {
    state.engine.gguf_installed().map_err(|e| e.to_string())
}

#[tauri::command]
async fn gguf_download(
    state: State<'_, TauriAppState>,
    url: String,
    filename: String,
    expected_sha256: Option<String>,
) -> Result<(InstalledGgufModel, String), String> {
    state
        .engine
        .gguf_download(&url, &filename, expected_sha256.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn gguf_delete(state: State<'_, TauriAppState>, filename: String) -> Result<bool, String> {
    state
        .engine
        .gguf_delete(&filename)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn llama_status(state: State<'_, TauriAppState>) -> Result<LlamaServerStatus, String> {
    Ok(state.engine.llama_status())
}

#[tauri::command]
async fn llama_start(
    state: State<'_, TauriAppState>,
    filename: String,
    port: Option<u16>,
    ctx_size: Option<usize>,
) -> Result<LlamaServerStatus, String> {
    state
        .engine
        .llama_start(&filename, port.unwrap_or(8080), ctx_size.unwrap_or(16_384))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn llama_stop(state: State<'_, TauriAppState>) -> Result<bool, String> {
    state
        .engine
        .llama_stop()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn toolchains(state: State<'_, TauriAppState>) -> Result<Vec<ToolchainPack>, String> {
    Ok(state.engine.toolchains())
}

#[tauri::command]
async fn toolchain_installed(
    state: State<'_, TauriAppState>,
) -> Result<Vec<InstalledToolchain>, String> {
    state.engine.toolchain_installed().map_err(|e| e.to_string())
}

#[tauri::command]
async fn toolchain_install(
    state: State<'_, TauriAppState>,
    pack_id: String,
    url: String,
    expected_sha256: Option<String>,
) -> Result<InstalledToolchain, String> {
    state
        .engine
        .toolchain_install(&pack_id, &url, expected_sha256.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn toolchain_remove(
    state: State<'_, TauriAppState>,
    pack_id: String,
) -> Result<bool, String> {
    state
        .engine
        .toolchain_remove(&pack_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_ssh_targets(
    state: State<'_, TauriAppState>,
) -> Result<(Option<String>, Vec<RemoteSshTarget>), String> {
    Ok(state.engine.list_ssh_targets())
}

#[tauri::command]
async fn upsert_ssh_target(
    state: State<'_, TauriAppState>,
    target: RemoteSshTarget,
) -> Result<(), String> {
    state
        .engine
        .upsert_ssh_target(target)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn select_execution_target(
    state: State<'_, TauriAppState>,
    ssh_target_id: Option<String>,
) -> Result<String, String> {
    state
        .engine
        .select_execution_target(ssh_target_id.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn pending_patches(state: State<'_, TauriAppState>) -> Result<Vec<PendingPatch>, String> {
    state
        .engine
        .pending_patches()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn reject_pending_patch(
    state: State<'_, TauriAppState>,
    proposal_id: String,
) -> Result<bool, String> {
    state
        .engine
        .reject_pending_patch(&proposal_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search_text(
    state: State<'_, TauriAppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<TextMatch>, String> {
    state
        .engine
        .search_text(&query, limit.unwrap_or(40))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn secret_status(state: State<'_, TauriAppState>) -> Result<SecretStatus, String> {
    Ok(state.engine.secret_status().await)
}

#[tauri::command]
async fn cancel_agent(state: State<'_, TauriAppState>) -> Result<bool, String> {
    state
        .engine
        .cancel_agent()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn revert_file(state: State<'_, TauriAppState>, path: String) -> Result<String, String> {
    state
        .engine
        .revert_file(&path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn file_edges(
    state: State<'_, TauriAppState>,
    path: String,
) -> Result<Vec<AstEdge>, String> {
    state
        .engine
        .file_edges(&path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn clear_chat_history(state: State<'_, TauriAppState>) -> Result<(), String> {
    state
        .engine
        .clear_chat_history()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn runtime_capabilities(
    state: State<'_, TauriAppState>,
) -> Result<RuntimeCapabilities, String> {
    Ok(state.engine.runtime_capabilities())
}

#[tauri::command]
async fn terminal_spawn(
    app: AppHandle,
    state: State<'_, TauriAppState>,
) -> Result<String, String> {
    let work_dir = {
        let guard = state.engine.workspace.read().await;
        guard
            .as_ref()
            .and_then(|w| w.local_path.clone())
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
    };

    let (session_id, mut out_rx) = state
        .engine
        .terminal_mgr
        .spawn_shell(&work_dir)
        .await
        .map_err(|e| e.to_string())?;

    let sid = session_id.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(data) = out_rx.recv().await {
            let _ = app.emit(
                "terminal-output",
                TerminalChunkEvent {
                    session_id: sid.clone(),
                    data,
                },
            );
        }
    });

    Ok(session_id)
}

#[tauri::command]
async fn terminal_send(
    state: State<'_, TauriAppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state
        .engine
        .terminal_mgr
        .send_input(&session_id, &data)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn terminal_resize(
    state: State<'_, TauriAppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state
        .engine
        .terminal_mgr
        .resize(&session_id, cols, rows)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn terminal_kill(
    state: State<'_, TauriAppState>,
    session_id: String,
) -> Result<(), String> {
    state
        .engine
        .terminal_mgr
        .kill(&session_id)
        .await
        .map_err(|e| e.to_string())
}

/// Default desktop and mobile Tauri entrypoint (IPC only; localhost port 4173 HTTP/WS is never started on mobile).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with_secret_store(None);
}

/// Starts the Tauri 2.0 shell with an optional injected `SecretStore` (e.g., Android Keystore / iOS Keychain).
pub fn run_with_secret_store(secret_store: Option<Arc<dyn SecretStore>>) {
    tauri::Builder::default()
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from(".incode-data"));
            let engine = match secret_store.clone() {
                Some(store) => AppEngine::with_secret_store(data_dir, store),
                None => AppEngine::new(data_dir),
            };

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
            recent_workspaces,
            restore_last_workspace,
            open_local_workspace,
            open_github_repo,
            upgrade_direct_to_local,
            list_files,
            read_file,
            file_symbols,
            file_edges,
            write_file,
            delete_file,
            revert_file,
            search_text,
            dirty_changes,
            dirty_diff,
            index_workspace,
            search_symbols,
            context_snapshot,
            git_status,
            git_diff_text,
            git_branches,
            git_checkout,
            git_pull,
            git_recent_commits,
            git_commit_and_push,
            git_commit_draft,
            oauth_device_start,
            oauth_device_poll,
            list_brains,
            select_brain,
            upsert_brain,
            set_secret,
            secret_status,
            run_agent_prompt,
            cancel_agent,
            chat_history,
            clear_chat_history,
            pending_patches,
            apply_pending_patch,
            reject_pending_patch,
            rollback_snapshot,
            set_approval_policy,
            gguf_catalog,
            gguf_installed,
            gguf_download,
            gguf_delete,
            llama_status,
            llama_start,
            llama_stop,
            runtime_capabilities,
            toolchains,
            toolchain_installed,
            toolchain_install,
            toolchain_remove,
            list_ssh_targets,
            upsert_ssh_target,
            select_execution_target,
            terminal_spawn,
            terminal_send,
            terminal_resize,
            terminal_kill,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Incode IDE Tauri shell");
}
