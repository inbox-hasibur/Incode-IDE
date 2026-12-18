# Incode IDE — Engineering Backlog

> **Reference:** [architecture.md](./architecture.md)  
> **Priorities:** `P0` = MVP Blocker · `P1` = Core Experience · `P2` = Enhancement / Polish  
> **Status Legend:** `[ ]` Planned · `[~]` In Progress · `[x]` Done

---

## Phase 0 — Technical Spikes & Risk Validation

> Resolve high-risk native mobile build and OS policy constraints before scaling feature work.

- [ ] **SPIKE-01** (`P0`, `src-tauri` / `native`) **Tauri 2.0 Mobile + NDK Native Core Linking**
  - **Goal:** Prove end-to-end compilation of a Rust workspace (`libincode_core.so`) linking C libraries (`libgit2`, `tree-sitter`, `sqlite3` + `sqlite-vec`) for `aarch64-linux-android` via Android NDK and loading inside Tauri 2.0 Android WebView.
  - **Acceptance Criteria:** Debug APK boots on physical ARM64 Android device and executes a round-trip Rust FFI call creating an in-memory SQLite table and Tree-sitter parse tree.

- [ ] **SPIKE-02** (`P0`, `incode-runtime`) **Android `W^X` / `targetSdk` `execve` Validation for PRoot**
  - **Goal:** Test `PRoot` + ARM64 ELF execution under modern Android SELinux rules (`filesDir` vs `nativeLibraryDir` `jniLibs` packaging vs `targetSdk`) to lock down the distribution strategy (Play Store track vs. Sideload/GitHub APK track).
  - **Acceptance Criteria:** Documented decision record confirming how `clang` / `python` execute without root on Android 13–16, including fallback boundaries for Play Store builds.

- [ ] **SPIKE-03** (`P1`, `incode-providers` / `native`) **`llama.cpp` Mobile Memory & Speed Benchmark**
  - **Goal:** Cross-compile `llama.cpp` with ARM64 NEON (+ Vulkan probe) and benchmark `Qwen2.5-Coder-1.5B-Instruct` and `3B` (`Q4_K_M`) on an 8 GB RAM phone.
  - **Acceptance Criteria:** Measure peak RSS, cold-load latency, tokens/sec, and reliable GBNF grammar-constrained JSON tool call output without OS OOM kill.

---

## Milestone 1 — Core Shell, VFS & Direct GitHub Mode (Zero-Storage MVP)

> **Milestone Goal:** Open any GitHub repo with zero local clone storage, browse and edit files comfortably on a phone screen, inspect diffs, and commit directly to a remote branch.

### Workspace & App Shell
- [~] **INC-101** (`P0`, `repo`) **Initialize Cargo Workspace & Tauri 2.0 Mobile Project**
  - Create workspace crates (`incode-core`, `incode-providers`, `incode-git`, `incode-index`, `incode-runtime`, `incode-bridge`), `src-tauri/`, and `ui/`. *(Host workspace + Tauri 2.0 shell check verified; Android NDK/iOS target compilation pending SDK setup.)*
- [x] **INC-102** (`P0`, `ui`) **Responsive Mobile IDE Shell & Navigation**
  - Bottom tab bar / swipeable panels: **Agent**, **Code**, **Files**, **Git**, **Terminal**.
  - Top status pill showing `[Model | Context % | GitHub Direct / Local Mode]`.
- [x] **INC-103** (`P0`, `ui`) **CodeMirror 6 Touch Editor & Keyboard Accessory Bar**
  - Configure CodeMirror 6 with touch-friendly line selection, syntax highlighting, line numbers, and viewport virtual scrolling.
  - Pin custom programming bar above the soft keyboard (`Tab`, `{`, `}`, `(`, `)`, `[`, `]`, `=>`, `;`, `/`, `Esc`, Undo/Redo, Accept/Reject Hunk).

