import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { defaultKeymap, history, redo, undo } from "@codemirror/commands";
import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { cpp } from "@codemirror/lang-cpp";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { AstSymbol, RecentWorkspace, WorkspaceInfo, api, escapeHtml } from "../api";
import { getFileIconSvg } from "./fileIcons";
import { LayoutController } from "./layoutModule";
import { CodeMinimapController } from "./minimap";
import { IdePreferences, SettingsCategoryId, SettingsController } from "./settingsModule";

export const SETTINGS_TAB_ID = "__incode_settings__";

export const CODE_PANE_HTML = `
  <div class="ide-center-main">
    <section id="pane-code" class="ide-editor" aria-label="Editor">
      <div class="editor-tabbar">
        <div id="editor-tabs" class="editor-tabs-scroll" role="tablist"></div>
        <div class="editor-tab-actions">
          <button type="button" id="editor-nav-back" class="icon-btn" title="Navigate Back" aria-label="Back">
            <span class="codicon codicon-arrow-left"></span>
          </button>
          <button type="button" id="editor-nav-fwd" class="icon-btn" title="Navigate Forward" aria-label="Forward">
            <span class="codicon codicon-arrow-right"></span>
          </button>
          <button type="button" id="editor-open-settings" class="icon-btn" title="Open Settings (Ctrl+,)" aria-label="Settings">
            <span class="codicon codicon-settings-gear"></span>
          </button>
          <button type="button" id="editor-more-btn" class="icon-btn" title="More Editor Actions" aria-label="Editor Actions">
            <span class="codicon codicon-ellipsis"></span>
          </button>
        </div>
      </div>
      <div id="editor-breadcrumb" class="editor-breadcrumb hidden">
        <div id="breadcrumb-path" class="breadcrumb-path"></div>
        <div class="breadcrumb-tools">
          <select id="symbol-jump" class="breadcrumb-select" aria-label="Jump to symbol">
            <option value="">Symbols...</option>
          </select>
          <button type="button" id="find-toggle-btn" class="icon-btn" style="width:20px;height:20px;" title="Find (Ctrl+F)">
            <span class="codicon codicon-search" style="font-size:13px;"></span>
          </button>
          <button type="button" id="revert-file-btn" class="icon-btn" style="width:20px;height:20px;" title="Revert File">
            <span class="codicon codicon-discard" style="font-size:13px;"></span>
          </button>
          <button type="button" id="save-file-btn" class="icon-btn" style="width:20px;height:20px;" title="Save File (Ctrl+S)">
            <span class="codicon codicon-save" style="font-size:13px;"></span>
          </button>
        </div>
      </div>
      <div id="editor-find-bar" class="find-bar">
        <input id="find-input" placeholder="Find in file..." />
        <span id="find-count" class="find-count">0/0</span>
        <button type="button" id="find-prev-btn" class="btn small">Prev</button>
        <button type="button" id="find-next-btn" class="btn small">Next</button>
        <button type="button" id="find-close-btn" class="icon-btn" title="Close Find">
          <span class="codicon codicon-close"></span>
        </button>
      </div>
      <div class="editor-stage">
        <div id="editor-welcome" class="editor-welcome">
          <svg class="welcome-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
            <defs><mask id="wel-cut"><rect width="128" height="128" fill="white"/><circle cx="47.03" cy="47.03" r="10" fill="black"/></mask></defs>
            <rect x="4" y="4" width="120" height="120" rx="28" fill="#141416" stroke="#3c3c3c" stroke-width="3"/>
            <circle cx="64" cy="64" r="24" stroke="#a0a0a0" stroke-width="11" mask="url(#wel-cut)"/>
            <circle cx="47.03" cy="47.03" r="4.95" fill="#a0a0a0"/>
          </svg>
          <div class="welcome-heading">
            <h2 class="welcome-title">Incode IDE</h2>
            <p class="welcome-sub">Neutral charcoal agentic workspace · Direct GitHub RAM or local clones</p>
          </div>
          <div class="welcome-actions">
            <button type="button" id="wel-open-folder" class="btn primary">Open Folder</button>
            <button type="button" id="wel-open-repo" class="btn">Open GitHub Repository</button>
            <button type="button" id="wel-new-file" class="btn">New File</button>
            <button type="button" id="wel-settings" class="btn">Settings</button>
          </div>
          <div id="welcome-recent" class="welcome-recent"></div>
          <div class="welcome-shortcuts">
            <span>New File</span><span><span class="kbd">Ctrl+Alt+N</span></span>
            <span>Open Folder</span><span><span class="kbd">Ctrl+O</span></span>
            <span>Toggle Sidebar / Terminal</span><span><span class="kbd">Ctrl+B</span> / <span class="kbd">Ctrl+J</span></span>
            <span>Open Settings</span><span><span class="kbd">Ctrl+,</span></span>
          </div>
        </div>
        <div id="settings-view" class="settings-view" role="region" aria-label="Incode Settings"></div>
        <div id="code-surface" class="code-surface hidden">
          <div id="cm-host" class="cm-host"></div>
          <div id="code-minimap" class="code-minimap" title="Drag to scroll code"></div>
        </div>
      </div>
      <div class="accessory-bar" id="accessory-bar">
        <button type="button" class="key-btn" data-ins="  ">Tab</button>
        <button type="button" class="key-btn" data-ins="{}">{}</button>
        <button type="button" class="key-btn" data-ins="()">()</button>
        <button type="button" class="key-btn" data-ins="[]">[]</button>
        <button type="button" class="key-btn" data-ins=" => ">=&gt;</button>
        <button type="button" class="key-btn" data-ins=";">;</button>
        <button type="button" class="key-btn" data-ins="/">/</button>
        <button type="button" class="key-btn" data-act="undo">Undo</button>
        <button type="button" class="key-btn" data-act="redo">Redo</button>
      </div>
    </section>
  </div>
`;

