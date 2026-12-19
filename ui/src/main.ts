import "@vscode/codicons/dist/codicon.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import {
  BackendMode,
  BrainProfile,
  GitStatusEntry,
  WorkspaceInfo,
  api,
  showcaseBasePrefix,
} from "./api";
import { AGENT_PANE_HTML, AgentController } from "./modules/agentModule";
import { CODE_PANE_HTML, EditorController, SETTINGS_TAB_ID } from "./modules/editorModule";
import { EXPLORER_VIEW_HTML, ExplorerController, SEARCH_VIEW_HTML } from "./modules/explorerModule";
import { EXTENSIONS_VIEW_HTML, ExtensionsController } from "./modules/extensionsModule";
import { GIT_PANE_HTML, GitController } from "./modules/gitModule";
import { LayoutController } from "./modules/layoutModule";
import { MODAL_HTML, ModalsController } from "./modules/modalsModule";
import { SettingsController } from "./modules/settingsModule";
import { TERMINAL_PANE_HTML, TerminalController } from "./modules/terminalModule";

type MobileTabId = "agent" | "code" | "files" | "git" | "terminal";
type SidebarViewId = "explorer" | "search" | "git" | "extensions";

class IncodeApp {
  private mobileTab: MobileTabId = "agent";
  private sidebarView: SidebarViewId = "explorer";
  private workspace: WorkspaceInfo | null = null;
  private brains: BrainProfile[] = [];
  private activeBrainId = "gemini-free";
  private backendMode: BackendMode = "bridge";
  private activeBranch = "";
  private unsubAgent: (() => void) | null = null;
  private unbindViewport: (() => void) | null = null;

  private layout = new LayoutController();
  private extensions = new ExtensionsController();

  private settings = new SettingsController({
    getWorkspace: () => this.workspace,
    getBackendMode: () => this.backendMode,
    getBrains: () => this.brains,
    getActiveBrainId: () => this.activeBrainId,
    selectBrain: async (id) => {
      await api.selectBrain(id);
      this.activeBrainId = id;
      this.updateHeaderAndStatus();
    },
    refreshAll: () => this.refreshAll(),
    onOpenRecent: (r) => void this.git.openRecentRepo(r),
    onOpenGitHub: () => this.openSidebarView("git"),
    onOpenLocalFolder: () => void this.openLocalFolderQuick(),
    onPreferencesChanged: (prefs) => this.editor.applyPreferences(prefs),
    onNotify: (msg, kind) => this.notify(msg, kind),
  });

  private editor = new EditorController(this.layout, this.settings, {
    refreshFiles: () => this.refreshFiles(),
    switchToCodeTab: () => this.setMobileTab("code"),
    onSymbolsChanged: (syms) => this.explorer.renderOutline(syms),
    onActiveTabChanged: (tabId) => {
      this.updateTitlebarTitle(tabId);
      if (tabId && tabId !== SETTINGS_TAB_ID) this.explorer.revealFile(tabId);
    },
    onCursorChanged: (line, col, lang, tabSize) => {
      const posEl = document.getElementById("status-pos");
      const indentEl = document.getElementById("status-indent");
      const langEl = document.getElementById("status-lang");
      if (posEl) posEl.textContent = `Ln ${line}, Col ${col}`;
      if (indentEl) indentEl.textContent = `Spaces: ${tabSize}`;
      if (langEl) langEl.textContent = lang;
    },
    onWelcomeAction: (act) => {
      if (act === "repo") this.openSidebarView("git");
      else if (act === "folder") void this.openLocalFolderQuick();
      else if (act === "new") void this.createNewFileFlow();
      else this.editor.openSettingsTab("models");
    },
    onOpenRecent: (r) => void this.git.openRecentRepo(r),
  });

