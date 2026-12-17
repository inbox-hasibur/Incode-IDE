use crate::types::{GitBranchInfo, GitCommitSummary, GitStatusEntry};
use git2::{
    BranchType, Cred, DiffFormat, DiffOptions, FetchOptions, IndexAddOption, PushOptions,
    RemoteCallbacks, Repository, Signature, StatusOptions, build::RepoBuilder,
};
use incode_core::{IncodeError, RamVfs, Result, VfsProvider};
use std::path::Path;

/// Native C `libgit2` operations for Local Storage Mode (clone, status, diff, branch, commit, push).
pub struct LocalGitEngine;

impl LocalGitEngine {
    pub fn init_repo(path: impl AsRef<Path>) -> Result<()> {
        let repo = Repository::init(path.as_ref()).map_err(map_git_err)?;
        if let Ok(mut cfg) = repo.config() {
            let _ = cfg.set_str("init.defaultBranch", "main");
        }
        Self::ensure_agent_context_excluded(path.as_ref())?;
        Ok(())
    }

    pub fn clone_repo(
        url: &str,
        dest_dir: impl AsRef<Path>,
        branch: Option<&str>,
        shallow_depth: Option<i32>,
        token: Option<&str>,
    ) -> Result<()> {
        let mut fetch_opts = FetchOptions::new();
        fetch_opts.remote_callbacks(build_remote_callbacks(token));
        if let Some(depth) = shallow_depth
            && depth > 0
        {
            fetch_opts.depth(depth);
        }

        let mut builder = RepoBuilder::new();
        builder.fetch_options(fetch_opts);
        if let Some(b) = branch
            && !b.trim().is_empty()
        {
            builder.branch(b);
        }

        builder.clone(url, dest_dir.as_ref()).map_err(map_git_err)?;
        Self::ensure_agent_context_excluded(dest_dir.as_ref())?;
        Ok(())
    }

    /// Writes `.agent-context/` and `symbol_index.db` into `.git/info/exclude` idempotently.
    pub fn ensure_agent_context_excluded(repo_dir: impl AsRef<Path>) -> Result<()> {
        let exclude_path = repo_dir.as_ref().join(".git").join("info").join("exclude");
        if let Some(parent) = exclude_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let existing = std::fs::read_to_string(&exclude_path).unwrap_or_default();
        let mut updated = existing.clone();
        for pattern in [".agent-context/", "symbol_index.db", "symbol_index.db-*"] {
            if !existing.lines().any(|l| l.trim() == pattern) {
                if !updated.is_empty() && !updated.ends_with('\n') {
                    updated.push('\n');
                }
                updated.push_str(pattern);
                updated.push('\n');
            }
        }
        if updated != existing {
            std::fs::write(exclude_path, updated)?;
        }
        Ok(())
    }

    pub fn status(repo_dir: impl AsRef<Path>) -> Result<Vec<GitStatusEntry>> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let mut opts = StatusOptions::new();
        opts.include_untracked(true).recurse_untracked_dirs(true);
        let statuses = repo.statuses(Some(&mut opts)).map_err(map_git_err)?;

