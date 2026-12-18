use async_trait::async_trait;
use incode_core::{
    AgentContextStore, AgentEvent, AgentModel, AgentSession, ApprovalPolicy, BlobLoader,
    CompletionRequest, DirtyKind, LocalVfs, ModelStreamEvent, RamVfs, Result, SecretRedactor,
    ToolCall, VfsProvider, normalize_rel_path,
};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

struct StaticLoader;

#[async_trait]
impl BlobLoader for StaticLoader {
    async fn fetch_blob(&self, _path: &str, sha: &str) -> Result<String> {
        Ok(format!("// fetched blob {sha}\nfn hello() {{}}\n"))
    }
}

#[test]
fn path_normalization_blocks_traversal() {
    assert_eq!(normalize_rel_path("./src\\main.rs").unwrap(), "src/main.rs");
    assert!(normalize_rel_path("../etc/passwd").is_err());
    assert!(normalize_rel_path("/abs/path").is_err());
    assert!(normalize_rel_path("C:\\Windows\\System32").is_err());
    assert!(normalize_rel_path("").is_err());
}

#[test]
fn secret_redactor_scrubs_tokens() {
    let raw = "key=AIzaSyDummyKeyValue123456789012345 gh=ghp_1234567890abcdefghij123456 or=sk-or-v1-1234567890abcdefghij1234";
    let clean = SecretRedactor::scrub(raw);
    assert!(!clean.contains("AIzaSy"));
    assert!(!clean.contains("ghp_1234"));
    assert!(!clean.contains("sk-or-v1"));
    assert!(clean.contains("[REDACTED_GOOGLE_API_KEY]"));
    assert!(clean.contains("[REDACTED_GITHUB_TOKEN]"));
    assert!(clean.contains("[REDACTED_OPENROUTER_KEY]"));
}

#[tokio::test]
async fn ram_vfs_lazy_load_dirty_and_commit_overlay() {
    let vfs = RamVfs::new(Some(Arc::new(StaticLoader)));
    vfs.seed_entries(vec![("src/lib.rs".into(), Some("sha1".into()), 32, None)])
        .await;

    let initial = vfs.read_file("src/lib.rs").await.unwrap();
    assert!(initial.contains("fetched blob sha1"));

    vfs.write_file("src/lib.rs", "fn hello() { println!(\"hi\"); }\n")
        .await
        .unwrap();
    vfs.write_file("README.md", "# Test\n").await.unwrap();

    let dirty = vfs.dirty_changes().await.unwrap();
    assert_eq!(dirty.len(), 2);
    assert!(dirty.iter().any(|d| d.path == "README.md" && d.kind == DirtyKind::Added));
    assert!(dirty.iter().any(|d| d.path == "src/lib.rs" && d.kind == DirtyKind::Modified));

    vfs.commit_overlay(HashMap::from([("README.md".into(), "sha2".into())]))
        .await;
    assert!(vfs.dirty_changes().await.unwrap().is_empty());
}

#[tokio::test]
async fn local_vfs_write_diff_and_revert() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("app.txt"), "v1\n").unwrap();
    let vfs = LocalVfs::new(dir.path()).unwrap();

    vfs.write_file("app.txt", "v2\n").await.unwrap();
    assert_eq!(vfs.read_file("app.txt").await.unwrap(), "v2\n");
    assert_eq!(vfs.dirty_changes().await.unwrap().len(), 1);

    vfs.revert_file("app.txt").await.unwrap();
    assert_eq!(vfs.read_file("app.txt").await.unwrap(), "v1\n");
    assert!(vfs.dirty_changes().await.unwrap().is_empty());
}

struct MockBrain {
    name: &'static str,
    seen_system_prompts: Arc<Mutex<Vec<String>>>,
    emit_edit_tool: bool,
}