  private explorer = new ExplorerController(this.layout, {
    getWorkspace: () => this.workspace,
    getActiveFilePath: () => this.editor.activeFilePath,
    openFile: (path, line) => this.editor.openFile(path, line),
    deleteFile: async (path) => {
      if (!confirm(`Delete ${path}?`)) return;
      await api.deleteFile(path);
      this.editor.deleteBuffer(path);
      await this.refreshFiles();
    },
    onCreateFile: (baseDir) => void this.createNewFileFlow(baseDir),
    onCreateFolder: (baseDir) => this.createNewFolderFlow(baseDir),
    onOpenLocalFolder: () => void this.openLocalFolderQuick(),
    onOpenGitHub: () => this.openSidebarView("git"),
    onOpenRecent: (r) => void this.git.openRecentRepo(r),
    onRefreshFiles: () => this.refreshFiles(),
    onJumpToLine: (line) => this.editor.jumpToLine(line, true),
  });

  private terminal = new TerminalController();

  private git = new GitController({
    getWorkspace: () => this.workspace,
    setWorkspace: (ws) => { this.workspace = ws; },
    resetBuffers: (ws) => this.editor.resetBuffers(ws),
    refreshAll: () => this.refreshAll(),
    switchSidebar: (view) => this.openSidebarView(view),
    onStatusUpdated: (entries, branch) => this.syncGitIndicators(entries, branch),
    onRecentUpdated: (recent) => {
      this.explorer.setRecent(recent);
      this.editor.renderWelcomeRecent(recent);
    },
    onOpenFile: (path) => void this.editor.openFile(path),
    appendSystemNote: (text) => {
      this.agent.appendSystemNote(text);
      this.terminal.appendOutput(text);
    },
    notify: (msg, kind) => this.notify(msg, kind),
  });

  private agent = new AgentController(this.layout, {
    getActiveFilePath: () =>
      this.editor.activeFilePath && this.editor.activeFilePath !== SETTINGS_TAB_ID
        ? this.editor.activeFilePath
        : null,
    getWorkspaceName: () => this.workspace?.name ?? null,
    getOpenTabs: () => Array.from(this.editor.openBuffers.keys()),
    getBrains: () => this.brains,
    getActiveBrainId: () => this.activeBrainId,
    selectBrain: async (id) => {
      await api.selectBrain(id);
      this.activeBrainId = id;
      this.updateHeaderAndStatus();
    },
    openBrainPicker: () => this.modals.openBrainModal(),
    openSettingsKeys: () => this.editor.openSettingsTab("apikeys"),
    openSettingsModels: () => this.editor.openSettingsTab("models"),
    openExtensions: () => this.openSidebarView("extensions"),
    openContextModal: () => void this.modals.openContextModal(),
    openFile: (path) => this.editor.openFile(path),
    openGit: () => this.openSidebarView("git"),
    refreshFiles: () => this.refreshFiles(),
    syncAfterAgentTurn: () => this.editor.syncAfterAgentTurn(),
    onTogglePanel: () => this.layout.toggleAgent(),
    onAppendOutput: (line) => this.terminal.appendOutput(line),
    onRefreshDiffPanel: () => void this.terminal.refreshDiffPanel(),
    onNotify: (msg, kind) => this.notify(msg, kind),
  });

  private modals = new ModalsController({
    getBrains: () => this.brains,
    getActiveBrainId: () => this.activeBrainId,
    setActiveBrainId: (id) => { this.activeBrainId = id; },
    updateHeaderPills: () => this.updateHeaderAndStatus(),
    refreshAll: () => this.refreshAll(),
  });

  async mount() {
    this.renderShell();
    this.editor.initEditor();
    this.layout.init(() => this.terminal.syncFit(this.mobileTab === "terminal" || window.innerWidth >= 960));
    this.unbindViewport = this.editor.bindVisualViewport(() =>
      this.terminal.syncFit(this.mobileTab === "terminal" || window.innerWidth >= 960)
    );
    this.unsubAgent = api.subscribeAgentEvents((ev) => this.agent.handleEvent(ev));
    window.addEventListener("keydown", (e) => this.handleGlobalShortcut(e));
    window.addEventListener("beforeunload", () => {
      this.unsubAgent?.();
      this.unbindViewport?.();
      this.terminal.dispose();
    });

    this.backendMode = await api.getBackendMode();
    if (this.backendMode === "web") {
      const webPill = document.getElementById("web-mode-badge")!;
      webPill.style.display = "inline-flex";
      webPill.onclick = () => (location.href = `${showcaseBasePrefix()}/landing.html`);
      this.terminal.enableWebModeBanner();
      this.git.enableWebModeHints();
    } else if (window.innerWidth >= 960) {
      this.terminal.ensureMounted();
    }

    const [{ workspace }, { recent }] = await Promise.all([
      api.getWorkspace(),
      api.recentWorkspaces().catch(() => ({ recent: [] })),
    ]);
    if (!workspace && recent.length > 0) await api.restoreLastWorkspace().catch(() => null);
    await this.refreshAll();
    this.terminal.appendOutput(`Session started (${this.backendMode} mode).`);
    this.layout.syncToggleButtons();
  }

