use crate::vault::{
    ConfigVault, KNOWN_SECRET_KEYS, OpenBufferSnapshot, RecentWorkspace, SecretStatus, SecretStore,
    WorkspaceViewState,
};
use incode_core::{
    AgentContextSnapshot, AgentContextStore, AgentEvent, AgentSession, ApprovalPolicy,
    ChatMessage, CompletionRequest, DiffReport, DirtyChange, FileEntry, IncodeError, LocalVfs,
    ModelStreamEvent, PendingPatch, RamVfs, Result, SecretRedactor, TerminalRunner, TextMatch,
    VfsProvider, compute_diff, normalize_rel_path,
};
use incode_git::{
    DeviceFlowStart, DirectGitHubClient, GitBranchInfo, GitCommitSummary, GitHubDeviceFlowClient,
    GitHubRepoRef, GitStatusEntry, LocalGitEngine, OAuthPollResult, RepoMode,
    materialize_direct_to_local,
};
use incode_index::{AstEdge, AstSymbol, IndexStats, IndexStore, IndexedSymbol};
use incode_providers::{
    BrainProfile, GgufModelManager, GgufModelSpec, InstalledGgufModel, LlamaServerManager,
    LlamaServerStatus, ProviderRegistry,
};
use incode_runtime::{
    InstalledToolchain, LocalShellExecutor, PRootBootstrapManager, PRootConfig, RemoteSshExecutor,
    RemoteSshTarget, RuntimeCapabilities, ToolchainPack, TerminalSessionManager,
    available_toolchains, detect_runtime_capabilities,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{RwLock, broadcast, mpsc};

/// Summary of the currently open IDE workspace sent to the mobile UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceInfo {
    pub name: String,
    pub mode: RepoMode,
    pub repo_ref: Option<GitHubRepoRef>,
    pub local_path: Option<String>,
    pub active_brain_id: String,
    pub approval_policy: ApprovalPolicy,
    #[serde(default)]
    pub tree_truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_file_path: Option<String>,
    #[serde(default)]
    pub open_buffers: Vec<OpenBufferSnapshot>,
}

/// Active workspace container owning VFS, AST index, Git mode, and Agent session.
pub struct ActiveWorkspace {
    pub key: String,
    pub name: String,
    pub mode: RepoMode,
    pub repo_ref: Option<GitHubRepoRef>,
    pub local_path: Option<PathBuf>,
    pub vfs: Arc<dyn VfsProvider>,
    pub ram_vfs: Option<Arc<RamVfs>>,
    pub index: IndexStore,
    pub session: Arc<AgentSession>,
    pub truncated: bool,
}

/// Shared application engine powering both Tauri 2.0 Mobile commands and the Axum dev/web server.
#[derive(Clone)]
pub struct AppEngine {
    pub data_dir: PathBuf,
    pub vault: ConfigVault,
    pub secret_store: Arc<dyn SecretStore>,
    pub workspace: Arc<RwLock<Option<ActiveWorkspace>>>,
    pub providers: Arc<RwLock<ProviderRegistry>>,
    pub github_token: Arc<RwLock<Option<String>>>,
    pub terminal_mgr: TerminalSessionManager,
    pub llama_mgr: LlamaServerManager,
    pub event_tx: broadcast::Sender<AgentEvent>,
}

