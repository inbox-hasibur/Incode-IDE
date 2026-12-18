import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { AgentEvent, BackendMode, BrainProfile, FileEntry, WorkspaceInfo, api, escapeHtml, showcaseBasePrefix } from "./api";
import { CODE_PANE_HTML, EditorController } from "./modules/editorModule";
import { GIT_PANE_HTML, GitController } from "./modules/gitModule";
import { MODAL_HTML, ModalsController } from "./modules/modalsModule";
import { TERMINAL_PANE_HTML, TerminalController } from "./modules/terminalModule";

type TabId = "agent" | "code" | "files" | "git" | "terminal";
interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
}
interface TreeNode {
  name: string;
  path: string;
  dirs: Map<string, TreeNode>;
  files: FileEntry[];
}

const ICONS = {
  plus: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  ctx: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>`,
  undo: `<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>`,
  trash: `<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>`,
  mic: `<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`,
  send: `<svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`,
  stop: `<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/></svg>`,
  panel: `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/></svg>`,
  chevron: `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6 6 6-6 6"/></svg>`,
  chevronDown: `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>`,
  file: `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
};

class IncodeApp {
  private activeTab: TabId = "agent";
  private workspace: WorkspaceInfo | null = null;
  private brains: BrainProfile[] = [];
  private activeBrainId = "gemini-free";
  private backendMode: BackendMode = "bridge";
  private files: FileEntry[] = [];
  private expandedDirs: Set<string> = new Set(["src", "crates", "ui", "docs"]);
  private streamingMsgEl: HTMLElement | null = null;
  private unsubAgent: (() => void) | null = null;
  private unbindViewport: (() => void) | null = null;

  private editor = new EditorController({
    refreshFiles: () => this.refreshFiles(),
    switchToCodeTab: () => this.switchTab("code"),
  });
  private terminal = new TerminalController();
  private git = new GitController({
    getWorkspace: () => this.workspace,
    setWorkspace: (ws) => { this.workspace = ws; },
    resetBuffers: (ws) => this.editor.resetBuffers(ws),
    refreshAll: () => this.refreshAll(),
    switchTab: (tab) => this.switchTab(tab),
    appendSystemNote: (text) => { this.appendChat("system-note", text); },
  });
  private modals = new ModalsController({
    getBrains: () => this.brains,
    getActiveBrainId: () => this.activeBrainId,
    setActiveBrainId: (id) => { this.activeBrainId = id; },
    updateHeaderPills: () => this.updateHeaderPills(),
    refreshAll: () => this.refreshAll(),
  });

  async mount() {
    this.renderShell();
    this.editor.initEditor("");
    this.unbindViewport = this.editor.bindVisualViewport(() => {
      this.terminal.syncFit(this.activeTab === "terminal" || window.innerWidth >= 960);
    });
    this.unsubAgent = api.subscribeAgentEvents((ev) => this.handleAgentEvent(ev));
    window.addEventListener("beforeunload", () => {
      this.unsubAgent?.();
      this.unbindViewport?.();
      this.terminal.dispose();
    });
    if (window.innerWidth >= 960) this.terminal.ensureMounted();

    this.backendMode = await api.getBackendMode();
    const statusMode = document.getElementById("status-runtime");
    if (statusMode) statusMode.textContent = this.backendMode === "web" ? "Web IDE" : this.backendMode === "tauri" ? "Tauri Native" : "Local Bridge";
    if (this.backendMode === "web") {
      const webPill = document.getElementById("web-mode-pill")!;
      const homeUrl = `${showcaseBasePrefix()}/`;
      webPill.style.display = "inline-flex";
      webPill.onclick = () => (location.href = homeUrl);
      const brand = document.querySelector<HTMLElement>(".brand")!;
      brand.style.cursor = "pointer";
      brand.title = "Return to Incode IDE Showcase";
      brand.onclick = () => (location.href = homeUrl);
      this.terminal.enableWebModeBanner();
      this.git.enableWebModeHints();
    }

    const [{ workspace }, { recent }] = await Promise.all([
      api.getWorkspace(),
      api.recentWorkspaces().catch(() => ({ recent: [] })),
    ]);
    if (!workspace && recent.length > 0) await api.restoreLastWorkspace().catch(() => null);
    await this.refreshAll();
  }

  private renderShell() {
    document.getElementById("app")!.innerHTML = `
      <div class="shell">
        <header class="topbar">
          <div class="brand">
            <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
              <defs><mask id="top-mark-cut"><rect width="128" height="128" fill="white"/><circle cx="47.03" cy="47.03" r="10" fill="black"/></mask></defs>
              <rect x="4" y="4" width="120" height="120" rx="28" fill="#09090B" stroke="#2C2C32" stroke-width="3"/>
              <circle cx="64" cy="64" r="24" stroke="#FFFFFF" stroke-width="11" mask="url(#top-mark-cut)"/>
              <circle cx="47.03" cy="47.03" r="4.95" fill="#FFFFFF"/>
            </svg>
            <span id="ws-title">Incode IDE</span>
          </div>
          <div class="titlebar-center">
            <button id="mode-pill" class="pill">No Repo</button>
          </div>
          <div class="pill-row">
            <button id="web-mode-pill" class="pill" style="display:none;" title="Browser Web Mode · Open Showcase &amp; Downloads">Web Mode</button>
            <button id="top-git-btn" class="pill" title="Open Git &amp; Repositories">Git</button>
            <button id="settings-pill" class="pill">Keys</button>
            <button id="term-toggle-btn" class="icon-btn" title="Toggle Bottom Terminal">${ICONS.panel}</button>
          </div>
        </header>
        <main class="main-area">
          <section id="pane-files" class="tab-pane">
            <div class="pane-head">
              <span class="pane-title">Explorer</span>
              <div class="pane-actions">
                <button id="new-file-btn" class="icon-btn" title="New File">${ICONS.plus}</button>
                <button id="reindex-btn" class="icon-btn" title="Rebuild Index">${ICONS.refresh}</button>
              </div>
            </div>
            <div class="explorer-search">
              <input id="file-filter" placeholder="Filter files or AST..." />
            </div>
            <div id="files-list" class="scroll-col explorer-list"></div>
          </section>
          ${CODE_PANE_HTML}
          ${GIT_PANE_HTML}
          ${TERMINAL_PANE_HTML}
          <section id="pane-agent" class="tab-pane active">
            <div class="pane-head">
              <span class="pane-title">Agent</span>
              <div class="pane-actions">
                <button id="ctx-btn" class="icon-btn" title=".agent-context Knowledge Base">${ICONS.ctx}</button>
                <button id="rollback-btn" class="icon-btn" title="Undo Last Agent Edit">${ICONS.undo}</button>
                <button id="clear-chat-btn" class="icon-btn" title="Clear Chat History">${ICONS.trash}</button>
              </div>
            </div>
            <div id="chat-feed" class="scroll-col">
              <div class="chat-msg system-note">Open a repository in <b>Git</b> (Direct GitHub RAM or Local Folder/Clone) and paste your free Google AI Studio key under <b>Keys</b> to begin.</div>
            </div>
            <div class="composer-wrap">
              <div class="quick-chips">
                <button class="pill" data-chip="Explain this project's architecture using the indexed AST symbols.">/arch</button>
                <button class="pill" data-chip="Review uncommitted changes and summarize risks.">/diff</button>
                <button class="pill" data-chip="Find bugs or missing edge cases in the active file.">/review</button>
                <button class="pill" data-chip="Fix any compiler or type issues in the active file.">/fix</button>
                <button class="pill" data-chip="Write or update unit tests covering the active file.">/test</button>
              </div>
              <div class="composer-card">
                <textarea id="prompt-input" rows="2" placeholder="Ask anything, / for actions..."></textarea>
                <div class="composer-bar">
                  <div class="composer-left">
                    <button id="brain-pill" class="brain-chip" title="Swap AI Brain (context persists)">Gemini 2.5 Flash</button>
                  </div>
                  <div class="composer-right">
                    <select id="policy-select" class="policy-chip" title="Agent Approval Policy">
                      <option value="auto_apply_edits">Auto</option>
                      <option value="propose_diffs">Review</option>
                      <option value="full_autonomous">Full</option>
                    </select>
                    <button id="voice-btn" class="icon-btn" title="Voice to Prompt">${ICONS.mic}</button>
                    <button id="stop-prompt" class="send-circle" style="display:none;" title="Stop Generation">${ICONS.stop}</button>
                    <button id="send-prompt" class="send-circle" title="Send (Ctrl+Enter)">${ICONS.send}</button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
        <footer class="statusbar">
          <div class="status-group">
            <span id="status-ws">No Repo</span>
            <span id="ctx-pill" title="Active context usage">0% ctx</span>
          </div>
          <div class="status-group">
            <span id="status-runtime">Bridge</span>
            <span>Incode IDE</span>
          </div>
        </footer>
        <nav class="bottom-nav">
          <button class="nav-btn active" data-tab="agent">Agent</button>
          <button class="nav-btn" data-tab="code">Code</button>
          <button class="nav-btn" data-tab="files">Files</button>
          <button class="nav-btn" data-tab="git">Git</button>
          <button class="nav-btn" data-tab="terminal">Term</button>
        </nav>
      </div>
      ${MODAL_HTML}
    `;
    this.bindShellEvents();
  }

  private bindShellEvents() {
    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((b) => { b.onclick = () => this.switchTab(b.dataset.tab as TabId); });
    document.getElementById("brain-pill")!.onclick = () => this.modals.openBrainModal();
    document.getElementById("settings-pill")!.onclick = () => void this.modals.openKeysModal();
    document.getElementById("mode-pill")!.onclick = () => this.switchTab("git");
    document.getElementById("top-git-btn")!.onclick = () => this.switchTab(this.activeTab === "git" ? "code" : "git");
    document.getElementById("term-toggle-btn")!.onclick = () => {
      if (window.innerWidth < 960) return this.switchTab("terminal");
      document.querySelector(".shell")?.classList.toggle("term-collapsed");
      this.terminal.ensureMounted();
      this.terminal.syncFit(true);
    };
    document.getElementById("ctx-btn")!.onclick = () => void this.modals.openContextModal();
    document.getElementById("send-prompt")!.onclick = () => void this.submitPrompt();
    document.getElementById("stop-prompt")!.onclick = () => void api.cancelAgent();
    document.getElementById("voice-btn")!.onclick = () => this.startVoicePrompt();
    document.getElementById("prompt-input")!.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); void this.submitPrompt(); }
    });
    document.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.onclick = () => {
        const box = document.getElementById("prompt-input") as HTMLTextAreaElement;
        box.value = chip.dataset.chip ?? "";
        box.focus();
      };
    });
    document.getElementById("clear-chat-btn")!.onclick = async () => {
      if (!confirm("Clear current chat history? (.agent-context/architecture.md is preserved)")) return;
      await api.clearChatHistory();
      document.getElementById("chat-feed")!.innerHTML = `<div class="chat-msg system-note">Chat history cleared. Project knowledge base preserved.</div>`;
    };
    document.getElementById("rollback-btn")!.onclick = async () => {
      const res = await api.rollback();
      this.appendChat("system-note", res.reverted_path ? `Rolled back ${res.reverted_path}` : "Nothing to undo.");
      if (res.reverted_path && res.reverted_path === this.editor.activeFilePath) await this.editor.openFile(this.editor.activeFilePath);
      await this.refreshFiles();
    };
    document.getElementById("policy-select")!.onchange = async (e) => {
      await api.setPolicy((e.target as HTMLSelectElement).value as WorkspaceInfo["approval_policy"]);
    };
    document.getElementById("file-filter")!.oninput = () => void this.renderFilesOrSymbols();
    document.getElementById("new-file-btn")!.onclick = async () => {
      const path = prompt("New file relative path (e.g. src/helper.rs):");
      if (!path?.trim()) return;
      try {
        await api.writeFile(path.trim(), "");
        await this.refreshFiles();
        await this.editor.openFile(path.trim());
      } catch (err) { alert((err as Error).message); }
    };
    document.getElementById("reindex-btn")!.onclick = async () => {
      await api.rebuildIndex();
      await this.renderFilesOrSymbols();
    };
    this.editor.bindControls();
    this.git.bindControls();
    this.modals.bindControls();
    this.terminal.bindControls(() => void this.modals.openRuntimeInfoModal());
  }

  private switchTab(tab: TabId) {
    this.activeTab = tab;
    document.querySelectorAll(".tab-pane").forEach((el) => el.classList.remove("active"));
    document.getElementById(`pane-${tab}`)!.classList.add("active");
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab));
    if (tab === "terminal") { this.terminal.ensureMounted(); this.terminal.syncFit(true); }
    else if (tab === "git") void this.git.refreshGit();
  }

  private async refreshAll() {
    const [{ workspace }, brainsResp] = await Promise.all([api.getWorkspace(), api.listBrains()]);
    this.workspace = workspace; this.brains = brainsResp.profiles; this.activeBrainId = brainsResp.active_brain_id;
    this.updateHeaderPills(); await this.git.refreshRecentRepos();
    if (workspace) await Promise.all([this.refreshFiles(), this.git.refreshGit(), this.restoreHistory(), this.editor.restoreForWorkspace(workspace)]);
  }

  private updateHeaderPills() {
    const title = document.getElementById("ws-title")!;
    const modePill = document.getElementById("mode-pill")!;
    const statusWs = document.getElementById("status-ws")!;
    const upgradeBtn = document.getElementById("upgrade-local-btn")!;
    if (this.workspace) {
      title.textContent = this.workspace.name;
      const isDirect = this.workspace.mode === "direct_git_hub";
      const label = isDirect ? (this.workspace.tree_truncated ? "GitHub Direct (Truncated)" : "GitHub Direct") : "Local Clone";
      modePill.textContent = label;
      modePill.className = isDirect ? "pill accent" : "pill ok";
      statusWs.textContent = `${this.workspace.name} · ${label}`;
      upgradeBtn.style.display = isDirect ? "block" : "none";
      (document.getElementById("policy-select") as HTMLSelectElement).value = this.workspace.approval_policy;
    } else {
      title.textContent = "Incode IDE";
      modePill.textContent = "Open Repo";
      modePill.className = "pill";
      statusWs.textContent = "No Repo";
      upgradeBtn.style.display = "none";
    }
    const activeBrain = this.brains.find((b) => b.id === this.activeBrainId);
    document.getElementById("brain-pill")!.textContent = activeBrain ? activeBrain.display_name.split(" (")[0] : this.activeBrainId;
  }

  private async refreshFiles() {
    try { this.files = (await api.listFiles()).files; await this.renderFilesOrSymbols(); }
    catch { this.files = []; }
  }

  private async renderFilesOrSymbols() {
    const list = document.getElementById("files-list")!;
    const q = (document.getElementById("file-filter") as HTMLInputElement).value.trim();
    list.innerHTML = "";
    if (!this.files.length && !q) {
      list.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--subtle);">No repository open. Click <b>Git</b> to open a repo or local folder.</div>`;
      return;
    }
    if (q.length >= 2 && this.workspace) {
      try {
        const [syms, textRes] = await Promise.all([api.searchSymbols(q).catch(() => ({ symbols: [] })), api.searchText(q).catch(() => ({ matches: [] }))]);
        if (syms.symbols.length > 0) {
          list.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Symbols (${syms.symbols.length})</div>`);
          for (const sym of syms.symbols) {
            const row = document.createElement("div");
            row.className = "tree-row";
            row.style.paddingLeft = "10px";
            row.innerHTML = `<span class="tree-main"><b>${escapeHtml(sym.name)}</b> <span style="color:var(--subtle)">${escapeHtml(sym.file_path)}:${sym.start_line}</span></span>`;
            row.onclick = () => void this.editor.openFile(sym.file_path, sym.start_line);
            list.appendChild(row);
          }
        }
        if (textRes.matches.length > 0) {
          list.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Matches (${textRes.matches.length})</div>`);
          for (const m of textRes.matches.slice(0, 30)) {
            const row = document.createElement("div");
            row.className = "tree-row";
            row.style.paddingLeft = "10px";
            row.innerHTML = `<span class="tree-main">${escapeHtml(m.path)}:${m.line} <span style="color:var(--subtle)">${escapeHtml(m.preview)}</span></span>`;
            row.onclick = () => void this.editor.openFile(m.path, m.line);
            list.appendChild(row);
          }
        }
      } catch { /* fallback to filename tree */ }
    }
    const filtered = this.files.filter((f) => (q ? f.path.toLowerCase().includes(q.toLowerCase()) : true)).slice(0, 350);
    if (q) { for (const file of filtered) list.appendChild(this.makeFileRow(file, 0, file.path)); return; }
    const root: TreeNode = { name: "", path: "", dirs: new Map(), files: [] };
    for (const f of filtered) {
      const parts = f.path.split("/"); parts.pop();
      let cur = root; let prefix = "";
      for (const dir of parts) {
        prefix = prefix ? `${prefix}/${dir}` : dir;
        if (!cur.dirs.has(dir)) cur.dirs.set(dir, { name: dir, path: prefix, dirs: new Map(), files: [] });
        cur = cur.dirs.get(dir)!;
      }
      cur.files.push(f);
    }
    this.appendTreeNode(list, root, 0);
  }

  private appendTreeNode(container: HTMLElement, node: TreeNode, depth: number) {
    for (const dir of Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name))) {
      const expanded = this.expandedDirs.has(dir.path);
      const row = document.createElement("div");
      row.className = "tree-row folder";
      row.style.paddingLeft = `${8 + depth * 12}px`;
      row.innerHTML = `<span class="tree-main">${expanded ? ICONS.chevronDown : ICONS.chevron}<span>${escapeHtml(dir.name)}</span></span>`;
      row.onclick = () => {
        if (this.expandedDirs.has(dir.path)) this.expandedDirs.delete(dir.path);
        else this.expandedDirs.add(dir.path);
        void this.renderFilesOrSymbols();
      };
      container.appendChild(row);
      if (expanded) this.appendTreeNode(container, dir, depth + 1);
    }
    for (const file of node.files.sort((a, b) => a.path.localeCompare(b.path))) {
      const name = file.path.split("/").pop() ?? file.path;
      container.appendChild(this.makeFileRow(file, depth, name));
    }
  }

  private makeFileRow(file: FileEntry, depth: number, label: string): HTMLElement {
    const row = document.createElement("div");
    row.className = `tree-row${this.editor.activeFilePath === file.path ? " active" : ""}`;
    row.style.paddingLeft = `${10 + depth * 12}px`;
    row.innerHTML = `<span class="tree-main" title="${escapeHtml(file.path)}">${ICONS.file}<span>${escapeHtml(label)}</span></span>${file.dirty ? `<span class="tree-dirty-dot" title="Modified"></span>` : ""}<button class="tree-del" title="Delete file">x</button>`;
    row.querySelector<HTMLElement>(".tree-main")!.onclick = () => {
      void this.editor.openFile(file.path).then(() => this.renderFilesOrSymbols());
    };
    row.querySelector<HTMLButtonElement>(".tree-del")!.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete ${file.path}?`)) return;
      await api.deleteFile(file.path);
      this.editor.deleteBuffer(file.path);
      await this.refreshFiles();
    };
    return row;
  }

  private startVoicePrompt() {
    const win = window as unknown as { SpeechRecognition?: new () => SpeechRecLike; webkitSpeechRecognition?: new () => SpeechRecLike };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) return alert("Web Speech recognition is not available in this WebView/browser.");
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const t = ev.results?.[0]?.[0]?.transcript ?? "";
      if (t) { const box = document.getElementById("prompt-input") as HTMLTextAreaElement; box.value = box.value ? `${box.value} ${t}` : t; }
    };
    rec.start();
  }

  private async submitPrompt() {
    const input = document.getElementById("prompt-input") as HTMLTextAreaElement;
    const sendBtn = document.getElementById("send-prompt") as HTMLButtonElement;
    const stopBtn = document.getElementById("stop-prompt") as HTMLButtonElement;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    this.appendChat("user", text);
    this.streamingMsgEl = null;
    sendBtn.style.display = "none";
    stopBtn.style.display = "inline-flex";
    try {
      const res = await api.runPrompt(text, this.editor.activeFilePath ?? undefined);
      if (!this.streamingMsgEl && res.reply) this.appendChat("assistant", res.reply);
      await this.editor.syncAfterAgentTurn();
      await this.refreshFiles();
    } catch (err) {
      this.appendChat("system-note", `Error: ${(err as Error).message}`);
    } finally {
      stopBtn.style.display = "none";
      sendBtn.style.display = "inline-flex";
    }
  }

  private async restoreHistory() {
    try {
      const [{ history }, { patches }] = await Promise.all([api.chatHistory(), api.pendingPatches()]);
      const feed = document.getElementById("chat-feed")!;
      if (history.length > 0 || patches.length > 0) {
        feed.innerHTML = "";
        for (const msg of history) {
          if (msg.role === "user") this.appendChat("user", msg.content);
          else if (msg.role === "assistant" && msg.content.trim()) this.appendChat("assistant", msg.content);
        }
        for (const p of patches) this.appendDiffCard(p.id, p.report, false);
      }
    } catch { /* no persisted history yet */ }
  }

  private handleAgentEvent(ev: AgentEvent) {
    if (ev.type === "turn_started") {
      this.appendChat("system-note", `${ev.provider} · ~${ev.capsule_tokens} ctx tokens`);
      this.streamingMsgEl = this.appendChat("assistant", "");
    } else if (ev.type === "usage_updated") {
      const total = ev.input_tokens + ev.output_tokens;
      const pct = ev.context_window > 0 ? Math.min(100, Math.round((total / ev.context_window) * 100)) : 0;
      const ctxPill = document.getElementById("ctx-pill");
      if (ctxPill) { ctxPill.textContent = `${pct}% · ${(total / 1000).toFixed(1)}k`; ctxPill.title = `${ev.input_tokens} in / ${ev.output_tokens} out of ${ev.context_window} tokens`; }
    } else if (ev.type === "text_delta") {
      if (!this.streamingMsgEl) this.streamingMsgEl = this.appendChat("assistant", "");
      this.streamingMsgEl.textContent = (this.streamingMsgEl.textContent ?? "") + ev.text;
    } else if (ev.type === "tool_started") {
      this.appendChat("system-note", `Tool -> ${ev.name}`);
    } else if (ev.type === "diff_proposed") {
      this.appendDiffCard(ev.proposal_id, ev.report, ev.applied);
    } else if (ev.type === "brain_swapped") {
      this.appendChat("system-note", `Brain Swapped: ${ev.from_provider} -> ${ev.to_provider} (~${ev.capsule_tokens} tokens)`);
    } else if (ev.type === "turn_finished") {
      this.streamingMsgEl = null;
    } else if (ev.type === "error") {
      this.appendChat("system-note", `Error: ${ev.message}`);
    }
  }

  private appendChat(cls: string, text: string): HTMLElement {
    const feed = document.getElementById("chat-feed")!;
    const div = document.createElement("div");
    div.className = `chat-msg ${cls}`;
    div.textContent = text;
    feed.appendChild(div);
    feed.scrollTop = feed.scrollHeight;
    return div;
  }

  private appendDiffCard(proposalId: string, report: { path: string; unified_diff: string; additions: number; deletions: number }, applied: boolean) {
    const feed = document.getElementById("chat-feed")!;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:6px;"><strong>${escapeHtml(report.path)} (+${report.additions} / -${report.deletions})</strong><span class="badge ${applied ? "" : "dirty"}">${applied ? "Applied" : "Pending"}</span></div><pre class="diff-box" style="max-height:160px;"></pre><div class="row" style="margin-top:8px;">${applied ? "" : `<button class="btn small primary apply-btn">Apply</button><button class="btn small reject-btn">Reject</button>`}<button class="btn small inspect-btn">Open File</button></div>`;
    card.querySelector("pre")!.textContent = report.unified_diff;
    card.querySelector<HTMLButtonElement>(".inspect-btn")!.onclick = () => void this.editor.openFile(report.path);
    const applyBtn = card.querySelector<HTMLButtonElement>(".apply-btn");
    const rejectBtn = card.querySelector<HTMLButtonElement>(".reject-btn");
    const badge = card.querySelector<HTMLElement>(".badge");
    if (applyBtn) applyBtn.onclick = async () => { await api.applyPatch(proposalId); applyBtn.remove(); rejectBtn?.remove(); if (badge) { badge.className = "badge"; badge.textContent = "Applied"; } await this.refreshFiles(); };
    if (rejectBtn) rejectBtn.onclick = async () => { await api.rejectPatch(proposalId); applyBtn?.remove(); rejectBtn.remove(); if (badge) { badge.className = "badge"; badge.textContent = "Rejected"; } };
    feed.appendChild(card);
    feed.scrollTop = feed.scrollHeight;
  }
}

new IncodeApp().mount();
