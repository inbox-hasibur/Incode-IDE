# Repository Agent & Contributor Rules

All AI coding agents and human contributors working in **Incode IDE** must follow these rules **automatically on every task without waiting for the user to remind or ask again**.

---

## 1. Read Context Before Editing

Before proposing or writing code changes, inspect:
- `docs/codebase-map.md` — exact file tree, crate boundaries, endpoints, and debugging paths.
- `docs/architecture.md` — system invariants, platform constraints, and security policies.
- `docs/backlog.md` — current milestone priorities, progress overview table, and task status.

---

## 2. Mandatory Post-Change Docs & Codebase Map Sync (Automatic After Every Change)

At the end of **every** code change, feature addition, bug fix, config tweak, or asset change — before finishing your turn:
1. **Regenerate `docs/codebase-map.md`:**
   - Add every newly created file/directory and remove any deleted/renamed entries in Section 1's repository file tree.
   - Update module/symbol summaries, Axum HTTP endpoint tables, exact `#[tauri::command]` count, frontend state/control notes, and the bug-hunting playbook so `docs/codebase-map.md` always matches the live codebase.
2. **Update `docs/changelog.md`:**
   - Record every added, changed, or fixed behavior under `## [Unreleased]`.
3. **Update `docs/backlog.md`:**
   - Update the top **Progress Overview** table (`Done` / `In Progress` / `Planned` counts and command/test counts).
   - Check (`[x]`), mark partial (`[~]`), or revert (`[ ]`) affected items accurately with concrete implementation notes (never mark a task `[x]` before verifying tests/builds pass).
4. **Update `docs/architecture.md`, `docs/about-project.md` & `README.md`:**
   - Sync whenever architecture diagrams, stack choices, verified test/command counts, or core user workflows change.

---

## 3. Verification Before Committing (Must Pass Zero Errors)

Run all verification checks after your final code + doc edit and never report unverified passes:
- **Docs & File-Tree Sync Audit:** `node scripts/check-docs-sync.mjs`
- **Frontend UI (`ui/`):** `npm run build` (runs `tsc --noEmit && vite build`)
- **Rust + C Core Crates:** `cargo test -p incode-core -p incode-index -p incode-git -p incode-providers -p incode-runtime -p incode-bridge`
- **Tauri Shell:** `cargo check -p incode-tauri`

---

## 4. Automatic GitHub Commit & Push (Run Last After Every Change)

Immediately after completing code changes, syncing all docs (`changelog.md`, `backlog.md`, `codebase-map.md`), and passing all Section 3 checks — **always** commit and push on your own:
1. Run `git status --short` and verify there are no secrets, `.env` files, local `.db` files, or `.agent-context/` artifacts staged.
2. Stage (`git add -A`), commit, and push to the active GitHub branch (`git push`).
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

---

## 6. Mandatory UI Fidelity and Visual Verification Rules

### Desktop Design Source of Truth

The Incode IDE desktop workspace uses a high-density, native-style neutral charcoal IDE visual system with restrained semantic accents, language-specific colored file icons, and blue system chrome (`#323233` titlebar, `#333333` activity bar, `#252526` explorer/agent/settings nav, `#1E1E1E` editor/terminal/settings content, `#2D2D2D` inactive tabs/composer/user bubbles, `#007ACC` status bar).

### Forbidden UI Changes

- Do not redesign the IDE as a SaaS dashboard or replace the charcoal hierarchy with uniform black.
- Do not introduce decorative gradients, glassmorphism, or unnecessary card containers inside the workspace.
- Do not replace IDE Codicons or SVG file icons with emojis.
- Do not remove semantic colors, increase spacing without reference evidence, or duplicate onboarding actions across panels.
- Do not replace functional components with static mockups, break `<960px` mobile 5-tab/accessory-bar behavior, or fabricate provider quotas/plans/diagnostics.

### Required Visual Verification

Every visual frontend change must:
1. Build cleanly (`ui/` `npm run build`).
2. Run the actual rendered frontend and capture desktop + mobile screenshots (`npx playwright test` in `ui/` using local Edge channel).
3. Inspect screenshots visually, verify panel geometry, colors, and zero horizontal overflow.
4. Fix any identified regressions before claiming completion.

A successful TypeScript build alone is never proof of visual correctness. If visual testing cannot be executed in a given environment, explicitly mark visual verification incomplete.