  private renderShell() {
    const dlHref = `${showcaseBasePrefix()}/landing.html#downloads`;
    document.getElementById("app")!.innerHTML = `
      <div class="ide-shell">
        <header class="ide-titlebar">
          <div class="titlebar-left">
            <button type="button" id="brand-btn" class="brand-btn" title="Incode IDE">
              <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
                <defs><mask id="tb-cut"><rect width="128" height="128" fill="white"/><circle cx="47.03" cy="47.03" r="10" fill="black"/></mask></defs>
                <rect x="4" y="4" width="120" height="120" rx="28" fill="#141416" stroke="#454545" stroke-width="4"/>
                <circle cx="64" cy="64" r="24" stroke="#FFFFFF" stroke-width="11" mask="url(#tb-cut)"/>
                <circle cx="47.03" cy="47.03" r="4.95" fill="#FFFFFF"/>
              </svg>
              <span class="mobile-only">Incode IDE</span>
            </button>
            <nav class="menu-strip" aria-label="Application Menus">
              <button type="button" class="menu-btn" data-menu="file">File</button>
              <button type="button" class="menu-btn" data-menu="edit">Edit</button>
              <button type="button" class="menu-btn" data-menu="selection">Selection</button>
              <button type="button" class="menu-btn" data-menu="view">View</button>
              <button type="button" class="menu-btn" data-menu="go">Go</button>
              <button type="button" class="menu-btn" data-menu="run">Run</button>
              <button type="button" class="menu-btn" data-menu="terminal">Terminal</button>
              <button type="button" class="menu-btn" data-menu="help">Help</button>
            </nav>
          </div>
          <div class="titlebar-center">
            <span id="titlebar-title" class="titlebar-title-text">Incode IDE</span>
          </div>
          <div class="titlebar-right">
            <button type="button" id="web-mode-badge" class="web-mode-badge" style="display:none;" title="Browser Web Mode · Showcase &amp; Downloads">Web Mode</button>
            <button type="button" id="toggle-explorer-btn" class="icon-btn desktop-only active" title="Toggle Primary Side Bar (Ctrl+B)" aria-label="Toggle Explorer">
              <span class="codicon codicon-layout-sidebar-left"></span>
            </button>
            <button type="button" id="term-toggle-btn" class="icon-btn desktop-only active" title="Toggle Panel (Ctrl+J)" aria-label="Toggle Panel">
              <span class="codicon codicon-layout-panel"></span>
            </button>
            <button type="button" id="toggle-agent-btn" class="icon-btn desktop-only active" title="Toggle Agent Panel" aria-label="Toggle Agent">
              <span class="codicon codicon-layout-sidebar-right"></span>
            </button>
            <button type="button" id="tb-search-btn" class="icon-btn desktop-only" title="Search Workspace (Ctrl+Shift+F)" aria-label="Search">
              <span class="codicon codicon-search"></span>
            </button>
            <button type="button" id="tb-settings-btn" class="icon-btn" title="Settings (Ctrl+,)" aria-label="Settings">
              <span class="codicon codicon-settings-gear"></span>
            </button>
          </div>
        </header>

        <main class="ide-workspace" data-mobile-tab="code" data-drawer="none">
          <div id="mobile-drawer-backdrop" class="mobile-drawer-backdrop" aria-hidden="true"></div>
          <aside class="ide-activitybar" aria-label="Activity Bar">
            <div class="activity-top">
              <button type="button" id="act-explorer" class="activity-item is-active" title="Explorer (Ctrl+B)" aria-label="Explorer">
                <span class="codicon codicon-files"></span>
              </button>
              <button type="button" id="act-search" class="activity-item" title="Search (Ctrl+Shift+F)" aria-label="Search">
                <span class="codicon codicon-search"></span>
              </button>
              <button type="button" id="act-git" class="activity-item" title="Source Control" aria-label="Source Control">
                <span class="codicon codicon-source-control"></span>
                <span id="git-act-badge" class="activity-badge">0</span>
              </button>
              <button type="button" id="act-extensions" class="activity-item" title="Extensions (Ctrl+Shift+X)" aria-label="Extensions">
                <span class="codicon codicon-extensions"></span>
              </button>
              <button type="button" id="act-run" class="activity-item" title="Run &amp; Runtime" aria-label="Run">
                <span class="codicon codicon-debug-alt"></span>
              </button>
              <button type="button" id="act-term" class="activity-item" title="Terminal (Ctrl+J)" aria-label="Terminal">
                <span class="codicon codicon-terminal"></span>
              </button>
            </div>
            <div class="activity-bottom">
              <button type="button" id="act-account" class="activity-item" title="Providers &amp; API Keys" aria-label="Providers &amp; Keys">
                <span class="codicon codicon-account"></span>
              </button>
              <a class="activity-item" href="${dlHref}" title="Downloads &amp; Showcase" aria-label="Downloads">
                <span class="codicon codicon-desktop-download"></span>
              </a>
              <button type="button" id="act-settings" class="activity-item" title="Settings (Ctrl+,)" aria-label="Settings">
                <span class="codicon codicon-settings-gear"></span>
              </button>
            </div>
          </aside>

          <aside class="ide-sidebar" aria-label="Primary Side Bar">
            ${EXPLORER_VIEW_HTML}
            ${SEARCH_VIEW_HTML}
            ${EXTENSIONS_VIEW_HTML}
            ${GIT_PANE_HTML}
            <div id="split-explorer" class="splitter splitter-v" title="Drag to resize Explorer (double-click to reset)"></div>
          </aside>

          <div class="ide-center">
            ${CODE_PANE_HTML}
            ${TERMINAL_PANE_HTML}
          </div>

          ${AGENT_PANE_HTML}
        </main>

        <footer class="ide-statusbar" role="status">
          <div class="status-left">
            <button type="button" id="status-mode-btn" class="status-item status-remote" title="Workspace Mode">
              <span class="codicon codicon-remote"></span>
              <span id="status-ws">Local</span>
            </button>
            <button type="button" id="status-branch-btn" class="status-item" title="Source Control Branch">
              <span class="codicon codicon-git-branch"></span>
              <span id="status-branch">—</span>
            </button>
            <button type="button" id="status-sync-btn" class="status-item" title="Refresh Repository">
              <span class="codicon codicon-sync"></span>
            </button>
            <button type="button" id="status-problems-btn" class="status-item" title="Problems">
              <span class="codicon codicon-error"></span><span>0</span>
              <span class="codicon codicon-warning" style="margin-left:4px;"></span><span>0</span>
            </button>
          </div>
          <div class="status-right">
            <span id="status-pos" class="status-item">Ln 1, Col 1</span>
            <span id="status-indent" class="status-item">Spaces: 2</span>
            <span class="status-item">UTF-8</span>
            <span id="status-lang" class="status-item">Plain Text</span>
            <span id="status-ctx" class="status-item" title="Agent Context Usage">0% ctx</span>
            <button type="button" id="status-incode-btn" class="status-item" title="Incode Settings">Incode</button>
            <button type="button" id="status-bell-btn" class="status-item" title="Notifications" aria-label="Notifications">
              <span class="codicon codicon-bell"></span>
            </button>
          </div>
        </footer>

        <nav class="bottom-nav" aria-label="Mobile Navigation">
          <button type="button" class="nav-btn" data-tab="agent"><span class="codicon codicon-sparkle"></span><span>Agent</span></button>
          <button type="button" class="nav-btn active" data-tab="code"><span class="codicon codicon-code"></span><span>Code</span></button>
          <button type="button" class="nav-btn" data-tab="files"><span class="codicon codicon-files"></span><span>Files</span></button>
          <button type="button" class="nav-btn" data-tab="git"><span class="codicon codicon-source-control"></span><span>Git</span></button>
          <button type="button" class="nav-btn" data-tab="terminal"><span class="codicon codicon-terminal"></span><span>Term</span></button>
        </nav>
      </div>
      ${MODAL_HTML}
    `;
    this.bindShellEvents();
  }

