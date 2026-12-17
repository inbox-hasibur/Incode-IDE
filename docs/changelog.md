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
  - Added integration tests across `incode-core` (5 tests), `incode-index` (2 tests), `incode-git` (2 tests with Axum GitHub mock & local bare `libgit2` repo), `incode-providers` (3 tests with Gemini/OpenRouter SSE mocks & Python stdin/stdout CLI pipe), `incode-runtime` (2 tests), and `incode-bridge` (1 Axum API test).

### Fixed
- Resolved a re-entrant `std::sync::Mutex` deadlock in `IndexStore::generate_architecture_summary` (`crates/incode-index/src/store.rs`) by dropping the connection guard before calling `search_symbols_sync`.
- Fixed `AppEngine::select_brain` event forwarding mismatch between `mpsc::Sender<AgentEvent>` and `broadcast::Sender<AgentEvent>` (`crates/incode-bridge/src/engine.rs`).
- Configured `[profile.dev] debug = 0` and `[profile.test] debug = 0` in `Cargo.toml` to prevent multi-gigabyte MSVC debug archive disk exhaustion on Windows.
