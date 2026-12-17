# Incode IDE — Codebase Map

> **Purpose:** Complete structural, dependency, data-flow, and debugging map of **Incode IDE**. Share this file with any developer or AI assistant to locate bugs, trace execution paths, and plan changes without reading the entire repository.
> **Maintenance Rule:** Keep this file synchronized after every code change (see [AGENTS.md](../AGENTS.md)).

---

## 1. Repository File Tree

```text
Incode-IDE/
├── AGENTS.md                               # Mandatory AI & contributor workflow, doc-sync, and commit rules
├── Cargo.toml                              # Workspace manifest + dev/test debug=0 profile
├── README.md                               # Visitor-friendly project showcase, badges, preview, quick-start
├── .gitignore                              # Excludes target/, node_modules/, ui/dist/, src-tauri/gen/, *.db, .agent-context/
│
├── docs/
│   ├── about-project.md                    # Problems, solutions, non-tech & tech summary
│   ├── architecture.md                     # Full system specification, platform constraints, security
│   ├── assets/
│   │   ├── incode-logo.svg                 # Vector app mark rendered in README.md
│   │   └── incode-preview.svg              # Mobile UI & decoupled Rust+C overview visual
│   ├── backlog.md                          # Phased roadmap (SPIKE-01..03, INC-101..604)
│   ├── changelog.md                        # Chronological log of implemented features and fixes
│   └── codebase-map.md                     # This file
│
├── crates/
│   ├── incode-core/                        # Foundation crate: VFS, diffs, .agent-context/, ReAct agent loop
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs                      # Public re-exports
│   │   │   ├── error.rs                    # IncodeError enum + Result<T>
│   │   │   ├── vfs.rs                      # VfsProvider trait, RamVfs, LocalVfs, normalize_rel_path, sha256_hex
│   │   │   ├── diff.rs                     # compute_diff, apply_search_replace (similar crate)
│   │   │   ├── context.rs                  # SecretRedactor, AgentContextStore, ContextCapsule::compile
│   │   │   └── agent.rs                    # AgentModel trait, canonical_tools, AgentSession, ApprovalPolicy
│   │   └── tests/core_tests.rs             # 5 tests: path jail, redactor, RamVfs, LocalVfs, Brain Swap
│   │
│   ├── incode-index/                       # C Tree-sitter AST parsers + C SQLite symbol/edge store
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── parser.rs                   # LanguageKind, parse_source (Rust, TS/TSX/JS, Python, C)
│   │   │   └── store.rs                    # IndexStore (symbol_index.db), SymbolLookup impl
│   │   └── tests/index_tests.rs            # 2 tests: 4-language Tree-sitter parsing, incremental RamVfs SQLite indexing
│   │
│   ├── incode-git/                         # Two-Mode GitHub engine: Direct RAM API + local C libgit2
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── types.rs                    # RepoMode, GitHubRepoRef, GitStatusEntry, GitBranchInfo, GitCommitSummary
│   │   │   ├── github_direct.rs            # DirectGitHubClient, GitHubBlobLoader, atomic Git Data API commit
│   │   │   └── local_git.rs                # LocalGitEngine (git2/libgit2), materialize_direct_to_local
│   │   └── tests/git_tests.rs              # 2 tests: Axum GitHub mock commit, bare-repo libgit2 clone/push/materialize
│   │
│   ├── incode-providers/                   # Swappable AI brain implementations & registry
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── gemini.rs                   # GeminiProvider (Google AI Studio SSE + functionCall/functionResponse)
│   │   │   ├── openai_compat.rs            # OpenAiCompatProvider (OpenRouter + custom OpenAI SSE + tool_calls)
│   │   │   ├── cli_agent.rs                # CliSubprocessProvider (incode.cli.v1 stdin/stdout JSON lines)
│   │   │   ├── llama_local.rs              # LocalLlamaProvider, FallbackToolParser, curated_gguf_models
│   │   │   └── registry.rs                 # ProviderRegistry, BrainProfile, ProviderKind
│   │   └── tests/provider_tests.rs         # 3 tests: fallback parser, Gemini+OpenRouter SSE mocks, CLI stdin/stdout
│   │
│   ├── incode-runtime/                     # Command runner, interactive shell sessions, Android PRoot & SSH specs
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── runner.rs                   # LocalShellExecutor (TerminalRunner impl), TerminalSessionManager
│   │   │   └── proot.rs                    # PRootConfig, available_toolchains, RemoteSshTarget
│   │   └── tests/runtime_tests.rs          # 2 tests: shell command execution, PRoot bind args
│   │
│   └── incode-bridge/                      # Shared AppEngine + Axum HTTP/WS server serving UI
│       ├── Cargo.toml
│       ├── src/
│       │   ├── lib.rs
│       │   ├── engine.rs                   # AppEngine, ActiveWorkspace, WorkspaceInfo
│       │   ├── server.rs                   # Axum router (/api/*, /ws/agent, /ws/terminal, ServeDir ui/dist)
│       │   └── main.rs                     # Standalone binary entrypoint (127.0.0.1:4173)
│       └── tests/bridge_tests.rs           # 1 test: open-local -> AST search -> brain select
│
├── src-tauri/                              # Tauri 2.0 Mobile + Desktop shell
│   ├── Cargo.toml                          # Crate types: staticlib, cdylib, rlib
│   ├── build.rs                            # tauri_build::build()
│   ├── tauri.conf.json                     # frontendDist=../ui/dist, devUrl=http://localhost:5173
│   ├── capabilities/default.json           # core:default permissions
│   ├── icons/                              # 32x32.png, 128x128.png, icon.png, icon.ico
│   └── src/
│       ├── main.rs                         # Desktop binary -> incode_tauri_lib::run()
│       └── lib.rs                          # #[cfg_attr(mobile, tauri::mobile_entry_point)] + 25 #[tauri::command]s
│
└── ui/                                     # Mobile-first TypeScript + CodeMirror 6 + xterm.js frontend
    ├── package.json                        # Vite 6, TypeScript 5.8, CodeMirror 6, xterm.js
    ├── tsconfig.json                       # Strict ES2022 DOM config
    ├── vite.config.ts                      # Dev proxy (/api, /ws -> 127.0.0.1:4173), builds to ui/dist/
    ├── index.html                          # Mobile viewport-fit=cover HTML root
    └── src/
        ├── api.ts                          # Typed HTTP client & TypeScript models matching Rust JSON
        ├── main.ts                         # IncodeApp controller (5 tabs, CodeMirror 6, xterm.js, WebSockets)
        └── styles.css                      # Mobile dark theme, safe-area padding, diff boxes, accessory bar
```