#[async_trait]
impl AgentModel for MockBrain {
    fn label(&self) -> String {
        self.name.to_string()
    }
    fn context_window_tokens(&self) -> usize {
        32_000
    }
    async fn stream_completion(
        &self,
        request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        self.seen_system_prompts
            .lock()
            .unwrap()
            .push(request.system_prompt);

        let already_ran_tool = request
            .messages
            .iter()
            .any(|m| m.role == incode_core::MessageRole::Tool);

        if self.emit_edit_tool && !already_ran_tool {
            let _ = tx
                .send(ModelStreamEvent::ToolCall(ToolCall {
                    id: "t1".into(),
                    name: "apply_diff".into(),
                    arguments: json!({
                        "path": "src/main.rs",
                        "search": "println!(\"old\")",
                        "replace": "println!(\"new\")"
                    }),
                }))
                .await;
        } else {
            let _ = tx
                .send(ModelStreamEvent::TextDelta {
                    text: format!("Handled by {}", self.name),
                })
                .await;
        }
        let _ = tx.send(ModelStreamEvent::Finished).await;
        Ok(())
    }
}

#[tokio::test]
async fn brain_swap_preserves_knowledge_base_and_dirty_state() {
    let dir = tempfile::tempdir().unwrap();
    let vfs = Arc::new(RamVfs::new(None));
    vfs.seed_entries(vec![(
        "src/main.rs".into(),
        Some("s1".into()),
        32,
        Some("fn main() {\n    println!(\"old\");\n}\n".into()),
    )])
    .await;

    let mut ctx = AgentContextStore::at_base_dir(dir.path()).unwrap();
    ctx.set_architecture("# Demo Rust App\nEntrypoint: `src/main.rs`").unwrap();

    let session = AgentSession::new("demo-repo", vfs.clone(), ctx);
    *session.approval_policy.write().await = ApprovalPolicy::AutoApplyEdits;

    let gemini_prompts = Arc::new(Mutex::new(Vec::new()));
    let gemini = MockBrain {
        name: "gemini:gemini-2.5-flash",
        seen_system_prompts: gemini_prompts.clone(),
        emit_edit_tool: true,
    };

    let (tx1, mut rx1) = mpsc::channel(32);
    let reply1 = session
        .run_user_prompt(&gemini, "Update greeting", Some("src/main.rs"), Some(2), 4, tx1)
        .await
        .unwrap();
    assert!(reply1.contains("gemini"));
    rx1.close();
    while let Some(ev) = rx1.recv().await {
        if let AgentEvent::DiffProposed { applied, .. } = ev {
            assert!(applied);
        }
    }

    // Swap brain mid-task to OpenRouter Claude!
    let claude_prompts = Arc::new(Mutex::new(Vec::new()));
    let claude = MockBrain {
        name: "openrouter:anthropic/claude-sonnet-4",
        seen_system_prompts: claude_prompts.clone(),
        emit_edit_tool: false,
    };

    let (tx2, _rx2) = mpsc::channel(32);
    let reply2 = session
        .run_user_prompt(&claude, "Verify what changed", Some("src/main.rs"), Some(2), 4, tx2)
        .await
        .unwrap();
    assert!(reply2.contains("openrouter"));

    let prompts = claude_prompts.lock().unwrap();
    let capsule = &prompts[0];
    assert!(capsule.contains("Demo Rust App"));
    assert!(capsule.contains("Update greeting"));
    assert!(capsule.contains("src/main.rs"));
    assert!(capsule.contains("println!(\"new\")"));

    // Verify persisted chat history reloads cleanly into a new AgentSession
    let reloaded_ctx = AgentContextStore::at_base_dir(dir.path()).unwrap();
    let reloaded_session = AgentSession::new("demo-repo", vfs.clone(), reloaded_ctx);
    let hist = reloaded_session.history.read().await;
    assert!(hist.iter().any(|m| m.content.contains("Update greeting")));
}

#[tokio::test]
async fn propose_diffs_can_be_listed_and_rejected() {
    let vfs = Arc::new(RamVfs::new(None));
    vfs.seed_entries(vec![(
        "src/main.rs".into(),
        Some("s1".into()),
        20,
        Some("fn main() {\n    println!(\"old\");\n}\n".into()),
    )])
    .await;

    let session = AgentSession::new("demo", vfs.clone(), AgentContextStore::memory_only());
    *session.approval_policy.write().await = ApprovalPolicy::ProposeDiffs;

    let model = MockBrain {
        name: "gemini:test",
        seen_system_prompts: Arc::new(Mutex::new(Vec::new())),
        emit_edit_tool: true,
    };
    let (tx, _rx) = mpsc::channel(16);
    session
        .run_user_prompt(&model, "Propose edit", Some("src/main.rs"), Some(1), 3, tx)
        .await
        .unwrap();

    let pending = session.list_pending_patches().await;
    assert_eq!(pending.len(), 1);
    assert!(session.reject_pending_patch(&pending[0].id).await.unwrap());
    assert!(session.list_pending_patches().await.is_empty());
    // File remained untouched
    assert!(vfs.read_file("src/main.rs").await.unwrap().contains("old"));
}

