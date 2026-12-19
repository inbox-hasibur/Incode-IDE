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
├── vercel.json                             # Vercel static output (ui/dist) & / -> landing.html, /ide -> index.html rewrites
├── .gitignore                              # Excludes target/, node_modules/, ui/dist/, src-tauri/gen/, *.db, .agent-context/
├── .github/
│   └── workflows/
│       ├── ci.yml                          # GitHub Actions CI: UI build, Rust/C tests, Tauri & Android NDK checks
│       └── release.yml                     # Tag-triggered multi-platform Tauri releases (Win/Linux/macOS + Android check)
│
├── docs/
│   ├── about-project.md                    # Problems, solutions, release tracks, non-tech & tech summary
│   ├── architecture.md                     # Full system specification, platform constraints, security
│   ├── assets/
│   │   ├── incode-logo.svg                 # Vector app mark rendered in README.md
│   │   ├── incode-preview.png              # Live rendered IDE workbench screenshot shown in README.md
│   │   └── incode-preview.svg              # Vector architecture & mobile UI overview graphic
│   ├── backlog.md                          # Phased roadmap (SPIKE-01..03, INC-101..1104)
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
│   │   │   └── agent.rs                    # AgentModel trait, canonical_tools, AgentSession (CancellationToken), ApprovalPolicy
│   │   └── tests/core_tests.rs             # 7 tests: path jail, redactor, VFS, diff reject, Brain Swap, hard cancel
│   │
│   ├── incode-index/                       # C Tree-sitter AST parsers + C SQLite symbol/edge/vector store
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── parser.rs                   # LanguageKind, parse_source (Rust, TS/TSX/JS, Python, C)
│   │   │   ├── store.rs                    # IndexStore (symbol_index.db), FTS5 code_fts BM25, edges_for_file, search_hybrid (RRF)
│   │   │   └── vector.rs                   # 128-dim identifier+trigram embedder, f32 LE encoding, cosine similarity
│   │   └── tests/index_tests.rs            # 2 tests: 4-language Tree-sitter parsing, FTS5 BM25 + edges + hybrid search
│   │
│   ├── incode-git/                         # Two-Mode GitHub engine: Direct RAM API + OAuth + local C libgit2
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── types.rs                    # RepoMode, GitHubRepoRef, GitStatusEntry, GitBranchInfo, GitCommitSummary
│   │   │   ├── github_direct.rs            # DirectGitHubClient, truncated/rate-limit/422 guards, list_commits, Git Data API
│   │   │   ├── github_oauth.rs             # GitHubDeviceFlowClient (OAuth Device Flow start & poll)
│   │   │   └── local_git.rs                # LocalGitEngine (clone/fetch/pull/commit/push), materialize_direct_to_local
│   │   └── tests/git_tests.rs              # 4 tests: GitHub commit/commits, truncation/rate-limit/422, libgit2, OAuth
│   │
│   ├── incode-providers/                   # Swappable AI brain implementations, GGUF manager & registry
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── gemini.rs                   # GeminiProvider (Google AI Studio SSE + functionCall/functionResponse)
│   │   │   ├── http_retry.rs               # Exponential backoff + Retry-After on HTTP 429/502/503/504
│   │   │   ├── openai_compat.rs            # OpenAiCompatProvider (OpenRouter + custom OpenAI SSE + tool_calls)
│   │   │   ├── cli_agent.rs                # CliSubprocessProvider (incode.cli.v1 stdin/stdout JSON lines)
│   │   │   ├── llama_local.rs              # LocalLlamaProvider, LlamaServerManager, FallbackToolParser, GgufModelManager
│   │   │   └── registry.rs                 # ProviderRegistry, BrainProfile, ProviderKind
│   │   └── tests/provider_tests.rs         # 6 tests: fallback parser, Gemini 429 retry + SSE, CLI pipe, GGUF, llama SSE
│   │
│   ├── incode-runtime/                     # Command runner, portable-pty OS PTY sessions, Android PRoot & SSH runner
│   │   ├── Cargo.toml
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── runner.rs                   # LocalShellExecutor, run_captured_command, TerminalSessionManager
│   │   │   ├── proot.rs                    # PRootConfig, PRootBootstrapManager (SHA-256), detect_runtime_capabilities
│   │   │   └── ssh.rs                      # RemoteSshExecutor, SshAuth (pure-Rust russh TerminalRunner)
│   │   └── tests/runtime_tests.rs          # 6 tests: shell, PRoot binds/bootstrap, russh loopback, PTY, SSH escaping
│   │
│   └── incode-bridge/                      # Shared AppEngine + vault + desktop-only Axum HTTP/WS server
│       ├── Cargo.toml
│       ├── src/
│       │   ├── lib.rs                      # Public re-exports, HTTP_BRIDGE_ALLOWED_ON_TARGET, mobile server cfg guard
│       │   ├── engine.rs                   # AppEngine (with_secret_store), ActiveWorkspace, WorkspaceInfo, OpenBuffer recovery
│       │   ├── server.rs                   # Axum router (/api/*, /ws/agent, /ws/terminal + resize, ServeDir; host-only)
│       │   ├── vault.rs                    # SecretStore trait, OpenBufferSnapshot, WorkspaceViewState, ConfigVault
│       │   └── main.rs                     # Standalone desktop/dev bridge binary (127.0.0.1:4173; bails on mobile)
│       └── tests/bridge_tests.rs           # 2 tests: workspace/search/SSH + injectable SecretStore & WebView restore
│
├── native/                                 # Platform-native mobile & C++ bridges
│   ├── README.md                           # Android init & C++ NDK/CMake integration checklist
│   ├── android/
│   │   ├── IncodeAgentService.kt           # Android ForegroundService for background loops/builds
│   │   └── IncodeVaultPlugin.kt            # Tauri 2.0 @TauriPlugin/@Command Android Keystore SecretStore plugin
│   └── cpp/
│       ├── CMakeLists.txt                  # NDK/desktop CMake linking optional llama.cpp static target
│       ├── incode_llama_bridge.h           # C ABI declarations (incode_llama_backend_caps, is_linked)
│       └── incode_llama_bridge.cpp         # Native capability report + llama.cpp link hook
│
├── scripts/                                # Repository automation & CI verification scripts
│   ├── check-docs-sync.mjs                 # Verifies file tree, Tauri command count, changelog & backlog sync
│   └── setup-android.ps1                   # Disk-safe Windows Android API 36 + NDK 27 + Tauri bootstrap script
│
├── src-tauri/                              # Tauri 2.0 Mobile + Desktop shell
│   ├── Cargo.toml                          # Crate types: staticlib, cdylib, rlib
│   ├── build.rs                            # tauri_build::build()
│   ├── tauri.conf.json                     # frontendDist=../ui/dist, devUrl=http://localhost:5173
│   ├── capabilities/default.json           # core:default permissions
│   ├── icons/                              # 32x32.png, 128x128.png, icon.png, icon.ico (Incode orbit-dot mark)
│   └── src/
│       ├── main.rs                         # Desktop binary -> incode_tauri_lib::run()
│       └── lib.rs                          # #[cfg_attr(mobile, tauri::mobile_entry_point)], run_with_secret_store, 62 #[tauri::command]s
│
└── ui/                                     # Mobile-first TypeScript + CodeMirror 6 + xterm.js + Tauri IPC + Web IDE frontend
    ├── package.json                        # Vite 6, TypeScript 5.8, @vscode/codicons, @playwright/test, CM6, xterm.js
    ├── playwright.config.ts                # Multi-viewport visual tests (Edge channel, 1524x1031 to 360x800)
    ├── tsconfig.json                       # Strict ESNext DOM config
    ├── vite.config.ts                      # Dev proxy (/api, /ws -> 127.0.0.1:4173), multi-page build -> ui/dist/
    ├── index.html                          # IDE HTML entrypoint (booted by Tauri & Vercel /ide)
    ├── landing.html                        # Flagship showcase & OS-aware download page (Vercel /)
    ├── tests/
    │   └── workspace.visual.spec.ts        # Empty & golden reference screenshots + geometry/color/mobile checks
    ├── public/
    │   ├── favicon.svg                     # Orbit-dot app icon
    │   ├── incode-preview.png              # Live rendered IDE workbench screenshot shown on landing page
    │   └── incode-preview.svg              # Vector architecture & mobile UI overview graphic
    └── src/
        ├── styles/                         # Modular neutral charcoal IDE design system (imported by styles.css)
        │   ├── tokens.css                  # Surface, text, semantic, font, and 1524x1031 reference geometry tokens
        │   ├── base.css                    # Reset, scrollbars, buttons, context menus, modals, toasts, toggles
        │   ├── workspace.css               # 3-row CSS Grid shell, 4-column workspace, splitters, collapse states
        │   ├── titlebar.css                # 35px #323233 titlebar, menu strip, layout toggles, Web Mode badge
        │   ├── activitybar.css             # 44px #333333 Activity Bar with Codicons & rounded active selection
        │   ├── explorer.css                # #252526 Explorer tree (22px rows), Search view, Source Control view
        │   ├── editor.css                  # 30px tab strip (#1E1E1E/#2D2D2D), breadcrumbs, find bar, welcome
        │   ├── settings.css                # Integrated Incode Settings editor tab + container-responsive layout
        │   ├── agent.css                   # #252526 Agent panel, sanitized Markdown, diffs, 16px-radius composer
        │   ├── terminal.css                # 36px #1E1E1E docked bottom panel (Problems/Output/Debug/Terminal/Diff)
        │   ├── statusbar.css               # 21px #007ACC blue status bar with mode/branch/cursor/context items
        │   └── mobile.css                  # Tablet 960-1199px clamping + <960px 5-tab mobile & accessory bar
        ├── modules/
        │   ├── agentModule.ts              # AgentController (2 side sliders, Add Context & Model popovers, Markdown, diffs)
        │   ├── editorModule.ts             # EditorController (CM6 state cache, minimap, settings tab, 30px tabs, recovery)
        │   ├── explorerModule.ts           # ExplorerController (tree, Git badges, keyboard nav, Outline/Timeline, Search)
        │   ├── extensionsModule.ts         # ExtensionsController (built-in modules + live Open VSX Registry browser)
        │   ├── fileIcons.ts                # Original colored geometric SVG language & folder icons
        │   ├── gitModule.ts                # GitController (Source Control sidebar, Direct/Local open, branches, pull/push)
        │   ├── layoutModule.ts             # LayoutController (v2 localStorage splitters, clamping, menus, toasts)
        │   ├── markdown.ts                 # XSS-safe Markdown renderer, syntax-highlighted code blocks, colored diffs
        │   ├── minimap.ts                  # CodeMinimapController (interactive canvas code preview + touch scrubber)
        │   ├── modalsModule.ts             # ModalsController (Brain Swap, Vault Keys/OAuth, Context, SSH/PRoot/GGUF)
        │   ├── providerIcons.ts            # Colored inline SVG provider/model marks (Gemini, Claude, DeepSeek, local)
        │   ├── settingsModule.ts           # SettingsController (19 categories, honest quota display, local prefs)
        │   └── terminalModule.ts           # TerminalController (xterm.js PTY + honest incode-web $ sandbox console)
        ├── api.ts                          # 3-way router (Tauri IPC / HTTP+WS bridge / pure-browser WebBackend), escapeHtml
        ├── webBackend.ts                   # Pure-browser GitHub RAM API, showDirectoryPicker FS, Gemini/OpenRouter CORS loops
        ├── main.ts                         # IncodeApp (CSS Grid workbench shell, menus, shortcuts, controller wiring)
        ├── styles.css                      # Entry stylesheet importing ui/src/styles/*.css
        ├── landing.ts                      # OS detector, interactive preview switcher, GitHub Release asset resolver
        └── landing.css                     # Flagship showcase landing stylesheet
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
  - `notify_brain_swap`, `clear_history`: updates `active_provider_label`, logs Brain Swap entries in `session_ledger.md`, clears chat/patches via `clear_history` while keeping `architecture.md`, and emits `AgentEvent::BrainSwapped`.
  - `run_user_prompt` & `cancel_turn`: scrubs user prompt, appends to `history`, builds `ContextCapsule` (`budget = (context_window / 3).clamp(1500, 16_000)`), emits live `AgentEvent::UsageUpdated` (`input_tokens`, `output_tokens`, `context_window`), runs up to `max_steps` ReAct iterations calling `model.stream_completion` (`tokio_util::sync::CancellationToken` immediately aborts active SSE streams and non-atomic awaited tools via `tokio::select!`), records assistant messages + tool results, executes 10 canonical tools (`read_file`, `apply_diff`, `write_file`, `list_dir`, `search_text`, `search_ast`, `file_dependencies`, `git_status`, `git_diff`, `run_terminal`), enforces `ApprovalPolicy`, and appends turn summary to `session_ledger.md`.