### Virtual Filesystem & Direct GitHub Mode
- [x] **INC-104** (`P0`, `incode-core`) **Unified `VfsProvider` Trait & Dirty Buffer Overlay**
  - Define async trait for `list_dir`, `read_file`, `write_file`, `stat`, and `search`.
  - Track unsaved/modified buffers in an overlay so diffs and AI tools see live edits before committing.
- [~] **INC-105** (`P0`, `src-tauri`) **Secure Credential Vault (Keystore / Keychain)**
  - Store GitHub OAuth/PAT and AI API keys exclusively in Android Keystore / iOS Keychain. *(Implemented `ConfigVault`, GitHub OAuth Device Flow, and Android Keystore AES-256-GCM Kotlin bridge `native/android/IncodeVaultPlugin.kt`; Android/iOS project init pending mobile SDK.)*
- [x] **INC-106** (`P0`, `incode-git`) **Direct GitHub Mode — Tree & Lazy Blob Loader**
  - Fetch repo tree via GitHub REST API (`GET /repos/{owner}/{repo}/git/trees/{sha}?recursive=1`) using `reqwest` + `tokio`.
  - Lazily fetch file blobs on open into an in-memory LRU cache (with optional bounded disk metadata cache) and handle binary/large-file guards cleanly.
- [x] **INC-107** (`P0`, `incode-git`) **Direct GitHub Mode — Diff View & Remote Branch Commit**
  - Generate unified diffs (`similar` crate) comparing dirty RAM buffers against base blob SHAs.
  - Commit changes to an existing or new branch atomically via GitHub Git Data API (Create Blobs -> Create Tree -> Create Commit -> Update Ref) with conflict detection.

---

## Milestone 2 — Brain Swap, Unified Providers & Knowledge Base (Agentic MVP)

> **Milestone Goal:** Run an Antigravity-style coding agent inside the IDE using Gemini Free API by default, and hot-swap mid-task to OpenRouter models without losing project context.

### Knowledge Base & AST Indexing (`incode-index`)
- [x] **INC-201** (`P0`, `incode-index`) **Tree-sitter C Multi-Language Parser Integration**
  - Bundle core Tree-sitter grammars (TypeScript/JS, Rust, Python, C) and expose AST extraction over `VfsProvider` (works in both RAM Direct mode and Local mode).
- [x] **INC-202** (`P0`, `incode-index`) **SQLite Symbol & Dependency Index (`symbol_index.db`)**
  - Persist file SHA-256 hashes, extracted symbols (functions, structs/classes, signatures, line ranges), and import/call edges.
  - Implement incremental re-indexing when buffers change.
- [x] **INC-203** (`P0`, `incode-core`) **`.agent-context/` Manager & Secret Scrubber**
  - Maintain `architecture.md`, `session_ledger.md`, and rolling `git_summary.txt`.
  - Add outbound secret redaction filter (API keys, `.env` secrets, private keys) before context leaves device.

### Unified AI Router & Brain Swap (`incode-providers`)
- [x] **INC-204** (`P0`, `incode-providers`) **Unified `ModelProvider` Trait & Tool Schema Normalizer**
  - Define normalized streaming responses (text delta, reasoning delta, tool call, token usage) and canonical tool definitions (`read_file`, `write_file`, `apply_diff`, `list_dir`, `search_text`, `search_ast`, `git_diff`).
- [x] **INC-205** (`P0`, `incode-providers`) **Google Gemini API Free Tier Provider (Default)**
  - Implement Google AI Studio REST/SSE client with native function calling, token usage streaming, `Retry-After` / exponential backoff on HTTP 429/503, and a guided Keys setup panel in UI.
- [x] **INC-206** (`P0`, `incode-providers`) **OpenRouter & OpenAI-Compatible Provider**
  - Implement OpenRouter streaming + tool-calling client (supporting Claude, GPT, DeepSeek, Qwen) and custom Base URL support (Ollama / LM Studio / Groq).
- [x] **INC-207** (`P0`, `incode-core`) **Context Capsule Packer & Seamless Brain Swap**
  - Build model-aware token budget packer (pinned `.agent-context/`, open editor viewport, `search_ast` hits, rolling turn summary).
  - Trigger automatic Context Capsule injection whenever the user swaps active provider/model mid-session.