*(Generated/ignored directories present after local builds: `target/`, `Cargo.lock`, `ui/node_modules/`, `ui/dist/`, `src-tauri/gen/`.)*

---

## 2. Architecture & Crate Dependency Graph

All dependencies strictly flow downward into `incode-core` (zero cycles):

```mermaid
flowchart TD
    UI["ui/ - TypeScript, CodeMirror 6, xterm.js"]
    Tauri["src-tauri - Tauri 2.0 Commands & Event Emitter"]
    Bridge["incode-bridge - AppEngine & Axum HTTP/WS Server"]

    Git["incode-git - DirectGitHubClient & LocalGitEngine"]
    Index["incode-index - C Tree-sitter & SQLite IndexStore"]
    Providers["incode-providers - Gemini, OpenRouter, CLI, llama.cpp"]
    Runtime["incode-runtime - Shell Runner, Terminal Sessions, PRoot"]
    Core["incode-core - VFS, Diffs, ContextCapsule, AgentSession"]

    UI -->|"HTTP + WS (or future Tauri IPC)"| Bridge
    Tauri --> Bridge
    Bridge --> Core
    Bridge --> Git
    Bridge --> Index
    Bridge --> Providers
    Bridge --> Runtime
    Git --> Core
    Index --> Core
    Providers --> Core
    Runtime --> Core
```

### Key Architectural Decoupling
- `incode-core` owns abstract traits (`VfsProvider`, `AgentModel`, `SymbolLookup`, `TerminalRunner`, `BlobLoader`) so it never depends on `git2`, `rusqlite`, `tree-sitter`, `reqwest`, or `tokio::process`.
- `incode-bridge::AppEngine` is the single stateful facade that wires concrete implementations together and broadcasts `AgentEvent`s. Both `crates/incode-bridge/src/server.rs` (Axum) and `src-tauri/src/lib.rs` (Tauri) call the exact same `AppEngine` methods.