### 3.2 `crates/incode-index`
- **`parser.rs`:** `parse_source(path, source)` dispatches by file extension (`.rs`, `.tsx`, `.ts`, `.js`/`.jsx`/`.mjs`, `.py`, `.c`/`.h`) to native C Tree-sitter grammars and walks all AST nodes collecting `AstSymbol` (`kind`, `name`, `signature`, `start_line`, `end_line`) and `AstEdge` (`use` / `import` / `include`).
- **`vector.rs`:** Computes L2-normalized 128-dim semantic embeddings (`embed_text`) over code subwords and trigrams, encodes/decodes float32 little-endian BLOBs, and calculates `cosine_similarity`.
- **`store.rs` (`IndexStore`):**
  - SQLite schema (`WAL` + `foreign_keys = ON`): `files`, `symbols` (indexed on `name`, `file_path`), `edges`, `vec_chunks`, and optional `FTS5` virtual table `code_fts` (`unicode61 tokenchars '_'`, `has_fts5` fallback flag).
  - `index_file`: compares SHA-256 against `files.sha256`; skips unchanged files; otherwise deletes and re-inserts `files`, `symbols`, `vec_chunks` (128-dim float32 BLOBs), identifier-tokenized `code_fts` rows (`tokenize_for_fts`), and `edges` inside one SQLite transaction.
  - `edges_for_file`: queries SQLite `edges` (`target_specifier`, `kind`) extracted for a workspace file.
  - `search_hybrid`: combines SQLite `LIKE` matches (`1.0`), `code_fts` BM25 ranking (`1.05`, `search_fts5_sync`), and `vec_chunks` cosine similarity (`0.85`) via Reciprocal Rank Fusion (RRF).
  - `generate_architecture_summary`: reads `files` inside a scoped `{ let conn = self.conn.lock()... }` block and drops the mutex guard *before* calling `self.search_symbols_sync("", 40)` (prevents re-entrant `std::sync::Mutex` deadlock!).
  - Implements `incode_core::SymbolLookup` via `tokio::task::spawn_blocking` calling `search_hybrid`.