  private bindShellEvents() {
    document.getElementById("brand-btn")!.onclick = () => {
      if (this.backendMode === "web") location.href = `${showcaseBasePrefix()}/landing.html`;
      else this.editor.openSettingsTab("general");
    };

    document.querySelectorAll<HTMLButtonElement>(".menu-btn[data-menu]").forEach((btn) => {
      btn.onclick = () => this.openTitlebarMenu(btn.dataset.menu!, btn);
    });

    document.getElementById("toggle-explorer-btn")!.onclick = () => this.layout.toggleExplorer();
    document.getElementById("term-toggle-btn")!.onclick = () => {
      this.layout.toggleTerminal();
      this.terminal.ensureMounted();
      this.terminal.syncFit(true);
    };
    document.getElementById("toggle-agent-btn")!.onclick = () => this.layout.toggleAgent();
    document.getElementById("tb-search-btn")!.onclick = () => this.openSidebarView("search");
    document.getElementById("tb-settings-btn")!.onclick = (e) => {
      this.layout.showMenu(e.currentTarget as HTMLElement, [
        { label: "Settings", shortcut: "Ctrl+,", action: () => this.editor.openSettingsTab("models") },
        { separator: true },
        { label: "Extensions", shortcut: "Ctrl+Shift+X", action: () => this.openSidebarView("extensions") },
        { label: "Open Keyboard Shortcuts", shortcut: "Ctrl+K Ctrl+S", action: () => this.editor.openSettingsTab("shortcuts") },
        { label: "API Keys & Vault", action: () => this.editor.openSettingsTab("apikeys") },
        { separator: true },
        { label: "Runtime & Tasks", action: () => this.editor.openSettingsTab("runtime") },
        { label: "Restore Default Layout", action: () => this.layout.restoreDefaultLayout() },
      ]);
    };

    document.getElementById("mobile-drawer-backdrop")!.onclick = () => this.setMobileDrawer("none");

    document.getElementById("act-explorer")!.onclick = () => {
      if (this.sidebarView === "explorer" && !this.layout.shell.classList.contains("explorer-collapsed")) {
        this.layout.toggleExplorer(false);
      } else {
        this.openSidebarView("explorer");
      }
    };
    document.getElementById("act-search")!.onclick = () => this.openSidebarView("search");
    document.getElementById("act-git")!.onclick = () => this.openSidebarView("git");
    document.getElementById("act-extensions")!.onclick = () => this.openSidebarView("extensions");
    document.getElementById("act-run")!.onclick = () => this.editor.openSettingsTab("runtime");
    document.getElementById("act-term")!.onclick = () => {
      this.layout.toggleTerminal();
      this.terminal.ensureMounted();
      this.terminal.syncFit(true);
    };
    document.getElementById("act-account")!.onclick = () => this.editor.openSettingsTab("apikeys");
    document.getElementById("act-settings")!.onclick = () => this.editor.openSettingsTab("models");

    document.getElementById("status-mode-btn")!.onclick = () => this.editor.openSettingsTab("repomode");
    document.getElementById("status-branch-btn")!.onclick = () => this.openSidebarView("git");
    document.getElementById("status-sync-btn")!.onclick = () => void this.refreshAll();
    document.getElementById("status-problems-btn")!.onclick = () => {
      this.layout.toggleTerminal(true);
      this.terminal.switchPanelTab("problems");
    };
    document.getElementById("status-incode-btn")!.onclick = () => this.editor.openSettingsTab("general");
    document.getElementById("status-bell-btn")!.onclick = () => this.editor.openSettingsTab("notifications");

    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((b) => {
      b.onclick = () => this.setMobileTab(b.dataset.tab as MobileTabId);
    });

    this.explorer.bindControls();
    this.extensions.bindControls();
    this.editor.bindControls();
    this.git.bindControls();
    this.agent.bindControls();
    this.modals.bindControls();
    this.terminal.bindControls({
      onOpenRuntimeSettings: () => this.editor.openSettingsTab("runtime"),
      onOpenFile: (p) => this.editor.openFile(p),
      onToggleCollapse: () => this.layout.toggleTerminal(),
      onToggleMaximize: () => this.layout.toggleMaximizeTerminal(),
    });
  }