---

## 3. Backend Module Details & Logic Flows

### 3.1 `crates/incode-core`
- **`vfs.rs` (`VfsProvider`, `RamVfs`, `LocalVfs`):**
  - `normalize_rel_path(raw)`: normalizes `\` to `/`, rejects empty paths, leading `/`, `\0`, Windows drive prefixes (`C:`), and `..` traversal components.
  - `RamVfs`: maintains `base: BTreeMap<String, RamNode>` and `overlay: BTreeMap<String, Option<String>>` behind `Arc<RwLock<RamVfsState>>`. `read_file` checks `overlay` first, then `base.content`, and if `None` invokes `BlobLoader::fetch_blob` and caches the fetched text into `base`. `write_file` removes the overlay entry if content matches `base.content`; `delete_file` inserts `None` tombstone if file existed in `base`. `commit_overlay` merges `overlay` into `base` with updated SHAs.
  - `LocalVfs`: canonicalizes `root` on construction; `resolve_existing_or_new` verifies `canon.starts_with(&self.root)` if target exists; `list_files` uses `ignore::WalkBuilder` filtering `.git`, `target`, `node_modules`, and `.agent-context`; records pre-edit file contents in `baselines` for `dirty_changes` / `revert_file`.
- **`diff.rs`:**
  - `compute_diff(path, original, modified)`: uses `similar::TextDiff::from_lines` to generate 3-line-context unified diff plus addition/deletion counts.
  - `apply_search_replace(content, search, replace, replace_all)`: fails with `IncodeError::DiffConflict` if `search` is empty, missing, or ambiguous (>1 match when `replace_all == false`).
- **`context.rs`:**
  - `SecretRedactor::scrub`: regex-replaces PEM private keys, `ghp_`/`gho_`... tokens, `github_pat_`, `AIza...`, `sk-or-v1-...`, `sk-...`, and `AKIA...`.
  - `AgentContextStore`: persists `architecture.md`, `session_ledger.md`, and `git_summary.txt` under `<base_dir>/.agent-context/` (or purely in memory). Automatically trims `session_ledger.md` at `MAX_LEDGER_CHARS = 16_000` on `"\n### "` entry boundaries.
  - `ContextCapsule::compile`: packs system instructions, `architecture_md`, `session_ledger_md`, active file window (`extract_cursor_window`, +/-120 lines around `cursor_line`), dirty change list, `git_summary_txt`, and `ast_hits` under `token_budget` (`~chars / 4`).
- **`agent.rs` (`AgentSession`):**
  - `notify_brain_swap`: updates `active_provider_label`, logs a Brain Swap entry in `session_ledger.md`, rebuilds `ContextCapsule`, and optionally emits `AgentEvent::BrainSwapped`.
  - `run_user_prompt`: scrubs user prompt, appends to `history`, builds `ContextCapsule` (`budget = (context_window / 3).clamp(1500, 16_000)`), runs up to `max_steps` ReAct iterations calling `model.stream_completion`, records assistant messages + tool results, executes tools (`read_file`, `apply_diff`, `write_file`, `list_dir`, `search_text`, `search_ast`, `git_diff`, `run_terminal`), enforces `ApprovalPolicy` (`ProposeDiffs` queues `PendingPatch`; `AutoApplyEdits` writes immediately with `FileSnapshot`; `FullAutonomous` also permits `run_terminal`), and appends turn summary to `session_ledger.md`.

### 3.2 `crates/incode-index`
- **`parser.rs`:** `parse_source(path, source)` dispatches by file extension (`.rs`, `.tsx`, `.ts`, `.js`/`.jsx`/`.mjs`, `.py`, `.c`/`.h`) to native C Tree-sitter grammars and walks all AST nodes collecting `AstSymbol` (`kind`, `name`, `signature`, `start_line`, `end_line`) and `AstEdge` (`use` / `import` / `include`).
- **`store.rs` (`IndexStore`):**
  - SQLite schema (`WAL` + `foreign_keys = ON`): `files`, `symbols` (indexed on `name`, `file_path`), `edges`, and `vec_chunks`.
  - `index_file`: compares SHA-256 against `files.sha256`; skips unchanged files; otherwise deletes and re-inserts `files`, `symbols`, `vec_chunks`, and `edges` inside a single SQLite transaction.
  - `generate_architecture_summary`: reads `files` inside a scoped `{ let conn = self.conn.lock()... }` block and drops the mutex guard *before* calling `self.search_symbols_sync("", 40)` (prevents re-entrant `std::sync::Mutex` deadlock!).
  - Implements `incode_core::SymbolLookup` via `tokio::task::spawn_blocking`.

### 3.3 `crates/incode-git`
- **`github_direct.rs` (`DirectGitHubClient`):**
  - `load_into_ram_vfs`: `GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1` -> filters `type == "blob"` -> seeds `RamVfs` with `GitHubBlobLoader` (decodes base64 blobs lazily on `read_file`).
  - `commit_ram_changes`: requires `token`, gathers `ram_vfs.dirty_changes()`, executes Git Data API sequence (`GET ref` -> `GET commit` -> `POST blobs` -> `POST trees` -> `POST commits` -> `PATCH ref` or `POST refs` for new branch), then calls `ram_vfs.commit_overlay`.
- **`local_git.rs` (`LocalGitEngine`):**
  - Wraps `git2` (`vendored-libgit2` C library): `init_repo`, `clone_repo` (optional `branch`, `shallow_depth`, `userpass_plaintext` token callback), `ensure_agent_context_excluded` (appends `.agent-context/`, `symbol_index.db`, `symbol_index.db-*` to `.git/info/exclude`), `status`, `diff_workdir`, `branches`, `checkout_branch`, `stage_and_commit`, `push`, and `recent_commits`.
  - `materialize_direct_to_local`: clones repository to disk and writes/deletes dirty RAM buffer overlay changes on top.

### 3.4 `crates/incode-providers`
- **`gemini.rs` (`GeminiProvider`):** POSTs to `{base_url}/v1beta/models/{model}:streamGenerateContent?alt=sse&key={api_key}`, encodes `system_instruction`, `contents`, and `functionDeclarations`, parses SSE `data:` chunks for `text`, `thought`, `functionCall`, and `usageMetadata`.
- **`openai_compat.rs` (`OpenAiCompatProvider`):** POSTs `stream: true` to `{base_url}/chat/completions`, attaches `HTTP-Referer` & `X-Title` when `provider_tag == "openrouter"`, parses `delta.reasoning_content`/`delta.reasoning`, `delta.content`, and stitches chunked `delta.tool_calls` via `PendingToolAcc` (`BTreeMap<usize, PendingToolAcc>`).
- **`cli_agent.rs` (`CliSubprocessProvider`):** Spawns subprocess, writes one JSON line (`protocol: "incode.cli.v1"`) to `stdin`, parses `ModelStreamEvent` JSON lines on `stdout` or falls back to accumulating plain text and running `FallbackToolParser::extract`.
- **`llama_local.rs` (`LocalLlamaProvider`, `FallbackToolParser`):**
  - `FallbackToolParser`: appends XML tool schema prompt (`<tool_call>{"name":...,"arguments":...}</tool_call>`) and extracts tool blocks via regex; provides `gbnf_tool_grammar()`.
  - `LocalLlamaProvider`: connects to `llama-server` via `OpenAiCompatProvider` when `server_url` is set; returns an explicit configuration message when native in-process C++ FFI (`llama-native`) is not compiled.
- **`registry.rs` (`ProviderRegistry`):** Ships 5 default brains (`gemini-free` active by default, `openrouter-claude`, `openrouter-deepseek`, `local-ollama`, `local-llamacpp`), resolves keys from `secrets` map or env vars (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`).

