use axum::{Router, body::Body, routing::get};
use incode_core::TerminalRunner;
use incode_runtime::{
    LocalShellExecutor, PRootBootstrapManager, PRootConfig, RemoteSshExecutor, RemoteSshTarget,
    TerminalSessionManager, available_toolchains,
};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use tokio::net::TcpListener;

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

#[test]
fn ssh_executor_formats_safe_escaped_arguments() {
    let target = RemoteSshTarget {
        id: "devbox".into(),
        label: "Linux Dev Box".into(),
        host: "192.168.1.50".into(),
        port: 2222,
        user: "hasibur".into(),
        remote_workspace: "/home/hasibur/My 'Repo'".into(),
    };
    let exec = RemoteSshExecutor::new(target, Some("/id_ed25519".into())).unwrap();
    let args = exec.build_ssh_args("cargo test");
    assert!(args.contains(&"2222".to_string()));
    assert!(args.contains(&"hasibur@192.168.1.50".to_string()));
    let cmd_arg = args.last().unwrap();
    assert!(cmd_arg.contains("'\\''Repo'\\''"));
    assert!(cmd_arg.contains("'cargo test'"));

    let bad = RemoteSshTarget {
        id: "bad".into(),
        label: "Bad".into(),
        host: "-oProxyCommand=evil".into(),
        port: 22,
        user: "u".into(),
        remote_workspace: "/tmp".into(),
    };
    assert!(RemoteSshExecutor::new(bad, None).is_err());
}

#[tokio::test]
async fn proot_bootstrap_manager_installs_verifies_and_removes() {
    let payload: &'static [u8] = b"FAKE_ARM64_TARBALL_BYTES";
    let sha = hex::encode(Sha256::digest(payload));
    let app = Router::new().route("/pack.tar.gz", get(move || async move { Body::from(payload) }));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let dir = tempfile::tempdir().unwrap();
    let mgr = PRootBootstrapManager::new(dir.path()).unwrap();
    let url = format!("http://{addr}/pack.tar.gz");
    assert!(mgr.install_pack("python-arm64", &url, Some("badsha")).await.is_err());
    let installed = mgr.install_pack("python-arm64", &url, Some(&sha)).await.unwrap();
    assert_eq!(installed.size_bytes, payload.len() as u64);
    assert_eq!(mgr.list_installed().unwrap().len(), 1);
    assert!(mgr.remove_pack("python-arm64").unwrap());
    assert!(mgr.list_installed().unwrap().is_empty());
}