const STORAGE_KEY = "incode.webview.buffers.v1";

export interface OpenBuffer {
  path: string;
  content: string;
  dirty: boolean;
  symbols: AstSymbol[];
  depCount: number;
  cursorLine?: number;
  editorState?: EditorState;
  scrollTop?: number;
}

interface StoredBufferEntry {
  path: string;
  dirty: boolean;
  unsavedContent?: string;
  cursorLine?: number;
}

interface StoredViewSnapshot {
  workspaceKey: string;
  activeFilePath: string | null;
  buffers: StoredBufferEntry[];
}

export interface EditorCallbacks {
  refreshFiles: () => Promise<void>;
  switchToCodeTab: () => void;
  onSymbolsChanged?: (symbols: AstSymbol[]) => void;
  onActiveTabChanged?: (tabId: string | null) => void;
  onCursorChanged?: (line: number, col: number, lang: string, tabSize: number) => void;
  onWelcomeAction?: (action: "repo" | "folder" | "new" | "settings") => void;
  onOpenRecent?: (r: RecentWorkspace) => void;
}

const IDE_THEME = EditorView.theme(
  {
    "&": { backgroundColor: "#1e1e1e", color: "#d4d4d4" },
    ".cm-content": { caretColor: "#aeafad" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#aeafad" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "#264f78",
    },
    ".cm-activeLine": { backgroundColor: "#282828" },
    ".cm-gutters": {
      backgroundColor: "#1e1e1e",
      color: "#858585",
      borderRight: "none",
    },
    ".cm-activeLineGutter": { backgroundColor: "#282828", color: "#c6c6c6" },
    ".cm-matchingBracket": { backgroundColor: "#00640033", outline: "1px solid #888" },
  },
  { dark: true }
);

const IDE_SYNTAX = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], color: "#569cd6" },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#dcdcaa" },
    { tag: [tags.typeName, tags.className, tags.namespace], color: "#4ec9b0" },
    { tag: [tags.string, tags.special(tags.string)], color: "#ce9178" },
    { tag: [tags.number, tags.integer, tags.float], color: "#b5cea8" },
    { tag: [tags.bool, tags.null, tags.atom], color: "#569cd6" },
    { tag: [tags.variableName, tags.propertyName, tags.attributeName], color: "#9cdcfe" },
    { tag: [tags.operator, tags.punctuation], color: "#d4d4d4" },
    { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#6a9955", fontStyle: "italic" },
    { tag: [tags.heading, tags.strong], color: "#569cd6", fontWeight: "600" },
    { tag: [tags.emphasis], fontStyle: "italic" },
    { tag: [tags.link, tags.url], color: "#4daafc", textDecoration: "underline" },
  ])
);

/**
 * Owns CodeMirror 6 lifecycle (reusing a single EditorView and preserving per-buffer EditorState
 * for intact cursor/selection/scroll/undo across tabs), the integrated Incode Settings tab,
 * 30px tab strip, breadcrumb bar, find bar, mobile IME safety, and WebView snapshot recovery.
 */
