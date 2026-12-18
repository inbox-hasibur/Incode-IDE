# About Incode IDE

> **One-line summary:** Incode IDE is a mobile-first, native-speed **Agentic IDE** that brings desktop-grade AI coding, codebase understanding, Git workflows, and local builds to your phone—without Electron bloat, vendor lock-in, or forced phone storage clones.

---

## 1. The Problems & How Incode IDE Solves Them

| # | Problem on Mobile Today | Incode IDE Solution |
| :- | :--- | :--- |
| **1** | **No Antigravity-grade agentic IDE on mobile or browser.** Desktop coding agents rely on heavy Electron/desktop runtimes that cannot run smoothly on phones or inside a quick browser tab, leaving mobile devs stuck with basic text editors or plain AI chat tabs that cannot read project symbols or apply diffs. | **Native Rust + C/C++ Engine + Zero-Install Web IDE.** Heavy lifting (file virtual filesystem, AST parsing, SQLite indexing, Git, AI routing, and shell execution) runs in native Rust and C libraries wrapped in **Tauri 2.0 Mobile**, alongside a pure-browser **Web IDE** edition (`vscode.dev` style on Vercel) for instant zero-install editing. |
| **2** | **Brain-Swap Amnesia (Vendor Lock-In).** Switching mid-task from Gemini to Claude (via OpenRouter), an external CLI agent, or a local offline model wipes out conversation memory—you have to re-explain your whole repo every time. | **In-IDE Knowledge Base + Brain Swap Capsule.** Project memory lives *inside* the IDE (`.agent-context/` + Tree-sitter AST + SQLite index), not inside one AI vendor's session. Swapping brains automatically compiles a fresh **Context Capsule** so the new model continues seamlessly. |
| **3** | **Phone Storage Exhaustion vs. Offline Git Needs.** Cloning large repositories fills limited phone storage, yet pure browser code viewers cannot commit cleanly or work offline on a plane or commute. | **Two-Mode GitHub Workflow Toggle.** Users switch per repository between **Direct GitHub Mode** (Zero Storage in RAM via GitHub API) and **Local Storage Mode** (PC-like `clone`, `branch`, `diff`, `commit`, and `push` via native `libgit2`), with one-tap upgrade between modes. |
| **4** | **Paid Subscriptions & Broken Free Scraping Hacks.** Many AI tools require costly subscriptions, while attempting to scrape/tunnel consumer Google Search AI web pages breaks constantly due to dynamic fingerprinting, JS challenges, CAPTCHAs, and Terms of Service bans. | **Official Free Tier + True Zero-Login Offline AI.** Defaults to the official **Google Gemini API Free Tier** (paste a free Google AI Studio key), supports **OpenRouter** / custom endpoints / local CLI agents, and integrates **`llama.cpp`** (C/C++) for zero-login on-device GGUF models (e.g., Qwen2.5-Coder). |
| **5** | **Desktop UIs Fail on Phone Screens.** Hover menus, tiny buttons, and virtual keyboards covering the editor make coding on a phone painful. | **Monochrome Touch-First IDE UI.** Antigravity-aligned monochrome charcoal UI with 5 mobile tabs (**Agent**, **Code**, **Files**, **Git**, **Term**), 3-column tablet/desktop split layout, interactive **Apply / Reject** diff cards, Voice-to-Prompt, and a **CodeMirror 6** touch accessory bar (`Tab`, `{}`, `()`, `[]`, `=>`, `;`, `/`, Undo/Redo). |

---

## 2. How It Works (For Non-Technical Readers)

Think of Incode IDE like a smart workshop divided into two parts:

1. **The Workshop Memory & Hands (Built on Your Phone):**
   - Keeps track of your files, edits, project map, and past decisions inside a dedicated `.agent-context/` notebook.
   - Understands your codebase structure instantly without sending your entire hard drive to the cloud every time.
   - Connects directly to GitHub—either **without downloading the whole project** (great when phone storage is low) or by **saving a full local copy** (great for offline coding and running builds).
2. **The Swappable AI Brain:**
   - You can plug in **any AI brain** you want: Google's free Gemini API (default), Claude/GPT/DeepSeek via OpenRouter, your own self-hosted AI on a home PC, a CLI tool, or a downloaded offline model running directly on your phone's chip.
   - Because the **Workshop Memory** lives inside Incode IDE, swapping from one AI to another is like changing drivers in a car—the map, route, and dashboard stay right where you left them.

---

## 3. Technical Architecture Overview (For Engineers)