### 3.5 `crates/incode-runtime`
- **`runner.rs`:**
  - `LocalShellExecutor`: runs `powershell -NoLogo -NoProfile -Command` (Windows) or `/bin/sh -c` (Unix) or `PRootConfig` args, enforces `timeout_secs`, caps combined `stdout+stderr` to `12_000` trailing chars.
  - `TerminalSessionManager`: spawns interactive `cmd.exe /Q` or `/bin/sh -i` keyed by UUID, pipes `stdin_tx` and `broadcast::Sender<String>` `output_tx`.
- **`proot.rs`:** `PRootConfig::build_command_args` builds `-0 -r <rootfs> -b /dev -b /proc -b <ws>:/workspace -w /workspace /bin/sh -lc <cmd>`, `available_toolchains()` returns Python, Node.js, Clang/LLVM, and Rust ARM64 pack metadata.

### 3.6 `crates/incode-bridge` & `src-tauri`
- **`engine.rs` (`AppEngine`):**
  - Holds `data_dir`, `workspace: Arc<RwLock<Option<ActiveWorkspace>>>`, `providers`, `github_token`, `terminal_mgr`, and `event_tx: broadcast::Sender<AgentEvent>`.
  - Local repos clone into `<data_dir>/repos/<owner>__<repo>`; Direct GitHub `.agent-context/` persists under `<data_dir>/contexts/<owner>__<repo>`.
  - Note on `select_brain`: acquires write lock on `providers` to select and build `model`, releases lock, then calls `session.notify_brain_swap` forwarding emitted `mpsc` events into `self.event_tx`.
