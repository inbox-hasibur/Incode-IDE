# Changelog

All notable changes to **Incode IDE** are documented in this file.

## [Unreleased] — 2026-12-18

### Added
- **Documentation & Governance**
  - Created system specification in `docs/architecture.md` and phased roadmap in `docs/backlog.md`.
  - Created non-technical & technical overview in `docs/about-project.md`, live architectural index in `docs/codebase-map.md`, `docs/changelog.md`, and repository rules in root `AGENTS.md`.
  - Designed `docs/assets/incode-logo.svg`, `docs/assets/incode-preview.svg`, and visitor-oriented `README.md` showcase.
- **Rust + C Core Workspace**
  - `crates/incode-core`: Implemented `VfsProvider` (`RamVfs` + `LocalVfs`), path traversal guard (`normalize_rel_path`), unified diff and search/replace (`compute_diff`, `apply_search_replace`), `.agent-context/` manager (`AgentContextStore`), `SecretRedactor`, token-budgeted `ContextCapsule`, and `AgentSession` multi-step ReAct loop with `ApprovalPolicy` and rollback `FileSnapshot`s.
  - `crates/incode-index`: Integrated C `tree-sitter` parsers (Rust, TypeScript/TSX/JS, Python, C) and C `rusqlite` (`bundled`) incremental `symbol_index.db` store with `SymbolLookup` and architecture summary generation.
  - `crates/incode-git`: Implemented Zero-Storage `DirectGitHubClient` (GitHub REST + Git Data API in RAM), `LocalGitEngine` via C `libgit2` (`git2` `vendored-libgit2`), `.git/info/exclude` protection, and `materialize_direct_to_local`.
  - `crates/incode-providers`: Implemented `GeminiProvider` (default Gemini Free Tier SSE + function calling), `OpenAiCompatProvider` (OpenRouter + custom OpenAI-compatible SSE), `CliSubprocessProvider` (`stdin`/`stdout` JSON lines), `LocalLlamaProvider` + `FallbackToolParser` + `GgufModelSpec` catalog, and `ProviderRegistry`.
  - `crates/incode-runtime`: Implemented `LocalShellExecutor`, `TerminalSessionManager`, `PRootConfig` command builder, ARM64 `ToolchainPack` catalog, and `RemoteSshTarget` definitions.
  - `crates/incode-bridge`: Implemented shared `AppEngine` and Axum HTTP + WebSocket bridge server serving `/api/*`, `/ws/agent`, `/ws/terminal`, and `ui/dist`.
- **Tauri 2.0 Shell & Mobile Web UI**
  - `src-tauri/`: Configured Tauri 2.0 Mobile host shell forwarding commands to `AppEngine` and emitting `agent-event` updates.
  - `ui/`: Built Vite + TypeScript 5-tab mobile IDE (**Agent**, **Code**, **Files**, **Git**, **Term**) with CodeMirror 6, touch keyboard accessory bar, xterm.js WebSocket terminal, interactive Diff cards, AST symbol search/jump, Brain Swap modal, Keys modal, and Two-Mode GitHub workflow controls.
- **Automated Test Suites**
  - Added integration tests across `incode-core` (5 tests), `incode-index` (2 tests), `incode-git` (3 tests: Axum GitHub mock, bare `libgit2` clone/pull/push/materialize, OAuth Device Flow mock), `incode-providers` (4 tests: fallback parser, Gemini/OpenRouter SSE mocks, Python stdin/stdout CLI pipe, GGUF SHA-256 download/delete), `incode-runtime` (3 tests: shell execution, PRoot binds, `portable-pty` resize/echo), and `incode-bridge` (1 Axum + vault persistence test).
- **Incremental Batch Enhancements**
  - `crates/incode-index`: Added 128-dim local semantic code embeddings (`vector.rs`) and Reciprocal Rank Fusion `search_hybrid` combining AST symbols and vector similarity.
  - `crates/incode-git`: Added `GitHubDeviceFlowClient` (OAuth Device Flow) and `LocalGitEngine::fetch` + `pull_fast_forward`.
  - `crates/incode-providers`: Added `GgufModelManager` for `.gguf` download streaming, SHA-256 verification, listing, and deletion.
  - `crates/incode-runtime`: Upgraded `TerminalSessionManager` to real OS PTY (`portable-pty` ConPTY/`openpty`) with terminal `resize` support and iOS compile guards.
  - `crates/incode-bridge` & `src-tauri`: Added `ConfigVault` persistence (`config.json` + `vault.json`), branch checkout, pull, OAuth, GGUF management, hybrid search, and Tauri PTY command parity (41 Tauri commands).
  - `ui/`: Wired `@tauri-apps/api` dual IPC/HTTP bridge in `ui/src/api.ts`, Voice-to-Prompt (`Mic`), Custom Brain builder, GitHub OAuth Device Flow modal, Git branch/pull/draft controls, and GGUF model manager modal.
  - `.github/workflows/ci.yml`: Added GitHub Actions CI pipeline for UI build, Rust/C tests, Tauri check, and Android NDK `arm64-v8a` check.
