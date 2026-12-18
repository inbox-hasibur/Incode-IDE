<div align="center">

<img src="docs/assets/incode-logo.svg" width="80" alt="Incode IDE Logo" />

# Incode IDE

**Developed by [IncodeBD](https://github.com/inbox-hasibur)**

![Rust](https://img.shields.io/badge/Rust-1.100%2B-18181B?style=for-the-badge&logo=rust&logoColor=white)
![C Core](https://img.shields.io/badge/C%20Core-libgit2%20%C2%B7%20Tree--sitter%20%C2%B7%20SQLite-27272A?style=for-the-badge&logo=c&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri%202.0-Mobile%20Ready-18181B?style=for-the-badge&logo=tauri&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-CodeMirror%206%20%C2%B7%20xterm.js-27272A?style=for-the-badge&logo=typescript&logoColor=white)
![AI](https://img.shields.io/badge/AI-Gemini%20Free%20%C2%B7%20OpenRouter%20%C2%B7%20CLI%20%C2%B7%20llama.cpp-09090B?style=for-the-badge)

### Native-Speed Mobile Agentic IDE — Plug In Any AI, Keep One Local Codebase Brain, & Code From GitHub With Zero Storage or Full Local Git.

Incode IDE decouples swappable AI "brains" from a fast **Rust + C/C++** core engine wrapped in a monochromatic, touch-first **Tauri 2.0 Mobile + CodeMirror 6** shell.  
Switch between **Google Gemini Free API**, **OpenRouter**, **local CLI agents**, or **offline `llama.cpp`** mid-task without losing project context—and toggle any repo between **Zero-Storage Direct GitHub Mode** and **Local `libgit2` Clone Mode**.

[![Web IDE](https://img.shields.io/badge/Launch-Web%20IDE-F4F4F5?style=for-the-badge&labelColor=09090B)](https://incode-ide.vercel.app/ide)
[![Download Hub](https://img.shields.io/badge/Download-Flagship%20Page-18181B?style=for-the-badge&labelColor=09090B)](https://incode-ide.vercel.app)
[![Architecture](https://img.shields.io/badge/Read-System%20Architecture-27272A?style=for-the-badge&labelColor=09090B)](docs/architecture.md)
[![Codebase Map](https://img.shields.io/badge/Explore-Codebase%20Map-27272A?style=for-the-badge&labelColor=09090B)](docs/codebase-map.md)
[![Roadmap](https://img.shields.io/badge/View-Engineering%20Backlog-18181B?style=for-the-badge&labelColor=09090B)](docs/backlog.md)

<br />

<img src="docs/assets/incode-preview.svg" width="880" alt="Incode IDE Mobile UI & Decoupled Rust+C Architecture Preview" />

</div>

---

## Why Incode IDE? (Problem & Solution)

- **The Problem:** Antigravity-level agentic coding IDEs are trapped on desktops with heavy Electron memory footprints. Meanwhile, coding from a phone today forces you into basic text editors, paid AI lock-in (where swapping models wipes out project context), unreliable web-scraping hacks, or cloning multi-gigabyte repositories onto limited phone storage.
- **The Solution:** Incode IDE puts a native **Rust + C** workspace engine (`incode-core`, `incode-index`, `incode-git`) inside a lightweight mobile WebView shell. Your AST symbol map, architecture summary, and rolling session ledger live inside the IDE's `.agent-context/`, so **swapping AI brains mid-task preserves full codebase context**—while a single toggle lets you code **directly on GitHub in RAM** or **clone locally with `libgit2`**.

---

## Key Features

- **Brain Swap Without Amnesia (`incode-providers` + `.agent-context/`):**
  - Default **Google Gemini API Free Tier** (paste a free Google AI Studio key), plus **OpenRouter / OpenAI-compatible** endpoints (Claude, GPT, DeepSeek, Qwen, Ollama/LM Studio), **CLI subprocess agents** (`stdin`/`stdout`), and **`llama.cpp`** offline GGUF support (`<tool_call>` GBNF fallback parser).
  - Every turn and model swap compiles a token-budgeted **Context Capsule** from `.agent-context/architecture.md`, `session_ledger.md`, open file cursor lines, uncommitted diffs, and AST symbols.
- **Two-Mode GitHub Workflow (`incode-git`):**
  - **Direct GitHub Mode (Zero Storage):** Fetches recursive Git trees into a RAM Virtual Filesystem (`RamVfs`), loads blobs lazily on open, previews diffs, and commits atomically to remote branches via GitHub's Git Data API without cloning to phone storage.
  - **Local Storage Mode (PC-like):** Clones repositories locally via embedded **C `libgit2`** (`git2`), handles branching, diffs, staging, commits, and pushes offline, and supports **1-tap upgrade from Direct Mode** while carrying over unsaved RAM edits.
- **Native Code Knowledge Base (`incode-index`):**
  - Embedded **C Tree-sitter** parsers (Rust, TypeScript/TSX/JS, Python, C) + **C SQLite** (`symbol_index.db`) incrementally index symbols and dependency edges by SHA-256—working identically in both RAM Direct Mode and Local Disk Mode.
- **Touch-First Mobile Editor & Terminal (`ui/`):**
  - 5-tab mobile layout (**Agent**, **Code**, **Files**, **Git**, **Term**) built with **CodeMirror 6** and **xterm.js**.
  - Includes a keyboard **accessory bar** (`Tab`, `{}`, `()`, `[]`, `=>`, `;`, `/`, `Undo`, `Redo`, `Save`), one-tap **Diff Cards** (`Apply` / `Open File`), AST symbol jump dropdown, and WebSocket terminal controls.
- **Execution & Safety Guardrails (`incode-core` + `incode-runtime`):**
  - Strict workspace path jail (`normalize_rel_path`), automatic `SecretRedactor` scrubbing tokens before prompts/context persist, tiered `ApprovalPolicy`, rollback snapshot stack, interactive WebSocket shell, and Android `PRoot` toolchain spec (`python`, `node`, `clang`, `rustc`).

---

## Architecture & Tech Stack

| Layer | Technology | Plain-English Purpose | Crate / Directory |
| :--- | :--- | :--- | :--- |
| **App Shell** | **Tauri 2.0 Mobile** + **Axum** | Lightweight native app shell & local dev server | [`src-tauri/`](src-tauri) · [`crates/incode-bridge/`](crates/incode-bridge) |
| **Mobile UI** | **TypeScript**, **CodeMirror 6**, **xterm.js** | Touch editor, accessory keys, chat diffs & terminal | [`ui/`](ui) |
| **Core Engine** | **Rust** (`tokio`, `similar`, `regex`) | VFS, `.agent-context/`, Context Capsule & ReAct agent | [`crates/incode-core/`](crates/incode-core) |
| **AST & Index** | **Tree-sitter (C)** + **SQLite (C)** | Fast symbol parsing & incremental `symbol_index.db` | [`crates/incode-index/`](crates/incode-index) |
| **Git Engine** | **libgit2 (C)** + **reqwest (Rust)** | Zero-storage GitHub RAM mode & local PC-style Git | [`crates/incode-git/`](crates/incode-git) |
| **AI Router** | **Gemini Free**, **OpenRouter**, **CLI**, **`llama.cpp`** | Unified streaming tools & instant mid-task Brain Swap | [`crates/incode-providers/`](crates/incode-providers) |
| **Runtime** | **Rust Shell/PTY**, **PRoot (C)**, **SSH Spec** | Terminal execution & Android sandboxed compilers | [`crates/incode-runtime/`](crates/incode-runtime) |

---

## Current Status & Roadmap

- **Verified on Host (`x86_64`):** All 6 Rust + C core crates compile and pass 27 integration tests (`incode-core`, `incode-index`, `incode-git`, `incode-providers`, `incode-runtime`, `incode-bridge`), `cargo check -p incode-tauri` passes, and the multi-page `ui/` TypeScript + Vite bundle builds cleanly (`index.html` for Tauri/Web IDE with pure-browser `WebBackend`, plus `landing.html` flagship showcase & OS-aware download hub ready for Vercel via `vercel.json`).
- **CI, Releases & Web IDE:** GitHub Actions CI (`.github/workflows/ci.yml`) validates UI builds, Rust/C tests, Tauri checks, and Android NDK `arm64-v8a` compilation, while `.github/workflows/release.yml` builds tag-triggered Windows, macOS, Linux, and Android installers straight into GitHub Releases (feeding [incode-ide.vercel.app](https://incode-ide.vercel.app)). Native Android SDK/NDK verification (`SPIKE-01/02/03`), store signing, and iOS Xcode builds remain cleanly tracked in [docs/backlog.md](docs/backlog.md) (`Milestone 7–11`).

---

## Quick Start (Host Development)

```bash
# 1. Run Rust + C core unit & integration tests and verify Tauri shell
cargo test -p incode-core -p incode-index -p incode-git -p incode-providers -p incode-runtime -p incode-bridge
cargo check -p incode-tauri

# 2. Build the responsive CodeMirror 6 + xterm.js mobile web UI
cd ui && npm install && npm run build && cd ..

# 3. Launch the local IDE bridge server (serves UI + Rust/C core API)
INCODE_WORKSPACE=. cargo run -p incode-bridge
```

Open **`http://127.0.0.1:4173`** in your browser (or toggle mobile device view in DevTools) to open a repo, test Tree-sitter AST search, toggle Direct GitHub vs Local Clone, or swap AI brains.

---

## Documentation

| Document | Audience | Contents |
| :--- | :--- | :--- |
| [About Project](docs/about-project.md) | Everyone | Problems, solutions, non-technical explanation, and tech stack summary |
| [System Architecture](docs/architecture.md) | Engineers | Deep architecture, Brain Swap protocol, Two-Mode Git, Android/iOS constraints |
| [Codebase Map](docs/codebase-map.md) | Developers & AI | Exact file tree, crate symbols, REST/WS & Tauri tables, bug-hunting playbook |
| [Engineering Backlog](docs/backlog.md) | Contributors | Phase 0 spikes and Milestone 1–11 release sprint roadmap |
| [Changelog](docs/changelog.md) | Everyone | Chronological additions, improvements, and fixes |
| [Agent Rules](AGENTS.md) | AI & Contributors | Doc-sync, codebase-map regeneration, verification, and commit standards |
