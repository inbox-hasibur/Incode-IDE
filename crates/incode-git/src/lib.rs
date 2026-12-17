pub mod github_direct;
pub mod local_git;
pub mod types;

pub use github_direct::{DirectGitHubClient, RemoteCommitResult};
pub use local_git::{LocalGitEngine, materialize_direct_to_local};
pub use types::{
    GitBranchInfo, GitCommitSummary, GitHubRepoMeta, GitHubRepoRef, GitStatusEntry, RepoMode,
};
