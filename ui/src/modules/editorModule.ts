import { EditorState } from "@codemirror/state";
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
import { AstSymbol, WorkspaceInfo, api, escapeHtml } from "../api";

export const CODE_PANE_HTML = `
  <section id="pane-code" class="tab-pane">
    <div id="editor-tabs" class="editor-tabs" style="display:none;"></div>
    <div class="editor-header">
      <span id="editor-file-label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">No file open</span>
      <div class="row" style="gap:4px;flex-shrink:0;">
        <select id="symbol-jump" style="width:128px;padding:2px 6px;font-size:11.5px;height:22px;"><option value="">Symbols...</option></select>
        <button id="find-toggle-btn" class="btn small" style="padding:2px 7px;font-size:11px;">Find</button>
        <button id="revert-file-btn" class="btn small" style="padding:2px 7px;font-size:11px;">Revert</button>
        <button id="save-file-btn" class="btn small primary" style="padding:2px 8px;font-size:11px;">Save</button>
      </div>
    </div>
    <div id="editor-find-bar" class="find-bar">
      <input id="find-input" placeholder="Find in file..." style="padding:4px 8px;font-size:12px;" />
      <span id="find-count" style="font-size:11px;color:var(--muted);white-space:nowrap;">0/0</span>
      <button id="find-prev-btn" class="btn small">Prev</button>
      <button id="find-next-btn" class="btn small">Next</button>
      <button id="find-close-btn" class="btn small">x</button>
    </div>
    <div class="editor-stage">
      <div id="editor-welcome" class="editor-welcome">
        <svg class="welcome-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
          <defs><mask id="wel-cut"><rect width="128" height="128" fill="white"/><circle cx="47.03" cy="47.03" r="10" fill="black"/></mask></defs>
          <rect x="4" y="4" width="120" height="120" rx="28" fill="#141416" stroke="#2a2a2d" stroke-width="3"/>
          <circle cx="64" cy="64" r="24" stroke="#d4d4d8" stroke-width="11" mask="url(#wel-cut)"/>
          <circle cx="47.03" cy="47.03" r="4.95" fill="#d4d4d8"/>
        </svg>
        <h2 class="welcome-title">Incode IDE</h2>
        <p class="welcome-sub">Zero-storage GitHub RAM mode, local folders, and swappable AI brains.</p>
        <div class="welcome-actions">
          <button id="wel-open-repo" class="btn primary">Open GitHub Repo</button>
          <button id="wel-open-folder" class="btn">Open Local Folder</button>
          <button id="wel-new-file" class="btn">New File</button>
          <button id="wel-keys" class="btn">Configure Keys</button>
        </div>
        <div class="welcome-hints">
          <span>New File</span><span><span class="kbd">Ctrl+Alt+N</span></span>
          <span>Open Folder</span><span><span class="kbd">Ctrl+O</span></span>
          <span>Toggle Sidebar / Term</span><span><span class="kbd">Ctrl+B</span> / <span class="kbd">Ctrl+J</span></span>
          <span>Save / Find / Send</span><span><span class="kbd">Ctrl+S</span> · <span class="kbd">Ctrl+F</span> · <span class="kbd">Ctrl+Enter</span></span>
        </div>
      </div>
      <div id="cm-host" class="cm-host"></div>
    </div>
    <div class="accessory-bar" id="accessory-bar">
      <button class="key-btn" data-ins="  ">Tab</button>
      <button class="key-btn" data-ins="{}">{}</button>
      <button class="key-btn" data-ins="()">()</button>
      <button class="key-btn" data-ins="[]">[]</button>
      <button class="key-btn" data-ins=" => ">=&gt;</button>
      <button class="key-btn" data-ins=";">;</button>
      <button class="key-btn" data-ins="/">/</button>
      <button class="key-btn" data-act="undo">Undo</button>
      <button class="key-btn" data-act="redo">Redo</button>
    </div>
  </section>
`;

const STORAGE_KEY = "incode.webview.buffers.v1";

export interface OpenBuffer {
  path: string;
  content: string;
  dirty: boolean;
  symbols: AstSymbol[];
  depCount: number;
  cursorLine?: number;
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
  onWelcomeAction?: (action: "repo" | "folder" | "new" | "keys") => void;
}

/**
 * Owns CodeMirror 6 editor lifecycle, monochrome syntax theme, mobile IME attributes,
 * visualViewport soft-keyboard pinning, open buffer tabs, find bar, and WebView snapshot recovery.
 */
export class EditorController {
  editorView: EditorView | null = null;
  openBuffers: Map<string, OpenBuffer> = new Map();
  activeFilePath: string | null = null;
  activeFileDirty = false;
  currentSymbols: AstSymbol[] = [];
  private findMatchIndex = 0;
  private workspaceKey: string | null = null;
  private persistTimer: number | null = null;
  private callbacks: EditorCallbacks;

