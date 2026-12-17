# Repository Agent & Contributor Rules

All AI coding agents and human contributors working in **Incode IDE** must follow these rules on every task.

---

## 1. Read Context Before Editing

Before proposing or writing code changes, inspect:
- `docs/codebase-map.md` — exact file tree, crate boundaries, endpoints, and debugging paths.
- `docs/architecture.md` — system invariants, platform constraints, and security policies.
- `docs/backlog.md` — current milestone priorities and task status.

---

## 2. Mandatory Post-Change Docs & Codebase Map Sync

After **every** code change, feature addition, bug fix, or structural refactor:
1. **Regenerate `docs/codebase-map.md`:** Update the file tree, module/symbol summaries, API/Tauri command tables, frontend state notes, and bug-hunting playbook so `docs/codebase-map.md` always matches the real codebase.
2. **Update `docs/changelog.md`:** Record what was added, changed, or fixed under `[Unreleased]`.
3. **Update `docs/backlog.md`:** Mark completed (`[x]`) or partial (`[~]`) items accurately (never mark a task done before verifying it compiles and passes tests).
4. **Update `docs/architecture.md` & `docs/about-project.md`:** Whenever stack choices, architecture layers, or core workflows change.

---

## 3. Verification Before Committing

Run relevant checks after your final edit and never report unverified passes:
- **Rust core crates:** `cargo test -p incode-core -p incode-index -p incode-git -p incode-providers -p incode-runtime -p incode-bridge`
- **Tauri shell:** `cargo check -p incode-tauri`
- **Frontend UI (`ui/`):** `npm run build` (runs `tsc --noEmit && vite build`)

---

## 4. GitHub Commit & Push Rules

After completing changes, updating all documentation/codebase map, and verifying tests pass:
1. Stage all intended changes and verify `git status` contains no secrets, local `.db` files, or `.agent-context/` artifacts.
2. Commit and push to the active GitHub branch (`git push`).
3. **Natural Commit Message Format (Strict):**
   - Use **2 to 5 natural words** describing the change directly.
   - **Good examples:**
     - `Login and Registration`
     - `Add offline model manager`
     - `Fix index lock deadlock`
     - `Mobile editor accessory bar`
     - `GitHub direct commit flow`
   - **Strictly forbidden (No AI Footprint):**
     - No conventional commit prefixes (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `build:`, `ci:`, `style:`).
     - No colons (`:`) or scoped parentheses (`(ui)`) in commit messages.
     - No AI attribution trailers or auto-generated bullet-point commit bodies.

---

## 5. Engineering & Security Guardrails

- **No Secrets in Repo or Context:** Never commit API keys, tokens, or `.env` secrets. Keep `SecretRedactor` active on outbound LLM prompts and `.agent-context/` snapshots.
- **No Unsanctioned Scraping / Anti-Bot Bypasses:** Never implement CAPTCHA solvers, browser fingerprinting spoofing, or scraping tunnels (e.g., against consumer Google Search AI). Use official APIs or local `llama.cpp` inference only.
- **Path & Concurrency Safety:** Always route workspace file access through `normalize_rel_path` / `VfsProvider`, and never hold `std::sync::Mutex` locks across nested calls or `.await` points.
