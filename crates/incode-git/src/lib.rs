pub mod github_direct;
pub mod github_oauth;
pub mod local_git;
pub mod types;

pub use github_direct::{DirectGitHubClient, RemoteCommitResult};
pub use github_oauth::{DeviceFlowStart, GitHubDeviceFlowClient, OAuthPollResult};
pub use local_git::{LocalGitEngine, materialize_direct_to_local};
pub use types::{
    GitBranchInfo, GitCommitSummary, GitHubRepoMeta, GitHubRepoRef, GitStatusEntry, RepoMode,
};