### 3.3 `crates/incode-git`
- **`github_direct.rs` (`DirectGitHubClient`):**
  - `load_into_ram_vfs`: `GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1` -> warns & propagates `truncated` on >100k-file/7 MB trees -> filters `type == "blob"` -> seeds `RamVfs` with `GitHubBlobLoader` (decodes base64 blobs lazily on `read_file`).
  - `list_commits`: `GET /repos/{owner}/{repo}/commits?sha={branch}&per_page={limit}` mapping commit SHAs, messages, and authors into `GitCommitSummary`.
  - `commit_ram_changes`: checks GitHub `X-RateLimit-Remaining: 0` reset timestamps, handles `409`/`422` ref updates with `"Remote branch moved — refresh/re-sync before committing"`, commits dirty RAM buffers via Git Data API, then calls `ram_vfs.commit_overlay`.
- **`github_oauth.rs` (`GitHubDeviceFlowClient`):** Implements GitHub OAuth Device Flow (`start_device_flow` -> `poll_access_token` handling `Pending`, `SlowDown`, `Authorized`, `Expired`, `Denied`).
- **`local_git.rs` (`LocalGitEngine`):**
  - Wraps `git2` (`vendored-libgit2` C library) sharing `build_remote_callbacks`: `init_repo`, `clone_repo`, `ensure_agent_context_excluded`, `status`, `diff_workdir`, `branches`, `checkout_branch`, `stage_and_commit`, `fetch`, `pull_fast_forward`, `push`, and `recent_commits`.
  - `materialize_direct_to_local`: clones repository to disk and writes/deletes dirty RAM buffer overlay changes on top.