impl AppEngine {
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        let dir = data_dir.into();
        let store = Arc::new(ConfigVault::new(&dir));
        Self::with_secret_store(dir, store)
    }

    /// Creates an engine backed by a custom `SecretStore` (e.g., Android Keystore / iOS Keychain).
    pub fn with_secret_store(
        data_dir: impl Into<PathBuf>,
        secret_store: Arc<dyn SecretStore>,
    ) -> Self {
        let dir = data_dir.into();
        let _ = std::fs::create_dir_all(&dir);
        let vault = ConfigVault::new(&dir);
        let cfg = vault.load_config();
        let (event_tx, _) = broadcast::channel(256);

        let mut providers = ProviderRegistry::with_defaults();
        for profile in cfg.custom_profiles {
            providers.upsert_profile(profile);
        }
        if let Some(brain_id) = cfg.active_brain_id {
            let _ = providers.select_brain(&brain_id);
        }

        let mut stored_github_token = None;
        for &key in KNOWN_SECRET_KEYS {
            if let Ok(Some(val)) = secret_store.get(key)
                && !val.trim().is_empty()
            {
                if key == "github_token" {
                    stored_github_token = Some(val);
                } else {
                    providers.set_secret(key, val);
                }
            }
        }
        if let Ok(tok) = std::env::var("GEMINI_API_KEY") {
            providers.set_secret("gemini_api_key", tok);
        }
        if let Ok(tok) = std::env::var("OPENROUTER_API_KEY") {
            providers.set_secret("openrouter_api_key", tok);
        }
        let github_token = std::env::var("GITHUB_TOKEN")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or(stored_github_token);

        Self {
            data_dir: dir,
            vault,
            secret_store,
            workspace: Arc::new(RwLock::new(None)),
            providers: Arc::new(RwLock::new(providers)),
            github_token: Arc::new(RwLock::new(github_token)),
            terminal_mgr: TerminalSessionManager::new(),
            llama_mgr: LlamaServerManager::new(),
            event_tx,
        }
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<AgentEvent> {
        self.event_tx.subscribe()
    }

    /// Opens a local repository or project directory in Local Storage Mode.
    pub async fn open_local_workspace(
        &self,
        path: PathBuf,
        repo_ref: Option<GitHubRepoRef>,
    ) -> Result<WorkspaceInfo> {
        let canon = std::fs::canonicalize(&path)?;
        let name = canon
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "workspace".into());

        if canon.join(".git").exists() {
            let _ = LocalGitEngine::ensure_agent_context_excluded(&canon);
        }

        let vfs = Arc::new(LocalVfs::new(&canon)?);
        let db_path = canon.join(".agent-context").join("symbol_index.db");
        let index = IndexStore::open_file(db_path)?;
        let _ = index.index_vfs(vfs.as_ref()).await?;

        let mut ctx = AgentContextStore::at_base_dir(&canon)?;
        if ctx.snapshot().architecture_md.trim().is_empty() {
            let summary = index.generate_architecture_summary(&name)?;
            ctx.set_architecture(&summary)?;
        }

        let runner = Arc::new(LocalShellExecutor::native(&canon));
        let session = Arc::new(
            AgentSession::new(&name, vfs.clone(), ctx)
                .with_symbol_lookup(Arc::new(index.clone()))
                .with_terminal_runner(runner),
        );

        let active_brain_id = {
            let mut prov = self.providers.write().await;
            prov.working_dir = Some(canon.clone());
            *session.active_provider_label.write().await = prov.active_brain_id.clone();
            prov.active_brain_id.clone()
        };

        let ws_key = workspace_key_from(RepoMode::LocalStorage, repo_ref.as_ref(), Some(&canon), &name);
        let approval_policy = *session.approval_policy.read().await;
        let info = self.build_workspace_info(
            &ws_key,
            name.clone(),
            RepoMode::LocalStorage,
            repo_ref.clone(),
            Some(&canon),
            active_brain_id,
            approval_policy,
            false,
        );

        *self.workspace.write().await = Some(ActiveWorkspace {
            key: ws_key,
            name,
            mode: RepoMode::LocalStorage,
            repo_ref,
            local_path: Some(canon),
            vfs,
            ram_vfs: None,
            index,
            session,
            truncated: false,
        });

        self.record_recent_workspace(&info);
        Ok(info)
    }

    /// Opens a GitHub repository in Direct GitHub Mode (zero phone storage).
    pub async fn open_github_direct(
        &self,
        owner: &str,
        repo: &str,
        branch: Option<&str>,
    ) -> Result<WorkspaceInfo> {
        let token = self.github_token.read().await.clone();
        let client = DirectGitHubClient::new(token)?;
        let meta = client.get_repo_meta(owner, repo).await?;
        let active_branch = branch
            .filter(|b| !b.trim().is_empty())
            .unwrap_or(&meta.default_branch)
            .to_string();

        let (ram_vfs, _tree_sha, truncated) = client
            .load_into_ram_vfs(owner, repo, &active_branch)
            .await?;

        let index = IndexStore::open_in_memory()?;
        let ctx_root = self
            .data_dir
            .join("contexts")
            .join(format!("{owner}__{repo}"));
        let mut ctx = AgentContextStore::at_base_dir(ctx_root)?;
        if ctx.snapshot().architecture_md.trim().is_empty() {
            let entries = ram_vfs.list_files().await?;
            let tree_preview = entries
                .iter()
                .take(80)
                .map(|e| format!("- `{}` ({} bytes)", e.path, e.size))
                .collect::<Vec<_>>()
                .join("\n");
            let trunc_banner = if truncated {
                "\n> **Warning:** Repository tree exceeded GitHub API recursive limit and was truncated. Switch to Local Clone mode for complete file coverage.\n"
            } else {
                ""
            };
            ctx.set_architecture(&format!(
                "# GitHub Direct Workspace: {owner}/{repo} ({active_branch})\n{trunc_banner}\n## Repository Tree\n{tree_preview}\n"
            ))?;
        }
        if truncated {
            let _ = self.event_tx.send(AgentEvent::Error {
                message: format!(
                    "Repository tree for {owner}/{repo}@{active_branch} was truncated by GitHub (>100k files or 7 MB). Clone locally for complete access."
                ),
            });
        }

        let name = format!("{owner}/{repo}");
        let vfs: Arc<dyn VfsProvider> = ram_vfs.clone();
        let session = Arc::new(
            AgentSession::new(&name, vfs.clone(), ctx)
                .with_symbol_lookup(Arc::new(index.clone())),
        );

        let active_brain_id = {
            let mut prov = self.providers.write().await;
            prov.working_dir = None;
            *session.active_provider_label.write().await = prov.active_brain_id.clone();
            prov.active_brain_id.clone()
        };

        let repo_ref = GitHubRepoRef {
            owner: owner.to_string(),
            repo: repo.to_string(),
            branch: active_branch,
        };
        let ws_key = workspace_key_from(RepoMode::DirectGitHub, Some(&repo_ref), None, &name);

        // Re-hydrate uncommitted Direct GitHub dirty buffers stored before Android WebView/process death.
        let saved_view = self.vault.workspace_state(&ws_key);
        for buf in &saved_view.open_buffers {
            if buf.dirty
                && let Some(content) = &buf.unsaved_content
                && ram_vfs.write_file(&buf.path, content).await.is_ok()
            {
                let _ = index.index_file(&buf.path, content);
            }
        }

        let approval_policy = *session.approval_policy.read().await;
        let info = self.build_workspace_info(
            &ws_key,
            name.clone(),
            RepoMode::DirectGitHub,
            Some(repo_ref.clone()),
            None,
            active_brain_id,
            approval_policy,
            truncated,
        );

        *self.workspace.write().await = Some(ActiveWorkspace {
            key: ws_key,
            name,
            mode: RepoMode::DirectGitHub,
            repo_ref: Some(repo_ref),
            local_path: None,
            vfs,
            ram_vfs: Some(ram_vfs),
            index,
            session,
            truncated,
        });

        self.record_recent_workspace(&info);
        Ok(info)
    }

    /// Clones a GitHub repository onto device storage via `libgit2` (Local Storage Mode).
    pub async fn open_github_local_clone(
        &self,
        owner: &str,
        repo: &str,
        branch: Option<&str>,
        shallow: bool,
    ) -> Result<WorkspaceInfo> {
        let token = self.github_token.read().await.clone();
        let clone_url = format!("https://github.com/{owner}/{repo}.git");
        let dest = self.data_dir.join("repos").join(format!("{owner}__{repo}"));

        if !dest.exists() {
            let dest_clone = dest.clone();
            let branch_owned = branch.map(|s| s.to_string());
            let tok_owned = token.clone();
            tokio::task::spawn_blocking(move || {
                LocalGitEngine::clone_repo(
                    &clone_url,
                    &dest_clone,
                    branch_owned.as_deref(),
                    if shallow { Some(1) } else { None },
                    tok_owned.as_deref(),
                )
            })
            .await
            .map_err(|e| IncodeError::Git(e.to_string()))??;
        }

        let resolved_branch = branch.unwrap_or("main").to_string();
        self.open_local_workspace(
            dest,
            Some(GitHubRepoRef {
                owner: owner.to_string(),
                repo: repo.to_string(),
                branch: resolved_branch,
            }),
        )
        .await
    }

    /// Upgrades the active Direct GitHub workspace into a full Local Storage clone.
    pub async fn upgrade_direct_to_local(&self) -> Result<WorkspaceInfo> {
        let (repo_ref, ram_vfs) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            if ws.mode != RepoMode::DirectGitHub {
                return Err(IncodeError::Git(
                    "workspace is already in Local Storage Mode".into(),
                ));
            }
            let rr = ws
                .repo_ref
                .clone()
                .ok_or_else(|| IncodeError::Git("missing GitHub repo reference".into()))?;
            let ram = ws
                .ram_vfs
                .clone()
                .ok_or_else(|| IncodeError::Git("missing RAM VFS".into()))?;
            (rr, ram)
        };

        let token = self.github_token.read().await.clone();
        let dest = self
            .data_dir
            .join("repos")
            .join(format!("{}__{}", repo_ref.owner, repo_ref.repo));
        let clone_url = format!("https://github.com/{}/{}.git", repo_ref.owner, repo_ref.repo);

        materialize_direct_to_local(
            &clone_url,
            &dest,
            &repo_ref.branch,
            token.as_deref(),
            &ram_vfs,
        )
        .await?;

        self.open_local_workspace(dest, Some(repo_ref)).await
    }

    pub async fn workspace_info(&self) -> Result<Option<WorkspaceInfo>> {
        let guard = self.workspace.read().await;
        let Some(ws) = guard.as_ref() else {
            return Ok(None);
        };
        let active_brain_id = self.providers.read().await.active_brain_id.clone();
        let approval_policy = *ws.session.approval_policy.read().await;
        Ok(Some(self.build_workspace_info(
            &ws.key,
            ws.name.clone(),
            ws.mode,
            ws.repo_ref.clone(),
            ws.local_path.as_ref(),
            active_brain_id,
            approval_policy,
            ws.truncated,
        )))
    }

    pub async fn list_files(&self) -> Result<Vec<FileEntry>> {
        let vfs = self.current_vfs().await?;
        vfs.list_files().await
    }

    pub async fn read_file(&self, path: &str) -> Result<String> {
        let (ws_key, vfs, index) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.key.clone(), ws.vfs.clone(), ws.index.clone())
        };
        let norm_path = normalize_rel_path(path)?;
        let content = vfs.read_file(&norm_path).await?;
        let _ = index.index_file(&norm_path, &content);
        self.record_open_buffer(&ws_key, &norm_path, false, None);
        Ok(content)
    }

    pub async fn write_file(&self, path: &str, content: &str) -> Result<Vec<AstSymbol>> {
        let (ws_key, mode, vfs, index) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.key.clone(), ws.mode, ws.vfs.clone(), ws.index.clone())
        };
        let norm_path = normalize_rel_path(path)?;
        vfs.write_file(&norm_path, content).await?;
        let _ = index.index_file(&norm_path, content);
        let dirty = mode == RepoMode::DirectGitHub;
        self.record_open_buffer(
            &ws_key,
            &norm_path,
            dirty,
            if dirty { Some(content) } else { None },
        );
        index.symbols_for_file(&norm_path)
    }

    pub async fn delete_file(&self, path: &str) -> Result<()> {
        let (ws_key, vfs) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.key.clone(), ws.vfs.clone())
        };
        let norm_path = normalize_rel_path(path)?;
        vfs.delete_file(&norm_path).await?;
        self.remove_open_buffer(&ws_key, &norm_path);
        Ok(())
    }

    pub async fn revert_file(&self, path: &str) -> Result<String> {
        let (ws_key, vfs, index) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.key.clone(), ws.vfs.clone(), ws.index.clone())
        };
        let norm_path = normalize_rel_path(path)?;
        vfs.revert_file(&norm_path).await?;
        let restored = vfs.read_file(&norm_path).await?;
        let _ = index.index_file(&norm_path, &restored);
        self.record_open_buffer(&ws_key, &norm_path, false, None);
        Ok(restored)
    }

    pub async fn search_text(&self, query: &str, limit: usize) -> Result<Vec<TextMatch>> {
        if query.trim().is_empty() {
            return Ok(Vec::new());
        }
        let vfs = self.current_vfs().await?;
        vfs.search_text(query, limit.clamp(1, 100)).await
    }

    pub fn recent_workspaces(&self) -> Vec<RecentWorkspace> {
        self.vault.load_config().recent_workspaces
    }

    /// Reopens the most recent workspace cleanly (local path if present, else GitHub mode).
    pub async fn restore_last_workspace(&self) -> Result<Option<WorkspaceInfo>> {
        let Some(last) = self.recent_workspaces().into_iter().next() else {
            return Ok(None);
        };
        if last.mode == RepoMode::LocalStorage
            && let Some(local) = &last.local_path
            && PathBuf::from(local).exists()
        {
            let repo_ref = match (last.owner, last.repo, last.branch) {
                (Some(owner), Some(repo), Some(branch)) => {
                    Some(GitHubRepoRef { owner, repo, branch })
                }
                _ => None,
            };
            return Ok(Some(
                self.open_local_workspace(PathBuf::from(local), repo_ref)
                    .await?,
            ));
        }
        if let (Some(owner), Some(repo)) = (last.owner, last.repo) {
            let info = match last.mode {
                RepoMode::DirectGitHub => {
                    self.open_github_direct(&owner, &repo, last.branch.as_deref())
                        .await?
                }
                RepoMode::LocalStorage => {
                    self.open_github_local_clone(&owner, &repo, last.branch.as_deref(), true)
                        .await?
                }
            };
            return Ok(Some(info));
        }
        Ok(None)
    }

    fn build_workspace_info(
        &self,
        ws_key: &str,
        name: String,
        mode: RepoMode,
        repo_ref: Option<GitHubRepoRef>,
        local_path: Option<&PathBuf>,
        active_brain_id: String,
        approval_policy: ApprovalPolicy,
        tree_truncated: bool,
    ) -> WorkspaceInfo {
        let view_state = self.vault.workspace_state(ws_key);
        WorkspaceInfo {
            name,
            mode,
            repo_ref,
            local_path: local_path.map(|p| p.display().to_string()),
            active_brain_id,
            approval_policy,
            tree_truncated,
            active_file_path: view_state.active_file_path,
            open_buffers: view_state.open_buffers,
        }
    }

    fn record_open_buffer(
        &self,
        ws_key: &str,
        path: &str,
        dirty: bool,
        unsaved_content: Option<&str>,
    ) {
        let mut state = self.vault.workspace_state(ws_key);
        state.active_file_path = Some(path.to_string());
        if let Some(existing) = state.open_buffers.iter_mut().find(|b| b.path == path) {
            existing.dirty = dirty;
            existing.unsaved_content = unsaved_content.map(|s| s.to_string());
        } else {
            state.open_buffers.push(OpenBufferSnapshot {
                path: path.to_string(),
                dirty,
                unsaved_content: unsaved_content.map(|s| s.to_string()),
                cursor_line: None,
            });
            if state.open_buffers.len() > 24 {
                let overflow = state.open_buffers.len() - 24;
                state.open_buffers.drain(0..overflow);
            }
        }
        self.vault.save_workspace_state(ws_key, state);
    }

    fn remove_open_buffer(&self, ws_key: &str, path: &str) {
        let mut state = self.vault.workspace_state(ws_key);
        state.open_buffers.retain(|b| b.path != path);
        if state.active_file_path.as_deref() == Some(path) {
            state.active_file_path = state.open_buffers.first().map(|b| b.path.clone());
        }
        self.vault.save_workspace_state(ws_key, state);
    }

    fn clear_dirty_buffers(&self, ws_key: &str) {
        let mut state: WorkspaceViewState = self.vault.workspace_state(ws_key);
        for buf in &mut state.open_buffers {
            buf.dirty = false;
            buf.unsaved_content = None;
        }
        self.vault.save_workspace_state(ws_key, state);
    }

    fn record_recent_workspace(&self, info: &WorkspaceInfo) {
        let entry = RecentWorkspace {
            name: info.name.clone(),
            mode: info.mode,
            owner: info.repo_ref.as_ref().map(|r| r.owner.clone()),
            repo: info.repo_ref.as_ref().map(|r| r.repo.clone()),
            branch: info.repo_ref.as_ref().map(|r| r.branch.clone()),
            local_path: info.local_path.clone(),
        };
        let mut cfg = self.vault.load_config();
        cfg.recent_workspaces.retain(|existing| existing != &entry);
        cfg.recent_workspaces.insert(0, entry);
        cfg.recent_workspaces.truncate(8);
        self.vault.save_config(&cfg);
    }

    pub async fn dirty_changes(&self) -> Result<Vec<DirtyChange>> {
        let vfs = self.current_vfs().await?;
        vfs.dirty_changes().await
    }

    pub async fn dirty_diff(&self, path: &str) -> Result<DiffReport> {
        let vfs = self.current_vfs().await?;
        let changes = vfs.dirty_changes().await?;
        if let Some(found) = changes.into_iter().find(|c| c.path == path) {
            Ok(compute_diff(
                path,
                found.original.as_deref().unwrap_or(""),
                found.current.as_deref().unwrap_or(""),
            ))
        } else {
            let current = vfs.read_file(path).await?;
            Ok(compute_diff(path, &current, &current))
        }
    }

    pub async fn index_workspace(&self) -> Result<IndexStats> {
        let (vfs, index, session, name) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (
                ws.vfs.clone(),
                ws.index.clone(),
                ws.session.clone(),
                ws.name.clone(),
            )
        };
        let stats = index.index_vfs(vfs.as_ref()).await?;
        let summary = index.generate_architecture_summary(&name)?;
        session.context_store.write().await.set_architecture(&summary)?;
        Ok(stats)
    }

    pub async fn search_symbols(&self, query: &str, limit: usize) -> Result<Vec<IndexedSymbol>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.index.search_symbols_sync(query, limit)
    }

    pub async fn search_hybrid(&self, query: &str, limit: usize) -> Result<Vec<IndexedSymbol>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.index.search_hybrid(query, limit)
    }

    pub async fn file_symbols(&self, path: &str) -> Result<Vec<AstSymbol>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.index.symbols_for_file(path)
    }

    pub async fn file_edges(&self, path: &str) -> Result<Vec<AstEdge>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.index.edges_for_file(path)
    }

    pub async fn context_snapshot(&self) -> Result<AgentContextSnapshot> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        let snap = ws.session.context_store.read().await.snapshot().clone();
        Ok(snap)
    }

    pub async fn git_status(&self) -> Result<Vec<GitStatusEntry>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        match ws.mode {
            RepoMode::DirectGitHub => {
                let dirty = ws.vfs.dirty_changes().await?;
                Ok(dirty
                    .into_iter()
                    .map(|d| GitStatusEntry {
                        path: d.path,
                        status: format!("{:?}", d.kind).to_lowercase(),
                    })
                    .collect())
            }
            RepoMode::LocalStorage => {
                let dir = ws
                    .local_path
                    .as_ref()
                    .ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                LocalGitEngine::status(dir)
            }
        }
    }

    pub async fn git_diff_text(&self) -> Result<String> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        match ws.mode {
            RepoMode::DirectGitHub => {
                let dirty = ws.vfs.dirty_changes().await?;
                Ok(dirty
                    .into_iter()
                    .map(|d| {
                        compute_diff(
                            &d.path,
                            d.original.as_deref().unwrap_or(""),
                            d.current.as_deref().unwrap_or(""),
                        )
                        .unified_diff
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            RepoMode::LocalStorage => {
                let dir = ws
                    .local_path
                    .as_ref()
                    .ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                LocalGitEngine::diff_workdir(dir)
            }
        }
    }

    pub async fn git_branches(&self) -> Result<Vec<GitBranchInfo>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        match ws.mode {
            RepoMode::DirectGitHub => {
                let rr = ws
                    .repo_ref
                    .as_ref()
                    .ok_or_else(|| IncodeError::Git("missing GitHub ref".into()))?;
                let tok = self.github_token.read().await.clone();
                let client = DirectGitHubClient::new(tok)?;
                let names = client.list_branches(&rr.owner, &rr.repo).await?;
                Ok(names
                    .into_iter()
                    .map(|name| GitBranchInfo {
                        is_current: name == rr.branch,
                        name,
                    })
                    .collect())
            }
            RepoMode::LocalStorage => {
                let dir = ws
                    .local_path
                    .as_ref()
                    .ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                LocalGitEngine::branches(dir)
            }
        }
    }

    pub async fn git_recent_commits(&self) -> Result<Vec<GitCommitSummary>> {
        let (mode, repo_ref, local_path) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.mode, ws.repo_ref.clone(), ws.local_path.clone())
        };
        match mode {
            RepoMode::DirectGitHub => {
                let rr = repo_ref.ok_or_else(|| IncodeError::Git("missing GitHub ref".into()))?;
                let tok = self.github_token.read().await.clone();
                let client = DirectGitHubClient::new(tok)?;
                client.list_commits(&rr.owner, &rr.repo, &rr.branch, 15).await
            }
            RepoMode::LocalStorage => {
                let dir = local_path.ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                LocalGitEngine::recent_commits(&dir, 15)
            }
        }
    }

    /// Commits changes in either Direct GitHub Mode (remote branch) or Local Storage Mode (`libgit2`).
    pub async fn git_commit_and_optional_push(
        &self,
        message: &str,
        target_branch: Option<&str>,
        push_after_local_commit: bool,
    ) -> Result<String> {
        let (ws_key, mode, repo_ref, ram_vfs, local_path, session) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (
                ws.key.clone(),
                ws.mode,
                ws.repo_ref.clone(),
                ws.ram_vfs.clone(),
                ws.local_path.clone(),
                ws.session.clone(),
            )
        };

        let result_msg = match mode {
            RepoMode::DirectGitHub => {
                let rr = repo_ref.ok_or_else(|| IncodeError::Git("missing GitHub ref".into()))?;
                let ram = ram_vfs.ok_or_else(|| IncodeError::Git("missing RAM VFS".into()))?;
                let tok = self.github_token.read().await.clone();
                let client = DirectGitHubClient::new(tok)?;
                let target = target_branch.unwrap_or(&rr.branch);
                let res = client
                    .commit_ram_changes(&rr.owner, &rr.repo, &rr.branch, target, message, &ram)
                    .await?;
                self.clear_dirty_buffers(&ws_key);
                format!(
                    "Committed {} file(s) remotely to {} ({})",
                    res.files_committed, res.branch, res.commit_sha
                )
            }
            RepoMode::LocalStorage => {
                let dir = local_path.ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                let sha = LocalGitEngine::stage_and_commit(
                    &dir,
                    &[],
                    message,
                    "Incode Mobile",
                    "incode@users.noreply.github.com",
                )?;
                if push_after_local_commit {
                    let branch = target_branch
                        .map(|s| s.to_string())
                        .or_else(|| {
                            LocalGitEngine::branches(&dir)
                                .ok()
                                .and_then(|bs| bs.into_iter().find(|b| b.is_current).map(|b| b.name))
                        })
                        .unwrap_or_else(|| "main".into());
                    let tok = self.github_token.read().await.clone();
                    LocalGitEngine::push(&dir, "origin", &branch, tok.as_deref())?;
                    format!("Committed {sha} and pushed to origin/{branch}")
                } else {
                    format!("Committed locally: {sha}")
                }
            }
        };

        session
            .context_store
            .write()
            .await
            .set_git_summary(&result_msg)?;
        Ok(result_msg)
    }

    pub async fn list_brains(&self) -> (String, Vec<BrainProfile>) {
        let reg = self.providers.read().await;
        (reg.active_brain_id.clone(), reg.profiles.clone())
    }

    pub async fn select_brain(&self, brain_id: &str) -> Result<BrainProfile> {
        let (profile, model) = {
            let mut reg = self.providers.write().await;
            let profile = reg.select_brain(brain_id)?.clone();
            let model = reg.build_model(&profile);
            (profile, model)
        };

        let mut cfg = self.vault.load_config();
        cfg.active_brain_id = Some(profile.id.clone());
        self.vault.save_config(&cfg);

        if let (Some(ws), Ok(model_arc)) = (self.workspace.read().await.as_ref(), model) {
            let (tx, mut rx) = mpsc::channel(4);
            let _ = ws
                .session
                .notify_brain_swap(model_arc.as_ref(), None, Some(&tx))
                .await;
            while let Ok(ev) = rx.try_recv() {
                let _ = self.event_tx.send(ev);
            }
        }
        Ok(profile)
    }

    pub async fn upsert_brain(&self, profile: BrainProfile) {
        self.providers.write().await.upsert_profile(profile.clone());
        let mut cfg = self.vault.load_config();
        cfg.custom_profiles.retain(|p| p.id != profile.id);
        cfg.custom_profiles.push(profile);
        self.vault.save_config(&cfg);
    }

    pub async fn set_secret(&self, key: &str, value: &str) {
        if value.trim().is_empty() {
            let _ = self.secret_store.delete(key);
        } else {
            let _ = self.secret_store.set(key, value);
        }
        if key == "github_token" {
            let trimmed = value.trim().to_string();
            *self.github_token.write().await = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
        } else {
            self.providers.write().await.set_secret(key, value);
        }
    }

    pub async fn secret_status(&self) -> SecretStatus {
        let store_status = self.secret_store.status().unwrap_or_default();
        let reg = self.providers.read().await;
        let has_key = |secret_key: &str, env_var: &str| -> bool {
            reg.secrets
                .get(secret_key)
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false)
                || std::env::var(env_var)
                    .map(|v| !v.trim().is_empty())
                    .unwrap_or(false)
        };
        SecretStatus {
            gemini_api_key: store_status.gemini_api_key
                || has_key("gemini_api_key", "GEMINI_API_KEY"),
            openrouter_api_key: store_status.openrouter_api_key
                || has_key("openrouter_api_key", "OPENROUTER_API_KEY"),
            custom_openai_api_key: store_status.custom_openai_api_key
                || has_key("custom_openai_api_key", "OPENAI_API_KEY"),
            github_token: store_status.github_token
                || self
                    .github_token
                    .read()
                    .await
                    .as_ref()
                    .map(|v| !v.trim().is_empty())
                    .unwrap_or(false),
        }
    }

    pub async fn git_checkout(&self, branch: &str, create: bool) -> Result<WorkspaceInfo> {
        let (mode, repo_ref, local_path) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.mode, ws.repo_ref.clone(), ws.local_path.clone())
        };

        match mode {
            RepoMode::DirectGitHub => {
                let rr = repo_ref.ok_or_else(|| IncodeError::Git("missing GitHub ref".into()))?;
                self.open_github_direct(&rr.owner, &rr.repo, Some(branch)).await
            }
            RepoMode::LocalStorage => {
                let dir = local_path.ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                LocalGitEngine::checkout_branch(&dir, branch, create)?;
                self.open_local_workspace(dir, repo_ref).await
            }
        }
    }

    pub async fn git_pull(&self) -> Result<String> {
        let (mode, repo_ref, local_path) = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
            (ws.mode, ws.repo_ref.clone(), ws.local_path.clone())
        };

        match mode {
            RepoMode::DirectGitHub => {
                let rr = repo_ref.ok_or_else(|| IncodeError::Git("missing GitHub ref".into()))?;
                let _ = self
                    .open_github_direct(&rr.owner, &rr.repo, Some(&rr.branch))
                    .await?;
                Ok(format!("Refreshed Direct GitHub tree for {}/{}@{}", rr.owner, rr.repo, rr.branch))
            }
            RepoMode::LocalStorage => {
                let dir = local_path.ok_or_else(|| IncodeError::Git("missing local path".into()))?;
                let branch = LocalGitEngine::branches(&dir)?
                    .into_iter()
                    .find(|b| b.is_current)
                    .map(|b| b.name)
                    .unwrap_or_else(|| "main".into());
                let tok = self.github_token.read().await.clone();
                tokio::task::spawn_blocking(move || {
                    LocalGitEngine::pull_fast_forward(&dir, "origin", &branch, tok.as_deref())
                })
                .await
                .map_err(|e| IncodeError::Git(e.to_string()))?
            }
        }
    }

    pub async fn generate_commit_message(&self) -> Result<String> {
        let status = self.git_status().await?;
        if status.is_empty() {
            return Ok("No pending changes".into());
        }
        let first_file = status[0]
            .path
            .rsplit('/')
            .next()
            .unwrap_or(&status[0].path);
        let fallback = if status.len() == 1 {
            format!("Update {first_file}")
        } else {
            format!("Update {first_file} and {} files", status.len() - 1)
        };

        let model = match self.providers.read().await.build_active_model() {
            Ok(m) => m,
            Err(_) => return Ok(fallback),
        };
        let diff_text = self.git_diff_text().await.unwrap_or_default();
        if diff_text.trim().is_empty() {
            return Ok(fallback);
        }

        let bounded_diff: String = SecretRedactor::scrub(&diff_text).chars().take(3000).collect();
        let req = CompletionRequest {
            system_prompt: "Output ONLY a natural 2 to 5 word commit title describing the diff. No prefixes like feat: or fix:, no colons, no quotes, and no trailing punctuation.".into(),
            messages: vec![ChatMessage::user(format!("Diff:\n{bounded_diff}"))],
            tools: Vec::new(),
            max_tokens: Some(32),
            temperature: Some(0.1),
        };
        let (tx, mut rx) = mpsc::channel(32);
        let mut raw = String::new();
        let collect = async {
            while let Some(ev) = rx.recv().await {
                if let ModelStreamEvent::TextDelta { text } = ev {
                    raw.push_str(&text);
                }
            }
        };
        let (res, _) = tokio::join!(model.stream_completion(req, tx), collect);
        if res.is_err() {
            return Ok(fallback);
        }

        let cleaned = sanitize_commit_title(&raw);
        if cleaned.is_empty() {
            Ok(fallback)
        } else {
            Ok(cleaned)
        }
    }

    pub async fn oauth_device_start(&self, client_id: &str) -> Result<DeviceFlowStart> {
        let client = GitHubDeviceFlowClient::new()?;
        let start = client.start_device_flow(client_id, "repo").await?;
        let mut cfg = self.vault.load_config();
        cfg.github_oauth_client_id = Some(client_id.trim().to_string());
        self.vault.save_config(&cfg);
        Ok(start)
    }

    pub async fn oauth_device_poll(
        &self,
        client_id: &str,
        device_code: &str,
    ) -> Result<OAuthPollResult> {
        let client = GitHubDeviceFlowClient::new()?;
        let res = client.poll_access_token(client_id, device_code).await?;
        if let OAuthPollResult::Authorized { access_token, .. } = &res {
            self.set_secret("github_token", access_token).await;
        }
        Ok(res)
    }

    pub fn gguf_installed(&self) -> Result<Vec<InstalledGgufModel>> {
        GgufModelManager::new(self.data_dir.join("models"))?.list_installed()
    }

    pub async fn gguf_download(
        &self,
        url: &str,
        filename: &str,
        expected_sha256: Option<&str>,
    ) -> Result<(InstalledGgufModel, String)> {
        let mgr = GgufModelManager::new(self.data_dir.join("models"))?;
        mgr.download_and_verify(url, filename, expected_sha256).await
    }

    pub fn gguf_delete(&self, filename: &str) -> Result<bool> {
        GgufModelManager::new(self.data_dir.join("models"))?.delete_model(filename)
    }

    pub fn llama_status(&self) -> LlamaServerStatus {
        self.llama_mgr.status()
    }

    pub async fn llama_start(
        &self,
        filename: &str,
        port: u16,
        ctx_size: usize,
    ) -> Result<LlamaServerStatus> {
        let mgr = GgufModelManager::new(self.data_dir.join("models"))?;
        let path = mgr.resolve_model_path(filename)?;
        let st = self.llama_mgr.start(&path, filename, port, ctx_size).await?;

        let mut profile = {
            let reg = self.providers.read().await;
            reg.profiles
                .iter()
                .find(|p| p.id == "local-llamacpp")
                .cloned()
                .unwrap_or(BrainProfile {
                    id: "local-llamacpp".into(),
                    display_name: format!("On-Device llama.cpp ({filename})"),
                    kind: incode_providers::ProviderKind::LocalLlamaCpp,
                    model: filename.to_string(),
                    base_url: st.base_url.clone(),
                    command: None,
                    args: Vec::new(),
                    context_window: ctx_size.max(4096),
                    is_free_or_offline: true,
                })
        };
        profile.model = filename.to_string();
        profile.display_name = format!("On-Device llama.cpp ({filename})");
        profile.base_url = st.base_url.clone();
        profile.context_window = ctx_size.max(4096);
        self.upsert_brain(profile).await;
        let _ = self.select_brain("local-llamacpp").await;
        Ok(st)
    }

    pub async fn llama_stop(&self) -> Result<bool> {
        self.llama_mgr.stop().await
    }

    pub async fn run_agent_prompt(
        &self,
        prompt: &str,
        active_file: Option<String>,
        cursor_line: Option<usize>,
    ) -> Result<String> {
        let session = {
            let guard = self.workspace.read().await;
            let ws = guard
                .as_ref()
                .ok_or_else(|| IncodeError::NotFound("open a workspace before messaging the agent".into()))?;
            ws.session.clone()
        };

        let model = self.providers.read().await.build_active_model()?;
        let (tx, mut rx) = mpsc::channel(128);
        let broadcast_tx = self.event_tx.clone();
        let fwd = tokio::spawn(async move {
            while let Some(ev) = rx.recv().await {
                let _ = broadcast_tx.send(ev);
            }
        });

        let res = session
            .run_user_prompt(
                model.as_ref(),
                prompt,
                active_file.as_deref(),
                cursor_line,
                8,
                tx,
            )
            .await;
        let _ = fwd.await;
        res
    }

    pub async fn cancel_agent(&self) -> Result<bool> {
        let guard = self.workspace.read().await;
        let Some(ws) = guard.as_ref() else {
            return Ok(false);
        };
        ws.session.cancel_turn();
        Ok(true)
    }

    pub async fn chat_history(&self) -> Result<Vec<ChatMessage>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        let hist = ws.session.history.read().await.clone();
        Ok(hist)
    }

    pub async fn clear_chat_history(&self) -> Result<()> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.session.clear_history().await
    }

    pub async fn apply_pending_patch(&self, proposal_id: &str) -> Result<DiffReport> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.session.apply_pending_patch(proposal_id).await
    }

    pub async fn reject_pending_patch(&self, proposal_id: &str) -> Result<bool> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.session.reject_pending_patch(proposal_id).await
    }

    pub async fn pending_patches(&self) -> Result<Vec<PendingPatch>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        Ok(ws.session.list_pending_patches().await)
    }

    pub async fn rollback_snapshot(&self) -> Result<Option<String>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        ws.session.rollback_last_snapshot().await
    }

    pub async fn set_approval_policy(&self, policy: ApprovalPolicy) -> Result<()> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        *ws.session.approval_policy.write().await = policy;
        Ok(())
    }

    pub async fn gguf_catalog(&self) -> Vec<GgufModelSpec> {
        self.providers.read().await.gguf_catalog()
    }

    pub fn toolchains(&self) -> Vec<ToolchainPack> {
        available_toolchains()
    }

    pub fn runtime_capabilities(&self) -> RuntimeCapabilities {
        detect_runtime_capabilities()
    }

    pub fn toolchain_installed(&self) -> Result<Vec<InstalledToolchain>> {
        PRootBootstrapManager::new(self.data_dir.join("android"))?.list_installed()
    }

    pub async fn toolchain_install(
        &self,
        pack_id: &str,
        download_url: &str,
        expected_sha256: Option<&str>,
    ) -> Result<InstalledToolchain> {
        PRootBootstrapManager::new(self.data_dir.join("android"))?
            .install_pack(pack_id, download_url, expected_sha256)
            .await
    }

    pub fn toolchain_remove(&self, pack_id: &str) -> Result<bool> {
        PRootBootstrapManager::new(self.data_dir.join("android"))?.remove_pack(pack_id)
    }

    pub fn list_ssh_targets(&self) -> (Option<String>, Vec<RemoteSshTarget>) {
        let cfg = self.vault.load_config();
        (cfg.active_ssh_target_id, cfg.ssh_targets)
    }

    pub fn upsert_ssh_target(&self, target: RemoteSshTarget) -> Result<()> {
        // Validate host/user/port before persisting
        let _ = RemoteSshExecutor::new(target.clone(), None)?;
        let mut cfg = self.vault.load_config();
        cfg.ssh_targets.retain(|t| t.id != target.id);
        cfg.ssh_targets.push(target);
        self.vault.save_config(&cfg);
        Ok(())
    }

    pub async fn select_execution_target(&self, ssh_target_id: Option<&str>) -> Result<String> {
        let mut cfg = self.vault.load_config();
        let new_runner: Option<Arc<dyn TerminalRunner>> = match ssh_target_id {
            Some(id) if !id.trim().is_empty() => {
                let target = cfg
                    .ssh_targets
                    .iter()
                    .find(|t| t.id == id)
                    .cloned()
                    .ok_or_else(|| IncodeError::NotFound(format!("SSH target `{id}`")))?;
                cfg.active_ssh_target_id = Some(id.to_string());
                self.vault.save_config(&cfg);
                Some(Arc::new(RemoteSshExecutor::new(target, None)?))
            }
            _ => {
                cfg.active_ssh_target_id = None;
                self.vault.save_config(&cfg);
                let guard = self.workspace.read().await;
                guard
                    .as_ref()
                    .and_then(|w| w.local_path.as_ref())
                    .map(|p| Arc::new(LocalShellExecutor::native(p)) as Arc<dyn TerminalRunner>)
            }
        };

        if let Some(ws) = self.workspace.read().await.as_ref() {
            ws.session.set_terminal_runner(new_runner).await;
        }
        Ok(ssh_target_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("local")
            .to_string())
    }

    pub fn sample_proot_spec(&self, workspace_path: &str) -> PRootConfig {
        PRootConfig {
            proot_bin: self.data_dir.join("android/bin/proot"),
            rootfs_dir: self.data_dir.join("android/rootfs"),
            tmp_dir: self.data_dir.join("tmp"),
            workspace_dir: PathBuf::from(workspace_path),
        }
    }

    async fn current_vfs(&self) -> Result<Arc<dyn VfsProvider>> {
        let guard = self.workspace.read().await;
        let ws = guard
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound("no open workspace".into()))?;
        Ok(ws.vfs.clone())
    }
}

fn workspace_key_from(
    mode: RepoMode,
    repo_ref: Option<&GitHubRepoRef>,
    local_path: Option<&PathBuf>,
    fallback_name: &str,
) -> String {
    if let Some(p) = local_path {
        format!("local:{}", p.display())
    } else if let Some(rr) = repo_ref {
        format!("github:{}/{}@{}", rr.owner, rr.repo, rr.branch)
    } else {
        format!("{mode:?}:{fallback_name}")
    }
}

fn sanitize_commit_title(raw: &str) -> String {
    let first_line = raw.lines().next().unwrap_or("").trim();
    let stripped = first_line
        .trim_matches(|c: char| c == '"' || c == '\'' || c == '`' || c == '.')
        .split(':')
        .next_back()
        .unwrap_or("")
        .trim();
    stripped
        .split_whitespace()
        .take(5)
        .collect::<Vec<_>>()
        .join(" ")
}
