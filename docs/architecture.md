# Incode IDE — System Architecture

> **Status:** Core Engine & Desktop/Web Shell Implemented (`27` integration tests) · Mobile Native NDK Spikes Pending  
> **Target Platforms:** Android (Primary, ARM64) · iOS (Secondary, Core + Remote SSH Execution) · Desktop / Mobile Web (Bridge Dev Mode)  
> **Core Principle:** Decouple the swappable AI "brain" from a native Rust + C/C++ engine that owns files, Git state, AST indexing, context memory, and tool execution.

---

## 1. Vision & Design Goals

Incode IDE is a **mobile-first, native-speed Agentic IDE** designed to bring desktop-grade agentic coding workflows (similar to Antigravity) to smartphones and tablets without Electron's memory overhead.

### Core Requirements
1. **Bring Any AI ("Brain Swap" Without Amnesia):** Connect to any AI provider via REST/streaming APIs, OpenRouter, local CLI agent subprocesses, or offline on-device models. Switching models mid-task preserves full project understanding because the knowledge base lives inside the IDE, not inside a vendor chat session.
2. **Zero-Cost & Zero-Login Options:** Default to the official **Google Gemini API Free Tier** (via Google AI Studio API key), supplemented by true offline, no-login local inference via **`llama.cpp`** (C/C++) on mobile hardware.
3. **Two-Mode GitHub Workflow:** When opening a repository, users toggle between:
   - **Direct GitHub Mode (Zero Storage):** Browse, edit, and commit directly to remote branches in RAM via the GitHub API without cloning to phone storage.
   - **Local Storage Mode (PC-like Workflow):** Full `git clone`, offline editing, local compilation/execution, `git diff`, and `git push` via embedded `libgit2`.
4. **Native Mobile Speed & Low Footprint:** Heavy lifting runs in a unified **Rust + C/C++** core (`libincode_core.so` / `IncodeCore.xcframework`), wrapped in a lightweight **Tauri 2.0 Mobile** WebView shell with a touch-optimized **CodeMirror 6** editor.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    UI["Mobile & Desktop UI: CodeMirror 6, xterm.js, Agent Chat (ui/)"]
    Bridge["Tauri 2.0 IPC (src-tauri/) & Axum HTTP/WS Bridge (incode-bridge)"]
    Core["incode-core: VfsProvider, AgentSession (ReAct + Cancel), Context Capsule"]

    subgraph Providers["AI Brain Layer - incode-providers"]
        Gemini["Gemini Free API (Default + 429 Backoff)"]
        OpenRouter["OpenRouter / OpenAI-Compatible APIs"]
        CLI["CLI Subprocess Adapter - stdin/stdout JSON"]
        Llama["llama.cpp Engine - GGUF Manager + GBNF / C++ Bridge"]
    end

    subgraph StorageGit["Git & Virtual Filesystem - incode-git"]
        DirectGH["Direct GitHub Mode: reqwest + Git Data API in RAM + OAuth Device"]
        LocalGit["Local Mode: C libgit2 (git2) Clone / Pull / Commit / Push"]
    end

    subgraph Knowledge["Knowledge Base - incode-index"]
        TreeSitter["Tree-sitter C Parsers: Rust, TS/TSX/JS, Python, C"]
        SqliteVec["C SQLite: Symbols, FTS5 BM25, Dependency Edges, 128-dim Hybrid RRF Vectors"]
        AgentCtx[".agent-context/: architecture.md, session_ledger.md, chat_history.json"]
    end

    subgraph Runtime["Execution Sandbox - incode-runtime"]
        PRoot["Android PRoot Bootstrap & ARM64 Toolchain Manager"]
        PTY["portable-pty (ConPTY / openpty) <-> xterm.js"]
        RemoteSSH["Remote SSH Executor - Pure-Rust russh (iOS + Android Sandboxes)"]
    end

    UI <--> Bridge
    Bridge <--> Core
    Core <--> Providers
    Core <--> StorageGit
    Core <--> Knowledge
    Core <--> Runtime