### 3.4 `crates/incode-providers`
- **`http_retry.rs` (`send_with_backoff`):** Shared retry wrapper for `GeminiProvider` and `OpenAiCompatProvider` performing bounded exponential backoff + `Retry-After` handling on HTTP `429`/`502`/`503`/`504` and transient send failures.
- **`gemini.rs` (`GeminiProvider`):** POSTs via `send_with_backoff` to `{base_url}/v1beta/models/{model}:streamGenerateContent?alt=sse&key={api_key}`, encodes `system_instruction`, `contents`, and `functionDeclarations`, parses SSE `data:` chunks for `text`, `thought`, `functionCall`, and `usageMetadata`.
- **`openai_compat.rs` (`OpenAiCompatProvider`):** POSTs via `send_with_backoff` (`stream: true`) to `{base_url}/chat/completions`, attaches `HTTP-Referer` & `X-Title` when `provider_tag == "openrouter"`, parses `delta.reasoning_content`/`delta.reasoning`, `delta.content`, and stitches chunked `delta.tool_calls` via `PendingToolAcc` (`BTreeMap<usize, PendingToolAcc>`).
- **`cli_agent.rs` (`CliSubprocessProvider`):** Spawns subprocess, writes one JSON line (`protocol: "incode.cli.v1"`) to `stdin`, parses `ModelStreamEvent` JSON lines on `stdout` or falls back to accumulating plain text and running `FallbackToolParser::extract`.
- **`llama_local.rs` (`LocalLlamaProvider`, `LlamaServerManager`, `FallbackToolParser`, `GgufModelManager`):**
  - `FallbackToolParser`: appends XML tool schema prompt (`<tool_call>{"name":...,"arguments":...}</tool_call>`) and extracts tool blocks via regex; provides `gbnf_tool_grammar()`.
  - `LocalLlamaProvider`: connects to `llama-server` via `OpenAiCompatProvider` when `server_url` is set; returns an explicit configuration message when native in-process C++ FFI (`llama-native`) is not compiled.
  - `LlamaServerManager`: manages a local `llama-server` child process (`start`, `stop`, `status`, `detect_llama_server_bin` on `PATH`) for offline GGUF inference.
  - `GgufModelManager`: lists installed `.gguf` files, downloads models via `.part` streaming with optional SHA-256 verification and cleanup on mismatch, resolves installed paths, and safely deletes models.