  constructor(callbacks: EditorCallbacks) {
    this.callbacks = callbacks;
  }

  initEditor(content: string, path = "", restoreLine?: number) {
    const host = document.getElementById("cm-host");
    if (!host) return;
    host.innerHTML = "";
    const langExt = this.languageExtension(path);

    const monochromeTheme = EditorView.theme(
      {
        "&": { backgroundColor: "#1e1e1e", color: "#e4e4e7" },
        ".cm-content": { caretColor: "#ffffff" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#ffffff" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
          backgroundColor: "#333338",
        },
        ".cm-activeLine": { backgroundColor: "#252529" },
        ".cm-gutters": {
          backgroundColor: "#1e1e1e",
          color: "#5c5c66",
          borderRight: "1px solid #2a2a2d",
        },
        ".cm-activeLineGutter": { backgroundColor: "#252529", color: "#e4e4e7" },
      },
      { dark: true }
    );

    const monochromeSyntax = syntaxHighlighting(
      HighlightStyle.define([
        { tag: [tags.keyword, tags.definitionKeyword], color: "#ffffff", fontWeight: "600" },
        { tag: [tags.function(tags.variableName), tags.typeName, tags.className], color: "#f4f4f5" },
        { tag: [tags.string, tags.number, tags.bool, tags.atom], color: "#d4d4d8" },
        { tag: [tags.variableName, tags.propertyName], color: "#e4e4e7" },
        { tag: [tags.operator, tags.punctuation], color: "#a1a1aa" },
        { tag: [tags.comment, tags.meta], color: "#71717a", fontStyle: "italic" },
      ])
    );

    const state = EditorState.create({
      doc: content,
      extensions: [
        basicSetup,
        history(),
        EditorView.contentAttributes.of({
          autocorrect: "off",
          autocapitalize: "off",
          spellcheck: "false",
          autocomplete: "off",
        }),
        keymap.of([
          ...defaultKeymap,
          {
            key: "Mod-s",
            run: () => {
              void this.saveActiveFile();
              return true;
            },
          },
          {
            key: "Mod-f",
            run: () => {
              this.toggleFindBar(true);
              return true;
            },
          },
        ]),
        monochromeTheme,
        monochromeSyntax,
        ...(langExt ? [langExt] : []),
        EditorView.updateListener.of((u) => {
          if (this.activeFilePath) {
            const buf = this.openBuffers.get(this.activeFilePath);
            if (buf) {
              const line = u.state.doc.lineAt(u.state.selection.main.head).number;
              if (u.docChanged) {
                buf.content = u.state.doc.toString();
                buf.dirty = true;
              }
              if (u.docChanged || buf.cursorLine !== line) {
                buf.cursorLine = line;
                this.schedulePersistSnapshot();
              }
            }
          }
          if (u.docChanged && this.activeFilePath && !this.activeFileDirty) {
            this.activeFileDirty = true;
            this.updateEditorLabel();
            this.renderEditorTabs();
          }
        }),
      ],
    });

    this.editorView = new EditorView({ state, parent: host });
    if (restoreLine && restoreLine > 1) {
      this.jumpToLine(restoreLine, false);
    }
  }

