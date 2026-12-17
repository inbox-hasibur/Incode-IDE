use incode_core::TerminalRunner;
use incode_runtime::{LocalShellExecutor, PRootConfig, available_toolchains};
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
