use crate::error::{IncodeError, Result};
use async_trait::async_trait;
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

/// Operating mode of a workspace VFS.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VfsMode {
    RamDirect,
    LocalDisk,
}

/// Kind of pending dirty modification relative to the loaded baseline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DirtyKind {
    Added,
    Modified,
    Deleted,
}

/// Represents a file or directory entry inside the workspace VFS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub sha: Option<String>,
    pub dirty: bool,
    pub loaded: bool,
}

/// Represents an uncommitted edit in the active VFS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirtyChange {
    pub path: String,
    pub kind: DirtyKind,
    pub original: Option<String>,
    pub current: Option<String>,
}

/// A line match returned by workspace text search.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextMatch {
    pub path: String,
    pub line: usize,
    pub preview: String,
}

/// Optional lazy blob loader used by Direct GitHub Mode to fetch file contents on demand.
#[async_trait]
pub trait BlobLoader: Send + Sync {
    async fn fetch_blob(&self, path: &str, sha: &str) -> Result<String>;
}

/// Abstract virtual filesystem shared by the editor, AST indexer, Git sync, and AI agent tools.
#[async_trait]
pub trait VfsProvider: Send + Sync {
    fn mode(&self) -> VfsMode;
    async fn list_files(&self) -> Result<Vec<FileEntry>>;
    async fn read_file(&self, path: &str) -> Result<String>;
    async fn write_file(&self, path: &str, content: &str) -> Result<()>;
    async fn delete_file(&self, path: &str) -> Result<()>;
    async fn exists(&self, path: &str) -> Result<bool>;
    async fn dirty_changes(&self) -> Result<Vec<DirtyChange>>;
    async fn revert_file(&self, path: &str) -> Result<()>;
    async fn search_text(&self, query: &str, limit: usize) -> Result<Vec<TextMatch>>;
}

/// Normalizes and validates a relative workspace path, blocking traversal outside root.
pub fn normalize_rel_path(raw: &str) -> Result<String> {
    let trimmed = raw.trim().replace('\\', "/");
    let stripped = trimmed.trim_start_matches("./");
    if stripped.is_empty() || stripped == "." {
        return Err(IncodeError::InvalidPath("empty path".into()));
    }
    if stripped.starts_with('/') || stripped.contains('\0') {
        return Err(IncodeError::InvalidPath(raw.to_string()));
    }
    // Block Windows drive prefixes like C:foo
    if stripped.as_bytes().get(1) == Some(&b':') {
        return Err(IncodeError::InvalidPath(raw.to_string()));
    }

    let mut parts = Vec::new();
    for comp in Path::new(stripped).components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg
                    .to_str()
                    .ok_or_else(|| IncodeError::InvalidPath(raw.to_string()))?;
                if s.is_empty() {
                    continue;
                }
                parts.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(IncodeError::InvalidPath(format!(
                    "path traversal is not allowed: {raw}"
                )));
            }
        }
    }

    if parts.is_empty() {
        return Err(IncodeError::InvalidPath(raw.to_string()));
    }
    Ok(parts.join("/"))
}

/// Computes lowercase hex SHA-256 of UTF-8 file text.
pub fn sha256_hex(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    hex::encode(hasher.finalize())
}

#[derive(Debug, Clone)]
struct RamNode {
    sha: Option<String>,
    size: u64,
    content: Option<String>,
}

#[derive(Default)]
struct RamVfsState {
    base: BTreeMap<String, RamNode>,
    overlay: BTreeMap<String, Option<String>>,
}

/// RAM-backed VFS with lazy blob loading and dirty overlay tracking (used by Direct GitHub Mode).
pub struct RamVfs {
    state: Arc<RwLock<RamVfsState>>,
    loader: Option<Arc<dyn BlobLoader>>,
}

impl RamVfs {
    pub fn new(loader: Option<Arc<dyn BlobLoader>>) -> Self {
        Self {
            state: Arc::new(RwLock::new(RamVfsState::default())),
            loader,
        }
    }

    /// Seeds the in-memory VFS from a known manifest (path, optional blob sha, size, optional content).
    pub async fn seed_entries<I>(&self, entries: I)
    where
        I: IntoIterator<Item = (String, Option<String>, u64, Option<String>)>,
    {
        let mut guard = self.state.write().await;
        guard.base.clear();
        guard.overlay.clear();
        for (raw_path, sha, size, content) in entries {
            if let Ok(path) = normalize_rel_path(&raw_path) {
                let effective_size = content.as_ref().map(|c| c.len() as u64).unwrap_or(size);
                guard.base.insert(
                    path,
                    RamNode {
                        sha,
                        size: effective_size,
                        content,
                    },
                );
            }
        }
    }