- **`registry.rs` (`ProviderRegistry`):** Ships 5 default brains (`gemini-free` active by default, `openrouter-claude`, `openrouter-deepseek`, `local-ollama`, `local-llamacpp`), resolves keys from `secrets` map or env vars (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`).

### 3.5 `crates/incode-runtime`
- **`runner.rs`:**
  - `LocalShellExecutor`: runs `powershell -NoLogo -NoProfile -Command` (Windows) or `/bin/sh -c` (Unix) or `PRootConfig` args, enforces `timeout_secs`, caps combined `stdout+stderr` to `12_000` trailing chars.
  - `TerminalSessionManager`: allocates OS PTY (`portable-pty`: ConPTY on Windows, `openpty` on Unix/Android, unsupported error on iOS) with dedicated reader/writer threads, supports `resize(session_id, cols, rows)`, `send_input`, `subscribe`, and `kill`.
- **`proot.rs`:** `PRootConfig::build_command_args` builds `-0 -r <rootfs> -b /dev -b /proc -b <ws>:/workspace -w /workspace /bin/sh -lc <cmd>`, `available_toolchains()` returns Python, Node.js, Clang/LLVM, and Rust ARM64 pack metadata, `PRootBootstrapManager` handles streaming downloads, SHA-256 verification, `toolchains.json` state, and pack removal, and `detect_runtime_capabilities()` probes `PATH` for `git`, `ssh`, `proot`, `python`, `node`, `rustc`, `clang`, and `llama-server`.
- **`ssh.rs` (`RemoteSshExecutor`, `SshAuth`):** Pure-Rust `russh` (`ring` crypto backend, zero external `ssh` binary needed on Android/iOS sandboxes) implementing `TerminalRunner` with Password, PrivateKey PEM, IdentityFile, and `~/.ssh/id_ed25519` auth, flag-injection checks, timeout, and output tail capping.

### 3.6 `crates/incode-bridge` & `src-tauri`
- **`vault.rs` (`SecretStore`, `ConfigVault`, `WorkspaceViewState`):** Defines the `SecretStore` trait (`get`, `set`, `delete`, `status`) backed by `ConfigVault` (`vault.json` with `0600` on Unix) on desktop/dev and cleanly injectable by Android Keystore / iOS Keychain plugins on mobile. Also persists `config.json` preferences (active brain, custom profiles, OAuth client ID, SSH targets, active SSH ID, recent workspaces, and per-workspace `WorkspaceViewState` storing `active_file_path` and `OpenBufferSnapshot` tabs).
- **`engine.rs` (`AppEngine`):**
  - Holds `data_dir`, `vault`, `secret_store: Arc<dyn SecretStore>`, `workspace: Arc<RwLock<Option<ActiveWorkspace>>>`, `providers`, `github_token`, `terminal_mgr`, and `event_tx: broadcast::Sender<AgentEvent>` (constructed via `new` or `with_secret_store`).
  - Automatically persists open tabs and Direct GitHub uncommitted `RamVfs` buffer snapshots across `read_file`, `write_file`, `revert_file`, `delete_file`, and `git_commit_and_optional_push`, restoring them via `WorkspaceInfo` and re-hydrating `RamVfs` overlays when reopening workspaces after Android WebView/process death.
  - Local repos clone into `<data_dir>/repos/<owner>__<repo>`; Direct GitHub `.agent-context/` persists under `<data_dir>/contexts/<owner>__<repo>` alongside `.agent-context/chat_history.json` (up to 60 turns).
  - Supports AI-drafted 2–5 word commit titles (`generate_commit_message` with deterministic fallback), `delete_file`, `revert_file`, `file_edges`, `search_text`, `secret_status` (booleans only), `recent_workspaces`, `restore_last_workspace`, `cancel_agent`, `clear_chat_history`, `llama_status` / `llama_start` / `llama_stop`, `runtime_capabilities`, `reject_pending_patch`, `PRootBootstrapManager` pack operations, and dynamic `select_execution_target` switching between local shell and `RemoteSshExecutor`.
- **`server.rs` HTTP & WebSocket Endpoints (Desktop/Dev Only; excluded on Android/iOS via `cfg`):**

| Method & Path | Handler (`server.rs`) | `AppEngine` Method |
| :--- | :--- | :--- |
| `GET /api/health` | inline | Health probe (`{ ok: true }`) |
| `GET /api/workspace` | `get_workspace` | `workspace_info` |
| `GET /api/workspace/recent` | `recent_workspaces` | `recent_workspaces` |
| `POST /api/workspace/restore-last` | `restore_last_workspace` | `restore_last_workspace` |
| `POST /api/workspace/open-local` | `open_local` | `open_local_workspace` |
| `POST /api/workspace/open-github` | `open_github` | `open_github_direct` / `open_github_local_clone` |
| `POST /api/workspace/upgrade-local` | `upgrade_local` | `upgrade_direct_to_local` |
| `GET /api/files` | `list_files` | `list_files` |
| `GET /api/files/read?path=...` | `read_file` | `read_file` + `file_symbols` |
| `POST /api/files/write` | `write_file` | `write_file` |
| `POST /api/files/delete` | `delete_file` | `delete_file` |
| `POST /api/files/revert` | `revert_file` | `revert_file` |
| `GET /api/files/search?q=...` | `search_text` | `search_text` |
| `GET /api/files/dirty` | `dirty_changes` | `dirty_changes` |
| `GET /api/files/diff?path=...` | `dirty_diff` | `dirty_diff` |
| `POST /api/index/rebuild` | `rebuild_index` | `index_workspace` |
| `GET /api/index/symbols?q=...` | `search_symbols` | `search_symbols` |
| `GET /api/index/hybrid?q=...` | `search_hybrid` | `search_hybrid` |
| `GET /api/index/file-symbols?path=...` | `file_symbols` | `file_symbols` |
| `GET /api/index/edges?path=...` | `file_edges` | `file_edges` |
| `GET /api/context` | `get_context` | `context_snapshot` |
| `GET /api/git/status` | `git_status` | `git_status` |
| `GET /api/git/diff` | `git_diff` | `git_diff_text` |
| `GET /api/git/branches` | `git_branches` | `git_branches` |
| `POST /api/git/checkout` | `git_checkout` | `git_checkout` |
| `POST /api/git/pull` | `git_pull` | `git_pull` |
| `GET /api/git/commits` | `git_commits` | `git_recent_commits` |
| `POST /api/git/commit` | `git_commit` | `git_commit_and_optional_push` |
| `GET /api/git/commit-draft` | `git_commit_draft` | `generate_commit_message` |
| `POST /api/git/oauth/start` | `oauth_start` | `oauth_device_start` |
| `POST /api/git/oauth/poll` | `oauth_poll` | `oauth_device_poll` |
| `GET /api/brains` | `list_brains` | `list_brains` |
| `POST /api/brains/select` | `select_brain` | `select_brain` |
| `POST /api/brains/upsert` | `upsert_brain` | `upsert_brain` |
| `POST /api/secrets` | `set_secret` | `set_secret` |
| `GET /api/secrets/status` | `secret_status` | `secret_status` |
| `GET /api/models/gguf` | `gguf_catalog` | `gguf_catalog` |
| `GET /api/models/gguf/installed` | `gguf_installed` | `gguf_installed` |
| `POST /api/models/gguf/download` | `gguf_download` | `gguf_download` |
| `POST /api/models/gguf/delete` | `gguf_delete` | `gguf_delete` |
| `GET /api/models/llama/status` | `llama_status` | `llama_status` |
| `POST /api/models/llama/start` | `llama_start` | `llama_start` |
| `POST /api/models/llama/stop` | `llama_stop` | `llama_stop` |
| `GET /api/runtime/capabilities` | `runtime_capabilities` | `runtime_capabilities` |
| `GET /api/runtime/toolchains` | `toolchains` | `toolchains` |
| `GET /api/runtime/toolchains/installed` | `toolchains_installed` | `toolchain_installed` |
| `POST /api/runtime/toolchains/install` | `toolchain_install` | `toolchain_install` |
| `POST /api/runtime/toolchains/remove` | `toolchain_remove` | `toolchain_remove` |
| `GET/POST /api/runtime/ssh` | `list_ssh` / `upsert_ssh` | `list_ssh_targets` / `upsert_ssh_target` |
| `POST /api/runtime/select` | `select_runtime` | `select_execution_target` |
| `POST /api/agent/prompt` | `run_prompt` | `run_agent_prompt` |
| `POST /api/agent/cancel` | `cancel_agent` | `cancel_agent` |
| `GET /api/agent/history` | `chat_history` | `chat_history` |
| `POST /api/agent/clear` | `clear_chat_history` | `clear_chat_history` |
| `GET /api/agent/pending-patches` | `pending_patches` | `pending_patches` |
| `POST /api/agent/apply-patch` | `apply_patch` | `apply_pending_patch` |
| `POST /api/agent/reject-patch` | `reject_patch` | `reject_pending_patch` |
| `POST /api/agent/rollback` | `rollback` | `rollback_snapshot` |
| `POST /api/agent/policy` | `set_policy` | `set_approval_policy` |
| `GET /ws/agent` | `ws_agent_events` | `subscribe_events` |
| `GET /ws/terminal` | `ws_terminal` | `terminal_mgr.spawn_shell` (+ resize JSON control) |

- **`src-tauri/src/lib.rs`:** Registers 62 `#[tauri::command]` handlers backed by `TauriAppState { engine: AppEngine }` (full feature parity with `server.rs` plus `terminal_spawn`, `terminal_send`, `terminal_resize`, `terminal_kill`), exposes `run_with_secret_store` for native mobile Keystore/Keychain injection, runs strictly over Tauri IPC on mobile (never starting localhost HTTP/WS port 4173), and bridges `agent-event` and `terminal-output` to the WebView.

---

## 4. Frontend Details (`ui/`)

- **`ui/src/api.ts` & `ui/src/webBackend.ts`:**
  - 3-way runtime router via `getBackendMode()`: detects `isTauriRuntime()` (`tauri`), probes `/api/health` (`bridge` -> HTTP + `/ws/agent` & `/ws/terminal`), or automatically engages pure-browser **`WebBackend`** (`web`, e.g. on static Vercel deployments) providing zero-server Direct GitHub RAM mode (`api.github.com` + `localStorage` PAT), Chrome/Edge `showDirectoryPicker()` local folder editing, and direct Gemini/OpenRouter CORS function-calling loops.
- **`ui/src/main.ts` (`IncodeApp`):** High-density neutral charcoal desktop workbench built on CSS Grid (`35px` `#323233` titlebar with `File Edit Selection View Go Run Terminal Help` dropdown menus and layout toggles, `44px` `#333333` **Activity Bar** with `@vscode/codicons` and rounded `#414141` active state, `18.6vw` `#252526` **Sidebar** switching Explorer/Search/Source Control, flexible center with `30px` `#1E1E1E`/`#2D2D2D` tab strip + CodeMirror/integrated Settings + `24.25dvh` `#1E1E1E` bottom panel, `32.15vw` `#252526` flex-column **Agent** panel, and `21px` `#007ACC` blue status bar) while preserving the `<960px` 5-tab mobile bottom nav + `visualViewport`-pinned soft-keyboard accessory bar. Delegates cleanly to `ui/src/modules/`:
  - **`modules/layoutModule.ts` (`LayoutController`):** Versioned `localStorage` layout prefs (`incode.layout.v2.*`), viewport clamping, pointer-capture splitters with double-click reset, maximize editor/terminal, native-style floating menus, context menus, and toasts.
  - **`modules/explorerModule.ts` (`ExplorerController`):** Native-style Explorer (`22px` rows, colored file icons, Git `M`/`U`/`D` badges, keyboard nav, right-click context menu, collapsible **Outline** & **Timeline**) plus dedicated **Search** sidebar view.
  - **`modules/editorModule.ts` (`EditorController`):** Single reused CodeMirror 6 `EditorView` caching per-buffer `EditorState` (preserves cursor/selection/scroll/undo across tabs), VS Code-style restrained syntax highlighting on `#1E1E1E`, `30px` tabs with dirty dot/hover close/middle-click close/context menu, integrated **Incode Settings** tab, breadcrumbs, back/forward history, find bar, mobile IME hardening, `visualViewport` pinning, and WebView buffer snapshot recovery.
  - **`modules/settingsModule.ts` (`SettingsController`):** Integrated **Incode Settings** editor tab (`224px` left nav + `#1E1E1E` right content, container-responsive strip below `620px`) covering Preferences, Agent/Models & Usage (honest `"Quota unavailable from provider"`), Providers, API Keys, Context, Permissions, Git/Repo Mode, Editor, Terminal, Runtime, SSH, Offline Models, Recent Workspaces, Feedback, and Account.
  - **`modules/agentModule.ts` (`AgentController`):** Dynamic conversation title header, **2 slide-over drawers** (left Conversations/Extensions/Settings drawer + right Overview/Open Tabs/Side Question/Tool Tasks drawer), colored-icon **Model Picker** popover, **Add Context (`+`)** popover (with local file attach), right-aligned `#2D2D2D` user bubbles, borderless flat assistant replies via XSS-safe `markdown.ts`, clickable file references, collapsible tool activity with real elapsed timing, inline colored diff review cards, and unified `16px`-radius Composer (`Enter`/`Shift+Enter`/`Escape`, Send→Stop button).
  - **`modules/extensionsModule.ts` (`ExtensionsController`), `modules/minimap.ts` (`CodeMinimapController`), `modules/providerIcons.ts`, `modules/fileIcons.ts` & `modules/markdown.ts`:** Live Open VSX Registry browser + built-in module list, interactive high-DPI canvas Code Minimap / mobile touch scrubber, colored SVG AI provider marks, original geometric colored language/folder icons, and strict HTML-escaped Markdown/code/diff renderer.
  - **`modules/terminalModule.ts` (`TerminalController`):** Docked `36px` `#1E1E1E` bottom panel (**Problems | Output | Debug Console | Terminal | Git Diff**), `xterm.js` + `FitAddon` + OS PTY on native/bridge, and honest interactive `incode-web $` console on Web.
  - **`modules/modalsModule.ts` (`ModalsController`):** Quick modal dialogs for Brain Swap + Custom Brain builder, Vault Key Status + OAuth Device Flow, `.agent-context/` inspector, and Runtime / Remote SSH / ARM64 PRoot / GGUF / `llama-server`.
  - **`modules/gitModule.ts` (`GitController`):** Source Control sidebar for Two-Mode GitHub / Local repo opening (with Web Folder Picker hints), Recent Repositories, branches, staging status sync, diff preview, Recent Commits, AI commit drafting, and push/remote-commit confirmations.
- **`ui/src/styles/*.css` & `ui/tests/workspace.visual.spec.ts`:** Modular stylesheet split imported by `ui/src/styles.css` plus Playwright visual regression suite (`playwright.config.ts`, reusing local Edge) verifying empty & golden populated states, exact `1524×1031` geometry, `#007ACC` status bar, collapsed panels, zero overflow, and mobile composer visibility across 8 viewports.
- **`ui/landing.html`, `ui/src/landing.ts`, `ui/src/landing.css` & `vercel.json`:** Flagship monochrome product showcase (`/`), OS-aware 5-platform download hub querying live GitHub Releases (`/download`), track comparisons, and multi-page Vite + Vercel SPA rewrites (`/`, `/ide`, `/download`, `/incode-ide`).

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