export class EditorController {
  editorView: EditorView | null = null;
  openBuffers: Map<string, OpenBuffer> = new Map();
  activeFilePath: string | null = null;
  activeFileDirty = false;
  currentSymbols: AstSymbol[] = [];
  settingsTabOpen = false;
  private wrapComp = new Compartment();
  private tabHistory: string[] = [];
  private tabHistIdx = -1;
  private findMatchIndex = 0;
  private workspaceKey: string | null = null;
  private persistTimer: number | null = null;
  private layout: LayoutController;
  private settings: SettingsController;
  private minimap = new CodeMinimapController();
  private callbacks: EditorCallbacks;

  constructor(layout: LayoutController, settings: SettingsController, callbacks: EditorCallbacks) {
    this.layout = layout;
    this.settings = settings;
    this.callbacks = callbacks;
  }

  initEditor() {
    const host = document.getElementById("cm-host");
    if (!host || this.editorView) return;
    this.editorView = new EditorView({
      state: this.createBufferState("", ""),
      parent: host,
    });
    const minimapEl = document.getElementById("code-minimap");
    if (minimapEl) this.minimap.mount(minimapEl, this.editorView);
    this.syncStageVisibility();
  }

  bindControls() {
    document.getElementById("revert-file-btn")!.onclick = () => void this.revertActiveFile();
    document.getElementById("save-file-btn")!.onclick = () => void this.saveActiveFile();
    document.getElementById("editor-open-settings")!.onclick = () => this.openSettingsTab();
    document.getElementById("editor-nav-back")!.onclick = () => this.navigateHistory(-1);
    document.getElementById("editor-nav-fwd")!.onclick = () => this.navigateHistory(1);
    document.getElementById("editor-more-btn")!.onclick = (e) => {
      this.layout.showMenu(e.currentTarget as HTMLElement, [
        { label: "Open Settings", shortcut: "Ctrl+,", action: () => this.openSettingsTab() },
        { label: "Save Active File", shortcut: "Ctrl+S", disabled: !this.isCodeTabActive(), action: () => void this.saveActiveFile() },
        { label: "Find in File", shortcut: "Ctrl+F", disabled: !this.isCodeTabActive(), action: () => this.toggleFindBar(true) },
        { separator: true },
        { label: "Maximize Editor", action: () => this.layout.toggleMaximizeEditor() },
        { label: "Restore Default Layout", action: () => this.layout.restoreDefaultLayout() },
        { separator: true },
        { label: "Close Active Tab", disabled: !this.activeFilePath, action: () => { if (this.activeFilePath) this.closeTab(this.activeFilePath); } },
      ]);
    };

    document.getElementById("wel-open-repo")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("repo"));
    document.getElementById("wel-open-folder")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("folder"));
    document.getElementById("wel-new-file")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("new"));
    document.getElementById("wel-settings")?.addEventListener("click", () => this.openSettingsTab());

    document.getElementById("find-toggle-btn")!.onclick = () => this.toggleFindBar(true);
    document.getElementById("find-close-btn")!.onclick = () => this.toggleFindBar(false);
    document.getElementById("find-input")!.oninput = () => this.runFindInFile(0);
    document.getElementById("find-prev-btn")!.onclick = () => this.runFindInFile(-1);
    document.getElementById("find-next-btn")!.onclick = () => this.runFindInFile(1);
    document.getElementById("symbol-jump")!.onchange = (e) => {
      const line = Number((e.target as HTMLSelectElement).value);
      if (line > 0) this.jumpToLine(line, true);
    };

    document
      .getElementById("accessory-bar")!
      .querySelectorAll<HTMLButtonElement>(".key-btn")
      .forEach((btn) => {
        btn.addEventListener("pointerdown", (e) => e.preventDefault());
        btn.onclick = () => {
          if (!this.editorView || !this.isCodeTabActive()) return;
          const ins = btn.dataset.ins;
          const act = btn.dataset.act;
          if (act === "undo") undo(this.editorView);
          else if (act === "redo") redo(this.editorView);
          else if (ins !== undefined) {
            const sel = this.editorView.state.selection.main;
            this.editorView.dispatch({
              changes: { from: sel.from, to: sel.to, insert: ins },
              selection: {
                anchor: sel.from + (ins === "{}" || ins === "()" || ins === "[]" ? 1 : ins.length),
              },
            });
            this.editorView.focus();
          }
        };
      });
  }

  applyPreferences(prefs: IdePreferences) {
    document.documentElement.style.setProperty("--editor-font-size", `${prefs.editorFontSize}px`);
    if (this.editorView) {
      this.editorView.dispatch({
        effects: this.wrapComp.reconfigure(prefs.wordWrap ? EditorView.lineWrapping : []),
      });
    }
  }

  renderWelcomeRecent(recent: RecentWorkspace[]) {
    const host = document.getElementById("welcome-recent");
    if (!host) return;
    if (!recent.length) {
      host.innerHTML = "";
      return;
    }
    host.innerHTML =
      `<div class="welcome-recent-title">Recent</div>` +
      recent
        .slice(0, 5)
        .map(
          (r, i) =>
            `<button type="button" class="welcome-recent-item" data-wel-recent="${i}"><span>${escapeHtml(r.name)}</span><span class="welcome-recent-mode">${r.mode === "direct_git_hub" ? "GitHub RAM" : "Local"}</span></button>`
        )
        .join("");
    host.querySelectorAll<HTMLButtonElement>("[data-wel-recent]").forEach((btn) => {
      btn.onclick = () => {
        const r = recent[Number(btn.dataset.welRecent)];
        if (r) this.callbacks.onOpenRecent?.(r);
      };
    });
  }

  openSettingsTab(category?: SettingsCategoryId) {
    this.saveActiveBufferState();
    this.settingsTabOpen = true;
    this.activeFilePath = SETTINGS_TAB_ID;
    this.activeFileDirty = false;
    this.pushHistory(SETTINGS_TAB_ID);
    const settingsEl = document.getElementById("settings-view")!;
    this.settings.renderInto(settingsEl, category);
    this.syncStageVisibility();
    this.renderEditorTabs();
    this.callbacks.onActiveTabChanged?.(SETTINGS_TAB_ID);
    this.callbacks.switchToCodeTab();
  }

  bindVisualViewport(onResize?: () => void): () => void {
    const syncViewport = () => {
      const vv = window.visualViewport;
      const vh = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty("--viewport-height", `${Math.round(vh)}px`);
      const keyboardOpen = window.innerHeight - vh > 100;
      document.querySelector(".ide-shell")?.classList.toggle("keyboard-open", keyboardOpen);
      onResize?.();
    };
    const flush = () => this.persistSnapshot();
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("scroll", syncViewport);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("scroll", syncViewport);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }

  async restoreForWorkspace(ws: WorkspaceInfo) {
    if (!this.settings.getPreferences().restoreTabsOnReload) return;
    const nextKey = computeWorkspaceKey(ws);
    if (this.workspaceKey === nextKey && this.openBuffers.size > 0) return;
    this.workspaceKey = nextKey;

    const localSnap = this.readSnapshot();
    const matchedLocal = localSnap?.workspaceKey === nextKey ? localSnap : null;
    const candidates = new Map<string, StoredBufferEntry>();
    for (const b of ws.open_buffers ?? []) {
      candidates.set(b.path, {
        path: b.path,
        dirty: b.dirty,
        unsavedContent: b.unsaved_content ?? undefined,
        cursorLine: b.cursor_line ?? undefined,
      });
    }
    if (matchedLocal) {
      for (const b of matchedLocal.buffers) {
        const prev = candidates.get(b.path);
        if (!prev || b.dirty) candidates.set(b.path, b);
      }
    }
    if (candidates.size === 0) return;

    this.openBuffers.clear();
    for (const entry of candidates.values()) {
      try {
        const res = await api.readFile(entry.path);
        const edgesRes = await api.fileEdges(entry.path).catch(() => ({ edges: [] }));
        const hasDraft = entry.dirty && typeof entry.unsavedContent === "string";
        this.openBuffers.set(entry.path, {
          path: entry.path,
          content: hasDraft ? entry.unsavedContent! : res.content,
          dirty: hasDraft,
          symbols: res.symbols,
          depCount: edgesRes.edges.length,
          cursorLine: entry.cursorLine,
        });
      } catch {
        // skip deleted files cleanly
      }
    }
    const targetActive =
      (matchedLocal?.activeFilePath && this.openBuffers.has(matchedLocal.activeFilePath)
        ? matchedLocal.activeFilePath
        : null) ??
      (ws.active_file_path && this.openBuffers.has(ws.active_file_path) ? ws.active_file_path : null) ??
      (this.openBuffers.keys().next().value as string | undefined) ??
      null;
    if (targetActive) await this.openFile(targetActive, undefined, false);
    else this.renderEditorTabs();
  }

  async openFile(path: string, line?: number, switchToCode = true) {
    if (path === SETTINGS_TAB_ID) {
      this.openSettingsTab();
      return;
    }
    try {
      this.saveActiveBufferState();
      let buf = this.openBuffers.get(path);
      if (!buf) {
        const res = await api.readFile(path);
        const edgesRes = await api.fileEdges(path).catch(() => ({ edges: [] }));
        buf = {
          path,
          content: res.content,
          dirty: false,
          symbols: res.symbols,
          depCount: edgesRes.edges.length,
        };
        this.openBuffers.set(path, buf);
      }
      this.activeFilePath = path;
      this.activeFileDirty = buf.dirty;
      this.currentSymbols = buf.symbols;
      this.pushHistory(path);

      if (!this.editorView) this.initEditor();
      if (!buf.editorState) {
        buf.editorState = this.createBufferState(buf.content, path);
      }
      if (this.editorView) {
        this.editorView.setState(buf.editorState);
        if (typeof buf.scrollTop === "number") {
          this.editorView.scrollDOM.scrollTop = buf.scrollTop;
        }
      }

      this.syncStageVisibility();
      this.renderBreadcrumb();
      this.renderEditorTabs();
      this.renderSymbolSelect(buf.depCount);
      this.emitCursorStatus();
      this.minimap.scheduleRender(true);
      this.persistSnapshot();
      this.callbacks.onActiveTabChanged?.(path);
      if (switchToCode) this.callbacks.switchToCodeTab();
      if (line) this.jumpToLine(line, switchToCode);
      else if (buf.cursorLine && buf.cursorLine > 1 && !buf.editorState) this.jumpToLine(buf.cursorLine, false);
    } catch (err) {
      this.layout.toast((err as Error).message, "err");
    }
  }

  async saveActiveFile() {
    if (!this.isCodeTabActive() || !this.activeFilePath || !this.editorView) return;
    const text = this.editorView.state.doc.toString();
    const res = await api.writeFile(this.activeFilePath, text);
    this.activeFileDirty = false;
    this.currentSymbols = res.symbols;
    const buf = this.openBuffers.get(this.activeFilePath);
    if (buf) {
      buf.content = text;
      buf.dirty = false;
      buf.symbols = res.symbols;
      buf.editorState = this.editorView.state;
    }
    this.renderEditorTabs();
    this.renderSymbolSelect(buf?.depCount ?? 0);
    this.persistSnapshot();
    await this.callbacks.refreshFiles();
    this.layout.toast(`Saved ${this.activeFilePath}`, "ok", 1600);
  }

  async revertActiveFile() {
    if (!this.isCodeTabActive() || !this.activeFilePath || !this.editorView) return;
    if (!confirm(`Revert unsaved edits on ${this.activeFilePath}?`)) return;
    try {
      const res = await api.revertFile(this.activeFilePath);
      this.activeFileDirty = false;
      this.currentSymbols = res.symbols;
      const nextState = this.createBufferState(res.content, this.activeFilePath);
      const buf = this.openBuffers.get(this.activeFilePath);
      if (buf) {
        buf.content = res.content;
        buf.dirty = false;
        buf.symbols = res.symbols;
        buf.editorState = nextState;
      }
      this.editorView.setState(nextState);
      this.renderEditorTabs();
      this.renderSymbolSelect(buf?.depCount ?? 0);
      this.persistSnapshot();
      await this.callbacks.refreshFiles();
    } catch (err) {
      this.layout.toast((err as Error).message, "err");
    }
  }

  async syncAfterAgentTurn() {
    if (!this.isCodeTabActive() || !this.activeFilePath || !this.editorView) return;
    const refreshed = await api.readFile(this.activeFilePath).catch(() => null);
    if (!refreshed) return;
    if (refreshed.content !== this.editorView.state.doc.toString()) {
      this.activeFileDirty = false;
      this.currentSymbols = refreshed.symbols;
      const nextState = this.createBufferState(refreshed.content, this.activeFilePath);
      const buf = this.openBuffers.get(this.activeFilePath);
      if (buf) {
        buf.content = refreshed.content;
        buf.dirty = false;
        buf.symbols = refreshed.symbols;
        buf.editorState = nextState;
      }
      this.editorView.setState(nextState);
      this.renderEditorTabs();
      this.persistSnapshot();
    }
  }

  deleteBuffer(path: string) {
    this.openBuffers.delete(path);
    if (this.activeFilePath === path) this.activateFallbackTab();
    this.renderEditorTabs();
    this.persistSnapshot();
  }

  resetBuffers(ws?: WorkspaceInfo | null) {
    this.openBuffers.clear();
    this.activeFilePath = this.settingsTabOpen ? SETTINGS_TAB_ID : null;
    this.activeFileDirty = false;
    this.currentSymbols = [];
    this.workspaceKey = ws ? computeWorkspaceKey(ws) : null;
    this.syncStageVisibility();
    this.renderBreadcrumb();
    this.renderEditorTabs();
    this.renderSymbolSelect(0);
    this.persistSnapshot();
    this.callbacks.onActiveTabChanged?.(this.activeFilePath);
  }

  closeTab(path: string) {
    if (path === SETTINGS_TAB_ID) {
      this.settingsTabOpen = false;
      if (this.activeFilePath === SETTINGS_TAB_ID) this.activateFallbackTab();
      this.renderEditorTabs();
      return;
    }
    const buf = this.openBuffers.get(path);
    if (buf?.dirty && !confirm(`Discard unsaved changes in ${path}?`)) return;
    this.openBuffers.delete(path);
    if (this.activeFilePath === path) this.activateFallbackTab();
    this.renderEditorTabs();
    this.persistSnapshot();
  }

  jumpToLine(lineNumber: number, shouldFocus = true) {
    if (!this.editorView || !this.isCodeTabActive()) return;
    const clamped = Math.min(Math.max(1, lineNumber), this.editorView.state.doc.lines);
    const line = this.editorView.state.doc.line(clamped);
    this.editorView.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    if (shouldFocus) this.editorView.focus();
  }

  private isCodeTabActive(): boolean {
    return this.activeFilePath !== null && this.activeFilePath !== SETTINGS_TAB_ID;
  }

  private activateFallbackTab() {
    const next = this.openBuffers.values().next().value as OpenBuffer | undefined;
    if (next) {
      void this.openFile(next.path, undefined, false);
    } else if (this.settingsTabOpen) {
      this.activeFilePath = SETTINGS_TAB_ID;
      this.syncStageVisibility();
      this.renderBreadcrumb();
      this.callbacks.onActiveTabChanged?.(SETTINGS_TAB_ID);
    } else {
      this.activeFilePath = null;
      this.activeFileDirty = false;
      this.currentSymbols = [];
      this.syncStageVisibility();
      this.renderBreadcrumb();
      this.renderSymbolSelect(0);
      this.callbacks.onActiveTabChanged?.(null);
    }
  }

  private createBufferState(content: string, path: string): EditorState {
    const langExt = this.languageExtension(path);
    return EditorState.create({
      doc: content,
      extensions: [
        basicSetup,
        history(),
        this.wrapComp.of(this.settings.getPreferences().wordWrap ? EditorView.lineWrapping : []),
        EditorView.contentAttributes.of({
          autocorrect: "off",
          autocapitalize: "off",
          spellcheck: "false",
          autocomplete: "off",
        }),
        keymap.of([
          ...defaultKeymap,
          { key: "Mod-s", run: () => { void this.saveActiveFile(); return true; } },
          { key: "Mod-f", run: () => { this.toggleFindBar(true); return true; } },
        ]),
        IDE_THEME,
        IDE_SYNTAX,
        ...(langExt ? [langExt] : []),
        EditorView.updateListener.of((u) => {
          if (!this.isCodeTabActive() || !this.activeFilePath) return;
          const buf = this.openBuffers.get(this.activeFilePath);
          if (buf) {
            buf.editorState = u.state;
            const pos = u.state.selection.main.head;
            const lineObj = u.state.doc.lineAt(pos);
            if (u.docChanged) {
              buf.content = u.state.doc.toString();
              this.minimap.scheduleRender(true);
              if (!buf.dirty) {
                buf.dirty = true;
                this.activeFileDirty = true;
                this.renderEditorTabs();
              }
            }
            if (u.docChanged || u.selectionSet) {
              buf.cursorLine = lineObj.number;
              this.callbacks.onCursorChanged?.(
                lineObj.number,
                pos - lineObj.from + 1,
                detectLanguageLabel(this.activeFilePath),
                this.settings.getPreferences().tabSize
              );
              this.schedulePersistSnapshot();
            }
          }
        }),
      ],
    });
  }

  private saveActiveBufferState() {
    if (!this.isCodeTabActive() || !this.activeFilePath || !this.editorView) return;
    const buf = this.openBuffers.get(this.activeFilePath);
    if (buf) {
      buf.editorState = this.editorView.state;
      buf.scrollTop = this.editorView.scrollDOM.scrollTop;
      buf.content = this.editorView.state.doc.toString();
      buf.dirty = this.activeFileDirty;
      buf.symbols = this.currentSymbols;
      buf.cursorLine = this.editorView.state.doc.lineAt(this.editorView.state.selection.main.head).number;
    }
  }

  private syncStageVisibility() {
    const isSettings = this.activeFilePath === SETTINGS_TAB_ID;
    const isCode = this.isCodeTabActive();
    document.getElementById("settings-view")?.classList.toggle("open", isSettings);
    document.getElementById("code-surface")?.classList.toggle("hidden", !isCode);
    document.getElementById("editor-welcome")?.classList.toggle("hidden", isSettings || isCode);
    document.getElementById("editor-breadcrumb")?.classList.toggle("hidden", !isCode);
    if (isCode) this.minimap.scheduleRender(true);
  }

  private renderBreadcrumb() {
    const pathEl = document.getElementById("breadcrumb-path");
    if (!pathEl) return;
    if (!this.isCodeTabActive() || !this.activeFilePath) {
      pathEl.innerHTML = "";
      return;
    }
    const parts = this.activeFilePath.split("/");
    pathEl.innerHTML = parts
      .map((part, idx) =>
        idx === parts.length - 1
          ? `<span class="file-icon">${getFileIconSvg(this.activeFilePath!)}</span><span>${escapeHtml(part)}</span>`
          : `<span>${escapeHtml(part)}</span><span class="codicon codicon-chevron-right breadcrumb-sep"></span>`
      )
      .join("");
  }

  private renderEditorTabs() {
    const strip = document.getElementById("editor-tabs")!;
    strip.innerHTML = "";
    for (const buf of this.openBuffers.values()) {
      strip.appendChild(this.makeTabChip(buf.path, buf.path.split("/").pop() ?? buf.path, buf.dirty));
    }
    if (this.settingsTabOpen) {
      strip.appendChild(this.makeTabChip(SETTINGS_TAB_ID, "Incode Settings", false));
    }
  }

  private makeTabChip(id: string, label: string, dirty: boolean): HTMLElement {
    const chip = document.createElement("div");
    const isActive = id === this.activeFilePath;
    chip.className = `tab-chip${isActive ? " active" : ""}${dirty ? " is-dirty" : ""}`;
    chip.setAttribute("role", "tab");
    chip.setAttribute("aria-selected", String(isActive));
    chip.title = id === SETTINGS_TAB_ID ? "Incode Settings" : id;
    chip.innerHTML = `<span class="file-icon">${getFileIconSvg(id === SETTINGS_TAB_ID ? "settings" : id)}</span><span class="tab-label">${escapeHtml(label)}</span><span class="tab-dirty-dot"></span><button type="button" class="tab-close" title="Close" aria-label="Close ${escapeHtml(label)}"><span class="codicon codicon-close"></span></button>`;
    chip.onclick = () => {
      if (id === SETTINGS_TAB_ID) this.openSettingsTab();
      else void this.openFile(id);
    };
    chip.onauxclick = (e) => {
      if (e.button === 1) {
        e.preventDefault();
        this.closeTab(id);
      }
    };
    chip.oncontextmenu = (e) => {
      e.preventDefault();
      this.layout.showContextMenu(e.clientX, e.clientY, [
        { label: "Close", action: () => this.closeTab(id) },
        {
          label: "Close Others",
          action: () => {
            for (const key of Array.from(this.openBuffers.keys())) {
              if (key !== id) this.closeTab(key);
            }
            if (id !== SETTINGS_TAB_ID && this.settingsTabOpen) this.closeTab(SETTINGS_TAB_ID);
          },
        },
        ...(id !== SETTINGS_TAB_ID
          ? [{ separator: true }, { label: "Copy Relative Path", action: () => void navigator.clipboard?.writeText(id) }]
          : []),
      ]);
    };
    chip.querySelector<HTMLButtonElement>(".tab-close")!.onclick = (e) => {
      e.stopPropagation();
      this.closeTab(id);
    };
    return chip;
  }

  private renderSymbolSelect(depCount = 0) {
    const sel = document.getElementById("symbol-jump") as HTMLSelectElement | null;
    if (!sel) return;
    const depSuffix = depCount > 0 ? ` · ${depCount} deps` : "";
    sel.innerHTML = `<option value="">Symbols (${this.currentSymbols.length}${depSuffix})</option>`;
    for (const s of this.currentSymbols) {
      const opt = document.createElement("option");
      opt.value = String(s.start_line);
      opt.textContent = `${s.kind} ${s.name} :${s.start_line}`;
      sel.appendChild(opt);
    }
    this.callbacks.onSymbolsChanged?.(this.currentSymbols);
  }

  private emitCursorStatus() {
    if (!this.editorView || !this.isCodeTabActive() || !this.activeFilePath) return;
    const pos = this.editorView.state.selection.main.head;
    const lineObj = this.editorView.state.doc.lineAt(pos);
    this.callbacks.onCursorChanged?.(
      lineObj.number,
      pos - lineObj.from + 1,
      detectLanguageLabel(this.activeFilePath),
      this.settings.getPreferences().tabSize
    );
  }

  private pushHistory(id: string) {
    if (this.tabHistory[this.tabHistIdx] === id) return;
    this.tabHistory = this.tabHistory.slice(0, this.tabHistIdx + 1);
    this.tabHistory.push(id);
    this.tabHistIdx = this.tabHistory.length - 1;
  }

  private navigateHistory(dir: -1 | 1) {
    const nextIdx = this.tabHistIdx + dir;
    if (nextIdx < 0 || nextIdx >= this.tabHistory.length) return;
    this.tabHistIdx = nextIdx;
    const target = this.tabHistory[nextIdx];
    if (target === SETTINGS_TAB_ID) this.openSettingsTab();
    else if (this.openBuffers.has(target)) void this.openFile(target);
  }

  private toggleFindBar(open: boolean) {
    const bar = document.getElementById("editor-find-bar")!;
    bar.classList.toggle("open", open);
    if (open) {
      const input = document.getElementById("find-input") as HTMLInputElement;
      input.focus();
      input.select();
      this.runFindInFile(0);
    } else {
      this.editorView?.focus();
    }
  }

  private runFindInFile(step: number) {
    if (!this.editorView || !this.isCodeTabActive()) return;
    const query = (document.getElementById("find-input") as HTMLInputElement).value;
    const countEl = document.getElementById("find-count")!;
    if (!query) { countEl.textContent = "0/0"; return; }
    const text = this.editorView.state.doc.toString().toLowerCase();
    const needle = query.toLowerCase();
    const hits: number[] = [];
    let pos = 0;
    while (pos <= text.length) {
      const idx = text.indexOf(needle, pos);
      if (idx === -1) break;
      hits.push(idx);
      pos = idx + Math.max(1, needle.length);
    }
    if (!hits.length) { countEl.textContent = "0/0"; return; }
    this.findMatchIndex = step === 0 ? 0 : (this.findMatchIndex + step + hits.length) % hits.length;
    const from = hits[this.findMatchIndex];
    countEl.textContent = `${this.findMatchIndex + 1}/${hits.length}`;
    this.editorView.dispatch({
      selection: { anchor: from, head: from + query.length },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
  }

  private languageExtension(path: string) {
    const p = path.toLowerCase();
    if (p.endsWith(".rs")) return rust();
    if (p.endsWith(".ts") || p.endsWith(".tsx") || p.endsWith(".js") || p.endsWith(".jsx") || p.endsWith(".mjs")) {
      return javascript({ typescript: p.endsWith(".ts") || p.endsWith(".tsx"), jsx: p.endsWith(".tsx") || p.endsWith(".jsx") });
    }
    if (p.endsWith(".py")) return python();
    if (p.endsWith(".c") || p.endsWith(".cpp") || p.endsWith(".h")) return cpp();
    if (p.endsWith(".json")) return json();
    if (p.endsWith(".md")) return markdown();
    return null;
  }

  private schedulePersistSnapshot() {
    if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null;
      this.persistSnapshot();
    }, 250);
  }

  private persistSnapshot() {
    if (!this.workspaceKey) return;
    this.saveActiveBufferState();
    try {
      const snapshot: StoredViewSnapshot = {
        workspaceKey: this.workspaceKey,
        activeFilePath: this.isCodeTabActive() ? this.activeFilePath : null,
        buffers: Array.from(this.openBuffers.values()).map((b) => ({
          path: b.path,
          dirty: b.dirty,
          unsavedContent: b.dirty ? b.content : undefined,
          cursorLine: b.cursorLine,
        })),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore quota errors
    }
  }

  private readSnapshot(): StoredViewSnapshot | null {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as StoredViewSnapshot) : null;
    } catch {
      return null;
    }
  }
}

export function detectLanguageLabel(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".tsx")) return "TypeScript React";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "JavaScript";
  if (lower.endsWith(".jsx")) return "JavaScript React";
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".py")) return "Python";
  if (lower.endsWith(".c")) return "C";
  if (lower.endsWith(".cpp") || lower.endsWith(".cc")) return "C++";
  if (lower.endsWith(".h") || lower.endsWith(".hpp")) return "C/C++ Header";
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".md")) return "Markdown";
  if (lower.endsWith(".css")) return "CSS";
  if (lower.endsWith(".html")) return "HTML";
  if (lower.endsWith(".toml")) return "TOML";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "YAML";
  if (lower.endsWith(".kt")) return "Kotlin";
  if (lower.endsWith(".swift")) return "Swift";
  return "Plain Text";
}

function computeWorkspaceKey(ws: WorkspaceInfo): string {
  if (ws.local_path) return `local:${ws.local_path}`;
  if (ws.repo_ref) return `github:${ws.repo_ref.owner}/${ws.repo_ref.repo}@${ws.repo_ref.branch}`;
  return `${ws.mode}:${ws.name}`;
}
