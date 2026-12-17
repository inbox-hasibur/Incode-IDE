use incode_core::TerminalRunner;
use incode_runtime::{LocalShellExecutor, PRootConfig, TerminalSessionManager, available_toolchains};
use std::path::PathBuf;

#[tokio::test]
async fn shell_executor_runs_command_and_captures_output() {
    let dir = std::env::temp_dir();
    let exec = LocalShellExecutor::native(&dir);
    let (code, output) = exec.run_command("echo incode-runtime-ok", 10).await.unwrap();
    assert_eq!(code, 0);
    assert!(output.contains("incode-runtime-ok"));
}

#[test]
fn proot_command_builder_formats_sandbox_binds() {
    let cfg = PRootConfig {
        proot_bin: PathBuf::from("/data/user/0/dev.incode.ide/files/bin/proot"),
        rootfs_dir: PathBuf::from("/data/user/0/dev.incode.ide/files/rootfs"),
        tmp_dir: PathBuf::from("/data/user/0/dev.incode.ide/cache"),
        workspace_dir: PathBuf::from("/data/user/0/dev.incode.ide/files/repos/demo"),
    };
    let (bin, args, envs) = cfg.build_command_args("cargo test");
    assert!(bin.to_string_lossy().contains("proot"));
    assert!(args.iter().any(|a| a.ends_with(":/workspace")));
    assert!(args.contains(&"cargo test".to_string()));
    assert!(envs.iter().any(|(k, _)| k == "PROOT_TMP_DIR"));
    assert!(!available_toolchains().is_empty());
}

#[tokio::test]
async fn interactive_pty_spawns_resizes_and_echoes() {
    let mgr = TerminalSessionManager::new();
    let dir = std::env::temp_dir();
    let (sid, mut rx) = mgr.spawn_shell(&dir).await.unwrap();
    mgr.resize(&sid, 100, 30).await.unwrap();

    let mut collected = String::new();
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(4);

    // Reply to ConPTY DSR (\x1b[6n) on Windows if emitted before echoing command
    if let Ok(Ok(chunk)) =
        tokio::time::timeout(std::time::Duration::from_millis(120), rx.recv()).await
    {
        collected.push_str(&chunk);
    }
    if collected.contains("\x1b[6n") {
        mgr.send_input(&sid, "\x1b[1;1R").await.unwrap();
    }
    mgr.send_input(&sid, "echo pty-ready\r\n").await.unwrap();

    while tokio::time::Instant::now() < deadline {
        if let Ok(Ok(chunk)) =
            tokio::time::timeout(std::time::Duration::from_millis(300), rx.recv()).await
        {
            if chunk.contains("\x1b[6n") {
                mgr.send_input(&sid, "\x1b[1;1R").await.unwrap();
            }
            collected.push_str(&chunk);
            if collected.contains("pty-ready") {
                break;
            }
        }
    }
    mgr.kill(&sid).await.unwrap();
    assert!(collected.contains("pty-ready"), "PTY output was: {collected:?}");
}