- **`server.rs` HTTP & WebSocket Endpoints:**

| Method & Path | Handler (`server.rs`) | `AppEngine` Method |
| :--- | :--- | :--- |
| `GET /api/health` | inline | Health probe (`{ ok: true }`) |
| `GET /api/workspace` | `get_workspace` | `workspace_info` |
| `POST /api/workspace/open-local` | `open_local` | `open_local_workspace` |
| `POST /api/workspace/open-github` | `open_github` | `open_github_direct` / `open_github_local_clone` |
| `POST /api/workspace/upgrade-local` | `upgrade_local` | `upgrade_direct_to_local` |
| `GET /api/files` | `list_files` | `list_files` |
| `GET /api/files/read?path=...` | `read_file` | `read_file` + `file_symbols` |
| `POST /api/files/write` | `write_file` | `write_file` |
| `GET /api/files/dirty` | `dirty_changes` | `dirty_changes` |
| `GET /api/files/diff?path=...` | `dirty_diff` | `dirty_diff` |
| `POST /api/index/rebuild` | `rebuild_index` | `index_workspace` |
| `GET /api/index/symbols?q=...` | `search_symbols` | `search_symbols` |
| `GET /api/index/file-symbols?path=...` | `file_symbols` | `file_symbols` |
| `GET /api/context` | `get_context` | `context_snapshot` |
| `GET /api/git/status` | `git_status` | `git_status` |
| `GET /api/git/diff` | `git_diff` | `git_diff_text` |
| `GET /api/git/branches` | `git_branches` | `git_branches` |
| `GET /api/git/commits` | `git_commits` | `git_recent_commits` |
| `POST /api/git/commit` | `git_commit` | `git_commit_and_optional_push` |
| `GET /api/brains` | `list_brains` | `list_brains` |
| `POST /api/brains/select` | `select_brain` | `select_brain` |
| `POST /api/brains/upsert` | `upsert_brain` | `upsert_brain` |
| `POST /api/secrets` | `set_secret` | `set_secret` |
| `GET /api/models/gguf` | `gguf_catalog` | `gguf_catalog` |
| `GET /api/runtime/toolchains` | `toolchains` | `toolchains` |
| `POST /api/agent/prompt` | `run_prompt` | `run_agent_prompt` |
| `GET /api/agent/history` | `chat_history` | `chat_history` |
| `POST /api/agent/apply-patch` | `apply_patch` | `apply_pending_patch` |
| `POST /api/agent/rollback` | `rollback` | `rollback_snapshot` |
| `POST /api/agent/policy` | `set_policy` | `set_approval_policy` |
| `GET /ws/agent` | `ws_agent_events` | `subscribe_events` |
| `GET /ws/terminal` | `ws_terminal` | `terminal_mgr.spawn_shell` |

- **`src-tauri/src/lib.rs`:** Registers 25 `#[tauri::command]` handlers backed by `TauriAppState { engine: AppEngine }` and spawns a background task forwarding `engine.subscribe_events()` to Tauri event `"agent-event"`.