- **Branding & Monochrome Design**
  - Replaced initial graphics with the monochrome Incode orbit-dot logo (`docs/assets/incode-logo.svg` and `src-tauri/icons/*`), scaled logo smaller and standardized branding to **Incode IDE**.
  - Redesigned `ui/src/styles.css`, CodeMirror 6 (`HighlightStyle` + `EditorView.theme`), `xterm.js`, `docs/assets/incode-preview.svg`, and `README.md` badges to match Antigravity's strict monochrome charcoal palette (`#141416`, `#1b1b1e`, `#242428`, `#f4f4f5`) with a 3-column tablet/desktop split layout.
- **Runtime, Persistence & Android Native Bridges**
  - `crates/incode-core`: Added persisted `.agent-context/chat_history.json` loading/saving, `reject_pending_patch` / `list_pending_patches`, `tokio_util::sync::CancellationToken` hard turn cancellation immediately aborting stalled streams and awaited tools, `clear_history`, `AgentEvent::UsageUpdated` token usage events, `file_dependencies` + `git_status` agent tools (`10` canonical tools), and dynamic `set_terminal_runner`.
  - `crates/incode-git`: Added `DirectGitHubClient::list_commits`, truncated recursive tree detection/warnings (`WorkspaceInfo.tree_truncated`), `X-RateLimit-Remaining: 0` reset-time error reporting, and HTTP `409`/`422` remote branch conflict detection.
  - `crates/incode-index`: Added `edges_for_file`, `SymbolLookup::file_dependencies`, and SQLite `FTS5` virtual table `code_fts` BM25 lexical search with camelCase/snake_case identifier tokenization fused into `search_hybrid` via RRF (`has_fts5` fallback).
  - `crates/incode-providers`: Added shared `http_retry::send_with_backoff` performing exponential backoff + `Retry-After` retries on HTTP `429`/`502`/`503`/`504` responses across Gemini Free and OpenRouter/OpenAI providers, plus `LlamaServerManager` (`start`, `stop`, `status`, `detect_llama_server_bin`) for managing local `llama-server` GGUF inference.
  - `crates/incode-runtime`: Replaced external `ssh` CLI subprocess in `RemoteSshExecutor` (`ssh.rs`) with pure-Rust `russh` (`ring` backend + `SshAuth` password/PEM/identity file) compatible with Android/iOS sandboxes; added `PRootBootstrapManager` (`proot.rs`) with SHA-256 archive verification and `detect_runtime_capabilities()`.
  - `crates/incode-bridge` & `src-tauri`: Added AI-assisted 2–5 word commit drafting with fallback, `delete_file`, `revert_file`, `file_edges`, `search_text`, `secret_status`, `recent_workspaces`, `restore_last_workspace`, `cancel_agent`, `clear_chat_history`, `llama_status` / `llama_start` / `llama_stop`, `runtime_capabilities`, Direct GitHub recent commits, toolchain pack management, and SSH target persistence & runtime switching (`62` Tauri commands).
  - `native/`: Added Android Kotlin templates (`IncodeAgentService.kt`, `IncodeVaultPlugin.kt`) and C++ CMake bridge (`native/cpp/CMakeLists.txt`, `incode_llama_bridge.h/.cpp`) for ARM64 `llama.cpp` linking.
  - `ui/` & Branding: Refined `incode-logo.svg`, `incode-preview.svg`, `ui/public/favicon.svg`, and `src-tauri/icons/*` to keep the black badge larger with tighter inner orbit-dot padding; added multi-tab Open Buffers preserving unsaved edits across switches, monochrome Find-in-File bar (`Mod-f` / `Find`), startup local workspace auto-restore, `GitHub Direct (Truncated)` warning badge, live topbar context usage pill (`#ctx-pill`), agent **Stop** & **Clear** controls, CodeMirror **Revert** & dependency count badge, Git **Recent Repositories** & **Recent Commits** list, full-text + AST search, explicit confirmation for pushes/remote commits, `Configured`/`Not Set` vault badges + Gemini Free guide, and Runtime capability badges + PRoot install + `llama-server` Run/Stop controls.
  - **Automation & Governance:** Strengthened `AGENTS.md` automatic post-change docs/map/push rules and added `scripts/check-docs-sync.mjs` to GitHub Actions CI (`.github/workflows/ci.yml`) alongside synced `docs/backlog.md`, `docs/architecture.md`, `docs/about-project.md`, `docs/codebase-map.md`, `docs/changelog.md`, and `README.md`.

### Fixed
- Fixed `GitCommitSummary` field mapping (`short_sha` and `message` instead of `sha`/`summary`) in `ui/src/api.ts` and `ui/src/main.ts` so Recent Commits render accurately in the Git tab.
- Resolved a re-entrant `std::sync::Mutex` deadlock in `IndexStore::generate_architecture_summary` (`crates/incode-index/src/store.rs`) by dropping the connection guard before calling `search_symbols_sync`.
- Fixed `AppEngine::select_brain` event forwarding mismatch between `mpsc::Sender<AgentEvent>` and `broadcast::Sender<AgentEvent>` (`crates/incode-bridge/src/engine.rs`).
- Configured `[profile.dev] debug = 0` and `[profile.test] debug = 0` in `Cargo.toml` to prevent multi-gigabyte MSVC debug archive disk exhaustion on Windows.