    /// Marks current dirty overlay changes as committed cleanly against updated base SHAs.
    pub async fn commit_overlay(&self, updated_shas: HashMap<String, String>) {
        let mut guard = self.state.write().await;
        let overlay = std::mem::take(&mut guard.overlay);
        for (path, maybe_content) in overlay {
            match maybe_content {
                Some(content) => {
                    let sha = updated_shas
                        .get(&path)
                        .cloned()
                        .unwrap_or_else(|| sha256_hex(&content));
                    let size = content.len() as u64;
                    guard.base.insert(
                        path,
                        RamNode {
                            sha: Some(sha),
                            size,
                            content: Some(content),
                        },
                    );
                }
                None => {
                    guard.base.remove(&path);
                }
            }
        }
    }

    /// Exports only files whose contents are currently cached or modified in RAM.
    pub async fn loaded_files_snapshot(&self) -> Vec<(String, String)> {
        let guard = self.state.read().await;
        let mut result = Vec::new();
        for (path, node) in &guard.base {
            if let Some(overlay) = guard.overlay.get(path) {
                if let Some(text) = overlay {
                    result.push((path.clone(), text.clone()));
                }
            } else if let Some(text) = &node.content {
                result.push((path.clone(), text.clone()));
            }
        }
        for (path, overlay) in &guard.overlay {
            if !guard.base.contains_key(path)
                && let Some(text) = overlay
            {
                result.push((path.clone(), text.clone()));
            }
        }
        result
    }
}

#[async_trait]
impl VfsProvider for RamVfs {
    fn mode(&self) -> VfsMode {
        VfsMode::RamDirect
    }

    async fn list_files(&self) -> Result<Vec<FileEntry>> {
        let guard = self.state.read().await;
        let mut out = Vec::new();

        for (path, node) in &guard.base {
            match guard.overlay.get(path) {
                Some(None) => continue,
                Some(Some(modified)) => out.push(FileEntry {
                    path: path.clone(),
                    is_dir: false,
                    size: modified.len() as u64,
                    sha: node.sha.clone(),
                    dirty: true,
                    loaded: true,
                }),
                None => out.push(FileEntry {
                    path: path.clone(),
                    is_dir: false,
                    size: node.size,
                    sha: node.sha.clone(),
                    dirty: false,
                    loaded: node.content.is_some(),
                }),
            }
        }

        for (path, overlay) in &guard.overlay {
            if !guard.base.contains_key(path)
                && let Some(added) = overlay
            {
                out.push(FileEntry {
                    path: path.clone(),
                    is_dir: false,
                    size: added.len() as u64,
                    sha: None,
                    dirty: true,
                    loaded: true,
                });
            }
        }

        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    }

    async fn read_file(&self, raw_path: &str) -> Result<String> {
        let path = normalize_rel_path(raw_path)?;
        let maybe_fetch = {
            let guard = self.state.read().await;
            if let Some(overlay) = guard.overlay.get(&path) {
                return overlay
                    .clone()
                    .ok_or_else(|| IncodeError::NotFound(path.clone()));
            }
            let node = guard
                .base
                .get(&path)
                .ok_or_else(|| IncodeError::NotFound(path.clone()))?;
            if let Some(cached) = &node.content {
                return Ok(cached.clone());
            }
            node.sha.clone()
        };

        let loader = self
            .loader
            .as_ref()
            .ok_or_else(|| IncodeError::NotFound(format!("{path} (blob not loaded)")))?;
        let sha = maybe_fetch.ok_or_else(|| IncodeError::NotFound(path.clone()))?;
        let fetched = loader.fetch_blob(&path, &sha).await?;

        let mut guard = self.state.write().await;
        if let Some(node) = guard.base.get_mut(&path) {
            node.size = fetched.len() as u64;
            node.content = Some(fetched.clone());
        }
        Ok(fetched)
    }

    async fn write_file(&self, raw_path: &str, content: &str) -> Result<()> {
        let path = normalize_rel_path(raw_path)?;
        let mut guard = self.state.write().await;
        if let Some(base) = guard.base.get(&path)
            && base.content.as_deref() == Some(content)
        {
            guard.overlay.remove(&path);
            return Ok(());
        }
        guard.overlay.insert(path, Some(content.to_string()));
        Ok(())
    }