struct SlowBrain;

#[async_trait]
impl AgentModel for SlowBrain {
    fn label(&self) -> String {
        "slow-mock".into()
    }
    fn context_window_tokens(&self) -> usize {
        16_000
    }
    async fn stream_completion(
        &self,
        _request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        let _ = tx
            .send(ModelStreamEvent::TextDelta {
                text: "partial ".into(),
            })
            .await;
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        Ok(())
    }
}

struct StalledToolModel;

#[async_trait]
impl AgentModel for StalledToolModel {
    fn label(&self) -> String {
        "stalled-tool-mock".into()
    }
    fn context_window_tokens(&self) -> usize {
        16_000
    }
    async fn stream_completion(
        &self,
        request: CompletionRequest,
        tx: mpsc::Sender<ModelStreamEvent>,
    ) -> Result<()> {
        if request
            .messages
            .iter()
            .any(|m| m.role == incode_core::MessageRole::Tool)
        {
            let _ = tx
                .send(ModelStreamEvent::TextDelta {
                    text: "recovered".into(),
                })
                .await;
        } else {
            let _ = tx
                .send(ModelStreamEvent::ToolCall(ToolCall {
                    id: "hang_cmd".into(),
                    name: "run_terminal".into(),
                    arguments: json!({ "command": "sleep 60", "timeout_secs": 60 }),
                }))
                .await;
        }
        let _ = tx.send(ModelStreamEvent::Finished).await;
        Ok(())
    }
}

struct HangingRunner;

#[async_trait]
impl incode_core::TerminalRunner for HangingRunner {
    async fn run_command(&self, _command: &str, _timeout_secs: u64) -> Result<(i32, String)> {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        Ok((0, "done".into()))
    }
}

#[tokio::test]
async fn agent_turn_can_be_cancelled_cooperatively() {
    let vfs = Arc::new(RamVfs::new(None));
    let session = Arc::new(
        AgentSession::new("demo", vfs, AgentContextStore::memory_only())
            .with_terminal_runner(Arc::new(HangingRunner)),
    );
    *session.approval_policy.write().await = ApprovalPolicy::FullAutonomous;

    // 1. Aborts stalled 60s model stream immediately
    let s_cancel = session.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        s_cancel.cancel_turn();
    });

    let started = std::time::Instant::now();
    let (tx, _rx) = mpsc::channel(16);
    let reply = session
        .run_user_prompt(&SlowBrain, "Do slow task", None, None, 2, tx)
        .await
        .unwrap();
    assert!(started.elapsed() < std::time::Duration::from_secs(2));
    assert!(reply.contains("[Stopped by user]"));

    // 2. Aborts stalled 60s awaited run_terminal tool immediately
    let s_cancel2 = session.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
        s_cancel2.cancel_turn();
    });
    let started2 = std::time::Instant::now();
    let (tx2, _rx2) = mpsc::channel(16);
    let reply2 = session
        .run_user_prompt(&StalledToolModel, "Run stalled command", None, None, 3, tx2)
        .await
        .unwrap();
    assert!(started2.elapsed() < std::time::Duration::from_secs(2));
    assert!(reply2.contains("[Stopped by user]"));

    // 3. Subsequent turn on same session resets token cleanly
    let fast = MockBrain {
        name: "gemini:fast",
        seen_system_prompts: Arc::new(Mutex::new(Vec::new())),
        emit_edit_tool: false,
    };
    let (tx3, _rx3) = mpsc::channel(16);
    let reply3 = session
        .run_user_prompt(&fast, "Follow up", None, None, 2, tx3)
        .await
        .unwrap();
    assert_eq!(reply3, "Handled by gemini:fast");

    session.clear_history().await.unwrap();
    assert!(session.history.read().await.is_empty());
}