        let mut out = Vec::new();
        for entry in statuses.iter() {
            let Some(path) = entry.path() else {
                continue;
            };
            let st = entry.status();
            let label = if st.is_wt_new() || st.is_index_new() {
                "added"
            } else if st.is_wt_deleted() || st.is_index_deleted() {
                "deleted"
            } else if st.is_wt_renamed() || st.is_index_renamed() {
                "renamed"
            } else {
                "modified"
            };
            out.push(GitStatusEntry {
                path: path.to_string(),
                status: label.to_string(),
            });
        }
        Ok(out)
    }

    pub fn diff_workdir(repo_dir: impl AsRef<Path>) -> Result<String> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let mut opts = DiffOptions::new();
        opts.include_untracked(true)
            .show_untracked_content(true)
            .recurse_untracked_dirs(true);
        let diff = repo
            .diff_index_to_workdir(None, Some(&mut opts))
            .map_err(map_git_err)?;
        let mut patch = String::new();
        diff.print(DiffFormat::Patch, |_delta, _hunk, line| {
            let origin = line.origin();
            if origin == '+' || origin == '-' || origin == ' ' {
                patch.push(origin);
            }
            patch.push_str(&String::from_utf8_lossy(line.content()));
            true
        })
        .map_err(map_git_err)?;
        Ok(patch)
    }

    pub fn branches(repo_dir: impl AsRef<Path>) -> Result<Vec<GitBranchInfo>> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let mut out = Vec::new();
        for branch_res in repo.branches(Some(BranchType::Local)).map_err(map_git_err)? {
            let (branch, _) = branch_res.map_err(map_git_err)?;
            let name = branch
                .name()
                .map_err(map_git_err)?
                .unwrap_or("")
                .to_string();
            out.push(GitBranchInfo {
                name,
                is_current: branch.is_head(),
            });
        }
        Ok(out)
    }

    pub fn checkout_branch(repo_dir: impl AsRef<Path>, name: &str, create: bool) -> Result<()> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        if create {
            let head_commit = repo
                .head()
                .and_then(|h| h.peel_to_commit())
                .map_err(map_git_err)?;
            repo.branch(name, &head_commit, false)
                .map_err(map_git_err)?;
        }
        let refname = format!("refs/heads/{name}");
        let obj = repo.revparse_single(&refname).map_err(map_git_err)?;
        repo.checkout_tree(&obj, None).map_err(map_git_err)?;
        repo.set_head(&refname).map_err(map_git_err)?;
        Ok(())
    }

    pub fn stage_and_commit(
        repo_dir: impl AsRef<Path>,
        paths: &[String],
        message: &str,
        author_name: &str,
        author_email: &str,
    ) -> Result<String> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let mut index = repo.index().map_err(map_git_err)?;
        if paths.is_empty() {
            index
                .add_all(["*"].iter(), IndexAddOption::DEFAULT, None)
                .map_err(map_git_err)?;
            index
                .update_all(["*"].iter(), None)
                .map_err(map_git_err)?;
        } else {
            for p in paths {
                let rel = Path::new(p);
                if repo_dir.as_ref().join(rel).exists() {
                    index.add_path(rel).map_err(map_git_err)?;
                } else {
                    index.remove_path(rel).map_err(map_git_err)?;
                }
            }
        }
        index.write().map_err(map_git_err)?;
        let tree_oid = index.write_tree().map_err(map_git_err)?;
        let tree = repo.find_tree(tree_oid).map_err(map_git_err)?;

        let sig = Signature::now(author_name, author_email).map_err(map_git_err)?;
        let parent_commit = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<&git2::Commit<'_>> = parent_commit.iter().collect();

        let commit_oid = repo
            .commit(Some("HEAD"), &sig, &sig, message, &tree, &parents)
            .map_err(map_git_err)?;
        Ok(commit_oid.to_string())
    }

    pub fn push(
        repo_dir: impl AsRef<Path>,
        remote_name: &str,
        branch: &str,
        token: Option<&str>,
    ) -> Result<()> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let mut remote = repo.find_remote(remote_name).map_err(map_git_err)?;

        let mut push_opts = PushOptions::new();
        push_opts.remote_callbacks(build_remote_callbacks(token));
        let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
        remote
            .push(&[&refspec], Some(&mut push_opts))
            .map_err(map_git_err)?;
        Ok(())
    }

    pub fn fetch(
        repo_dir: impl AsRef<Path>,
        remote_name: &str,
        branch: &str,
        token: Option<&str>,
    ) -> Result<()> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let mut remote = repo.find_remote(remote_name).map_err(map_git_err)?;
        let mut fetch_opts = FetchOptions::new();
        fetch_opts.remote_callbacks(build_remote_callbacks(token));
        remote
            .fetch(&[branch], Some(&mut fetch_opts), None)
            .map_err(map_git_err)?;
        Ok(())
    }

    /// Fetches remote branch and performs fast-forward merge when safe.
    pub fn pull_fast_forward(
        repo_dir: impl AsRef<Path>,
        remote_name: &str,
        branch: &str,
        token: Option<&str>,
    ) -> Result<String> {
        Self::fetch(&repo_dir, remote_name, branch, token)?;
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let fetch_head = repo.find_reference("FETCH_HEAD").map_err(map_git_err)?;
        let fetch_commit = repo.reference_to_annotated_commit(&fetch_head).map_err(map_git_err)?;
        let (analysis, _) = repo.merge_analysis(&[&fetch_commit]).map_err(map_git_err)?;

        if analysis.is_up_to_date() {
            return Ok("Already up to date.".into());
        }
        if analysis.is_fast_forward() {
            let refname = format!("refs/heads/{branch}");
            let mut reference = repo.find_reference(&refname).map_err(map_git_err)?;
            reference
                .set_target(fetch_commit.id(), "Fast-Forward pull")
                .map_err(map_git_err)?;
            repo.set_head(&refname).map_err(map_git_err)?;
            repo.checkout_head(Some(git2::build::CheckoutBuilder::default().force()))
                .map_err(map_git_err)?;
            return Ok(format!("Fast-forwarded `{branch}` to {}", fetch_commit.id()));
        }

        Err(IncodeError::Git(
            "branch diverged; fast-forward pull is not possible without manual merge".into(),
        ))
    }

    pub fn recent_commits(
        repo_dir: impl AsRef<Path>,
        limit: usize,
    ) -> Result<Vec<GitCommitSummary>> {
        let repo = Repository::open(repo_dir.as_ref()).map_err(map_git_err)?;
        let Ok(mut revwalk) = repo.revwalk() else {
            return Ok(Vec::new());
        };
        if revwalk.push_head().is_err() {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for oid_res in revwalk.take(limit) {
            let oid = oid_res.map_err(map_git_err)?;
            let commit = repo.find_commit(oid).map_err(map_git_err)?;
            let sha = oid.to_string();
            let short_sha = sha.chars().take(7).collect();
            out.push(GitCommitSummary {
                sha,
                short_sha,
                message: commit.summary().unwrap_or("").to_string(),
                author: commit.author().name().unwrap_or("").to_string(),
                timestamp: commit.time().seconds(),
            });
        }
        Ok(out)
    }
}

