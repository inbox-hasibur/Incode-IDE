# Incode IDE — Engineering Backlog

> **Reference:** [architecture.md](./architecture.md) · **Last Synced:** 2026-12-19 (`62` Tauri commands · `27` integration tests)  
> **Priorities:** `P0` = MVP Blocker · `P1` = Core Experience · `P2` = Enhancement / Polish  
> **Status Legend:** `[ ]` Planned · `[~]` In Progress · `[x]` Done

## Progress Overview

| Phase / Milestone | Done | In Progress | Planned | Notes |
| :--- | :---: | :---: | :---: | :--- |
| **Phase 0 — Technical Spikes** | 0 | 0 | 3 | Blocked on local Android SDK / NDK & ARM64 device |
| **Milestone 1 — Core Shell, VFS & Direct GitHub** | 5 | 2 | 0 | UI, VFS, Diffs, RAM Direct Mode, Revert/Delete complete |
| **Milestone 2 — Brain Swap & Knowledge Base** | 9 | 0 | 0 | Tree-sitter, SQLite + edges, Gemini 429 retry, Cancel/Clear |
| **Milestone 3 — Local Storage (`libgit2`) & Git UX** | 3 | 1 | 0 | Host `libgit2` clone/pull/commit/push/commits UI complete |
| **Milestone 4 — Execution (`PRoot` + PTY + SSH)** | 4 | 2 | 0 | Real OS PTY, Remote SSH, PRoot manager, Android Kotlin templates |
| **Milestone 5 — Offline AI (`llama.cpp`) & Vectors** | 2 | 2 | 0 | GGUF manager, GBNF tools, RRF vectors, `native/cpp/` CMake ready |
| **Milestone 6 — Guardrails & CI/CD** | 4 | 0 | 0 | Approvals, Rollback, Voice, 27 integration tests, GitHub CI |

---

## Phase 0 — Technical Spikes & Risk Validation

> Resolve high-risk native mobile build and OS policy constraints on physical mobile toolchains. *(Host checks + `.github/workflows/ci.yml` NDK compile validation already wired; device execution pending Android SDK/device.)*

- [ ] **SPIKE-01** (`P0`, `src-tauri` / `native`) **Tauri 2.0 Mobile + NDK Native Core Linking**
  - **Goal:** Prove end-to-end APK boot and FFI linking of `libincode_core.so` + C libraries (`libgit2`, `tree-sitter`, `sqlite3`) for `aarch64-linux-android`.
  - **Acceptance Criteria:** Debug APK boots on physical ARM64 Android device and executes a round-trip Rust FFI call creating an in-memory SQLite table and Tree-sitter parse tree.

- [ ] **SPIKE-02** (`P0`, `incode-runtime`) **Android `W^X` / `targetSdk` `execve` Validation for PRoot**
  - **Goal:** Test `PRoot` + ARM64 ELF execution under modern Android SELinux rules (`filesDir` vs `nativeLibraryDir` `jniLibs` packaging vs `targetSdk`) to lock down the distribution strategy (Play Store track vs. Sideload/GitHub APK track).
  - **Acceptance Criteria:** Documented decision record confirming how `clang` / `python` execute without root on Android 13–16, including fallback boundaries for Play Store builds.

- [ ] **SPIKE-03** (`P1`, `incode-providers` / `native`) **`llama.cpp` Mobile Memory & Speed Benchmark**
  - **Goal:** Cross-compile `native/cpp/` + `llama.cpp` with ARM64 NEON (+ Vulkan probe) and benchmark `Qwen2.5-Coder-1.5B-Instruct` and `3B` (`Q4_K_M`) on an 8 GB RAM phone.
  - **Acceptance Criteria:** Measure peak RSS, cold-load latency, tokens/sec, and reliable GBNF grammar-constrained JSON tool call output without OS OOM kill.

---

## Milestone 1 — Core Shell, VFS & Direct GitHub Mode (Zero-Storage MVP)

> **Milestone Goal:** Open any GitHub repo with zero local clone storage, browse and edit files comfortably on a phone screen, inspect diffs, and commit directly to a remote branch.

### Workspace & App Shell
- [~] **INC-101** (`P0`, `repo`) **Initialize Cargo Workspace & Tauri 2.0 Mobile Project**
  - Created 6 workspace crates (`incode-core`, `incode-providers`, `incode-git`, `incode-index`, `incode-runtime`, `incode-bridge`), `src-tauri/` (`62` commands), `native/` templates, and `ui/`, plus startup `restore_last_workspace` support. *(Host workspace + Tauri shell check verified; `cargo tauri android init` pending local SDK.)*