### Agentic Loop & Mobile Chat UX
- [x] **INC-208** (`P0`, `incode-core`) **Async Agent ReAct Loop & Diff Proposal Engine**
  - Execute multi-step tool calls with loop/iteration caps, cancellation support, and checkpoint snapshots before file mutations.
- [x] **INC-209** (`P0`, `ui`) **Mobile Agent Chat & Interactive Diff Cards**
  - Render streaming thoughts/responses, tool activity pills, and collapsible diff cards with one-tap **Apply**, **Reject**, and **Inspect in CodeMirror 6**.

---

## Milestone 3 — Local Storage Mode (`libgit2`) & Dual-Mode Sync

> **Milestone Goal:** Let users with phone storage pull full repositories locally, work completely offline like on a PC, inspect local `git diff`, commit, and push.

- [~] **INC-301** (`P1`, `incode-git`) **Cross-Compile & Integrate `libgit2` via `git2` Crate**
  - Wire TLS (`rustls`/`openssl`) + optional `libssh2` for Android NDK and iOS targets. *(Host `vendored-libgit2` compiled and tested; Android NDK TLS/`libssh2` build pending NDK.)*
- [x] **INC-302** (`P1`, `incode-git`) **`LocalGitProvider` Operations**
  - Implement `clone` (including shallow `--depth 1`), `fetch`, `pull` (`pull_fast_forward`), `branch`/`checkout`, `status`, `diff`, `stage`, `commit`, and `push` via `git2`, plus branch/pull controls in UI.
- [x] **INC-303** (`P1`, `incode-core` / `ui`) **Two-Mode Repository Toggle & Materialization**
  - Add **Direct GitHub** vs **Local Storage** mode selector on repo open and in repo settings.
  - Support **"Clone Locally"** (preserving dirty RAM buffers into the new local clone).
- [x] **INC-304** (`P1`, `incode-git`) **Git Panel UI & `.agent-context/` Hygiene**
  - Mobile Git tab for status list, unified diff preview, commit message input, and commit/push controls.
  - Auto-add `.agent-context/` and `symbol_index.db` to `.git/info/exclude`.

---

## Milestone 4 — Local Execution (`PRoot` + PTY), Self-Healing & CLI Agents

> **Milestone Goal:** Give the AI agent and user a real terminal and compiler toolchain on Android so code can be compiled, tested, and self-healed directly on-device (plus SSH offload for iOS / heavy builds).

- [x] **INC-401** (`P1`, `incode-runtime` / `ui`) **Rust PTY & `xterm.js` Mobile Terminal**
  - Upgraded `TerminalSessionManager` to real OS PTY (`portable-pty`: ConPTY on Windows, `openpty` on Unix/Android) with terminal resize sync (`FitAddon` <-> `resize`) and soft control keys (`Ctrl+C`, `Tab`, `ls`, `git status`).
- [~] **INC-402** (`P1`, `src-tauri`) **Android Foreground Service for Agent & Build Persistence**
  - Implemented Kotlin service template `native/android/IncodeAgentService.kt` (`FOREGROUND_SERVICE_DATA_SYNC` with ongoing progress & Stop action); manifest wiring after `cargo tauri android init` pending Android SDK.
- [~] **INC-403** (`P1`, `incode-runtime`) **Android `PRoot` Bootstrap & On-Demand ARM64 Toolchains**
  - `PRootConfig` command builder, `PRootBootstrapManager` (streaming download + SHA-256 verification + removal), and UI toolchain panel implemented; physical Android `execve` verification pending device/NDK.
- [x] **INC-404** (`P1`, `incode-core`) **`run_terminal` Agent Tool & Self-Healing Build Loop**
  - Execute workspace commands bounded by timeout & output limit, gated by `ApprovalPolicy::FullAutonomous`, returning exit code + diagnostics to the agent loop.