```text
+-------------------------------------------------------------------------+
| Mobile UI Shell (ui/ - TypeScript, Vite, CodeMirror 6, xterm.js)        |
|   Monochrome Charcoal UI · Responsive 5-Tab Mobile / 3-Column Desktop   |
|   Top Bar: [Repo Pill] [Ctx % Pill] [Brain Swap Pill] [Keys & Status]   |
|   Features: Agent (Stop/Clear/Diffs), Code (Tabs/Find/Revert), Git/Term |
+------------------------------------+------------------------------------+
                                     |
          62 Tauri 2.0 IPC Commands  |   Axum HTTP + WebSocket Bridge
          (src-tauri/src/lib.rs)     |   (crates/incode-bridge)
                                     v
+-------------------------------------------------------------------------+
| Rust + C Core Engine (incode-core, incode-index, incode-git, ...)       |
|                                                                         |
|  1. VFS & Context (incode-core)                                         |
|     - RamVfs (Direct GitHub overlay) & LocalVfs (path-jailed disk)      |
|     - .agent-context/ + SecretRedactor + Token-Budgeted ContextCapsule  |
|     - ReAct AgentSession + Cooperative Cancel + Snapshot Rollback       |
|                                                                         |
|  2. Native Code Knowledge Base (incode-index)                           |
|     - C Tree-sitter parsers (Rust, TS/TSX/JS, Python, C)                |
|     - C SQLite (symbol_index.db) SHA-256 symbols, edges & RRF vectors   |
|                                                                         |
|  3. Dual-Mode Git Engine (incode-git)                                   |
|     - Mode 1: DirectGitHubClient + GitHub OAuth Device Flow             |
|     - Mode 2: LocalGitEngine (C libgit2 via git2) + Materialize Bridge  |
|                                                                         |
|  4. Pluggable Brain Router (incode-providers)                           |
|     - GeminiProvider (Default + 429 Backoff), OpenRouter / LAN,         |
|       CliSubprocessProvider (stdin/stdout), GGUF + GBNF llama.cpp       |
|                                                                         |
|  5. Execution & Terminal (incode-runtime)                               |
|     - Real OS PTY (portable-pty <-> xterm.js), PRoot Manager & SSH      |
+-------------------------------------------------------------------------+
```

---

## 4. Tech Stack Summary (Technical & Non-Technical)

| Layer | Technology | What It Does (Plain English) | Technical Role |
| :--- | :--- | :--- | :--- |
| **App Frame** | **Tauri 2.0 Mobile** + **Axum** | Lightweight app container that avoids desktop bloat | Native system WebView shell (`src-tauri`) + local HTTP/WS dev bridge (`incode-bridge`) |
| **Code Editor & Terminal** | **CodeMirror 6** + **xterm.js** | Smooth touch code editor and live command terminal | TypeScript UI (`ui/`) with syntax highlighting, keyboard bar, diff cards, WebSocket PTY |
| **Core Orchestrator** | **Rust** (`tokio`, `similar`, `regex`) | Fast, crash-resistant brain coordinator & file manager | Async `VfsProvider`, `SecretRedactor`, `ContextCapsule`, ReAct `AgentSession` (`incode-core`) |
| **Code Understanding** | **Tree-sitter (C)** + **SQLite (C)** | Maps every function and class in milliseconds | Native AST extraction + incremental SHA-256 `symbol_index.db` (`incode-index`) |
| **Git & GitHub** | **libgit2 (C)** + **reqwest (Rust)** | Saves storage with RAM-only GitHub mode or full local Git | GitHub REST/Git Data API (`DirectGitHubClient`) + `git2` (`LocalGitEngine`) (`incode-git`) |
| **AI Connectors** | **Gemini / OpenRouter / CLI / `llama.cpp`** | Plug in free, cloud, CLI, or offline AI brains | Normalized `AgentModel` trait, SSE streaming, `<tool_call>` GBNF fallback (`incode-providers`) |
| **Execution & Offload** | **portable-pty** + **PRoot** + **OpenSSH** | Real terminal inside phone or offloads builds to your home server | ConPTY/`openpty` PTY (`xterm.js`), ARM64 toolchain pack installer, and `RemoteSshExecutor` (`incode-runtime`) |

---

## 5. Distribution Channels & Release Tracks

Incode IDE ships cleanly across browser, desktop, and mobile with honest OS capability boundaries:

1. **Free Browser Web IDE & Showcase ([incode-ide.vercel.app](https://incode-ide.vercel.app) / `incodebd.com/incode-ide`):**
   - Zero-install `vscode.dev`-style web workspace powered purely by browser APIs (`WebBackend`): **Direct GitHub RAM Mode** (`api.github.com` + `localStorage` PAT), Chrome/Edge local folders via File System Access (`showDirectoryPicker()`), and direct **Gemini Free** / **OpenRouter** CORS tool loops.
2. **Desktop Installers (Windows `.msi`/`.exe`, macOS `.dmg`, Linux `.AppImage`/`.deb`):**
   - Full Tauri 2.0 + Rust/C native experience with local `libgit2`, real `portable-pty` shells, `llama.cpp` GGUF inference, and pure-Rust `russh` remote SSH builds—packaged automatically via `.github/workflows/release.yml`.
3. **Android (Play Store API 36 AAB vs. GitHub Sideload Full APK) & iOS:**
   - Hardware **Android Keystore** / **iOS Keychain** credential isolation via `SecretStore`, compile-time disabled loopback HTTP ports (Tauri IPC only), WebView process-death state recovery, on-device `llama.cpp` GGUF inference, plus full `PRoot` Linux compilers on Sideload APK and `russh` remote build offload on Play Store / App Store sandboxes.

---

## 6. Related Documentation

- [architecture.md](./architecture.md) — Deep system architecture, OS constraints, and security model
- [codebase-map.md](./codebase-map.md) — Exact file tree, symbol reference, API map, and bug-tracing guide
- [backlog.md](./backlog.md) — Phased roadmap, technical spikes, and implementation status
- [changelog.md](./changelog.md) — History of implemented features, fixes, and milestones