    async fn delete_file(&self, raw_path: &str) -> Result<()> {
        let path = normalize_rel_path(raw_path)?;
        let mut guard = self.state.write().await;
        let exists_in_base = guard.base.contains_key(&path);
        let exists_in_overlay = matches!(guard.overlay.get(&path), Some(Some(_)));
        if !exists_in_base && !exists_in_overlay {
            return Err(IncodeError::NotFound(path));
        }
        if exists_in_base {
            guard.overlay.insert(path, None);
        } else {
            guard.overlay.remove(&path);
        }
        Ok(())
    }

    async fn exists(&self, raw_path: &str) -> Result<bool> {
        let path = normalize_rel_path(raw_path)?;
        let guard = self.state.read().await;
        Ok(match guard.overlay.get(&path) {
            Some(Some(_)) => true,
            Some(None) => false,
            None => guard.base.contains_key(&path),
        })
    }

    async fn dirty_changes(&self) -> Result<Vec<DirtyChange>> {
        let guard = self.state.read().await;
        let mut out = Vec::new();
        for (path, overlay) in &guard.overlay {
            let base_content = guard.base.get(path).and_then(|n| n.content.clone());
            let base_exists = guard.base.contains_key(path);
            match (base_exists, overlay) {
                (false, Some(cur)) => out.push(DirtyChange {
                    path: path.clone(),
                    kind: DirtyKind::Added,
                    original: None,
                    current: Some(cur.clone()),
                }),
                (true, Some(cur)) => out.push(DirtyChange {
                    path: path.clone(),
                    kind: DirtyKind::Modified,
                    original: base_content,
                    current: Some(cur.clone()),
                }),
                (true, None) => out.push(DirtyChange {
                    path: path.clone(),
                    kind: DirtyKind::Deleted,
                    original: base_content,
                    current: None,
                }),
                (false, None) => {}
            }
        }
        Ok(out)
    }

    async fn revert_file(&self, raw_path: &str) -> Result<()> {
        let path = normalize_rel_path(raw_path)?;
        let mut guard = self.state.write().await;
        guard.overlay.remove(&path);
        Ok(())
    }

    async fn search_text(&self, query: &str, limit: usize) -> Result<Vec<TextMatch>> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let snapshot = self.loaded_files_snapshot().await;
        let mut matches = Vec::new();
        'outer: for (path, text) in snapshot {
            for (idx, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&needle) {
                    matches.push(TextMatch {
                        path: path.clone(),
                        line: idx + 1,
                        preview: line.trim().chars().take(160).collect(),
                    });
                    if matches.len() >= limit {
                        break 'outer;
                    }
                }
            }
        }
        Ok(matches)
    }
}

/// Disk-backed sandboxed VFS for Local Storage Mode.
pub struct LocalVfs {
    root: PathBuf,
    baselines: Arc<RwLock<HashMap<String, Option<String>>>>,
}

