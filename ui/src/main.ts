import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { AgentEvent, AstSymbol, BackendMode, BrainProfile, FileEntry, WorkspaceInfo, api, escapeHtml, showcaseBasePrefix } from "./api";
import { CODE_PANE_HTML, EditorController } from "./modules/editorModule";
import { GIT_PANE_HTML, GitController } from "./modules/gitModule";
import { MODAL_HTML, ModalsController } from "./modules/modalsModule";
import { TERMINAL_PANE_HTML, TerminalController } from "./modules/terminalModule";

type TabId = "agent" | "code" | "files" | "git" | "terminal";
interface SpeechRecLike { lang: string; interimResults: boolean; onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((ev: unknown) => void) | null; onend: (() => void) | null; start: () => void; }
interface TreeNode { name: string; path: string; dirs: Map<string, TreeNode>; files: FileEntry[]; }

const IC = {
  files: `<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
  search: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  git: `<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M18 8.5c0 4-6 3.5-12 7"/></svg>`,
  term: `<svg viewBox="0 0 24 24"><path d="m5 8 4 4-4 4M11 16h8"/></svg>`,
  gear: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>`,
  download: `<svg viewBox="0 0 24 24"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>`,
  newFile: `<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 12v6M9 15h6"/></svg>`,
  newDir: `<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v6M9 14h6"/></svg>`,
  openDir: `<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v2"/><path d="M3 19l2-8h16l-2 8z"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  sideL: `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>`,
  sideB: `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/></svg>`,
  sideR: `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>`,
  ctx: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>`,
  undo: `<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>`,
  trash: `<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>`,
  mic: `<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`,
  send: `<svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`,
  stop: `<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/></svg>`,
  gitBranch: `<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="18" r="2.2"/><circle cx="6" cy="18" r="2.2"/><path d="M6 8.2v7.6M18 15.8v-3a4 4 0 0 0-4-4H6"/></svg>`,
  err: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>`,
  warn: `<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/></svg>`,
  plus: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`,
  chevR: `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6 6 6-6 6"/></svg>`,
  chevD: `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>`,
  fIco: `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
};

class IncodeApp {
  private activeTab: TabId = "agent";
  private workspace: WorkspaceInfo | null = null;
  private brains: BrainProfile[] = [];
  private activeBrainId = "gemini-free";
  private backendMode: BackendMode = "bridge";
  private files: FileEntry[] = [];
  private expandedDirs: Set<string> = new Set(["src", "crates", "ui", "docs"]);
  private virtualFolders: Set<string> = new Set();
  private streamingMsgEl: HTMLElement | null = null;
  private unsubAgent: (() => void) | null = null;
  private unbindViewport: (() => void) | null = null;

  private editor = new EditorController({
    refreshFiles: () => this.refreshFiles(),
    switchToCodeTab: () => this.switchTab("code"),
    onSymbolsChanged: (syms) => this.renderOutline(syms),
    onWelcomeAction: (act) => {
      if (act === "repo") this.switchTab("git");
      else if (act === "folder") void this.openLocalFolderQuick();
      else if (act === "new") void this.createNewFileFlow();
      else void this.modals.openKeysModal();
    },
  });
  private terminal = new TerminalController();
  private git = new GitController({
    getWorkspace: () => this.workspace,
    setWorkspace: (ws) => { this.workspace = ws; },
    resetBuffers: (ws) => this.editor.resetBuffers(ws),
    refreshAll: () => this.refreshAll(),
    switchTab: (tab) => this.switchTab(tab),
    appendSystemNote: (text) => { this.appendChat("system-note", text); this.terminal.appendOutput(text); },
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
    window.addEventListener("keydown", (e) => this.handleGlobalShortcut(e));
    window.addEventListener("beforeunload", () => {
      this.unsubAgent?.(); this.unbindViewport?.(); this.terminal.dispose();
    });

    this.backendMode = await api.getBackendMode();
    const statusMode = document.getElementById("status-runtime");
    if (statusMode) statusMode.textContent = this.backendMode === "web" ? "Web IDE" : this.backendMode === "tauri" ? "Tauri Native" : "Local Bridge";
    if (this.backendMode === "web") {
      const homeUrl = `${showcaseBasePrefix()}/landing.html`;
      const webPill = document.getElementById("web-mode-pill")!;
      webPill.style.display = "inline-flex";
      webPill.onclick = () => (location.href = homeUrl);
      const brand = document.querySelector<HTMLElement>(".brand")!;
      brand.style.cursor = "pointer";
      brand.title = "Open Incode IDE Showcase & Downloads";
      brand.onclick = () => (location.href = homeUrl);
      this.terminal.enableWebModeBanner();
      this.git.enableWebModeHints();
    } else if (window.innerWidth >= 960) {
      this.terminal.ensureMounted();
    }

    const [{ workspace }, { recent }] = await Promise.all([api.getWorkspace(), api.recentWorkspaces().catch(() => ({ recent: [] }))]);
    if (!workspace && recent.length > 0) await api.restoreLastWorkspace().catch(() => null);
    await this.refreshAll();
    this.terminal.appendOutput(`Session started (${this.backendMode} mode).`);
  }

  private renderShell() {
    const dlHref = `${showcaseBasePrefix()}/landing.html#downloads`;
    document.getElementById("app")!.innerHTML = `
      <div class="shell">
        <header class="topbar">
          <div class="titlebar-left">
            <div class="brand">
              <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
                <defs><mask id="top-mark-cut"><rect width="128" height="128" fill="white"/><circle cx="47.03" cy="47.03" r="10" fill="black"/></mask></defs>
                <rect x="4" y="4" width="120" height="120" rx="28" fill="#09090B" stroke="#2C2C32" stroke-width="3"/>
                <circle cx="64" cy="64" r="24" stroke="#FFFFFF" stroke-width="11" mask="url(#top-mark-cut)"/>
                <circle cx="47.03" cy="47.03" r="4.95" fill="#FFFFFF"/>
              </svg>
              <span id="ws-title">Incode IDE</span>
            </div>
            <div class="menu-strip">
              <button id="menu-file" class="menu-btn">File</button>
              <button id="menu-git" class="menu-btn">Git</button>
              <button id="menu-term" class="menu-btn">Terminal</button>
              <a id="menu-help" class="menu-btn" href="${showcaseBasePrefix()}/landing.html" title="Showcase &amp; Downloads">Help</a>
            </div>
          </div>
          <div class="titlebar-center">
            <button id="mode-pill" class="repo-search-bar" title="Open Repository or Switch Git Mode">${IC.search.replace("<svg ", '<svg style="width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:2;flex-shrink:0;" ')}<span id="mode-pill-text">Open Repo...</span></button>
          </div>
          <div class="pill-row">
            <button id="web-mode-pill" class="pill" style="display:none;" title="Browser Web Mode · Showcase &amp; Downloads">Web Mode</button>
            <button id="settings-pill" class="pill mobile-only">Keys</button>
            <button id="toggle-explorer-btn" class="icon-btn active desktop-only" title="Toggle Explorer (Ctrl+B)">${IC.sideL}</button>
            <button id="term-toggle-btn" class="icon-btn active desktop-only" title="Toggle Terminal (Ctrl+J)">${IC.sideB}</button>
            <button id="toggle-agent-btn" class="icon-btn active desktop-only" title="Toggle Agent Sidebar">${IC.sideR}</button>
          </div>
        </header>
        <main class="main-area">
          <aside class="activity-bar">
            <div class="activity-top">
              <button id="act-explorer" class="act-btn active" title="Explorer (Ctrl+B)">${IC.files}</button>
              <button id="act-search" class="act-btn" title="Search Files &amp; AST">${IC.search}</button>
              <button id="act-git" class="act-btn" title="Source Control (Git)">${IC.git}<span id="git-act-badge" class="act-badge">0</span></button>
              <button id="act-term" class="act-btn" title="Terminal (Ctrl+J)">${IC.term}</button>
            </div>
            <div class="activity-bottom">
              <a class="act-btn" href="${dlHref}" title="Downloads &amp; Showcase">${IC.download}</a>
              <button id="act-keys" class="act-btn" title="API Keys &amp; Vault">${IC.gear}</button>
            </div>
          </aside>
          <section id="pane-files" class="tab-pane">
            <div class="pane-head">
              <span class="pane-title" id="explorer-title">Explorer</span>
              <div class="pane-actions">
                <button id="new-file-btn" class="icon-btn" title="New File (Ctrl+N)">${IC.newFile}</button>
                <button id="new-folder-btn" class="icon-btn" title="New Folder">${IC.newDir}</button>
                <button id="open-folder-icon" class="icon-btn" title="Open Local Folder (Ctrl+O)">${IC.openDir}</button>
                <button id="reindex-btn" class="icon-btn" title="Refresh / Rebuild Index">${IC.refresh}</button>
              </div>
            </div>
            <div class="explorer-search"><input id="file-filter" placeholder="Search files or AST..." /></div>
            <div id="files-list" class="scroll-col explorer-list"></div>
            <div id="explorer-outline" class="explorer-section">
              <div id="outline-head" class="outline-head"><span>Outline</span><span id="outline-count">0</span></div>
              <div id="outline-body" class="outline-body"><div style="padding:4px 12px;font-size:11.5px;color:var(--subtle);">No symbols in active file.</div></div>
            </div>
            <div id="explorer-timeline" class="explorer-section collapsed">
              <div id="timeline-head" class="outline-head"><span>Timeline</span><span id="timeline-count">0</span></div>
              <div id="timeline-body" class="outline-body"><div style="padding:4px 12px;font-size:11.5px;color:var(--subtle);">No commits loaded.</div></div>
            </div>
          </section>
          <div id="split-explorer" class="splitter splitter-v" title="Resize Explorer"></div>
          ${CODE_PANE_HTML}
          ${GIT_PANE_HTML}
          <div id="split-term" class="splitter splitter-h" title="Resize Terminal"></div>
          ${TERMINAL_PANE_HTML}
          <div id="split-agent" class="splitter splitter-v" title="Resize Agent Sidebar"></div>
          <section id="pane-agent" class="tab-pane active">
            <div class="pane-head">
              <span class="pane-title">Agent</span>
              <div class="pane-actions">
                <button id="ctx-btn" class="icon-btn" title=".agent-context Knowledge Base">${IC.ctx}</button>
                <button id="rollback-btn" class="icon-btn" title="Undo Last Edit">${IC.undo}</button>
                <button id="clear-chat-btn" class="icon-btn" title="Clear Chat">${IC.trash}</button>
              </div>
            </div>
            <div id="chat-feed" class="scroll-col">
              <div class="agent-empty">
                <h4>Incode Agent</h4>
                <p>Context persists inside your repo when swapping Gemini Free, OpenRouter, or offline GGUF models.</p>
                <div class="row" style="flex-wrap:wrap;justify-content:center;">
                  <button id="agent-empty-repo" class="btn small primary">Open Repo</button>
                  <button id="agent-empty-keys" class="btn small">Add API Key</button>
                </div>
              </div>
            </div>
            <div class="composer-wrap">
              <div id="slash-popover" class="quick-chips">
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
                    <button id="slash-toggle-btn" class="icon-btn" title="Quick Actions (/arch, /diff, /fix)" style="width:22px;height:22px;">${IC.plus}</button>
                    <button id="brain-pill" class="brain-chip" title="Swap AI Brain">Gemini 2.5 Flash</button>
                  </div>
                  <div class="composer-right">
                    <select id="policy-select" class="policy-chip" title="Approval Policy">
                      <option value="auto_apply_edits">Auto</option>
                      <option value="propose_diffs">Review</option>
                      <option value="full_autonomous">Full</option>
                    </select>
                    <button id="voice-btn" class="icon-btn" title="Voice to Prompt">${IC.mic}</button>
                    <button id="stop-prompt" class="send-circle" style="display:none;" title="Stop">${IC.stop}</button>
                    <button id="send-prompt" class="send-circle" title="Send (Ctrl+Enter)">${IC.send}</button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
        <footer class="statusbar">
          <div class="status-group">
            <span class="status-item">${IC.gitBranch}<span id="status-ws">No Repo</span></span>
            <span class="status-item" title="Errors / Warnings">${IC.err}<span>0</span>${IC.warn}<span>0</span></span>
            <span id="ctx-pill" title="Context usage">0% ctx</span>
          </div>
          <div class="status-group"><span id="status-runtime">Bridge</span><span>Incode IDE</span></div>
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
    const shell = document.querySelector(".shell")!;
    const toggleExplorer = () => {
      if (window.innerWidth < 960) return this.switchTab("files");
      const closed = shell.classList.toggle("explorer-collapsed");
      document.getElementById("toggle-explorer-btn")?.classList.toggle("active", !closed);
      document.getElementById("act-explorer")?.classList.toggle("active", !closed && this.activeTab !== "git");
    };
    const toggleTerm = () => {
      if (window.innerWidth < 960) return this.switchTab("terminal");
      const closed = shell.classList.toggle("term-collapsed");
      document.getElementById("term-toggle-btn")?.classList.toggle("active", !closed);
      if (!closed) { this.terminal.ensureMounted(); this.terminal.syncFit(true); }
    };
    const toggleAgent = () => {
      if (window.innerWidth < 960) return this.switchTab("agent");
      const closed = shell.classList.toggle("agent-collapsed");
      document.getElementById("toggle-agent-btn")?.classList.toggle("active", !closed);
    };

    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((b) => { b.onclick = () => this.switchTab(b.dataset.tab as TabId); });
    document.getElementById("act-explorer")!.onclick = () => toggleExplorer();
    document.getElementById("act-search")!.onclick = () => {
      shell.classList.remove("explorer-collapsed");
      if (window.innerWidth < 960) this.switchTab("files");
      document.getElementById("file-filter")?.focus();
    };
    document.getElementById("act-git")!.onclick = () => this.switchTab(this.activeTab === "git" ? "code" : "git");
    document.getElementById("act-term")!.onclick = () => toggleTerm();
    document.getElementById("act-keys")!.onclick = () => void this.modals.openKeysModal();
    document.getElementById("toggle-explorer-btn")!.onclick = () => toggleExplorer();
    document.getElementById("term-toggle-btn")!.onclick = () => toggleTerm();
    document.getElementById("toggle-agent-btn")!.onclick = () => toggleAgent();
    document.getElementById("menu-file")!.onclick = () => void this.createNewFileFlow();
    document.getElementById("menu-git")!.onclick = () => this.switchTab("git");
    document.getElementById("menu-term")!.onclick = () => toggleTerm();
    document.getElementById("slash-toggle-btn")!.onclick = () => document.getElementById("slash-popover")?.classList.toggle("open");
    document.getElementById("timeline-head")!.onclick = () => {
      document.getElementById("explorer-timeline")?.classList.toggle("collapsed");
      void this.refreshTimeline();
    };
    this.initSplitters();
    document.getElementById("brain-pill")!.onclick = () => this.modals.openBrainModal();
    document.getElementById("settings-pill")!.onclick = () => void this.modals.openKeysModal();
    document.getElementById("mode-pill")!.onclick = () => this.switchTab("git");
    document.getElementById("agent-empty-repo")?.addEventListener("click", () => this.switchTab("git"));
    document.getElementById("agent-empty-keys")?.addEventListener("click", () => void this.modals.openKeysModal());
    document.getElementById("outline-head")!.onclick = () => document.getElementById("explorer-outline")?.classList.toggle("collapsed");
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
        document.getElementById("slash-popover")?.classList.remove("open");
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
    document.getElementById("new-file-btn")!.onclick = () => void this.createNewFileFlow();
    document.getElementById("new-folder-btn")!.onclick = () => this.createNewFolderFlow();
    document.getElementById("open-folder-icon")!.onclick = () => void this.openLocalFolderQuick();
    document.getElementById("reindex-btn")!.onclick = async () => { await api.rebuildIndex(); await this.renderFilesOrSymbols(); };

    this.editor.bindControls();
    this.git.bindControls();
    this.modals.bindControls();
    this.terminal.bindControls({
      onOpenRuntimeModal: () => void this.modals.openRuntimeInfoModal(),
      onOpenFile: (p) => this.editor.openFile(p),
      onToggleCollapse: () => toggleTerm(),
    });
  }

  private handleGlobalShortcut(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "b") { e.preventDefault(); document.getElementById("toggle-explorer-btn")?.click(); }
    else if (key === "j") { e.preventDefault(); document.getElementById("term-toggle-btn")?.click(); }
    else if (key === "n" && e.altKey) { e.preventDefault(); void this.createNewFileFlow(); }
    else if (key === "o") { e.preventDefault(); void this.openLocalFolderQuick(); }
  }

  private async openLocalFolderQuick() {
    if (this.backendMode === "web") {
      try {
        const ws = (await api.openLocal(".")).workspace;
        this.workspace = ws; this.editor.resetBuffers(ws); await this.refreshAll(); this.switchTab("code");
      } catch (err) { alert((err as Error).message); }
      return;
    }
    this.switchTab("git");
    document.getElementById("local-path-input")?.focus();
  }

  private async createNewFileFlow() {
    if (!this.workspace) {
      if (confirm("No repository or folder is open yet. Open a Local Folder or GitHub Repo first?")) {
        this.switchTab("git");
      }
      return;
    }
    const path = prompt("New file relative path (e.g. src/helper.ts):");
    if (!path?.trim()) return;
    try {
      await api.writeFile(path.trim(), "");
      this.terminal.appendOutput(`Created ${path.trim()}`);
      await this.refreshFiles();
      await this.editor.openFile(path.trim());
    } catch (err) { alert((err as Error).message); }
  }

  private createNewFolderFlow() {
    if (!this.workspace) return this.switchTab("git");
    const folder = prompt("New folder relative path (e.g. src/components):");
    if (!folder?.trim()) return;
    const clean = folder.trim().replace(/^\/+|\/+$/g, "");
    this.virtualFolders.add(clean);
    this.expandedDirs.add(clean);
    void this.renderFilesOrSymbols();
  }

  private switchTab(tab: TabId) {
    this.activeTab = tab;
    document.querySelectorAll(".tab-pane").forEach((el) => el.classList.remove("active"));
    document.getElementById(`pane-${tab}`)!.classList.add("active");
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab));
    document.getElementById("act-git")?.classList.toggle("active", tab === "git");
    if (tab === "terminal") { this.terminal.ensureMounted(); this.terminal.syncFit(true); }
    else if (tab === "git") void this.git.refreshGit();
  }

  private initSplitters() {
    const applySaved = (key: string, cssVar: string) => {
      const val = localStorage.getItem(key);
      if (val) document.documentElement.style.setProperty(cssVar, val);
    };
    applySaved("incode.layout.explorerW", "--explorer-w");
    applySaved("incode.layout.agentW", "--agent-w");
    applySaved("incode.layout.termH", "--term-h");

    const bindDrag = (id: string, key: string, cssVar: string, axis: "x" | "y", invert: boolean, min: number, max: number) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("pointerdown", (startEv) => {
        startEv.preventDefault();
        el.classList.add("dragging");
        const startPos = axis === "x" ? startEv.clientX : startEv.clientY;
        const prop = getComputedStyle(document.documentElement).getPropertyValue(cssVar);
        const startSize = parseFloat(prop) || (axis === "x" ? 260 : 210);
        const onMove = (ev: PointerEvent) => {
          const delta = (axis === "x" ? ev.clientX : ev.clientY) - startPos;
          const next = Math.min(max, Math.max(min, Math.round(startSize + (invert ? -delta : delta))));
          document.documentElement.style.setProperty(cssVar, `${next}px`);
          localStorage.setItem(key, `${next}px`);
          if (axis === "y") this.terminal.syncFit(true);
        };
        const onUp = () => {
          el.classList.remove("dragging");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    };
    bindDrag("split-explorer", "incode.layout.explorerW", "--explorer-w", "x", false, 180, 440);
    bindDrag("split-agent", "incode.layout.agentW", "--agent-w", "x", true, 260, 540);
    bindDrag("split-term", "incode.layout.termH", "--term-h", "y", true, 110, 460);
  }

  private async refreshTimeline() {
    const body = document.getElementById("timeline-body");
    const count = document.getElementById("timeline-count");
    if (!body || !count || !this.workspace) return;
    try {
      const { commits } = await api.gitCommits();
      count.textContent = String(commits.length);
      if (!commits.length) { body.innerHTML = `<div style="padding:4px 12px;font-size:11.5px;color:var(--subtle);">No commits loaded.</div>`; return; }
      body.innerHTML = "";
      for (const c of commits.slice(0, 12)) {
        const row = document.createElement("div"); row.className = "tree-row"; row.style.paddingLeft = "12px";
        row.innerHTML = `<span class="tree-main" title="${escapeHtml(c.message)}"><span style="color:var(--subtle);font-size:10.5px;">${escapeHtml(c.short_sha)}</span> <span>${escapeHtml(c.message)}</span></span>`;
        body.appendChild(row);
      }
    } catch { /* ignore */ }
  }

  private async refreshAll() {
    const [{ workspace }, brainsResp] = await Promise.all([api.getWorkspace(), api.listBrains()]);
    this.workspace = workspace; this.brains = brainsResp.profiles; this.activeBrainId = brainsResp.active_brain_id;
    this.updateHeaderPills(); await this.git.refreshRecentRepos();
    if (workspace) {
      await Promise.all([this.refreshFiles(), this.git.refreshGit(), this.refreshTimeline(), this.restoreHistory(), this.editor.restoreForWorkspace(workspace)]);
    } else {
      await this.renderFilesOrSymbols();
    }
  }

  private updateHeaderPills() {
    const title = document.getElementById("ws-title")!;
    const expTitle = document.getElementById("explorer-title");
    const modePillText = document.getElementById("mode-pill-text")!;
    const statusWs = document.getElementById("status-ws")!;
    const upgradeBtn = document.getElementById("upgrade-local-btn")!;
    if (this.workspace) {
      title.textContent = this.workspace.name;
      if (expTitle) expTitle.textContent = this.workspace.name;
      const isDirect = this.workspace.mode === "direct_git_hub";
      const label = isDirect ? (this.workspace.tree_truncated ? "GitHub Direct (Truncated)" : "GitHub Direct") : "Local";
      modePillText.textContent = `${this.workspace.name} · ${label}`;
      statusWs.textContent = `${this.workspace.name} · ${label}`;
      upgradeBtn.style.display = isDirect ? "block" : "none";
      (document.getElementById("policy-select") as HTMLSelectElement).value = this.workspace.approval_policy;
    } else {
      title.textContent = "Incode IDE";
      if (expTitle) expTitle.textContent = "Explorer";
      modePillText.textContent = "Open Repo...";
      statusWs.textContent = "No Repo";
      upgradeBtn.style.display = "none";
    }
    const activeBrain = this.brains.find((b) => b.id === this.activeBrainId);
    document.getElementById("brain-pill")!.textContent = activeBrain ? activeBrain.display_name.split(" (")[0] : this.activeBrainId;
  }

  private async refreshFiles() {
    try {
      this.files = (await api.listFiles()).files;
      const dirtyCount = this.files.filter((f) => f.dirty).length;
      const badge = document.getElementById("git-act-badge");
      if (badge) { badge.textContent = String(dirtyCount); badge.classList.toggle("show", dirtyCount > 0); }
      await this.renderFilesOrSymbols();
    } catch { this.files = []; await this.renderFilesOrSymbols(); }
  }

  private renderOutline(symbols: AstSymbol[]) {
    const body = document.getElementById("outline-body");
    const count = document.getElementById("outline-count");
    if (!body || !count) return;
    count.textContent = String(symbols.length);
    if (!symbols.length) {
      body.innerHTML = `<div style="padding:4px 12px;font-size:11.5px;color:var(--subtle);">No symbols in active file.</div>`;
      return;
    }
    body.innerHTML = "";
    for (const s of symbols) {
      const row = document.createElement("div");
      row.className = "tree-row";
      row.style.paddingLeft = "12px";
      row.innerHTML = `<span class="tree-main"><span style="color:var(--subtle);font-size:10.5px;">${escapeHtml(s.kind)}</span> <span>${escapeHtml(s.name)}</span></span><span style="color:var(--subtle);font-size:10.5px;">:${s.start_line}</span>`;
      row.onclick = () => this.editor.jumpToLine(s.start_line, true);
      body.appendChild(row);
    }
  }

  private async renderFilesOrSymbols() {
    const list = document.getElementById("files-list")!;
    const q = (document.getElementById("file-filter") as HTMLInputElement).value.trim();
    list.innerHTML = "";
    if (!this.workspace && !q) {
      list.innerHTML = `
        <div class="explorer-empty">
          <span>No folder or repository open yet.</span>
          <button id="exp-open-gh" class="btn small primary block">Open GitHub Repo</button>
          <button id="exp-open-dir" class="btn small block">Open Local Folder</button>
          <button id="exp-keys" class="btn small block">Configure API Keys</button>
        </div>
      `;
      document.getElementById("exp-open-gh")?.addEventListener("click", () => this.switchTab("git"));
      document.getElementById("exp-open-dir")?.addEventListener("click", () => void this.openLocalFolderQuick());
      document.getElementById("exp-keys")?.addEventListener("click", () => void this.modals.openKeysModal());
      return;
    }
    if (q.length >= 2 && this.workspace) {
      try {
        const [syms, textRes] = await Promise.all([api.searchSymbols(q).catch(() => ({ symbols: [] })), api.searchText(q).catch(() => ({ matches: [] }))]);
        if (syms.symbols.length) {
          list.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Symbols (${syms.symbols.length})</div>`);
          for (const sym of syms.symbols) {
            const r = document.createElement("div"); r.className = "tree-row"; r.style.paddingLeft = "10px";
            r.innerHTML = `<span class="tree-main"><b>${escapeHtml(sym.name)}</b> <span style="color:var(--subtle)">${escapeHtml(sym.file_path)}:${sym.start_line}</span></span>`;
            r.onclick = () => void this.editor.openFile(sym.file_path, sym.start_line);
            list.appendChild(r);
          }
        }
        if (textRes.matches.length) {
          list.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Matches (${textRes.matches.length})</div>`);
          for (const m of textRes.matches.slice(0, 30)) {
            const r = document.createElement("div"); r.className = "tree-row"; r.style.paddingLeft = "10px";
            r.innerHTML = `<span class="tree-main">${escapeHtml(m.path)}:${m.line} <span style="color:var(--subtle)">${escapeHtml(m.preview)}</span></span>`;
            r.onclick = () => void this.editor.openFile(m.path, m.line);
            list.appendChild(r);
          }
        }
      } catch { /* fallback to tree */ }
    }
    const filtered = this.files.filter((f) => (q ? f.path.toLowerCase().includes(q.toLowerCase()) : true)).slice(0, 350);
    if (q) { for (const file of filtered) list.appendChild(this.makeFileRow(file, 0, file.path)); return; }
    const root: TreeNode = { name: "", path: "", dirs: new Map(), files: [] };
    const ensureDir = (dirPath: string) => {
      let cur = root; let prefix = "";
      for (const dir of dirPath.split("/").filter(Boolean)) {
        prefix = prefix ? `${prefix}/${dir}` : dir;
        if (!cur.dirs.has(dir)) cur.dirs.set(dir, { name: dir, path: prefix, dirs: new Map(), files: [] });
        cur = cur.dirs.get(dir)!;
      }
      return cur;
    };
    for (const vf of this.virtualFolders) ensureDir(vf);
    for (const f of filtered) {
      const parts = f.path.split("/"); parts.pop();
      ensureDir(parts.join("/")).files.push(f);
    }
    this.appendTreeNode(list, root, 0);
  }

  private appendTreeNode(container: HTMLElement, node: TreeNode, depth: number) {
    for (const dir of Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name))) {
      const expanded = this.expandedDirs.has(dir.path);
      const row = document.createElement("div"); row.className = "tree-row folder"; row.style.paddingLeft = `${8 + depth * 12}px`;
      row.innerHTML = `<span class="tree-main">${expanded ? IC.chevD : IC.chevR}<span>${escapeHtml(dir.name)}</span></span>`;
      row.onclick = () => { if (this.expandedDirs.has(dir.path)) this.expandedDirs.delete(dir.path); else this.expandedDirs.add(dir.path); void this.renderFilesOrSymbols(); };
      container.appendChild(row);
      if (expanded) this.appendTreeNode(container, dir, depth + 1);
    }
    for (const file of node.files.sort((a, b) => a.path.localeCompare(b.path))) {
      container.appendChild(this.makeFileRow(file, depth, file.path.split("/").pop() ?? file.path));
    }
  }

  private makeFileRow(file: FileEntry, depth: number, label: string): HTMLElement {
    const row = document.createElement("div");
    row.className = `tree-row${this.editor.activeFilePath === file.path ? " active" : ""}`;
    row.style.paddingLeft = `${10 + depth * 12}px`;
    row.innerHTML = `<span class="tree-main" title="${escapeHtml(file.path)}">${IC.fIco}<span>${escapeHtml(label)}</span></span>${file.dirty ? `<span class="tree-dirty-dot" title="Modified"></span>` : ""}<button class="tree-del" title="Delete">x</button>`;
    row.querySelector<HTMLElement>(".tree-main")!.onclick = () => void this.editor.openFile(file.path).then(() => this.renderFilesOrSymbols());
    row.querySelector<HTMLButtonElement>(".tree-del")!.onclick = async (e) => {
      e.stopPropagation(); if (!confirm(`Delete ${file.path}?`)) return;
      await api.deleteFile(file.path); this.editor.deleteBuffer(file.path); await this.refreshFiles();
    };
    return row;
  }

  private startVoicePrompt() {
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecLike; webkitSpeechRecognition?: new () => SpeechRecLike };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return alert("Web Speech recognition is unavailable in this browser.");
    const rec = new Ctor(); rec.lang = "en-US"; rec.interimResults = false;
    rec.onresult = (ev) => { const t = ev.results?.[0]?.[0]?.transcript ?? ""; if (t) { const box = document.getElementById("prompt-input") as HTMLTextAreaElement; box.value = box.value ? `${box.value} ${t}` : t; } };
    rec.start();
  }

  private async submitPrompt() {
    const input = document.getElementById("prompt-input") as HTMLTextAreaElement;
    const sendBtn = document.getElementById("send-prompt") as HTMLButtonElement;
    const stopBtn = document.getElementById("stop-prompt") as HTMLButtonElement;
    const text = input.value.trim(); if (!text) return;
    document.querySelector(".agent-empty")?.remove();
    input.value = ""; this.appendChat("user", text); this.streamingMsgEl = null;
    sendBtn.style.display = "none"; stopBtn.style.display = "inline-flex";
    try {
      const res = await api.runPrompt(text, this.editor.activeFilePath ?? undefined);
      if (!this.streamingMsgEl && res.reply) this.appendChat("assistant", res.reply);
      await this.editor.syncAfterAgentTurn(); await this.refreshFiles();
    } catch (err) { this.appendChat("system-note", `Error: ${(err as Error).message}`); }
    finally { stopBtn.style.display = "none"; sendBtn.style.display = "inline-flex"; }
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
    } catch { /* empty */ }
  }

  private handleAgentEvent(ev: AgentEvent) {
    if (ev.type === "turn_started") {
      document.querySelector(".agent-empty")?.remove();
      this.appendChat("system-note", `${ev.provider} · ~${ev.capsule_tokens} ctx tokens`);
      this.streamingMsgEl = this.appendChat("assistant", "");
    } else if (ev.type === "usage_updated") {
      const total = ev.input_tokens + ev.output_tokens;
      const pct = ev.context_window > 0 ? Math.min(100, Math.round((total / ev.context_window) * 100)) : 0;
      const pill = document.getElementById("ctx-pill");
      if (pill) { pill.textContent = `${pct}% · ${(total / 1000).toFixed(1)}k`; pill.title = `${ev.input_tokens} in / ${ev.output_tokens} out of ${ev.context_window}`; }
    } else if (ev.type === "text_delta") {
      if (!this.streamingMsgEl) this.streamingMsgEl = this.appendChat("assistant", "");
      this.streamingMsgEl.textContent = (this.streamingMsgEl.textContent ?? "") + ev.text;
    } else if (ev.type === "tool_started") {
      this.appendChat("system-note", `Tool -> ${ev.name}`);
      this.terminal.appendOutput(`Tool started: ${ev.name}`);
    } else if (ev.type === "diff_proposed") {
      this.appendDiffCard(ev.proposal_id, ev.report, ev.applied);
      void this.terminal.refreshDiffPanel();
    } else if (ev.type === "brain_swapped") {
      this.appendChat("system-note", `Brain Swapped: ${ev.from_provider} -> ${ev.to_provider}`);
    } else if (ev.type === "turn_finished") this.streamingMsgEl = null;
    else if (ev.type === "error") { this.appendChat("system-note", `Error: ${ev.message}`); this.terminal.appendOutput(`Error: ${ev.message}`); }
  }

  private appendChat(cls: string, text: string): HTMLElement {
    const feed = document.getElementById("chat-feed")!;
    const div = document.createElement("div"); div.className = `chat-msg ${cls}`; div.textContent = text;
    feed.appendChild(div); feed.scrollTop = feed.scrollHeight; return div;
  }

  private appendDiffCard(proposalId: string, report: { path: string; unified_diff: string; additions: number; deletions: number }, applied: boolean) {
    const feed = document.getElementById("chat-feed")!;
    const card = document.createElement("div"); card.className = "card";
    card.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:6px;"><strong>${escapeHtml(report.path)} (+${report.additions} / -${report.deletions})</strong><span class="badge ${applied ? "" : "dirty"}">${applied ? "Applied" : "Pending"}</span></div><pre class="diff-box" style="max-height:160px;"></pre><div class="row" style="margin-top:8px;">${applied ? "" : `<button class="btn small primary apply-btn">Apply</button><button class="btn small reject-btn">Reject</button>`}<button class="btn small inspect-btn">Open File</button></div>`;
    card.querySelector("pre")!.textContent = report.unified_diff;
    card.querySelector<HTMLButtonElement>(".inspect-btn")!.onclick = () => void this.editor.openFile(report.path);
    const applyBtn = card.querySelector<HTMLButtonElement>(".apply-btn");
    const rejectBtn = card.querySelector<HTMLButtonElement>(".reject-btn");
    const badge = card.querySelector<HTMLElement>(".badge");
    if (applyBtn) applyBtn.onclick = async () => { await api.applyPatch(proposalId); applyBtn.remove(); rejectBtn?.remove(); if (badge) { badge.className = "badge"; badge.textContent = "Applied"; } await this.refreshFiles(); };
    if (rejectBtn) rejectBtn.onclick = async () => { await api.rejectPatch(proposalId); applyBtn?.remove(); rejectBtn.remove(); if (badge) { badge.className = "badge"; badge.textContent = "Rejected"; } };
    feed.appendChild(card); feed.scrollTop = feed.scrollHeight;
  }
}

new IncodeApp().mount();