  bindControls() {
    document.getElementById("revert-file-btn")!.onclick = () => void this.revertActiveFile();
    document.getElementById("save-file-btn")!.onclick = () => void this.saveActiveFile();
    document.getElementById("wel-open-repo")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("repo"));
    document.getElementById("wel-open-folder")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("folder"));
    document.getElementById("wel-new-file")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("new"));
    document.getElementById("wel-keys")?.addEventListener("click", () => this.callbacks.onWelcomeAction?.("keys"));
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
        // Keep Android/iOS soft keyboard active when tapping accessory buttons.
        btn.addEventListener("pointerdown", (e) => e.preventDefault());
        btn.onclick = () => {
          if (!this.editorView) return;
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

  bindVisualViewport(onResize?: () => void): () => void {
    const syncViewport = () => {
      const vv = window.visualViewport;
      const vh = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty("--viewport-height", `${Math.round(vh)}px`);
      const keyboardOpen = window.innerHeight - vh > 100;
      document.querySelector(".shell")?.classList.toggle("keyboard-open", keyboardOpen);
      onResize?.();
    };

    const flush = () => this.persistSnapshot();
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };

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
    const nextKey = computeWorkspaceKey(ws);
    if (this.workspaceKey === nextKey && this.openBuffers.size > 0) {
      return;
    }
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
        if (!prev || b.dirty) {
          candidates.set(b.path, b);
        }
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
        // Skip deleted or missing files cleanly
      }
    }

    const targetActive =
      (matchedLocal?.activeFilePath && this.openBuffers.has(matchedLocal.activeFilePath)
        ? matchedLocal.activeFilePath
        : null) ??
      (ws.active_file_path && this.openBuffers.has(ws.active_file_path)
        ? ws.active_file_path
        : null) ??
      (this.openBuffers.keys().next().value as string | undefined) ??
      null;

    if (targetActive) {
      await this.openFile(targetActive, undefined, false);
    } else {
      this.renderEditorTabs();
    }
  }

  async openFile(path: string, line?: number, switchToCode = true) {
    try {
      this.syncActiveBufferToCache();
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
      this.initEditor(buf.content, path, line ?? buf.cursorLine);
      this.updateEditorLabel();
      this.renderEditorTabs();
      this.renderSymbolSelect(buf.depCount);
      this.persistSnapshot();
      if (switchToCode) this.callbacks.switchToCodeTab();
      if (line) this.jumpToLine(line, switchToCode);
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async saveActiveFile() {
    if (!this.activeFilePath || !this.editorView) return;
    const text = this.editorView.state.doc.toString();
    const res = await api.writeFile(this.activeFilePath, text);
    this.activeFileDirty = false;
    this.currentSymbols = res.symbols;
    const buf = this.openBuffers.get(this.activeFilePath);
    if (buf) {
      buf.content = text;
      buf.dirty = false;
      buf.symbols = res.symbols;
    }
    this.updateEditorLabel();
    this.renderEditorTabs();
    this.renderSymbolSelect(buf?.depCount ?? 0);
    this.persistSnapshot();
    await this.callbacks.refreshFiles();
  }

  async revertActiveFile() {
    if (!this.activeFilePath) return;
    if (!confirm(`Revert unsaved/dirty edits on ${this.activeFilePath}?`)) return;
    try {
      const res = await api.revertFile(this.activeFilePath);
      this.activeFileDirty = false;
      this.currentSymbols = res.symbols;
      const buf = this.openBuffers.get(this.activeFilePath);
      if (buf) {
        buf.content = res.content;
        buf.dirty = false;
        buf.symbols = res.symbols;
      }
      this.initEditor(res.content, this.activeFilePath);
      this.updateEditorLabel();
      this.renderEditorTabs();
      this.renderSymbolSelect(buf?.depCount ?? 0);
      this.persistSnapshot();
      await this.callbacks.refreshFiles();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async syncAfterAgentTurn() {
    if (!this.activeFilePath) return;
    const refreshed = await api.readFile(this.activeFilePath);
    if (this.editorView && refreshed.content !== this.editorView.state.doc.toString()) {
      this.activeFileDirty = false;
      this.currentSymbols = refreshed.symbols;
      const buf = this.openBuffers.get(this.activeFilePath);
      if (buf) {
        buf.content = refreshed.content;
        buf.dirty = false;
        buf.symbols = refreshed.symbols;
      }
      this.initEditor(refreshed.content, this.activeFilePath);
      this.updateEditorLabel();
      this.renderEditorTabs();
      this.persistSnapshot();
    }
  }

  deleteBuffer(path: string) {
    this.openBuffers.delete(path);
    if (this.activeFilePath === path) {
      this.activeFilePath = null;
      this.activeFileDirty = false;
      this.currentSymbols = [];
      this.initEditor("");
      this.updateEditorLabel();
      this.renderSymbolSelect(0);
    }
    this.renderEditorTabs();
    this.persistSnapshot();
  }

  resetBuffers(ws?: WorkspaceInfo | null) {
    this.openBuffers.clear();
    this.activeFilePath = null;
    this.activeFileDirty = false;
    this.currentSymbols = [];
    this.workspaceKey = ws ? computeWorkspaceKey(ws) : null;
    this.initEditor("");
    this.updateEditorLabel();
    this.renderEditorTabs();
    this.renderSymbolSelect(0);
    this.persistSnapshot();
  }

  closeTab(path: string) {
    const buf = this.openBuffers.get(path);
    if (buf?.dirty && !confirm(`Discard unsaved changes in ${path}?`)) return;
    this.openBuffers.delete(path);
    if (this.activeFilePath === path) {
      const next = this.openBuffers.values().next().value as OpenBuffer | undefined;
      if (next) {
        this.activeFilePath = next.path;
        this.activeFileDirty = next.dirty;
        this.currentSymbols = next.symbols;
        this.initEditor(next.content, next.path, next.cursorLine);
        this.updateEditorLabel();
        this.renderSymbolSelect(next.depCount);
      } else {
        this.activeFilePath = null;
        this.activeFileDirty = false;
        this.currentSymbols = [];
        this.initEditor("");
        this.updateEditorLabel();
        this.renderSymbolSelect(0);
      }
    }
    this.renderEditorTabs();
    this.persistSnapshot();
  }

  private renderEditorTabs() {
    const strip = document.getElementById("editor-tabs")!;
    if (this.openBuffers.size === 0) {
      strip.style.display = "none";
      strip.innerHTML = "";
      return;
    }
    strip.style.display = "flex";
    strip.innerHTML = "";
    for (const buf of this.openBuffers.values()) {
      const chip = document.createElement("div");
      chip.className = `tab-chip ${buf.path === this.activeFilePath ? "active" : ""}`;
      const base = buf.path.split("/").pop() ?? buf.path;
      chip.innerHTML = `<span class="tab-label" title="${escapeHtml(buf.path)}">${escapeHtml(base)}${buf.dirty ? " *" : ""}</span><button class="tab-close" title="Close tab">x</button>`;
      chip.querySelector<HTMLElement>(".tab-label")!.onclick = () => void this.openFile(buf.path);
      chip.querySelector<HTMLButtonElement>(".tab-close")!.onclick = (e) => {
        e.stopPropagation();
        this.closeTab(buf.path);
      };
      strip.appendChild(chip);
    }
  }

  private syncActiveBufferToCache() {
    if (!this.activeFilePath || !this.editorView) return;
    const existing = this.openBuffers.get(this.activeFilePath);
    if (existing) {
      existing.content = this.editorView.state.doc.toString();
      existing.dirty = this.activeFileDirty;
      existing.symbols = this.currentSymbols;
      existing.cursorLine = this.editorView.state.doc.lineAt(
        this.editorView.state.selection.main.head
      ).number;
    }
  }

  private updateEditorLabel() {
    const el = document.getElementById("editor-file-label")!;
    el.textContent = this.activeFilePath
      ? `${this.activeFilePath}${this.activeFileDirty ? " *" : ""}`
      : "No file open";
    const welcome = document.getElementById("editor-welcome");
    if (welcome) welcome.classList.toggle("hidden", this.activeFilePath !== null);
    document.getElementById("pane-code")?.classList.toggle("has-file", this.activeFilePath !== null);
  }

  private renderSymbolSelect(depCount = 0) {
    const sel = document.getElementById("symbol-jump") as HTMLSelectElement;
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
    if (!this.editorView) return;
    const query = (document.getElementById("find-input") as HTMLInputElement).value;
    const countEl = document.getElementById("find-count")!;
    if (!query) {
      countEl.textContent = "0/0";
      return;
    }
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
    if (!hits.length) {
      countEl.textContent = "0/0";
      return;
    }
    if (step === 0) this.findMatchIndex = 0;
    else this.findMatchIndex = (this.findMatchIndex + step + hits.length) % hits.length;
    const from = hits[this.findMatchIndex];
    const to = from + query.length;
    countEl.textContent = `${this.findMatchIndex + 1}/${hits.length}`;
    this.editorView.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
  }

  jumpToLine(lineNumber: number, shouldFocus = true) {
    if (!this.editorView) return;
    const clamped = Math.min(Math.max(1, lineNumber), this.editorView.state.doc.lines);
    const line = this.editorView.state.doc.line(clamped);
    this.editorView.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    if (shouldFocus) this.editorView.focus();
  }

  private languageExtension(path: string) {
    const p = path.toLowerCase();
    if (p.endsWith(".rs")) return rust();
    if (p.endsWith(".ts") || p.endsWith(".tsx") || p.endsWith(".js") || p.endsWith(".jsx")) {
      return javascript({
        typescript: p.endsWith(".ts") || p.endsWith(".tsx"),
        jsx: p.endsWith(".tsx") || p.endsWith(".jsx"),
      });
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
    this.syncActiveBufferToCache();
    try {
      const snapshot: StoredViewSnapshot = {
        workspaceKey: this.workspaceKey,
        activeFilePath: this.activeFilePath,
        buffers: Array.from(this.openBuffers.values()).map((b) => ({
          path: b.path,
          dirty: b.dirty,
          unsavedContent: b.dirty ? b.content : undefined,
          cursorLine: b.cursorLine,
        })),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore WebView storage quota errors cleanly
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

function computeWorkspaceKey(ws: WorkspaceInfo): string {
  if (ws.local_path) return `local:${ws.local_path}`;
  if (ws.repo_ref) return `github:${ws.repo_ref.owner}/${ws.repo_ref.repo}@${ws.repo_ref.branch}`;
  return `${ws.mode}:${ws.name}`;
}
