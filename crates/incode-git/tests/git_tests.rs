use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{get, patch, post},
};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use incode_core::VfsProvider;
use incode_git::{
    DirectGitHubClient, GitHubDeviceFlowClient, LocalGitEngine, OAuthPollResult,
    materialize_direct_to_local,
};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

#[derive(Default)]
struct MockGitHubState {
    committed_messages: Mutex<Vec<String>>,
    updated_ref_shas: Mutex<Vec<String>>,
}

async fn start_mock_github() -> (String, Arc<MockGitHubState>) {
    let state = Arc::new(MockGitHubState::default());

    let app = Router::new()
        .route(
            "/repos/{owner}/{repo}/git/trees/{branch}",
            get(|| async {
                Json(json!({
                    "sha": "tree_root_sha",
                    "truncated": false,
                    "tree": [
                        { "path": "src/main.rs", "type": "blob", "sha": "blob_main_1", "size": 25 }
                    ]
                }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/blobs/{sha}",
            get(|Path((_owner, _repo, _sha)): Path<(String, String, String)>| async {
                let encoded = STANDARD.encode("fn main() { println!(\"v1\"); }\n");
                Json(json!({
                    "content": encoded,
                    "encoding": "base64"
                }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/ref/heads/{branch}",
            get(|| async {
                Json(json!({ "object": { "sha": "commit_head_1" } }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/commits/{sha}",
            get(|| async {
                Json(json!({
                    "sha": "commit_head_1",
                    "tree": { "sha": "tree_root_sha" }
                }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/commits",
            get(|| async {
                Json(json!([
                    {
                        "sha": "commit_head_1_abcdef",
                        "commit": { "message": "Initial mobile commit\nbody", "author": { "name": "Hasibur" } }
                    }
                ]))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/blobs",
            post(|| async { Json(json!({ "sha": "blob_new_123" })) }),
        )
        .route(
            "/repos/{owner}/{repo}/git/trees",
            post(|| async { Json(json!({ "sha": "tree_new_456" })) }),
        )
        .route(
            "/repos/{owner}/{repo}/git/commits",
            post(|State(st): State<Arc<MockGitHubState>>, Json(body): Json<Value>| async move {
                if let Some(msg) = body.get("message").and_then(|v| v.as_str()) {
                    st.committed_messages.lock().unwrap().push(msg.to_string());
                }
                Json(json!({ "sha": "commit_new_789" }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/refs/heads/{branch}",
            patch(|State(st): State<Arc<MockGitHubState>>, Json(body): Json<Value>| async move {
                if let Some(sha) = body.get("sha").and_then(|v| v.as_str()) {
                    st.updated_ref_shas.lock().unwrap().push(sha.to_string());
                }
                Json(json!({ "ref": "refs/heads/main" }))
            }),
        )
        .with_state(state.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    (format!("http://{addr}"), state)
}

#[tokio::test]
async fn direct_github_mode_loads_edits_and_commits_in_ram() {
    let (base_url, mock_state) = start_mock_github().await;
    let client = DirectGitHubClient::with_base_url(base_url, Some("test-token".into())).unwrap();

    let (vfs, _tree_sha, truncated) = client
        .load_into_ram_vfs("inbox-hasibur", "Incode-IDE", "main")
        .await
        .unwrap();
    assert!(!truncated);

    let commits = client
        .list_commits("inbox-hasibur", "Incode-IDE", "main", 5)
        .await
        .unwrap();
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].short_sha, "commit_");
    assert_eq!(commits[0].message, "Initial mobile commit");
    assert_eq!(commits[0].author, "Hasibur");

    let content = vfs.read_file("src/main.rs").await.unwrap();
    assert!(content.contains("v1"));

    vfs.write_file("src/main.rs", "fn main() { println!(\"v2\"); }\n")
        .await
        .unwrap();
    vfs.write_file("docs/note.md", "zero storage edit\n")
        .await
        .unwrap();

    let result = client
        .commit_ram_changes(
            "inbox-hasibur",
            "Incode-IDE",
            "main",
            "main",
            "feat: mobile edit",
            &vfs,
        )
        .await
        .unwrap();

    assert_eq!(result.commit_sha, "commit_new_789");
    assert_eq!(result.files_committed, 2);
    assert!(vfs.dirty_changes().await.unwrap().is_empty());
    assert_eq!(
        mock_state.committed_messages.lock().unwrap().as_slice(),
        ["feat: mobile edit"]
    );
    assert_eq!(
        mock_state.updated_ref_shas.lock().unwrap().as_slice(),
        ["commit_new_789"]
    );
}

#[tokio::test]
async fn direct_github_handles_truncation_rate_limit_and_branch_conflict() {
    use axum::http::{HeaderValue, StatusCode};
    use axum::response::IntoResponse;

    let app = Router::new()
        .route(
            "/repos/{owner}/{repo}/git/trees/{branch}",
            get(|| async {
                Json(json!({
                    "sha": "big_tree",
                    "truncated": true,
                    "tree": [{ "path": "README.md", "type": "blob", "sha": "b1", "size": 10 }]
                }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/ref/heads/{branch}",
            get(|axum::extract::Path((_o, repo, _b)): axum::extract::Path<(String, String, String)>| async move {
                if repo == "ratelimited" {
                    let mut resp = (StatusCode::FORBIDDEN, "API rate limit exceeded").into_response();
                    resp.headers_mut()
                        .insert("x-ratelimit-remaining", HeaderValue::from_static("0"));
                    resp.headers_mut()
                        .insert("x-ratelimit-reset", HeaderValue::from_static("4102444800"));
                    return resp;
                }
                Json(json!({ "object": { "sha": "head_sha_1" } })).into_response()
            }),
        )
        .route(
            "/repos/{owner}/{repo}/git/commits/{sha}",
            get(|| async { Json(json!({ "sha": "head_sha_1", "tree": { "sha": "tree_1" } })) }),
        )
        .route(
            "/repos/{owner}/{repo}/git/blobs",
            post(|| async { Json(json!({ "sha": "blob_new" })) }),
        )
        .route(
            "/repos/{owner}/{repo}/git/trees",
            post(|| async { Json(json!({ "sha": "tree_new" })) }),
        )
        .route(
            "/repos/{owner}/{repo}/git/commits",
            post(|| async { Json(json!({ "sha": "commit_new" })) }),
        )
        .route(
            "/repos/{owner}/{repo}/git/refs/heads/{branch}",
            patch(|| async {
                (
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "Update is not a fast forward",
                )
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let client =
        DirectGitHubClient::with_base_url(format!("http://{addr}"), Some("tok".into())).unwrap();

    // 1. Detects truncated large repository tree
    let (vfs, _sha, truncated) = client
        .load_into_ram_vfs("owner", "huge-repo", "main")
        .await
        .unwrap();
    assert!(truncated);

    // 2. Surfaces HTTP 422 remote branch conflict clearly
    vfs.write_file("README.md", "edited").await.unwrap();
    let err = client
        .commit_ram_changes("owner", "huge-repo", "main", "main", "msg", &vfs)
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("moved"), "unexpected conflict msg: {err}");
    assert!(err.contains("refresh/re-sync"), "unexpected conflict msg: {err}");

    // 3. Surfaces rate-limit reset guidance when X-RateLimit-Remaining == 0
    let (vfs_rl, _, _) = client
        .load_into_ram_vfs("owner", "ratelimited", "main")
        .await
        .unwrap();
    vfs_rl.write_file("README.md", "edit").await.unwrap();
    let rl_err = client
        .commit_ram_changes("owner", "ratelimited", "main", "main", "msg", &vfs_rl)
        .await
        .unwrap_err()
        .to_string();
    assert!(rl_err.contains("rate limit exhausted"), "got: {rl_err}");
    assert!(rl_err.contains("resets in"), "got: {rl_err}");
}

#[tokio::test]
async fn local_libgit2_clone_branch_commit_push_and_materialize() {
    let tmp = tempfile::tempdir().unwrap();
    let bare_dir = tmp.path().join("remote.git");
    git2::Repository::init_bare(&bare_dir).unwrap();

    let seed_dir = tmp.path().join("seed");
    LocalGitEngine::init_repo(&seed_dir).unwrap();
    std::fs::write(seed_dir.join("README.md"), "# Incode\n").unwrap();
    LocalGitEngine::stage_and_commit(&seed_dir, &[], "init", "Dev", "dev@example.com").unwrap();
    {
        let repo = git2::Repository::open(&seed_dir).unwrap();
        let mut remote = repo.remote("origin", bare_dir.to_str().unwrap()).unwrap();
        let head = repo.head().unwrap();
        let branch_ref = head.name().unwrap().to_string();
        remote.push(&[&format!("{branch_ref}:{branch_ref}")], None).unwrap();
    }

    let clone_dir = tmp.path().join("phone_clone");
    LocalGitEngine::clone_repo(bare_dir.to_str().unwrap(), &clone_dir, None, None, None).unwrap();
    let exclude = std::fs::read_to_string(clone_dir.join(".git/info/exclude")).unwrap();
    assert!(exclude.contains(".agent-context/"));

    LocalGitEngine::checkout_branch(&clone_dir, "feature/mobile", true).unwrap();
    std::fs::write(clone_dir.join("README.md"), "# Incode Mobile\n").unwrap();
    let status = LocalGitEngine::status(&clone_dir).unwrap();
    assert_eq!(status.len(), 1);
    let diff = LocalGitEngine::diff_workdir(&clone_dir).unwrap();
    assert!(diff.contains("+ # Incode Mobile") || diff.contains("+# Incode Mobile"));

    LocalGitEngine::stage_and_commit(
        &clone_dir,
        &["README.md".into()],
        "update readme",
        "Dev",
        "dev@example.com",
    )
    .unwrap();
    LocalGitEngine::push(&clone_dir, "origin", "feature/mobile", None).unwrap();

    let commits = LocalGitEngine::recent_commits(&clone_dir, 5).unwrap();
    assert_eq!(commits[0].message, "update readme");

    // Verify Direct -> Local materialization preserves dirty RAM edits
    let ram = incode_core::RamVfs::new(None);
    ram.write_file("unsaved.txt", "carry over to disk\n").await.unwrap();
    let mat_dir = tmp.path().join("materialized");
    let carried = materialize_direct_to_local(
        bare_dir.to_str().unwrap(),
        &mat_dir,
        "feature/mobile",
        None,
        &ram,
    )
    .await
    .unwrap();
    assert_eq!(carried, 1);
    assert_eq!(
        std::fs::read_to_string(mat_dir.join("unsaved.txt")).unwrap(),
        "carry over to disk\n"
    );

    // Push from materialized clone and fast-forward pull into phone_clone
    std::fs::write(mat_dir.join("pulled.txt"), "from remote\n").unwrap();
    LocalGitEngine::stage_and_commit(
        &mat_dir,
        &["pulled.txt".into()],
        "add pulled file",
        "Dev",
        "dev@example.com",
    )
    .unwrap();
    LocalGitEngine::push(&mat_dir, "origin", "feature/mobile", None).unwrap();
    let pull_msg = LocalGitEngine::pull_fast_forward(&clone_dir, "origin", "feature/mobile", None).unwrap();
    assert!(pull_msg.contains("Fast-forwarded"));
    assert_eq!(
        std::fs::read_to_string(clone_dir.join("pulled.txt"))
            .unwrap()
            .replace("\r\n", "\n"),
        "from remote\n"
    );
}

#[tokio::test]
async fn github_oauth_device_flow_start_and_poll() {
    let poll_calls = Arc::new(Mutex::new(0usize));
    let calls_ref = poll_calls.clone();

    let app = Router::new()
        .route(
            "/login/device/code",
            post(|| async {
                Json(json!({
                    "device_code": "dev_code_123",
                    "user_code": "ABCD-1234",
                    "verification_uri": "https://github.com/login/device",
                    "expires_in": 900,
                    "interval": 5
                }))
            }),
        )
        .route(
            "/login/oauth/access_token",
            post(move || {
                let calls = calls_ref.clone();
                async move {
                    let mut n = calls.lock().unwrap();
                    *n += 1;
                    if *n == 1 {
                        Json(json!({ "error": "authorization_pending" }))
                    } else {
                        Json(json!({
                            "access_token": "gho_mock_oauth_token_999",
                            "token_type": "bearer",
                            "scope": "repo"
                        }))
                    }
                }
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let oauth = GitHubDeviceFlowClient::with_base_url(format!("http://{addr}")).unwrap();
    let start = oauth.start_device_flow("client_id_abc", "repo").await.unwrap();
    assert_eq!(start.user_code, "ABCD-1234");

    assert!(matches!(
        oauth.poll_access_token("client_id_abc", &start.device_code).await.unwrap(),
        OAuthPollResult::Pending
    ));
    match oauth.poll_access_token("client_id_abc", &start.device_code).await.unwrap() {
        OAuthPollResult::Authorized { access_token, .. } => {
            assert_eq!(access_token, "gho_mock_oauth_token_999");
        }
        other => panic!("expected authorized token, got {other:?}"),
    }
}