/// Upgrades a Direct GitHub Mode RAM workspace into a full Local Storage Mode clone,
/// preserving any uncommitted dirty edits on disk.
pub async fn materialize_direct_to_local(
    clone_url: &str,
    dest_dir: impl AsRef<Path>,
    branch: &str,
    token: Option<&str>,
    ram_vfs: &RamVfs,
) -> Result<usize> {
    let dirty = ram_vfs.dirty_changes().await?;
    let dest = dest_dir.as_ref().to_path_buf();
    let url = clone_url.to_string();
    let branch_str = branch.to_string();
    let tok = token.map(|s| s.to_string());

    tokio::task::spawn_blocking(move || {
        LocalGitEngine::clone_repo(&url, &dest, Some(&branch_str), None, tok.as_deref())
    })
    .await
    .map_err(|e| IncodeError::Git(e.to_string()))??;

    let count = dirty.len();
    for change in dirty {
        let target = dest_dir.as_ref().join(&change.path);
        match change.current {
            Some(content) => {
                if let Some(parent) = target.parent() {
                    tokio::fs::create_dir_all(parent).await?;
                }
                tokio::fs::write(target, content).await?;
            }
            None => {
                if target.exists() {
                    tokio::fs::remove_file(target).await?;
                }
            }
        }
    }
    Ok(count)
}

fn build_remote_callbacks(token: Option<&str>) -> RemoteCallbacks<'static> {
    let mut callbacks = RemoteCallbacks::new();
    let token_owned = token.map(|s| s.to_string());
    callbacks.credentials(move |_url, username_from_url, _allowed_types| {
        if let Some(tok) = &token_owned {
            let user = username_from_url.unwrap_or("x-access-token");
            Cred::userpass_plaintext(user, tok)
        } else {
            Cred::default()
        }
    });
    callbacks
}

fn map_git_err(err: git2::Error) -> IncodeError {
    IncodeError::Git(err.message().to_string())
}