- [x] **INC-102** (`P0`, `ui`) **Responsive Mobile IDE Shell & Navigation**
  - Monochrome Antigravity theme (`#141416`, `#1b1b1e`, `#f4f4f5`) with bottom tab bar (**Agent**, **Code**, **Files**, **Git**, **Term**), 3-column desktop/tablet split (`@media (min-width: 960px)`), topbar repo/mode/brain/`#ctx-pill`/`Web Mode` pills, multi-tab Open Buffers preserving edits, 1-tap Recent Repositories, flagship showcase & OS-aware download page (`landing.html`, `vercel.json`), and pure-browser `WebBackend` (`/ide`).
- [x] **INC-103** (`P0`, `ui`) **CodeMirror 6 Touch Editor & Keyboard Accessory Bar**
  - Monochrome syntax highlighting (`@lezer/highlight`), mobile IME hardening (`autocorrect="off"`, `autocapitalize="off"`, `spellcheck="false"`), `Mod-s` save, `Mod-f` / `Find` monochrome search bar, `Ctrl/Cmd+Enter` agent shortcuts, `Revert` discard button, AST symbol + dependency count dropdown, modular `editorModule.ts` WebView buffer recovery across process kills, and `window.visualViewport`-pinned touch accessory bar (`Tab`, `{}`, `()`, `[]`, `=>`, `;`, `/`, `Undo`, `Redo`).

### Virtual Filesystem & Direct GitHub Mode
- [x] **INC-104** (`P0`, `incode-core`) **Unified `VfsProvider` Trait & Dirty Buffer Overlay**
  - Async `RamVfs` + `LocalVfs` supporting `list_files`, `read_file`, `write_file`, `delete_file`, `revert_file`, `dirty_changes`, and `search_text`, wired to UI `+` create, `x` delete, `Revert`, and combined Files AST + Full-Text search.
- [~] **INC-105** (`P0`, `src-tauri`) **Secure Credential Vault (Keystore / Keychain)**
  - Implemented injectable `SecretStore` trait (`get`, `set`, `delete`, `status`), desktop `ConfigVault` (`config.json` + `0600` `vault.json`), mobile port isolation (`incode-bridge` HTTP/WS server excluded on Android/iOS builds), safe boolean `secret_status` badges (`Configured` / `Not Set`), GitHub OAuth Device Flow, and `@TauriPlugin`/`@Command` Android Keystore AES-256-GCM Kotlin plugin (`native/android/IncodeVaultPlugin.kt`); Android/iOS native plugin wiring init pending mobile SDK.
- [x] **INC-106** (`P0`, `incode-git`) **Direct GitHub Mode — Tree, Commits & Lazy Blob Loader**
  - Recursive Git Tree API loader (`GET /repos/{owner}/{repo}/git/trees/{sha}?recursive=1`) with truncated large-repo detection, `X-RateLimit-Remaining: 0` reset guidance, HTTP `409`/`422` remote branch conflict detection, remote branch commit history (`DirectGitHubClient::list_commits`), and lazy base64 blob caching into `RamVfs`.
- [x] **INC-107** (`P0`, `incode-git`) **Direct GitHub Mode — Diff View & Remote Branch Commit**
  - Unified diffs (`similar`) comparing dirty RAM buffers against base SHAs + atomic remote commits via GitHub Git Data API (Blobs -> Tree -> Commit -> Update Ref).

---

## Milestone 2 — Brain Swap, Unified Providers & Knowledge Base (Agentic MVP)

> **Milestone Goal:** Run an Antigravity-style coding agent inside the IDE using Gemini Free API by default, and hot-swap mid-task to OpenRouter models without losing project context.

### Knowledge Base & AST Indexing (`incode-index`)
- [x] **INC-201** (`P0`, `incode-index`) **Tree-sitter C Multi-Language Parser Integration**
  - Embedded C Tree-sitter grammars for Rust, TypeScript/TSX/JS, Python, and C across both `RamVfs` and `LocalVfs`.
- [x] **INC-202** (`P0`, `incode-index`) **SQLite Symbol & Dependency Index (`symbol_index.db`)**
  - Persists SHA-256 file hashes, AST symbols, `edges` (`edges_for_file` query exposed to bridge/Tauri/UI), and `vec_chunks` inside SQLite transactions with incremental re-indexing.
- [x] **INC-203** (`P0`, `incode-core`) **`.agent-context/` Manager & Secret Scrubber**
  - Manages `architecture.md`, `session_ledger.md`, `git_summary.txt`, and redacted `.agent-context/chat_history.json` (`SecretRedactor`).

### Unified AI Router & Brain Swap (`incode-providers`)
- [x] **INC-204** (`P0`, `incode-providers`) **Unified `ModelProvider` Trait & Tool Schema Normalizer**
  - Normalized streaming events and 10 canonical tools (`read_file`, `write_file`, `apply_diff`, `list_dir`, `search_text`, `search_ast`, `file_dependencies`, `git_status`, `git_diff`, `run_terminal`) plus shared HTTP `429`/`502`/`503`/`504` backoff (`http_retry.rs`).