  private openTitlebarMenu(menuId: string, anchor: HTMLElement) {
    if (menuId === "file") {
      this.layout.showMenu(anchor, [
        { label: "New File...", shortcut: "Ctrl+Alt+N", action: () => void this.createNewFileFlow() },
        { label: "Open Local Folder...", shortcut: "Ctrl+O", action: () => void this.openLocalFolderQuick() },
        { label: "Open GitHub Repository...", action: () => this.openSidebarView("git") },
        { separator: true },
        { label: "Save", shortcut: "Ctrl+S", action: () => void this.editor.saveActiveFile() },
        { label: "Revert File", action: () => void this.editor.revertActiveFile() },
        { separator: true },
        { label: "Settings", shortcut: "Ctrl+,", action: () => this.editor.openSettingsTab("models") },
      ]);
    } else if (menuId === "edit") {
      this.layout.showMenu(anchor, [
        { label: "Find in File", shortcut: "Ctrl+F", action: () => document.getElementById("find-toggle-btn")?.click() },
        { label: "Search Workspace", shortcut: "Ctrl+Shift+F", action: () => this.openSidebarView("search") },
        { separator: true },
        { label: "API Keys & Vault", action: () => this.editor.openSettingsTab("apikeys") },
      ]);
    } else if (menuId === "selection") {
      this.layout.showMenu(anchor, [
        { label: "Select All", shortcut: "Ctrl+A", action: () => { if (this.editor.editorView) this.editor.editorView.focus(); document.execCommand("selectAll"); } },
      ]);
    } else if (menuId === "view") {
      this.layout.showMenu(anchor, [
        { label: "Explorer", shortcut: "Ctrl+B", action: () => this.openSidebarView("explorer") },
        { label: "Search", shortcut: "Ctrl+Shift+F", action: () => this.openSidebarView("search") },
        { label: "Source Control", action: () => this.openSidebarView("git") },
        { separator: true },
        { label: "Toggle Primary Side Bar", shortcut: "Ctrl+B", action: () => this.layout.toggleExplorer() },
        { label: "Toggle Bottom Panel", shortcut: "Ctrl+J", action: () => this.layout.toggleTerminal() },
        { label: "Toggle Agent Panel", action: () => this.layout.toggleAgent() },
        { separator: true },
        { label: "Maximize Editor", action: () => this.layout.toggleMaximizeEditor() },
        { label: "Restore Default Layout", action: () => this.layout.restoreDefaultLayout() },
      ]);
    } else if (menuId === "go") {
      this.layout.showMenu(anchor, [
        { label: "Go to Line...", action: () => { const n = Number(prompt("Line number:")); if (n > 0) this.editor.jumpToLine(n, true); } },
        { label: "Models & Usage", action: () => this.editor.openSettingsTab("models") },
        { label: "Recent Workspaces", action: () => this.editor.openSettingsTab("recent") },
      ]);
    } else if (menuId === "run") {
      this.layout.showMenu(anchor, [
        { label: "Runtime Capabilities", action: () => this.editor.openSettingsTab("runtime") },
        { label: "Remote SSH Targets", action: () => this.editor.openSettingsTab("ssh") },
        { label: "Offline GGUF Models", action: () => this.editor.openSettingsTab("offline") },
      ]);
    } else if (menuId === "terminal") {
      this.layout.showMenu(anchor, [
        { label: "New Terminal", action: () => { this.layout.toggleTerminal(true); this.terminal.switchPanelTab("terminal"); void this.terminal.connect(); } },
        { label: "Show Output", action: () => { this.layout.toggleTerminal(true); this.terminal.switchPanelTab("output"); } },
        { label: "Show Git Diff", action: () => { this.layout.toggleTerminal(true); this.terminal.switchPanelTab("diff"); } },
      ]);
    } else if (menuId === "help") {
      this.layout.showMenu(anchor, [
        { label: "Keyboard Shortcuts", action: () => this.editor.openSettingsTab("shortcuts") },
        { label: "Showcase & Downloads", action: () => { location.href = `${showcaseBasePrefix()}/landing.html`; } },
        { label: "GitHub Repository", action: () => window.open("https://github.com/inbox-hasibur/Incode-IDE", "_blank", "noopener,noreferrer") },
      ]);
    }
  }