---

## 4. Frontend Details (`ui/`)

- **`ui/src/api.ts`:**
  - Exposes `api.*` typed async methods calling `requestJson` (`fetch("/api/...", ...)`).
  - *Integration note:* Currently targets HTTP/WS routes served by `incode-bridge` (or Vite proxy on `:5173` -> `:4173`). Switching dynamically to Tauri's `invoke()` when `window.__TAURI_INTERNALS__` is present is an open integration step for native Android/iOS builds.
- **`ui/src/main.ts` (`IncodeApp`):**
  - **State:** `activeTab` (`agent` | `code` | `files` | `git` | `terminal`), `workspace`, `brains`, `activeBrainId`, `files`, `activeFilePath`, `activeFileDirty`, `currentSymbols`, `editorView` (CodeMirror 6), `terminal` + `fitAddon` (xterm.js), `termSocket`, `streamingMsgEl`.
  - **CodeMirror 6:** Initializes `basicSetup`, `history`, `defaultKeymap`, `oneDark`, language mode by extension (`rust`, `javascript`, `python`, `cpp`, `json`, `markdown`), update listener setting `activeFileDirty = true`, and touch accessory bar (`Tab`, `{}`, `()`, `[]`, `=>`, `;`, `/`, `Undo`, `Redo`).
  - **WebSockets:** `connectAgentEvents()` opens `/ws/agent` and dispatches `turn_started`, `text_delta`, `tool_started`, `diff_proposed` (renders interactive diff card), `brain_swapped`, `turn_finished`, and `error`. `connectTerminal()` opens `/ws/terminal` and pipes `terminal.onData` <-> `ws.onmessage`.

---

## 5. Bug-Hunting & Tracing Playbook

| Symptom | First Files & Symbols to Inspect |
| :--- | :--- |
| **API request hangs or locks indefinitely** | Check `std::sync::Mutex` in `incode-index/src/store.rs` (`self.conn.lock()`) and async `RwLock` acquisition order in `incode-bridge/src/engine.rs` (`workspace`, `providers`, `context_store`). Never hold a sync `Mutex` across nested calls or `.await`. |
| **Direct GitHub commit fails or returns 401/404/422** | Inspect `DirectGitHubClient::commit_ram_changes` (`incode-git/src/github_direct.rs`) and verify `github_token` is set via `POST /api/secrets` (`engine.rs`). Check `base_branch` vs `target_branch` ref creation logic. |
| **File edit fails with path error or missing file** | Inspect `normalize_rel_path` in `incode-core/src/vfs.rs` and `RamVfs::read_file` / `LocalVfs::resolve_existing_or_new`. |
| **Brain Swap doesn't carry context or fails to build model** | Check `ProviderRegistry::build_model` (`incode-providers/src/registry.rs`) for missing API key (`gemini_api_key` / `openrouter_api_key`), then inspect `AgentSession::build_capsule` (`incode-core/src/agent.rs`) and `ContextCapsule::compile` (`incode-core/src/context.rs`). |
| **Gemini or OpenRouter streaming drops tool calls** | Inspect SSE chunk parsers `parse_gemini_chunk` (`incode-providers/src/gemini.rs`) and `process_openai_chunk` + `PendingToolAcc` (`incode-providers/src/openai_compat.rs`). |
| **AST symbol search returns empty in Direct GitHub Mode** | In Direct Mode, `RamVfs` loads blobs lazily—`IndexStore::index_vfs` only indexes `entry.loaded == true` files (`incode-index/src/store.rs`). Opening a file via `AppEngine::read_file` triggers `index.index_file` automatically. |
| **Agent `run_terminal` rejected** | `AgentSession::execute_tool` blocks `run_terminal` unless `ApprovalPolicy::FullAutonomous` is set (`incode-core/src/agent.rs`). |
| **UI changes not visible on `127.0.0.1:4173`** | `incode-bridge` serves `ui/dist/` (`crates/incode-bridge/src/main.rs`). Re-run `npm run build` in `ui/` (or run `npm run dev` on `:5173` which proxies `/api` and `/ws` to `:4173`). |