- [x] **INC-205** (`P0`, `incode-providers`) **Google Gemini API Free Tier Provider (Default)**
  - Google AI Studio REST/SSE client with function calling, token usage tracking, exponential backoff + `Retry-After` handling on rate limits, and a 2-step **Keys** setup guide.
- [x] **INC-206** (`P0`, `incode-providers`) **OpenRouter & OpenAI-Compatible Provider**
  - OpenRouter streaming + custom endpoints (Ollama / LM Studio / vLLM / Groq) with retry backoff and Custom Brain UI builder.
- [x] **INC-207** (`P0`, `incode-core`) **Context Capsule Packer & Seamless Brain Swap**
  - Model-aware token budget packer + automatic `AgentEvent::BrainSwapped` Context Capsule injection when swapping providers mid-task.

### Agentic Loop & Mobile Chat UX
- [x] **INC-208** (`P0`, `incode-core`) **Async Agent ReAct Loop, Cancellation & Diff Proposal Engine**
  - Multi-step tool execution, snapshot checkpoints, cooperative `AgentSession::cancel_turn` (**Stop** button), `clear_history` (**Clear** button), and persisted history restoration.
- [x] **INC-209** (`P0`, `ui`) **Mobile Agent Chat & Interactive Diff Cards**
  - Streaming assistant responses, tool pills, and collapsible Diff Cards with **Apply**, **Reject**, and **Open File** actions.

---

## Milestone 3 — Local Storage Mode (`libgit2`) & Dual-Mode Sync

> **Milestone Goal:** Let users with phone storage pull full repositories locally, work completely offline like on a PC, inspect local `git diff`, commit, and push.

- [~] **INC-301** (`P1`, `incode-git`) **Cross-Compile & Integrate `libgit2` via `git2` Crate**
  - Split `reqwest` TLS (`default-tls` Windows, `rustls-tls` non-Windows/NDK); host `vendored-libgit2` verified and `incode-git` added to CI `android-ndk-check` (`cargo ndk -t arm64-v8a check`); physical device `libssh2` verification pending NDK/device.
- [x] **INC-302** (`P1`, `incode-git`) **`LocalGitProvider` Operations**
  - Shallow `--depth 1` `clone`, `fetch`, `pull_fast_forward`, `branches`, `checkout_branch`, `status`, `diff_workdir`, `stage_and_commit`, `push`, and `recent_commits`.
- [x] **INC-303** (`P1`, `incode-core` / `ui`) **Two-Mode Repository Toggle & Materialization**
  - **Direct GitHub** vs **Local Storage** selector + **"Clone Locally"** materialization preserving dirty RAM edits.
- [x] **INC-304** (`P1`, `incode-git`) **Git Panel UI & `.agent-context/` Hygiene**
  - Status entries, unified diff preview, Recent Commits list, Branch selector / `+ Branch`, Pull, AI-drafted 2–5 word `Draft` commit button, explicit push/remote-commit confirmation, and `.git/info/exclude` protection.

---

## Milestone 4 — Local Execution (`PRoot` + PTY), Self-Healing & CLI Agents

> **Milestone Goal:** Give the AI agent and user a real terminal and compiler toolchain on Android so code can be compiled, tested, and self-healed directly on-device (plus SSH offload for iOS / heavy builds).

- [x] **INC-401** (`P1`, `incode-runtime` / `ui`) **Rust PTY & `xterm.js` Mobile Terminal**
  - Real OS PTY (`portable-pty`: ConPTY / `openpty`, iOS compile guards), `FitAddon` resize sync, and soft touch keys (`ls`, `git status`, `Ctrl+C`, `Tab`).
- [~] **INC-402** (`P1`, `src-tauri`) **Android Foreground Service for Agent & Build Persistence**
  - Implemented Kotlin template `native/android/IncodeAgentService.kt` (`FOREGROUND_SERVICE_DATA_SYNC`); Android manifest wiring after `cargo tauri android init` pending Android SDK.
- [~] **INC-403** (`P1`, `incode-runtime`) **Android `PRoot` Bootstrap & On-Demand ARM64 Toolchains**
  - `PRootConfig` command builder, `PRootBootstrapManager` (download + SHA-256 verification + removal), `detect_runtime_capabilities()`, and UI install/remove/capability badges implemented; physical Android `execve` verification pending device.
- [x] **INC-404** (`P1`, `incode-core`) **`run_terminal` Agent Tool & Self-Healing Build Loop**
  - Bounded command execution gated by `ApprovalPolicy::FullAutonomous`, returning exit codes and output to the agent.