  private openSidebarView(view: SidebarViewId) {
    this.sidebarView = view;
    if (window.innerWidth >= 960) this.layout.toggleExplorer(true);
    else this.setMobileDrawer("left");
    for (const id of ["explorer", "search", "git", "extensions"] as const) {
      document.getElementById(`sidebar-${id}`)?.classList.toggle("active", id === view);
    }
    document.getElementById("act-explorer")?.classList.toggle("is-active", view === "explorer");
    document.getElementById("act-search")?.classList.toggle("is-active", view === "search");
    document.getElementById("act-git")?.classList.toggle("is-active", view === "git");
    document.getElementById("act-extensions")?.classList.toggle("is-active", view === "extensions");
    if (view === "search") document.getElementById("file-filter")?.focus();
    if (view === "git") void this.git.refreshGit();
    if (view === "extensions") this.extensions.ensureLoaded();
  }

  private setMobileDrawer(drawer: "none" | "left" | "right") {
    const wsEl = document.querySelector<HTMLElement>(".ide-workspace");
    if (wsEl) wsEl.dataset.drawer = drawer;
    if (drawer !== "right") {
      document.getElementById("pane-agent")?.classList.remove("mobile-expanded");
    }
  }

  private setMobileTab(tab: MobileTabId) {
    this.mobileTab = tab;
    const wsEl = document.querySelector<HTMLElement>(".ide-workspace");
    if (wsEl) {
      if (tab === "files" || tab === "git") {
        const targetView: SidebarViewId = tab === "git" ? "git" : "explorer";
        const isSameOpen = wsEl.dataset.drawer === "left" && this.sidebarView === targetView;
        wsEl.dataset.drawer = isSameOpen ? "none" : "left";
        this.openSidebarViewNoMobileBounce(targetView);
        if (tab === "git") void this.git.refreshGit();
      } else if (tab === "agent") {
        const isSameOpen = wsEl.dataset.drawer === "right";
        wsEl.dataset.drawer = isSameOpen ? "none" : "right";
      } else {
        wsEl.dataset.mobileTab = tab;
        wsEl.dataset.drawer = "none";
        if (tab === "terminal") { this.terminal.ensureMounted(); this.terminal.syncFit(true); }
      }
    }
    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
  }