- [x] **INC-405** (`P1`, `incode-providers`) **CLI Subprocess AI Provider (`stdin`/`stdout`)**
  - Spawn external CLI coding agents and bridge prompts, workspace context, and tool requests over structured `stdin`/`stdout` JSON or `<tool_call>` fallback streams.
- [x] **INC-406** (`P1`, `incode-runtime`) **Remote SSH Execution & Terminal Backend (iOS + Offload)**
  - Implemented `RemoteSshExecutor` (`TerminalRunner` via OpenSSH `BatchMode`), `ConfigVault` SSH target persistence, dynamic runtime switching in `AgentSession`, and UI SSH target manager.

---

## Milestone 5 — Offline Zero-Login Local AI (`llama.cpp`) & Vector Search (`sqlite-vec`)

> **Milestone Goal:** Enable completely offline, zero-login coding assistance on device hardware and upgrade knowledge-base retrieval with hybrid vector + AST search.

- [~] **INC-501** (`P1`, `incode-providers` / `native`) **`llama.cpp` C/C++ Build & Rust FFI Bindings**
  - `LocalLlamaProvider` HTTP/`llama-server` bridge implemented; in-process C++ FFI (`llama.cpp` NEON/Vulkan/Metal) pending CMake + Android NDK toolchain.
- [x] **INC-502** (`P1`, `ui` / `incode-providers`) **GGUF Model Manager**
  - Implemented `GgufModelManager` (`list_installed`, streaming `download_and_verify` with SHA-256 verification and `.part` rollback, `delete_model`) and wired UI download/delete manager.
- [x] **INC-503** (`P1`, `incode-providers`) **`LocalLlamaCpp` Provider + Grammar-Constrained Tool Calling**
  - Implemented `FallbackToolParser` (`<tool_call>`) and GBNF grammar snippet so small local models invoke workspace tools through the unified loop.
- [~] **INC-504** (`P2`, `incode-index`) **`sqlite-vec` Hybrid Semantic + AST Retrieval**
  - Implemented 128-dim code identifier/trigram embeddings persisted in `vec_chunks.embedding` + RRF `search_hybrid` (`SymbolLookup`); native C `sqlite-vec` `vec0` extension hook pending CMake/NDK.

---

## Milestone 6 — Guardrails, Performance & Release Readiness

> **Milestone Goal:** Harden security, mobile UX speed, battery/thermal behavior, and automated CI/CD for public distribution.

- [x] **INC-601** (`P1`, `incode-core`) **Tiered Approval Policies & Instant Rollback Checkpoints**
  - `ApprovalPolicy` (`AutoApplyEdits`, `ProposeDiffs`, `FullAutonomous`) and `FileSnapshot` rollback stack implemented and wired to the UI.
- [x] **INC-602** (`P2`, `ui`) **Voice-to-Prompt & Mobile Quick Actions**
  - Added Web Speech `SpeechRecognition` Voice-to-Prompt (`Mic`), quick slash chips (`/arch`, `/diff`, `/review`, `/fix`, `/test`), and commit message draft generator (`Draft`).
- [x] **INC-603** (`P1`, `incode-core` / `ci`) **Automated Test Suite & Mocked Integration Harness**
  - Automated integration suites (23 tests) covering VFS, SecretRedactor, Brain Swap & `chat_history.json` persistence, cooperative turn cancellation, `ProposeDiffs` patch rejection, Tree-sitter + SQLite + hybrid vector indexing, Direct GitHub API & OAuth Device Flow mocks, `libgit2` pull/push, Gemini 429 retry + OpenRouter SSE mocks, CLI subprocess piping, GGUF SHA-256 manager, `portable-pty` shell execution, `PRootBootstrapManager`, `RemoteSshExecutor`, recent workspaces, full-text search, secret status, and Axum bridge endpoints.
- [x] **INC-604** (`P2`, `ci`) **CI/CD Build & Release Pipeline**
  - Added `.github/workflows/ci.yml` running UI TypeScript/Vite build, Rust+C integration tests, Tauri check, and Android NDK `arm64-v8a` cross-compile checks.