- [x] **INC-405** (`P1`, `incode-providers`) **CLI Subprocess AI Provider (`stdin`/`stdout`)**
  - `CliSubprocessProvider` piping `incode.cli.v1` JSON lines or `<tool_call>` XML fallback streams over `stdin`/`stdout`.
- [x] **INC-406** (`P1`, `incode-runtime`) **Remote SSH Execution & Terminal Backend (iOS + Offload)**
  - Pure-Rust `russh` `RemoteSshExecutor` (`ring` crypto, `SshAuth` password/PEM/identity file, zero external `ssh` binary dependency on Android/iOS sandboxes), SSH target persistence in `ConfigVault`, live `AgentSession` runner switching, and UI SSH manager.

---

## Milestone 5 — Offline Zero-Login Local AI (`llama.cpp`) & Vector Search (`sqlite-vec`)

> **Milestone Goal:** Enable completely offline, zero-login coding assistance on device hardware and upgrade knowledge-base retrieval with hybrid vector + AST search.

- [~] **INC-501** (`P1`, `incode-providers` / `native`) **`llama.cpp` C/C++ Build & Rust FFI Bindings**
  - `LocalLlamaProvider` HTTP/`llama-server` bridge + managed `LlamaServerManager` (`start`/`stop`/`status`, UI **Run**/**Stop**) + `detect_runtime_capabilities().has_llama_server` + C/C++ CMake bridge (`native/cpp/CMakeLists.txt`, `incode_llama_bridge.h/.cpp`) prepared; compiling `third_party/llama.cpp` inside Android APK pending NDK.
- [x] **INC-502** (`P1`, `ui` / `incode-providers`) **GGUF Model Manager**
  - `GgufModelManager` (`list_installed`, streaming `.part` download + SHA-256 check, `delete_model`) and UI download/delete manager.
- [x] **INC-503** (`P1`, `incode-providers`) **`LocalLlamaCpp` Provider + Grammar-Constrained Tool Calling**
  - `FallbackToolParser` (`<tool_call>`) and `gbnf_tool_grammar()` enabling small local GGUF models to drive workspace tools.
- [~] **INC-504** (`P2`, `incode-index`) **`sqlite-vec` Hybrid Semantic + FTS5 + AST Retrieval**
  - SQLite `FTS5` BM25 lexical table (`code_fts` with identifier tokenization & `has_fts5` fallback) + 128-dim code subword/trigram embeddings (`vec_chunks.embedding`) fused with AST symbols via RRF `search_hybrid`; C `sqlite-vec` `vec0` extension load hook pending NDK CMake.

---

## Milestone 6 — Guardrails, Performance & Release Readiness

> **Milestone Goal:** Harden security, mobile UX speed, battery/thermal behavior, and automated CI/CD for public distribution.

- [x] **INC-601** (`P1`, `incode-core`) **Tiered Approval Policies & Instant Rollback Checkpoints**
  - `ApprovalPolicy` (`AutoApplyEdits`, `ProposeDiffs`, `FullAutonomous`), explicit push/remote-commit confirm dialogs, and `FileSnapshot` rollback stack.
- [x] **INC-602** (`P2`, `ui`) **Voice-to-Prompt & Mobile Quick Actions**
  - `SpeechRecognition` Voice-to-Prompt (`Mic`), slash chips (`/arch`, `/diff`, `/review`, `/fix`, `/test`), AI commit draft (`Draft`), and `Mod-s` / `Ctrl+Enter` shortcuts.
- [x] **INC-603** (`P1`, `incode-core` / `ci`) **Automated Test Suite & Mocked Integration Harness**
  - **27 integration tests** covering VFS/Revert, `SecretRedactor`, Brain Swap & `chat_history.json` persistence, `CancellationToken` hard turn abort, `ProposeDiffs` rejection, Tree-sitter AST + SQLite `FTS5` BM25 + dependency edges + hybrid vector search, Direct GitHub truncation/rate-limit/422 + OAuth mocks, `libgit2` pull/push, Gemini 429 retry + OpenRouter SSE mocks, CLI piping, GGUF SHA-256 manager, `LocalLlamaProvider` `<tool_call>` SSE parsing, `portable-pty`, `PRootBootstrapManager`, loopback pure-Rust `russh` SSH, injectable mobile `SecretStore` & WebView `WorkspaceViewState` restart recovery, secret status, runtime capabilities, and Axum routes.
- [x] **INC-604** (`P2`, `ci`) **CI/CD Build, Docs Sync & Release Pipeline**
  - `.github/workflows/ci.yml` running `scripts/check-docs-sync.mjs`, UI build, Rust+C tests, `incode-tauri` check, and Android NDK `arm64-v8a` cross-compile checks.