  private openSidebarViewNoMobileBounce(view: SidebarViewId) {
    this.sidebarView = view;
    for (const id of ["explorer", "search", "git", "extensions"] as const) {
      document.getElementById(`sidebar-${id}`)?.classList.toggle("active", id === view);
    }
    if (view === "extensions") this.extensions.ensureLoaded();
  }

  private handleGlobalShortcut(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "b") { e.preventDefault(); this.layout.toggleExplorer(); }
    else if (key === "j") { e.preventDefault(); this.layout.toggleTerminal(); this.terminal.syncFit(true); }
    else if (key === ",") { e.preventDefault(); this.editor.openSettingsTab("models"); }
    else if (key === "f" && e.shiftKey) { e.preventDefault(); this.openSidebarView("search"); }
    else if (key === "x" && e.shiftKey) { e.preventDefault(); this.openSidebarView("extensions"); }
    else if (key === "n" && e.altKey) { e.preventDefault(); void this.createNewFileFlow(); }
    else if (key === "o") { e.preventDefault(); void this.openLocalFolderQuick(); }
  }

  private async openLocalFolderQuick() {
    if (this.backendMode === "web") {
      try {
        const ws = (await api.openLocal(".")).workspace;
        this.workspace = ws;
        this.editor.resetBuffers(ws);
        await this.refreshAll();
        this.openSidebarView("explorer");
      } catch (err) {
        this.notify((err as Error).message, "err");
      }
      return;
    }
    this.openSidebarView("git");
    document.getElementById("local-path-input")?.focus();
  }

  private async createNewFileFlow(baseDir?: string) {
    if (!this.workspace) {
      this.openSidebarView("git");
      this.notify("Open a repository or folder first to create files.", "info");
      return;
    }
    const hint = baseDir ? `${baseDir}/` : "src/";
    const path = prompt("New file relative path:", hint);
    if (!path?.trim()) return;
    try {
      await api.writeFile(path.trim(), "");
      this.terminal.appendOutput(`Created ${path.trim()}`);
      await this.refreshFiles();
      await this.editor.openFile(path.trim());
    } catch (err) {
      this.notify((err as Error).message, "err");
    }
  }

  private createNewFolderFlow(baseDir?: string) {
    if (!this.workspace) {
      this.openSidebarView("git");
      return;
    }
    const folder = prompt("New folder relative path:", baseDir ? `${baseDir}/` : "src/");
    if (folder?.trim()) this.explorer.addVirtualFolder(folder);
  }

  private async refreshAll() {
    const [{ workspace }, brainsResp] = await Promise.all([api.getWorkspace(), api.listBrains()]);
    this.workspace = workspace;
    this.brains = brainsResp.profiles;
    this.activeBrainId = brainsResp.active_brain_id;
    this.updateHeaderAndStatus();
    await this.git.refreshRecentRepos();
    if (workspace) {
      await Promise.all([
        this.refreshFiles(),
        this.git.refreshGit(),
        this.explorer.refreshTimeline(),
        this.agent.restoreHistory(),
        this.editor.restoreForWorkspace(workspace),
      ]);
    } else {
      this.explorer.setFiles([]);
      this.syncGitIndicators([], "");
    }
  }

  private async refreshFiles() {
    try {
      const { files } = await api.listFiles();
      this.explorer.setFiles(files);
    } catch {
      this.explorer.setFiles([]);
    }
  }

  private syncGitIndicators(entries: GitStatusEntry[], branch: string) {
    this.activeBranch = branch;
    this.explorer.setGitStatus(entries);
    const badge = document.getElementById("git-act-badge");
    if (badge) {
      badge.textContent = String(entries.length);
      badge.classList.toggle("show", entries.length > 0);
    }
    const branchEl = document.getElementById("status-branch");
    if (branchEl) branchEl.textContent = branch || (this.workspace ? "HEAD" : "—");
  }

  private updateHeaderAndStatus() {
    const activeBrain = this.brains.find((b) => b.id === this.activeBrainId);
    const brainLabel = activeBrain ? activeBrain.display_name.split(" (")[0] : this.activeBrainId;
    this.agent.updateBrainLabel(brainLabel);
    if (this.workspace) {
      this.agent.updatePolicy(this.workspace.approval_policy);
    }

    const upgradeBtn = document.getElementById("upgrade-local-btn") as HTMLButtonElement | null;
    if (upgradeBtn) upgradeBtn.style.display = this.workspace?.mode === "direct_git_hub" ? "block" : "none";

    const statusWs = document.getElementById("status-ws");
    const statusModeBtn = document.getElementById("status-mode-btn");
    if (statusWs && statusModeBtn) {
      if (this.workspace) {
        const isDirect = this.workspace.mode === "direct_git_hub";
        statusWs.textContent = isDirect ? "GitHub RAM" : "Local";
        statusModeBtn.classList.toggle("status-remote", isDirect);
      } else {
        statusWs.textContent = this.backendMode === "web" ? "Web IDE" : "Local";
        statusModeBtn.classList.toggle("status-remote", this.backendMode === "web");
      }
    }
    this.updateTitlebarTitle(this.editor.activeFilePath);
  }

  private updateTitlebarTitle(activeTabId: string | null) {
    const el = document.getElementById("titlebar-title");
    if (!el) return;
    const parts: string[] = [];
    if (this.workspace?.name) parts.push(this.workspace.name);
    parts.push("Incode IDE");
    if (activeTabId === SETTINGS_TAB_ID) parts.push("Incode Settings");
    else if (activeTabId) parts.push(activeTabId.split("/").pop() ?? activeTabId);
    el.textContent = parts.join(" — ");
  }

  private notify(msg: string, kind: "info" | "ok" | "warn" | "err" = "info") {
    if (!this.settings.getPreferences().notificationsEnabled && kind === "info") return;
    this.layout.toast(msg, kind);
  }
}

new IncodeApp().mount();
