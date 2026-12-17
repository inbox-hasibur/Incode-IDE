use serde::{Deserialize, Serialize};

/// Active repository synchronization mode chosen by the user.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepoMode {
    DirectGitHub,
    LocalStorage,
}

/// Identifies a GitHub repository target.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubRepoRef {
    pub owner: String,
    pub repo: String,
    pub branch: String,
}

/// Metadata summary returned by GitHub API.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubRepoMeta {
    pub full_name: String,
    pub default_branch: String,
    pub private: bool,
    pub description: Option<String>,
}

/// Git file status entry for Local Storage Mode or Direct GitHub dirty overlay.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitStatusEntry {
    pub path: String,
    pub status: String,
}

/// Git branch summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitBranchInfo {
    pub name: String,
    pub is_current: bool,
}

/// Git commit history item.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommitSummary {
    pub sha: String,
    pub short_sha: String,
    pub message: String,
    pub author: String,
    pub timestamp: i64,
}
