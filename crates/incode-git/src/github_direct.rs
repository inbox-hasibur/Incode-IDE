use crate::types::{GitCommitSummary, GitHubRepoMeta};
use async_trait::async_trait;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use incode_core::{BlobLoader, DirtyKind, IncodeError, RamVfs, Result, VfsProvider};
use reqwest::{Client, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

/// GitHub REST + Git Data API client powering zero-storage Direct GitHub Mode.
#[derive(Clone)]
pub struct DirectGitHubClient {
    http: Client,
    api_base: String,
    token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RepoApiResponse {
    full_name: String,
    default_branch: String,
    private: bool,
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TreeApiResponse {
    sha: String,
    tree: Vec<TreeNode>,
    #[serde(default)]
    truncated: bool,
}

#[derive(Debug, Deserialize)]
struct TreeNode {
    path: String,
    #[serde(rename = "type")]
    node_type: String,
    sha: String,
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Deserialize)]
struct BlobApiResponse {
    content: String,
    encoding: String,
}

#[derive(Debug, Deserialize)]
struct RefApiResponse {
    object: RefObject,
}

#[derive(Debug, Deserialize)]
struct RefObject {
    sha: String,
}

#[derive(Debug, Deserialize)]
struct CommitApiResponse {
    tree: RefObject,
}

#[derive(Debug, Deserialize)]
struct CreatedShaResponse {
    sha: String,
}

#[derive(Debug, Serialize)]
struct NewTreeEntry {
    path: String,
    mode: &'static str,
    #[serde(rename = "type")]
    entry_type: &'static str,
    sha: Option<String>,
}

/// Result returned after committing dirty RAM buffers to a remote GitHub branch.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteCommitResult {
    pub commit_sha: String,
    pub branch: String,
    pub files_committed: usize,
}

impl DirectGitHubClient {
    pub fn new(token: Option<String>) -> Result<Self> {
        Self::with_base_url("https://api.github.com", token)
    }

    pub fn with_base_url(api_base: impl Into<String>, token: Option<String>) -> Result<Self> {
        let mut headers = header::HeaderMap::new();
        headers.insert(
            header::USER_AGENT,
            header::HeaderValue::from_static("Incode-IDE/0.1"),
        );
        headers.insert(
            header::ACCEPT,
            header::HeaderValue::from_static("application/vnd.github+json"),
        );
        let http = Client::builder()
            .default_headers(headers)
            .build()
            .map_err(|e| IncodeError::Git(format!("failed to build HTTP client: {e}")))?;

        Ok(Self {
            http,
            api_base: api_base.into().trim_end_matches('/').to_string(),
            token: token.filter(|t| !t.trim().is_empty()),
        })
    }

    fn apply_auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.token {
            Some(tok) => req.bearer_auth(tok),
            None => req,
        }
    }

    async fn send_json<T: for<'de> Deserialize<'de>>(
        &self,
        req: reqwest::RequestBuilder,
    ) -> Result<T> {
        self.send_json_with_conflict(req, None).await
    }

    async fn send_json_with_conflict<T: for<'de> Deserialize<'de>>(
        &self,
        req: reqwest::RequestBuilder,
        conflict_branch: Option<&str>,
    ) -> Result<T> {
        let resp = self
            .apply_auth(req)
            .send()
            .await
            .map_err(|e| IncodeError::Git(format!("GitHub HTTP error: {e}")))?;

        let status = resp.status();
        let headers = resp.headers().clone();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            let rate_remaining_zero = headers
                .get("x-ratelimit-remaining")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim() == "0")
                .unwrap_or(false);
            if (status == StatusCode::FORBIDDEN || status == StatusCode::TOO_MANY_REQUESTS)
                && (rate_remaining_zero || status == StatusCode::TOO_MANY_REQUESTS)
            {
                let reset_epoch = headers
                    .get("x-ratelimit-reset")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse::<u64>().ok());
                let reset_note = format_rate_limit_reset(reset_epoch);
                return Err(IncodeError::Git(format!(
                    "GitHub API rate limit exhausted ({status}){reset_note}. Add a GitHub token or switch to Local Clone mode."
                )));
            }
            if let Some(branch) = conflict_branch
                && (status == StatusCode::CONFLICT || status == StatusCode::UNPROCESSABLE_ENTITY)
            {
                return Err(IncodeError::Git(format!(
                    "Remote branch `{branch}` moved — refresh/re-sync before committing ({status}: {body})"
                )));
            }
            return Err(IncodeError::Git(format!(
                "GitHub API returned {status}: {body}"
            )));
        }
        resp.json::<T>()
            .await
            .map_err(|e| IncodeError::Git(format!("invalid GitHub JSON response: {e}")))
    }

    pub async fn get_repo_meta(&self, owner: &str, repo: &str) -> Result<GitHubRepoMeta> {
        let url = format!("{}/repos/{owner}/{repo}", self.api_base);
        let raw: RepoApiResponse = self.send_json(self.http.get(url)).await?;
        Ok(GitHubRepoMeta {
            full_name: raw.full_name,
            default_branch: raw.default_branch,
            private: raw.private,
            description: raw.description,
        })
    }

    pub async fn list_branches(&self, owner: &str, repo: &str) -> Result<Vec<String>> {
        #[derive(Deserialize)]
        struct BranchItem {
            name: String,
        }
        let url = format!("{}/repos/{owner}/{repo}/branches?per_page=100", self.api_base);
        let items: Vec<BranchItem> = self.send_json(self.http.get(url)).await?;
        Ok(items.into_iter().map(|b| b.name).collect())
    }

    pub async fn list_commits(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
        limit: usize,
    ) -> Result<Vec<GitCommitSummary>> {
        #[derive(Deserialize)]
        struct CommitAuthor {
            #[serde(default)]
            name: String,
        }
        #[derive(Deserialize)]
        struct CommitInner {
            message: String,
            author: Option<CommitAuthor>,
        }
        #[derive(Deserialize)]
        struct CommitListItem {
            sha: String,
            commit: CommitInner,
        }

        let per_page = limit.clamp(1, 50);
        let url = format!(
            "{}/repos/{owner}/{repo}/commits?sha={branch}&per_page={per_page}",
            self.api_base
        );
        let items: Vec<CommitListItem> = self.send_json(self.http.get(url)).await?;
        Ok(items
            .into_iter()
            .map(|c| {
                let short_sha: String = c.sha.chars().take(7).collect();
                let first_line = c.commit.message.lines().next().unwrap_or("").trim().to_string();
                let author = c
                    .commit
                    .author
                    .map(|a| a.name)
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| "GitHub".into());
                GitCommitSummary {
                    sha: c.sha,
                    short_sha,
                    message: first_line,
                    author,
                    timestamp: 0,
                }
            })
            .collect())
    }

    /// Loads the recursive Git tree manifest into a RAM-backed `RamVfs` with zero disk clone.
    pub async fn load_into_ram_vfs(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
    ) -> Result<(Arc<RamVfs>, String, bool)> {
        let url = format!(
            "{}/repos/{owner}/{repo}/git/trees/{branch}?recursive=1",
            self.api_base
        );
        let tree_resp: TreeApiResponse = self.send_json(self.http.get(url)).await?;
        if tree_resp.truncated {
            tracing::warn!(
                repo = %format!("{owner}/{repo}@{branch}"),
                entries = tree_resp.tree.len(),
                "GitHub git tree response was truncated; use Local Clone mode for huge repositories"
            );
        }

        let loader = Arc::new(GitHubBlobLoader {
            client: self.clone(),
            owner: owner.to_string(),
            repo: repo.to_string(),
        });
        let vfs = Arc::new(RamVfs::new(Some(loader)));

        let entries = tree_resp
            .tree
            .into_iter()
            .filter(|node| node.node_type == "blob")
            .map(|node| (node.path, Some(node.sha), node.size, None));
        vfs.seed_entries(entries).await;

        Ok((vfs, tree_resp.sha, tree_resp.truncated))
    }

    pub async fn fetch_blob_text(&self, owner: &str, repo: &str, sha: &str) -> Result<String> {
        let url = format!("{}/repos/{owner}/{repo}/git/blobs/{sha}", self.api_base);
        let blob: BlobApiResponse = self.send_json(self.http.get(url)).await?;
        if blob.encoding != "base64" {
            return Err(IncodeError::Git(format!(
                "unsupported GitHub blob encoding `{}`",
                blob.encoding
            )));
        }
        let compact: String = blob.content.lines().map(str::trim).collect();
        let bytes = STANDARD
            .decode(compact.as_bytes())
            .map_err(|e| IncodeError::Git(format!("base64 decode failed: {e}")))?;
        String::from_utf8(bytes)
            .map_err(|_| IncodeError::Git("binary file cannot be decoded as UTF-8 text".into()))
    }

    /// Commits dirty RAM VFS changes directly to a GitHub branch via the Git Data API.
    pub async fn commit_ram_changes(
        &self,
        owner: &str,
        repo: &str,
        base_branch: &str,
        target_branch: &str,
        commit_message: &str,
        ram_vfs: &RamVfs,
    ) -> Result<RemoteCommitResult> {
        if self.token.is_none() {
            return Err(IncodeError::Git(
                "GitHub token is required to commit in Direct GitHub Mode".into(),
            ));
        }

        let changes = ram_vfs.dirty_changes().await?;
        if changes.is_empty() {
            return Err(IncodeError::Git("no dirty changes to commit".into()));
        }

        let ref_url = format!(
            "{}/repos/{owner}/{repo}/git/ref/heads/{base_branch}",
            self.api_base
        );
        let head_ref: RefApiResponse = self.send_json(self.http.get(ref_url)).await?;
        let parent_commit_sha = head_ref.object.sha;

        let commit_url = format!(
            "{}/repos/{owner}/{repo}/git/commits/{parent_commit_sha}",
            self.api_base
        );
        let parent_commit: CommitApiResponse = self.send_json(self.http.get(commit_url)).await?;

        let mut tree_entries = Vec::with_capacity(changes.len());
        let mut committed_shas = HashMap::new();
        let files_committed = changes.len();

        for change in changes {
            match change.kind {
                DirtyKind::Added | DirtyKind::Modified => {
                    let content = change.current.unwrap_or_default();
                    let blob_url = format!("{}/repos/{owner}/{repo}/git/blobs", self.api_base);
                    let created: CreatedShaResponse = self
                        .send_json(self.http.post(blob_url).json(&json!({
                            "content": content,
                            "encoding": "utf-8"
                        })))
                        .await?;
                    committed_shas.insert(change.path.clone(), created.sha.clone());
                    tree_entries.push(NewTreeEntry {
                        path: change.path,
                        mode: "100644",
                        entry_type: "blob",
                        sha: Some(created.sha),
                    });
                }
                DirtyKind::Deleted => {
                    tree_entries.push(NewTreeEntry {
                        path: change.path,
                        mode: "100644",
                        entry_type: "blob",
                        sha: None,
                    });
                }
            }
        }

        let trees_url = format!("{}/repos/{owner}/{repo}/git/trees", self.api_base);
        let new_tree: CreatedShaResponse = self
            .send_json(self.http.post(trees_url).json(&json!({
                "base_tree": parent_commit.tree.sha,
                "tree": tree_entries
            })))
            .await?;

        let create_commit_url = format!("{}/repos/{owner}/{repo}/git/commits", self.api_base);
        let new_commit: CreatedShaResponse = self
            .send_json(self.http.post(create_commit_url).json(&json!({
                "message": commit_message,
                "tree": new_tree.sha,
                "parents": [parent_commit_sha]
            })))
            .await?;

        if target_branch == base_branch {
            let update_ref_url = format!(
                "{}/repos/{owner}/{repo}/git/refs/heads/{target_branch}",
                self.api_base
            );
            let _: Value = self
                .send_json_with_conflict(
                    self.http.patch(update_ref_url).json(&json!({
                        "sha": new_commit.sha,
                        "force": false
                    })),
                    Some(target_branch),
                )
                .await?;
        } else {
            let create_ref_url = format!("{}/repos/{owner}/{repo}/git/refs", self.api_base);
            let _: Value = self
                .send_json_with_conflict(
                    self.http.post(create_ref_url).json(&json!({
                        "ref": format!("refs/heads/{target_branch}"),
                        "sha": new_commit.sha
                    })),
                    Some(target_branch),
                )
                .await?;
        }

        ram_vfs.commit_overlay(committed_shas).await;

        Ok(RemoteCommitResult {
            commit_sha: new_commit.sha,
            branch: target_branch.to_string(),
            files_committed,
        })
    }
}

struct GitHubBlobLoader {
    client: DirectGitHubClient,
    owner: String,
    repo: String,
}

#[async_trait]
impl BlobLoader for GitHubBlobLoader {
    async fn fetch_blob(&self, _path: &str, sha: &str) -> Result<String> {
        self.client
            .fetch_blob_text(&self.owner, &self.repo, sha)
            .await
    }
}

fn format_rate_limit_reset(reset_epoch: Option<u64>) -> String {
    let Some(epoch) = reset_epoch else {
        return String::new();
    };
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if epoch > now_secs {
        format!("; resets in {}s (epoch {epoch})", epoch - now_secs)
    } else {
        format!("; reset epoch {epoch}")
    }
}