impl LocalVfs {
    pub fn new(root: impl AsRef<Path>) -> Result<Self> {
        let canonical = std::fs::canonicalize(root.as_ref())?;
        Ok(Self {
            root: canonical,
            baselines: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn resolve_existing_or_new(&self, raw_path: &str) -> Result<(String, PathBuf)> {
        let rel = normalize_rel_path(raw_path)?;
        let target = self.root.join(Path::new(&rel));
        if target.exists() {
            let canon = std::fs::canonicalize(&target)?;
            if !canon.starts_with(&self.root) {
                return Err(IncodeError::InvalidPath(format!(
                    "resolved path escapes workspace root: {raw_path}"
                )));
            }
        }
        Ok((rel, target))
    }

    /// Clears recorded baseline tracking (e.g., after a git commit).
    pub async fn clear_baselines(&self) {
        self.baselines.write().await.clear();
    }
}

#[async_trait]
impl VfsProvider for LocalVfs {
    fn mode(&self) -> VfsMode {
        VfsMode::LocalDisk
    }

    async fn list_files(&self) -> Result<Vec<FileEntry>> {
        let root = self.root.clone();
        let baselines = self.baselines.read().await.clone();
        tokio::task::spawn_blocking(move || {
            let mut entries = Vec::new();
            let walker = WalkBuilder::new(&root)
                .hidden(false)
                .filter_entry(|entry| {
                    let name = entry.file_name().to_string_lossy();
                    name != ".git" && name != "target" && name != "node_modules" && name != ".agent-context"
                })
                .build();

            for result in walker {
                let entry = match result {
                    Ok(e) => e,
                    Err(_) => continue,
                };
                if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                    continue;
                }
                let Ok(rel) = entry.path().strip_prefix(&root) else {
                    continue;
                };
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let dirty = baselines.contains_key(&rel_str);
                entries.push(FileEntry {
                    path: rel_str,
                    is_dir: false,
                    size,
                    sha: None,
                    dirty,
                    loaded: true,
                });
            }
            entries.sort_by(|a, b| a.path.cmp(&b.path));
            Ok(entries)
        })
        .await
        .map_err(|e| IncodeError::Runtime(e.to_string()))?
    }

    async fn read_file(&self, raw_path: &str) -> Result<String> {
        let (_, abs) = self.resolve_existing_or_new(raw_path)?;
        tokio::fs::read_to_string(&abs).await.map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                IncodeError::NotFound(raw_path.to_string())
            } else {
                IncodeError::Io(e)
            }
        })
    }

    async fn write_file(&self, raw_path: &str, content: &str) -> Result<()> {
        let (rel, abs) = self.resolve_existing_or_new(raw_path)?;
        {
            let mut baselines = self.baselines.write().await;
            if !baselines.contains_key(&rel) {
                let prior = tokio::fs::read_to_string(&abs).await.ok();
                baselines.insert(rel, prior);
            }
        }
        if let Some(parent) = abs.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&abs, content).await?;
        Ok(())
    }

    async fn delete_file(&self, raw_path: &str) -> Result<()> {
        let (rel, abs) = self.resolve_existing_or_new(raw_path)?;
        if !abs.exists() {
            return Err(IncodeError::NotFound(rel));
        }
        {
            let mut baselines = self.baselines.write().await;
            if !baselines.contains_key(&rel) {
                let prior = tokio::fs::read_to_string(&abs).await.ok();
                baselines.insert(rel, prior);
            }
        }
        tokio::fs::remove_file(&abs).await?;
        Ok(())
    }

    async fn exists(&self, raw_path: &str) -> Result<bool> {
        let (_, abs) = self.resolve_existing_or_new(raw_path)?;
        Ok(abs.exists())
    }

    async fn dirty_changes(&self) -> Result<Vec<DirtyChange>> {
        let baselines = self.baselines.read().await.clone();
        let mut out = Vec::new();
        for (rel, original) in baselines {
            let abs = self.root.join(Path::new(&rel));
            let current = tokio::fs::read_to_string(&abs).await.ok();
            match (original, current) {
                (None, Some(cur)) => out.push(DirtyChange {
                    path: rel,
                    kind: DirtyKind::Added,
                    original: None,
                    current: Some(cur),
                }),
                (Some(orig), Some(cur)) if orig != cur => out.push(DirtyChange {
                    path: rel,
                    kind: DirtyKind::Modified,
                    original: Some(orig),
                    current: Some(cur),
                }),
                (Some(orig), None) => out.push(DirtyChange {
                    path: rel,
                    kind: DirtyKind::Deleted,
                    original: Some(orig),
                    current: None,
                }),
                _ => {}
            }
        }
        Ok(out)
    }

    async fn revert_file(&self, raw_path: &str) -> Result<()> {
        let (rel, abs) = self.resolve_existing_or_new(raw_path)?;
        let baseline = self.baselines.write().await.remove(&rel);
        if let Some(maybe_orig) = baseline {
            match maybe_orig {
                Some(orig) => {
                    if let Some(parent) = abs.parent() {
                        tokio::fs::create_dir_all(parent).await?;
                    }
                    tokio::fs::write(&abs, orig).await?;
                }
                None => {
                    if abs.exists() {
                        tokio::fs::remove_file(&abs).await?;
                    }
                }
            }
        }
        Ok(())
    }

    async fn search_text(&self, query: &str, limit: usize) -> Result<Vec<TextMatch>> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let entries = self.list_files().await?;
        let mut matches = Vec::new();
        'outer: for entry in entries {
            if entry.size > 512 * 1024 {
                continue;
            }
            let Ok(text) = self.read_file(&entry.path).await else {
                continue;
            };
            for (idx, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&needle) {
                    matches.push(TextMatch {
                        path: entry.path.clone(),
                        line: idx + 1,
                        preview: line.trim().chars().take(160).collect(),
                    });
                    if matches.len() >= limit {
                        break 'outer;
                    }
                }
            }
        }
        Ok(matches)
    }
}
