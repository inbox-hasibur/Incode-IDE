use incode_core::{RamVfs, SymbolLookup};
use incode_index::{IndexStore, LanguageKind, parse_source};

#[test]
fn tree_sitter_parses_rust_ts_python_c() {
    let rust_parsed = parse_source(
        "src/lib.rs",
        "use std::fmt;\npub struct Engine { id: u32 }\npub fn boot_engine() {}\n",
    )
    .unwrap();
    assert_eq!(rust_parsed.language, LanguageKind::Rust);
    assert!(rust_parsed.symbols.iter().any(|s| s.name == "Engine" && s.kind == "struct"));
    assert!(rust_parsed.symbols.iter().any(|s| s.name == "boot_engine" && s.kind == "function"));
    assert!(!rust_parsed.edges.is_empty());

    let ts_parsed = parse_source(
        "ui/app.ts",
        "import { EditorView } from 'codemirror';\nexport class MobileShell { render() {} }\nexport function openRepo() {}\n",
    )
    .unwrap();
    assert_eq!(ts_parsed.language, LanguageKind::TypeScript);
    assert!(ts_parsed.symbols.iter().any(|s| s.name == "MobileShell"));
    assert!(ts_parsed.symbols.iter().any(|s| s.name == "openRepo"));

    let py_parsed = parse_source(
        "scripts/agent.py",
        "import json\nclass BrainRouter:\n    pass\ndef run_loop():\n    return 1\n",
    )
    .unwrap();
    assert_eq!(py_parsed.language, LanguageKind::Python);
    assert!(py_parsed.symbols.iter().any(|s| s.name == "BrainRouter"));
    assert!(py_parsed.symbols.iter().any(|s| s.name == "run_loop"));

    let c_parsed = parse_source(
        "native/proot.c",
        "#include <stdio.h>\nstruct Sandbox { int pid; };\nint launch_proot(int argc) { return 0; }\n",
    )
    .unwrap();
    assert_eq!(c_parsed.language, LanguageKind::C);
    assert!(c_parsed.symbols.iter().any(|s| s.name == "Sandbox"));
    assert!(c_parsed.symbols.iter().any(|s| s.name == "launch_proot"));
}

#[tokio::test]
async fn sqlite_index_store_indexes_ram_vfs_incrementally() {
    let vfs = RamVfs::new(None);
    vfs.seed_entries(vec![
        (
            "src/auth.rs".into(),
            Some("h1".into()),
            64,
            Some("use crate::crypto;\npub fn verify_token(tok: &str) -> bool { !tok.is_empty() }\n".into()),
        ),
        (
            "src/main.rs".into(),
            Some("h2".into()),
            48,
            Some("fn main() { let _ = 1; }\n".into()),
        ),
    ])
    .await;

    let store = IndexStore::open_in_memory().unwrap();
    let stats1 = store.index_vfs(&vfs).await.unwrap();
    assert_eq!(stats1.files_indexed, 2);
    assert_eq!(stats1.total_symbols, 2);

    // Second pass with unchanged SHA-256 skips re-parsing.
    let stats2 = store.index_vfs(&vfs).await.unwrap();
    assert_eq!(stats2.files_indexed, 0);
    assert_eq!(stats2.files_skipped, 2);

    let hits = store.search_symbols("verify_token", 10).await.unwrap();
    assert_eq!(hits.len(), 1);
    assert!(hits[0].contains("src/auth.rs"));

    let summary = store.generate_architecture_summary("incode-demo").unwrap();
    assert!(summary.contains("verify_token"));
    assert!(summary.contains("rust"));

    // Hybrid semantic search finds verify_token via natural-language concepts
    let hybrid = store.search_hybrid("check auth tok", 5).unwrap();
    assert!(hybrid.iter().any(|s| s.name == "verify_token"));

    let edges = store.edges_for_file("src/auth.rs").unwrap();
    assert!(!edges.is_empty());
    assert!(edges[0].target_specifier.contains("crate::crypto"));

    // Multi-word natural query ranks matching symbol via FTS5 BM25 + RRF
    store
        .index_file(
            "src/auth_session.rs",
            "pub struct AuthSession { user_id: String }\npub fn refresh_auth_session() {}\n",
        )
        .unwrap();
    store
        .index_file(
            "src/ui.rs",
            "pub fn render_button() {}\n",
        )
        .unwrap();
    let fts_hits = store.search_hybrid("auth session", 5).unwrap();
    assert!(!fts_hits.is_empty());
    assert!(
        fts_hits[0].file_path == "src/auth_session.rs",
        "Expected src/auth_session.rs top ranked, got {:?}",
        fts_hits
    );
}