```

---

## 3. Technology Stack Summary

| Layer | Language / Library | Purpose |
| :--- | :--- | :--- |
| **Mobile App Shell** | Rust (**Tauri 2.0 Mobile**) | Native Android/iOS packaging, IPC, secure storage, minimal RAM overhead |
| **Code Editor & Terminal UI** | TypeScript (**CodeMirror 6** + **xterm.js** + **`@vscode/codicons`**) | Neutral charcoal desktop/mobile IDE shell (`ui/src/styles/*.css`, `#1E1E1E`/`#252526`/`#007ACC`), integrated Settings tab, smooth touch scrolling, syntax highlighting, inline AI diffs, PTY terminal |
| **Agent & API Router** | Rust (`tokio`, `reqwest`) | Normalized `ModelProvider` trait, streaming SSE, tool loop, Gemini/OpenRouter/CLI routing |
| **Git Operations** | C (**libgit2** via `git2`) + Rust (`reqwest`) | Native on-device clone/commit/push AND zero-storage GitHub API mode |
| **Knowledge Base & AST** | C (**Tree-sitter** + **SQLite** + **`sqlite-vec`**) | Millisecond AST parsing, symbol dependency maps, and vector retrieval across model swaps |
| **Local Offline AI** | C / C++ (**`llama.cpp`**) | Optional zero-login on-device GGUF inference (ARM64 NEON / Vulkan / Metal) |
| **Android Sandbox** | C (**PRoot** + ARM64 Linux binaries) | Isolated local execution of `clang`, `python`, `node`, `rustc`/`cargo` on Android |

### Why Tauri 2.0 Mobile (vs. Flutter + `flutter_rust_bridge`)
- **Primary Choice — Tauri 2.0 Mobile:** Keeps business logic, networking, state management, and tool orchestration 100% in Rust while leveraging **CodeMirror 6** and **xterm.js** directly in the native system WebView (Android System WebView / iOS `WKWebView`), avoiding re-implementing a high-performance code editor and VT100 terminal emulator in Dart.
- **Alternative — Flutter + `flutter_rust_bridge`:** Remains viable if custom native gesture rendering or Skia/Impeller canvas widgets become higher priority than CodeMirror 6 maturity. Keeping all core engine boundaries cleanly behind a Rust FFI/service crate (`incode-core`) makes the UI shell replaceable if needed.

---

## 4. Core Component Architecture

### 4.1 Native Core Library (`incode-core`)
Compiled as a single cross-platform core library:
- **Android:** `libincode_core.so` targeting `aarch64-linux-android` (primary) and `x86_64-linux-android` (emulator) via Android NDK.
- **iOS:** `IncodeCore.xcframework` targeting `aarch64-apple-ios` and `aarch64-apple-ios-sim`.

`incode-core` owns:
1. **Virtual File System (`VfsProvider` trait):** Abstracts file reads/writes/listing/watching so the Editor, Tree-sitter indexer, and AI tools work identically whether backed by RAM (Direct GitHub Mode) or disk (Local Storage Mode).
2. **Agent Orchestration Loop:** Executes the ReAct / tool-use loop asynchronously on `tokio`, streams partial tokens and diffs to the UI, enforces tool approval policies, and survives mobile UI suspension (via Android Foreground Service).
3. **Context & Memory Engine:** Maintains `.agent-context/` and compiles bounded prompt capsules on every turn and every model switch.

---

### 4.2 "Brain Swap" & Persistent Knowledge Base

Normally, switching from Gemini to Claude (via OpenRouter) or a local CLI tool resets the conversation to zero memory. Incode IDE solves this by making **the model stateless and the IDE stateful**.

#### A. Unified `ModelProvider` Trait (Rust)
Every backend implements one normalized streaming interface in `crates/incode-providers`:

```rust
pub enum ProviderKind {
    GeminiFree,          // Default: Google AI Studio REST/SSE API
    OpenRouter,          // Multi-model gateway (Claude, GPT, DeepSeek, Qwen, etc.)
    OpenAiCompatible,    // Custom endpoints (Ollama, vLLM, LM Studio, Groq, etc.)
    CliSubprocess,       // Local/PRoot CLI agent piped via stdin/stdout JSON/NDJSON
    LocalLlamaCpp,       // On-device C/C++ llama.cpp GGUF inference
}
```

Normalized tool schema exposed to all providers:
- `read_file` — Read line ranges from `VfsProvider` (never dumps unbounded files).
- `write_file` / `apply_diff` — Propose or apply targeted search-and-replace / unified diff edits.
- `list_dir` / `search_text` — Fast workspace discovery (via `ignore` / ripgrep-style traversal or in-memory VFS scan).
- `search_ast` — Query Tree-sitter symbol definitions, references, imports, and callers from SQLite.
- `run_terminal` — Execute build/test commands in PTY (Local/PRoot or Remote SSH) and capture exit code + `stdout`/`stderr`.
- `git_status` / `git_diff` — Inspect current uncommitted changes or remote dirty buffers.

**Fallback Tool Parser:** When using small local GGUF models or CLI tools without native OpenAI/Gemini JSON function-calling schemas, the provider adapter uses `llama.cpp` grammar constraints (GBNF) or structured XML/JSON block extraction so the Rust engine still intercepts and executes the exact same local tools.

#### B. Local Context Memory (`.agent-context/`)
Stored in the project metadata directory (and auto-excluded via `.git/info/exclude` in Local Mode, or kept in app-private cache in Direct GitHub Mode so user repositories stay clean unless opted in):

- **`architecture.md`:** Auto-updated high-level summary of repository structure, entrypoints, tech stack, and key conventions.
- **`session_ledger.md`:** Rolling structured state containing the active user goal, architectural decisions, verified file findings, and recent action outcomes.
- **`git_summary.txt`:** Compact rolling summary of recent commits + current dirty diff hunks.
- **`symbol_index.db` (SQLite + `sqlite-vec`):**
  - Parsed by **Tree-sitter (C)** on ARM64 in milliseconds per changed file (re-indexed incrementally by content SHA-256).
  - Tables for `files`, `symbols` (kind, name, signature, line range, docstring), `edges` (imports/calls), and `vec_chunks` (`sqlite-vec` virtual table for hybrid semantic + exact symbol lookup).

#### C. Context Capsule Handoff Protocol

```mermaid
sequenceDiagram
    participant User
    participant UI as Mobile UI
    participant Core as incode-core
    participant Mem as .agent-context + SQLite
    participant M1 as Gemini Free API
    participant M2 as Claude via OpenRouter

    User->>UI: Ask agent to refactor auth module
    UI->>Core: Start task
    Core->>Mem: Query AST symbols + architecture.md
    Mem-->>Core: Context Capsule (bounded tokens)
    Core->>M1: Prompt + Capsule + Normalized Tools
    M1-->>Core: Tool call: read_file / apply_diff
    Core->>Mem: Update session_ledger + dirty diff summary
    User->>UI: Tap Brain Swap -> Switch to OpenRouter Claude
    UI->>Core: Set active provider = OpenRouter
    Core->>Mem: Rebuild Context Capsule + compacted turn log
    Core->>M2: Resume task seamlessly with identical workspace state
```

Every turn (and especially on model swap) passes through a **Token Budget Packer** tailored to the target model's context window (e.g., 1M tokens on Gemini vs. 8K–32K on local GGUF vs. 200K on Claude):
1. System instructions + tool schemas (fixed budget)
2. `.agent-context/architecture.md` + `session_ledger.md` (pinned summary)
3. Current open editor file & cursor neighborhood + dirty `git diff`
4. Top-K `search_ast` / `sqlite-vec` hits relevant to the active prompt
5. Recent raw conversation turns (older turns compacted into `session_ledger.md`)

---

### 4.3 Two-Mode GitHub Workflow (Zero-Storage vs. Local PC Mode)

When opening any GitHub repository, the top bar / repository picker presents a two-mode toggle:

| Capability | Direct GitHub Mode (Zero Storage) | Local Storage Mode (PC-like) |
| :--- | :--- | :--- |
| **Storage Footprint** | Minimal (RAM + small LRU metadata cache) | Full clone in app-managed local workspace |
| **Engine** | Rust `reqwest` + `tokio` (REST / GraphQL + Git Data API) | C `libgit2` via Rust `git2` crate |
| **Initial Load** | Recursive Git Tree API (`?recursive=1`) + lazy blob fetch | `git2::Repository::clone()` (shallow `--depth 1` option supported) |
| **Code Editing & Diff** | In-memory dirty buffer overlay (`similar` crate diff) | Standard working tree files + `libgit2` index/workdir diff |
| **AST & AI Context** | Tree-sitter parses opened/cached buffers in RAM | Tree-sitter indexes full local repository into `symbol_index.db` |
| **Offline Support** | Read/edit already-cached files only | 100% offline editing, branching, diffing, committing |
| **Local Compilation** | Not local (use GitHub Actions / Remote Runner) | Full local builds on Android via PRoot + PTY |
| **Commit & Push** | Atomic Git Data API pipeline: Create Blobs -> Tree -> Commit -> Update Ref | `git commit` + `git push` over HTTPS/SSH via `libgit2` |

**Mode Upgrade / Downgrade:** Users can start browsing a huge monorepo in **Direct GitHub Mode** (zero phone storage used), and tap **"Clone Locally"** at any time to materialize it into Local Storage Mode, transferring open dirty buffers cleanly.

---

### 4.4 Android Local Execution & Self-Healing Loop (`PRoot` + PTY)

To let the AI agent run compilers, tests, linters, and read real error output on Android:
1. **Isolated Linux Rootfs via `PRoot` (C):**
   - Uses `PRoot` (`ptrace`-based user-space `chroot`/`mount --bind`) so Linux ARM64 packages from Termux-compatible repositories run without root access.
   - Modular, on-demand toolchain packs downloadable inside the app (avoiding bloated base APK sizes): **Python**, **Node.js**, **Clang/LLVM**, and **Rust (`rustc`/`cargo`)**.
2. **Rust PTY <-> `xterm.js`:**
   - Spawns interactive shells through a Rust pseudo-terminal (`portable-pty` or direct `openpty`/termios wrapper) piped over Tauri events to `xterm.js` in the UI.
   - The AI agent's `run_terminal` tool attaches to a structured command runner inside the same environment, streaming live output to the user and returning truncated `stdout`/`stderr` + exit code to the model so it can **self-heal compiler and test failures**.

> [!WARNING]
> **Critical Android OS Constraint (`W^X` / `targetSdk` `execve` Restriction):**  
> On Android 10+ (API 29+), apps targeting modern Play Store `targetSdk` levels are blocked by SELinux (`execute_no_trans`) from calling `execve()` on ELF binaries stored in writable app directories (`filesDir`). The architecture must address this in an early technical spike via one of two release tracks:
> 1. **Sideload / GitHub Release APK Track:** Target compatible SDK / Termux-style execution strategy for full on-device PRoot compilers.
> 2. **Play Store Compliant Track:** Package pre-approved native binaries as `lib*.so` in `jniLibs` (`nativeLibraryDir`, which is executable and read-only), use Wasm/WASI runtimes (`wasmtime`) for portable toolchains, and offer seamless **Remote SSH / Cloud Sandbox** execution for arbitrary toolchains.

> [!NOTE]
> **iOS Execution Reality:**  
> iOS does not permit `fork()`/`execve()` of external ELF/Mach-O compilers or CLI subprocesses on non-jailbroken devices. On iOS, Incode IDE supports **Direct GitHub Mode**, **Local `libgit2` Mode**, **API AI Providers**, **Metal-accelerated `llama.cpp`**, and **Remote SSH / Cloud Build Runners** for `run_terminal`.

---

## 5. Free / No-Login AI Strategy

### 5.1 Why Tunneling Consumer Google Search AI Will Break
Attempting to scrape or tunnel the consumer Google Search AI web interface (without an official API) is explicitly **out of scope and rejected** as an architectural dependency because:
- It relies on undocumented endpoints, dynamic browser fingerprinting, JavaScript challenges, and anti-bot / CAPTCHA gates.
- IP-based rate limits and session invalidation will break the IDE frequently for end users.
- Reverse-engineering or bypassing anti-bot controls violates Terms of Service and will result in app rejection/removal on Google Play and the Apple App Store.

### 5.2 Supported Zero-Cost & Zero-Login Alternatives
1. **Google Gemini API Free Tier (Default):**
   - Users paste a free API key from Google AI Studio during onboarding (guided 2-step flow).
   - Official, fast, supports large context windows, structured tool calling, and zero billing setup on the free tier.
2. **True Offline / No-Login On-Device AI (`llama.cpp` in C/C++):**
   - Compiled natively into `libincode_core.so` / `IncodeCore.xcframework` with **ARM64 NEON** (`dot` / `i8mm` intrinsics) and optional **Vulkan** (Android) / **Metal** (iOS) GPU offload.
   - Built-in GGUF Model Manager downloads verified quantized coding models (e.g., **Qwen2.5-Coder 1.5B / 3B Q4_K_M**) directly to device storage.
   - Zero login, zero API key, works on airplanes/offline, fully integrated into the `ModelProvider` tool loop.
3. **Self-Hosted / LAN Endpoints (Optional Zero-Cost):**
   - Connect to a user's own PC running **Ollama**, **LM Studio**, or **vLLM** over LAN or Tailscale using the `OpenAiCompatible` provider.

---

## 6. Mobile UX & Touch Ergonomics

Desktop IDEs fail on phones due to hover-dependent menus, narrow viewports, and virtual keyboard obstruction. Incode IDE's UI (`ui/`) is designed specifically for one-handed and two-thumb mobile workflows:

1. **Bottom-Tab / Sheet Workspace:** Quick switching between **Agent** (chat + diff cards + brain selector), **Code** (CodeMirror 6), **Files** (tree/search), **Git** (changes/branches/mode toggle), and **Terminal** (`xterm.js`).
2. **CodeMirror 6 Mobile Accessory Bar:** Floating bar pinned above the soft keyboard with single-tap programming keys (`Tab`, `{`, `}`, `(`, `)`, `[`, `]`, `=>`, `;`, `/`, `Esc`), quick undo/redo, and **"Accept / Reject AI Hunk"** buttons.
3. **Diff-First Agent Cards:** AI file edits appear in chat as compact, collapsible diff cards with line counts and one-tap **Apply**, **Reject**, or **Open in Editor**.
4. **Top Context & Brain Pill:** Persistent header pill displaying `[Active Model | Context % | Repo Mode]` so users can swap brains or toggle Direct/Local Git mode in two taps.

---

## 7. Security, Privacy & Agent Guardrails

- **Credential Isolation:** API keys (Gemini, OpenRouter) and GitHub OAuth tokens / PATs flow through the Rust `SecretStore` trait (`ConfigVault` on desktop/dev, **Android Keystore** `@TauriPlugin` / **iOS Keychain** on mobile), never written to `.agent-context/` or repository files.
- **Mobile Loopback Lock:** Localhost HTTP/WS server (`127.0.0.1:4173` in `incode-bridge`) is compile-time gated to desktop/dev builds only; Android and iOS builds communicate exclusively over Tauri 2.0 IPC.
- **Secret Redaction:** Outbound prompts and `.agent-context/` snapshots pass through a regex/entropy scrubber to block accidental leakage of `.env` keys or tokens to cloud LLMs.
- **Tiered Tool Approval:**
  - *Auto-Approved (Read-Only):* `read_file`, `list_dir`, `search_text`, `search_ast`, `git_status`, `git_diff`.
  - *User Review / Configurable Auto-Apply:* `write_file`, `apply_diff` (with one-tap rollback snapshot).
  - *Explicit Confirmation Required:* `run_terminal` (unless allowlisted), `git_push`, and Direct GitHub Mode remote branch commits.
- **Workspace Sandboxing:** File tools strictly canonicalize paths and reject traversal outside the active project root or VFS workspace.

---

## 8. Workspace Repository Structure

```text
Incode-IDE/
├── docs/
│   ├── about-project.md         # Problem, solutions, and non-technical / technical guide
│   ├── architecture.md          # System architecture, OS constraints, and security model
│   ├── backlog.md               # Progress overview, spikes (SPIKE-01..03), and milestones (INC-101..604)
│   ├── changelog.md             # Chronological feature and bugfix log
│   └── codebase-map.md          # Exact file tree, API/Tauri tables, and debugging playbook
├── crates/
│   ├── incode-core/             # VFS, diffs, Context Capsule, .agent-context/, ReAct agent + cancel
│   ├── incode-providers/        # ModelProvider trait (Gemini + backoff, OpenRouter, CLI, llama.cpp/GGUF)
│   ├── incode-git/              # GitHub REST RAM mode, OAuth Device Flow, and C libgit2 local mode
│   ├── incode-index/            # Tree-sitter C parsers + SQLite symbols, dependency edges & hybrid RRF
│   ├── incode-runtime/          # Shell runner, portable-pty OS PTY, PRoot bootstrap, Remote SSH runner
│   └── incode-bridge/           # AppEngine facade, ConfigVault (config/vault), and Axum HTTP/WS server
├── native/
│   ├── android/                 # Kotlin templates: IncodeAgentService.kt & IncodeVaultPlugin.kt
│   └── cpp/                     # CMake + C ABI bridge for native llama.cpp ARM64 NEON / Vulkan linking
├── src-tauri/                   # Tauri 2.0 shell exposing 62 #[tauri::command] IPC handlers + icons
└── ui/                          # Monochrome Antigravity TypeScript + CodeMirror 6 + xterm.js UI
```
