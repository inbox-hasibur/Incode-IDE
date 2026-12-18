import "@xterm/xterm/css/xterm.css";
import "./styles.css";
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
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
  AgentEvent,
  AstSymbol,
  BrainProfile,
  FileEntry,
  TerminalConnection,
  WorkspaceInfo,
  api,
} from "./api";

type TabId = "agent" | "code" | "files" | "git" | "terminal";

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface OpenBuffer {
  path: string;
  content: string;
  dirty: boolean;
  symbols: AstSymbol[];
  depCount: number;
}

class IncodeApp {
  private activeTab: TabId = "agent";
  private workspace: WorkspaceInfo | null = null;
  private brains: BrainProfile[] = [];
  private activeBrainId = "gemini-free";
  private files: FileEntry[] = [];
  private activeFilePath: string | null = null;
  private activeFileDirty = false;
  private currentSymbols: AstSymbol[] = [];
  private openBuffers: Map<string, OpenBuffer> = new Map();
  private findMatchIndex = 0;
  private editorView: EditorView | null = null;
  private terminal: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private termConn: TerminalConnection | null = null;
  private streamingMsgEl: HTMLElement | null = null;
  private unsubAgent: (() => void) | null = null;

  async mount() {
    this.renderShell();
    this.initEditor("");
    this.unsubAgent = api.subscribeAgentEvents((ev) => this.handleAgentEvent(ev));
    window.addEventListener("resize", () => this.syncTerminalFit());
    window.addEventListener("beforeunload", () => {
      this.unsubAgent?.();
      this.termConn?.close();
    });
    const [{ workspace }, { recent }] = await Promise.all([
      api.getWorkspace(),
      api.recentWorkspaces().catch(() => ({ recent: [] })),
    ]);
    if (!workspace && recent[0]?.mode === "local_storage") {
      await api.restoreLastWorkspace().catch(() => null);
    }
    await this.refreshAll();
  }

  private renderShell() {
    const root = document.getElementById("app")!;
    root.innerHTML = `
      <div class="shell">
        <header class="topbar">
          <div class="brand">
            <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
              <defs>
                <mask id="top-mark-cut">
                  <rect width="128" height="128" fill="white"/>
                  <circle cx="47.03" cy="47.03" r="10" fill="black"/>
                </mask>
              </defs>
              <rect x="4" y="4" width="120" height="120" rx="28" fill="#09090B" stroke="#2C2C32" stroke-width="3"/>
              <circle cx="64" cy="64" r="24" stroke="#FFFFFF" stroke-width="11" mask="url(#top-mark-cut)"/>
              <circle cx="47.03" cy="47.03" r="4.95" fill="#FFFFFF"/>
            </svg>
            <span id="ws-title">Incode IDE</span>
          </div>
          <div class="pill-row">
            <button id="mode-pill" class="pill">No Repo</button>
            <span id="ctx-pill" class="pill" title="Active context usage">0% ctx</span>
            <button id="brain-pill" class="pill accent">Brain: Gemini Free</button>
            <button id="settings-pill" class="pill">Keys</button>
          </div>
        </header>

        <main class="main-area">
          <!-- AGENT TAB -->
          <section id="pane-agent" class="tab-pane active">
            <div class="row" style="padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--surface);">
              <button id="ctx-btn" class="btn small">.agent-context</button>
              <button id="rollback-btn" class="btn small">Undo Edit</button>
              <button id="clear-chat-btn" class="btn small">Clear</button>
              <select id="policy-select" style="width:auto; padding:4px 8px; font-size:12px;">
                <option value="auto_apply_edits">Auto-Apply Edits</option>
                <option value="propose_diffs">Review Diffs</option>
                <option value="full_autonomous">Full Autonomous</option>
              </select>
            </div>
            <div id="chat-feed" class="scroll-col">
              <div class="chat-msg system-note">
                Open a repository in the <b>Git</b> tab (Direct GitHub Zero-Storage or Local libgit2 Clone) and paste your free Google AI Studio key under <b>Keys</b> to begin.
              </div>
            </div>
            <div class="composer">
              <div class="quick-chips">
                <button class="pill" data-chip="Explain this project's architecture using the indexed AST symbols.">/arch</button>
                <button class="pill" data-chip="Review uncommitted changes and summarize risks.">/diff</button>
                <button class="pill" data-chip="Find bugs or missing edge cases in the active file.">/review</button>
                <button class="pill" data-chip="Fix any compiler or type issues in the active file.">/fix</button>
                <button class="pill" data-chip="Write or update unit tests covering the active file.">/test</button>
              </div>
              <div class="row">
                <textarea id="prompt-input" rows="2" placeholder="Ask any AI brain (context persists across swaps)..."></textarea>
                <button id="voice-btn" class="btn" style="height: 54px; padding: 8px 10px;" title="Voice to Prompt">Mic</button>
                <button id="stop-prompt" class="btn" style="height: 54px; display:none;">Stop</button>
                <button id="send-prompt" class="btn primary" style="height: 54px;">Send</button>
              </div>
            </div>
          </section>

          <!-- CODE TAB -->
          <section id="pane-code" class="tab-pane">
            <div class="editor-header">
              <span id="editor-file-label">No file open</span>
              <div class="row">
                <select id="symbol-jump" style="width: 140px; padding: 4px 6px; font-size: 12px;">
                  <option value="">Symbols...</option>
                </select>
                <button id="find-toggle-btn" class="btn small">Find</button>
                <button id="revert-file-btn" class="btn small">Revert</button>
                <button id="save-file-btn" class="btn small primary">Save</button>
              </div>
            </div>
            <div id="editor-tabs" class="editor-tabs" style="display:none;"></div>
            <div id="editor-find-bar" class="find-bar">
              <input id="find-input" placeholder="Find in file..." style="padding:5px 8px; font-size:12px;" />
              <span id="find-count" style="font-size:11px; color:var(--muted); white-space:nowrap;">0/0</span>
              <button id="find-prev-btn" class="btn small">Prev</button>
              <button id="find-next-btn" class="btn small">Next</button>
              <button id="find-close-btn" class="btn small">x</button>
            </div>
            <div id="cm-host" class="cm-host"></div>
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

          <!-- FILES & AST TAB -->
          <section id="pane-files" class="tab-pane">
            <div class="col" style="padding: 10px 12px; border-bottom: 1px solid var(--border); background: var(--surface);">
              <div class="row">
                <input id="file-filter" placeholder="Filter files or hybrid AST search..." />
                <button id="new-file-btn" class="btn small primary" title="New File">+</button>
                <button id="reindex-btn" class="btn small">Index</button>
              </div>
            </div>
            <div id="files-list" class="scroll-col"></div>
          </section>

          <!-- GIT TAB -->
          <section id="pane-git" class="tab-pane">
            <div class="scroll-col">
              <div class="card">
                <h3>Open GitHub Repository (Two-Mode)</h3>
                <div class="col">
                  <div class="row">
                    <input id="gh-owner" placeholder="Owner (e.g. inbox-hasibur)" />
                    <input id="gh-repo" placeholder="Repo (e.g. Incode-IDE)" />
                  </div>
                  <div class="row">
                    <input id="gh-branch" placeholder="Branch (optional)" />
                    <select id="gh-mode">
                      <option value="direct">Direct GitHub (Zero Storage)</option>
                      <option value="local">Local Storage (libgit2 Clone)</option>
                    </select>
                  </div>
                  <button id="open-gh-btn" class="btn primary">Open GitHub Repo</button>
                  <button id="upgrade-local-btn" class="btn" style="display:none;">Clone Locally (Upgrade from Direct Mode)</button>
                </div>
              </div>

              <div class="card">
                <h3>Open Local Directory</h3>
                <div class="row">
                  <input id="local-path-input" placeholder="Path on device (e.g. C:\\... or /data/...)" />
                  <button id="open-local-btn" class="btn">Open</button>
                </div>
              </div>

              <div class="card" id="recent-repos-card" style="display:none;">
                <h3>Recent Repositories</h3>
                <div id="recent-repos-list" class="col"></div>
              </div>

              <div class="card">
                <h3>Branch, Sync & Commit</h3>
                <div class="row" style="margin-bottom:8px;">
                  <select id="branch-select"><option value="">Branch...</option></select>
                  <button id="new-branch-btn" class="btn small">+ Branch</button>
                  <button id="pull-btn" class="btn small">Pull</button>
                </div>
                <div id="git-status-list" class="col" style="margin-bottom:8px;"></div>
                <textarea id="commit-msg" rows="2" placeholder="Commit message..."></textarea>
                <div class="row" style="margin-top:8px;">
                  <button id="draft-commit-btn" class="btn small">Draft</button>
                  <button id="commit-btn" class="btn primary">Commit</button>
                  <button id="commit-push-btn" class="btn">Commit & Push</button>
                  <button id="refresh-git-btn" class="btn">Refresh</button>
                </div>
                <pre id="git-diff-preview" class="diff-box" style="margin-top:8px; max-height: 220px;">No diff loaded.</pre>
                <div id="git-commits-list" class="col" style="margin-top:8px;"></div>
              </div>
            </div>
          </section>

          <!-- TERMINAL TAB -->
          <section id="pane-terminal" class="tab-pane">
            <div class="row" style="padding: 6px 10px; background: var(--surface); border-bottom: 1px solid var(--border); overflow-x: auto;">
              <button id="connect-term-btn" class="btn small primary">Connect PTY</button>
              <button class="key-btn" data-term="ls&#13;">ls</button>
              <button class="key-btn" data-term="git status&#13;">git status</button>
              <button class="key-btn" data-term="&#x03;">Ctrl+C</button>
              <button class="key-btn" data-term="&#x09;">Tab</button>
              <button id="runtime-info-btn" class="btn small">PRoot & GGUF</button>
            </div>
            <div id="term-host" class="term-host"></div>
          </section>
        </main>

        <nav class="bottom-nav">
          <button class="nav-btn active" data-tab="agent">Agent</button>
          <button class="nav-btn" data-tab="code">Code</button>
          <button class="nav-btn" data-tab="files">Files</button>
          <button class="nav-btn" data-tab="git">Git</button>
          <button class="nav-btn" data-tab="terminal">Term</button>
        </nav>
      </div>

      <div id="modal" class="modal-backdrop">
        <div class="modal-panel">
          <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
            <strong id="modal-title">Settings</strong>
            <button id="modal-close" class="btn small">Close</button>
          </div>
          <div id="modal-body" class="col"></div>
        </div>
      </div>
    `;

    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
      btn.onclick = () => this.switchTab(btn.dataset.tab as TabId);
    });

    document.getElementById("brain-pill")!.onclick = () => this.openBrainModal();
    document.getElementById("settings-pill")!.onclick = () => this.openKeysModal();
    document.getElementById("mode-pill")!.onclick = () => this.switchTab("git");
    document.getElementById("modal-close")!.onclick = () => this.closeModal();

    document.getElementById("send-prompt")!.onclick = () => this.submitPrompt();
    document.getElementById("stop-prompt")!.onclick = async () => {
      await api.cancelAgent();
    };
    document.getElementById("prompt-input")!.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void this.submitPrompt();
      }
    });
    document.getElementById("voice-btn")!.onclick = () => this.startVoicePrompt();
    document.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.onclick = () => {
        (document.getElementById("prompt-input") as HTMLTextAreaElement).value =
          chip.dataset.chip ?? "";
      };
    });

    document.getElementById("ctx-btn")!.onclick = () => this.openContextModal();
    document.getElementById("clear-chat-btn")!.onclick = async () => {
      if (!confirm("Clear current chat history? (.agent-context/architecture.md is preserved)")) return;
      await api.clearChatHistory();
      const feed = document.getElementById("chat-feed")!;
      feed.innerHTML = `<div class="chat-msg system-note">Chat history cleared. Project knowledge base preserved.</div>`;
    };
    document.getElementById("rollback-btn")!.onclick = async () => {
      const res = await api.rollback();
      this.appendChat(
        "system-note",
        res.reverted_path ? `Rolled back ${res.reverted_path}` : "Nothing to undo."
      );
      if (res.reverted_path && res.reverted_path === this.activeFilePath) {
        await this.openFile(this.activeFilePath);
      }
      await this.refreshFiles();
    };

    document.getElementById("policy-select")!.onchange = async (e) => {
      const val = (e.target as HTMLSelectElement).value as WorkspaceInfo["approval_policy"];
      await api.setPolicy(val);
    };

    document.getElementById("revert-file-btn")!.onclick = async () => {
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
        await this.refreshFiles();
      } catch (err) {
        alert((err as Error).message);
      }
    };
    document.getElementById("save-file-btn")!.onclick = () => this.saveActiveFile();
    document.getElementById("find-toggle-btn")!.onclick = () => this.toggleFindBar(true);
    document.getElementById("find-close-btn")!.onclick = () => this.toggleFindBar(false);
    document.getElementById("find-input")!.oninput = () => this.runFindInFile(0);
    document.getElementById("find-prev-btn")!.onclick = () => this.runFindInFile(-1);
    document.getElementById("find-next-btn")!.onclick = () => this.runFindInFile(1);
    document.getElementById("symbol-jump")!.onchange = (e) => {
      const line = Number((e.target as HTMLSelectElement).value);
      if (line > 0) this.jumpToLine(line);
    };

    document
      .getElementById("accessory-bar")!
      .querySelectorAll<HTMLButtonElement>(".key-btn")
      .forEach((btn) => {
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

    document.getElementById("file-filter")!.oninput = () => this.renderFilesOrSymbols();
    document.getElementById("new-file-btn")!.onclick = async () => {
      const path = prompt("New file relative path (e.g. src/helper.rs):");
      if (!path?.trim()) return;
      try {
        await api.writeFile(path.trim(), "");
        await this.refreshFiles();
        await this.openFile(path.trim());
      } catch (err) {
        alert((err as Error).message);
      }
    };
    document.getElementById("reindex-btn")!.onclick = async () => {
      await api.rebuildIndex();
      await this.renderFilesOrSymbols();
    };

    document.getElementById("open-gh-btn")!.onclick = () => this.handleOpenGitHub();
    document.getElementById("open-local-btn")!.onclick = () => this.handleOpenLocal();
    document.getElementById("upgrade-local-btn")!.onclick = async () => {
      try {
        this.workspace = (await api.upgradeToLocal()).workspace;
        await this.refreshAll();
        this.appendChat("system-note", "Upgraded Direct GitHub workspace to Local Storage clone.");
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("branch-select")!.onchange = async (e) => {
      const branch = (e.target as HTMLSelectElement).value;
      if (!branch) return;
      try {
        this.workspace = (await api.gitCheckout(branch, false)).workspace;
        await this.refreshAll();
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("new-branch-btn")!.onclick = async () => {
      const branch = prompt("New branch name:");
      if (!branch?.trim()) return;
      try {
        this.workspace = (await api.gitCheckout(branch.trim(), true)).workspace;
        await this.refreshAll();
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("pull-btn")!.onclick = async () => {
      try {
        const res = await api.gitPull();
        this.appendChat("system-note", res.message);
        await this.refreshAll();
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("draft-commit-btn")!.onclick = async () => {
      try {
        const res = await api.gitCommitDraft();
        (document.getElementById("commit-msg") as HTMLTextAreaElement).value = res.message;
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("commit-btn")!.onclick = () => this.handleCommit(false);
    document.getElementById("commit-push-btn")!.onclick = () => this.handleCommit(true);
    document.getElementById("refresh-git-btn")!.onclick = () => this.refreshGit();

    document.getElementById("connect-term-btn")!.onclick = () => void this.connectTerminal();
    document.querySelectorAll<HTMLButtonElement>("[data-term]").forEach((b) => {
      b.onclick = () => this.termConn?.send(b.dataset.term ?? "");
    });
    document.getElementById("runtime-info-btn")!.onclick = () => void this.openRuntimeInfoModal();
  }

  private switchTab(tab: TabId) {
    this.activeTab = tab;
    document.querySelectorAll(".tab-pane").forEach((el) => el.classList.remove("active"));
    document.getElementById(`pane-${tab}`)!.classList.add("active");
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab);
    });
    if (tab === "terminal") {
      this.ensureTerminalMounted();
      this.syncTerminalFit();
    }
    if (tab === "git") {
      void this.refreshGit();
    }
  }

  private startVoicePrompt() {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      alert("Web Speech recognition is not available in this WebView/browser.");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    const btn = document.getElementById("voice-btn")!;
    btn.textContent = "Rec...";
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? "";
      if (transcript) {
        const box = document.getElementById("prompt-input") as HTMLTextAreaElement;
        box.value = box.value ? `${box.value} ${transcript}` : transcript;
      }
    };
    rec.onerror = () => {
      btn.textContent = "Mic";
    };
    rec.onend = () => {
      btn.textContent = "Mic";
    };
    rec.start();
  }

  private initEditor(content: string, path = "") {
    const host = document.getElementById("cm-host")!;
    host.innerHTML = "";
    const langExt = this.languageExtension(path);
    const monochromeTheme = EditorView.theme(
      {
        "&": { backgroundColor: "#141416", color: "#e4e4e7" },
        ".cm-content": { caretColor: "#ffffff" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#ffffff" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
          backgroundColor: "#2d2d34",
        },
        ".cm-activeLine": { backgroundColor: "#1c1c20" },
        ".cm-gutters": {
          backgroundColor: "#141416",
          color: "#52525b",
          borderRight: "1px solid #242428",
        },
        ".cm-activeLineGutter": { backgroundColor: "#1c1c20", color: "#e4e4e7" },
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
          if (u.docChanged && this.activeFilePath) {
            const buf = this.openBuffers.get(this.activeFilePath);
            if (buf) {
              buf.content = u.state.doc.toString();
              buf.dirty = true;
            }
            if (!this.activeFileDirty) {
              this.activeFileDirty = true;
              this.updateEditorLabel();
              this.renderEditorTabs();
            }
          }
        }),
      ],
    });
    this.editorView = new EditorView({ state, parent: host });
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

  private updateEditorLabel() {
    const el = document.getElementById("editor-file-label")!;
    el.textContent = this.activeFilePath
      ? `${this.activeFilePath}${this.activeFileDirty ? " *" : ""}`
      : "No file open";
  }

  private async refreshAll() {
    const [{ workspace }, brainsResp] = await Promise.all([
      api.getWorkspace(),
      api.listBrains(),
    ]);
    this.workspace = workspace;
    this.brains = brainsResp.profiles;
    this.activeBrainId = brainsResp.active_brain_id;
    this.updateHeaderPills();
    await this.refreshRecentRepos();
    if (workspace) {
      await Promise.all([this.refreshFiles(), this.refreshGit(), this.restoreHistory()]);
    }
  }

  private async refreshRecentRepos() {
    const card = document.getElementById("recent-repos-card");
    const list = document.getElementById("recent-repos-list");
    if (!card || !list) return;
    try {
      const { recent } = await api.recentWorkspaces();
      if (!recent.length) {
        card.style.display = "none";
        return;
      }
      card.style.display = "block";
      list.innerHTML = "";
      for (const r of recent) {
        const item = document.createElement("div");
        item.className = "list-item";
        const modeLabel = r.mode === "direct_git_hub" ? "GitHub Direct" : "Local";
        item.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;">${this.escapeHtml(r.name)}</span><span class="badge">${modeLabel}</span>`;
        item.onclick = async () => {
          try {
            if (r.local_path && r.mode === "local_storage") {
              this.workspace = (await api.openLocal(r.local_path)).workspace;
            } else if (r.owner && r.repo) {
              this.workspace = (
                await api.openGitHub({
                  owner: r.owner,
                  repo: r.repo,
                  branch: r.branch ?? undefined,
                  local_clone: r.mode === "local_storage",
                  shallow: true,
                })
              ).workspace;
            }
            await this.refreshAll();
            this.switchTab("files");
          } catch (err) {
            alert((err as Error).message);
          }
        };
        list.appendChild(item);
      }
    } catch {
      card.style.display = "none";
    }
  }

  private async restoreHistory() {
    try {
      const [{ history }, { patches }] = await Promise.all([
        api.chatHistory(),
        api.pendingPatches(),
      ]);
      const feed = document.getElementById("chat-feed")!;
      if (history.length > 0 || patches.length > 0) {
        feed.innerHTML = "";
        for (const msg of history) {
          if (msg.role === "user") this.appendChat("user", msg.content);
          else if (msg.role === "assistant" && msg.content.trim()) {
            this.appendChat("assistant", msg.content);
          }
        }
        for (const p of patches) {
          this.appendDiffCard(p.id, p.report, false);
        }
      }
    } catch {
      // ignore when workspace has no persisted history yet
    }
  }

  private updateHeaderPills() {
    const title = document.getElementById("ws-title")!;
    const modePill = document.getElementById("mode-pill")!;
    const upgradeBtn = document.getElementById("upgrade-local-btn")!;
    if (this.workspace) {
      title.textContent = this.workspace.name;
      const isDirect = this.workspace.mode === "direct_git_hub";
      modePill.textContent = isDirect
        ? this.workspace.tree_truncated
          ? "GitHub Direct (Truncated)"
          : "GitHub Direct"
        : "Local Clone";
      modePill.className = isDirect ? "pill accent" : "pill ok";
      upgradeBtn.style.display = isDirect ? "block" : "none";
      (document.getElementById("policy-select") as HTMLSelectElement).value =
        this.workspace.approval_policy;
    } else {
      title.textContent = "Incode IDE";
      modePill.textContent = "No Repo";
      modePill.className = "pill";
      upgradeBtn.style.display = "none";
    }

    const activeBrain = this.brains.find((b) => b.id === this.activeBrainId);
    document.getElementById("brain-pill")!.textContent = activeBrain
      ? `Brain: ${activeBrain.display_name.split(" (")[0]}`
      : `Brain: ${this.activeBrainId}`;
  }

  private async refreshFiles() {
    try {
      const res = await api.listFiles();
      this.files = res.files;
      await this.renderFilesOrSymbols();
    } catch {
      this.files = [];
    }
  }

  private async renderFilesOrSymbols() {
    const list = document.getElementById("files-list")!;
    const q = (document.getElementById("file-filter") as HTMLInputElement).value.trim();
    list.innerHTML = "";

    if (q.length >= 2 && this.workspace) {
      try {
        const [syms, textRes] = await Promise.all([
          api.searchSymbols(q).catch(() => ({ symbols: [] })),
          api.searchText(q).catch(() => ({ matches: [] })),
        ]);
        if (syms.symbols.length > 0) {
          const hdr = document.createElement("div");
          hdr.className = "badge";
          hdr.textContent = `Hybrid AST + Semantic Hits (${syms.symbols.length})`;
          list.appendChild(hdr);
          for (const sym of syms.symbols) {
            const item = document.createElement("div");
            item.className = "list-item";
            item.innerHTML = `<span><b>${this.escapeHtml(sym.name)}</b> <small style="color:var(--muted)">[${this.escapeHtml(sym.kind)}] ${this.escapeHtml(sym.file_path)}:${sym.start_line}</small></span>`;
            item.onclick = async () => {
              await this.openFile(sym.file_path, sym.start_line);
            };
            list.appendChild(item);
          }
        }
        if (textRes.matches.length > 0) {
          const hdr = document.createElement("div");
          hdr.className = "badge";
          hdr.textContent = `Full-Text Matches (${textRes.matches.length})`;
          list.appendChild(hdr);
          for (const m of textRes.matches.slice(0, 40)) {
            const item = document.createElement("div");
            item.className = "list-item";
            item.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;"><b>${this.escapeHtml(m.path)}:${m.line}</b> <small style="color:var(--muted)">${this.escapeHtml(m.preview)}</small></span>`;
            item.onclick = async () => {
              await this.openFile(m.path, m.line);
            };
            list.appendChild(item);
          }
        }
      } catch {
        // fallback to filename filter
      }
    }

    const filtered = this.files.filter((f) =>
      q ? f.path.toLowerCase().includes(q.toLowerCase()) : true
    );
    for (const file of filtered.slice(0, 200)) {
      const item = document.createElement("div");
      item.className = "list-item";
      item.innerHTML = `
        <span class="file-name" style="overflow:hidden;text-overflow:ellipsis;flex:1;">${this.escapeHtml(file.path)}</span>
        <div class="row" style="gap:4px;">
          <span class="badge ${file.dirty ? "dirty" : ""}">${file.dirty ? "dirty" : file.loaded ? "cached" : "lazy"}</span>
          <button class="btn small del-file-btn" title="Delete file" style="padding:2px 6px;">x</button>
        </div>
      `;
      item.querySelector<HTMLElement>(".file-name")!.onclick = () => this.openFile(file.path);
      item.querySelector<HTMLButtonElement>(".del-file-btn")!.onclick = async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete ${file.path}?`)) return;
        await api.deleteFile(file.path);
        this.openBuffers.delete(file.path);
        if (this.activeFilePath === file.path) {
          this.activeFilePath = null;
          this.activeFileDirty = false;
          this.initEditor("");
          this.updateEditorLabel();
        }
        this.renderEditorTabs();
        await this.refreshFiles();
      };
      list.appendChild(item);
    }
  }

  private syncActiveBufferToCache() {
    if (!this.activeFilePath || !this.editorView) return;
    const existing = this.openBuffers.get(this.activeFilePath);
    if (existing) {
      existing.content = this.editorView.state.doc.toString();
      existing.dirty = this.activeFileDirty;
      existing.symbols = this.currentSymbols;
    }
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
      chip.innerHTML = `<span class="tab-label" title="${this.escapeHtml(buf.path)}">${this.escapeHtml(base)}${buf.dirty ? " *" : ""}</span><button class="tab-close" title="Close tab">x</button>`;
      chip.querySelector<HTMLElement>(".tab-label")!.onclick = () => this.openFile(buf.path);
      chip.querySelector<HTMLButtonElement>(".tab-close")!.onclick = (e) => {
        e.stopPropagation();
        this.closeTab(buf.path);
      };
      strip.appendChild(chip);
    }
  }

  private closeTab(path: string) {
    const buf = this.openBuffers.get(path);
    if (buf?.dirty && !confirm(`Discard unsaved changes in ${path}?`)) return;
    this.openBuffers.delete(path);
    if (this.activeFilePath === path) {
      const next = this.openBuffers.values().next().value as OpenBuffer | undefined;
      if (next) {
        this.activeFilePath = next.path;
        this.activeFileDirty = next.dirty;
        this.currentSymbols = next.symbols;
        this.initEditor(next.content, next.path);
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

  private async openFile(path: string, line?: number) {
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
      this.initEditor(buf.content, path);
      this.updateEditorLabel();
      this.renderEditorTabs();
      this.renderSymbolSelect(buf.depCount);
      this.switchTab("code");
      if (line) this.jumpToLine(line);
    } catch (err) {
      alert((err as Error).message);
    }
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
  }

  private jumpToLine(lineNumber: number) {
    if (!this.editorView) return;
    const clamped = Math.min(Math.max(1, lineNumber), this.editorView.state.doc.lines);
    const line = this.editorView.state.doc.line(clamped);
    this.editorView.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    this.editorView.focus();
  }

  private async saveActiveFile() {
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
    await this.refreshFiles();
  }

  private resetBuffers() {
    this.openBuffers.clear();
    this.activeFilePath = null;
    this.activeFileDirty = false;
    this.currentSymbols = [];
    this.initEditor("");
    this.updateEditorLabel();
    this.renderEditorTabs();
  }

  private async handleOpenGitHub() {
    const owner = (document.getElementById("gh-owner") as HTMLInputElement).value.trim();
    const repo = (document.getElementById("gh-repo") as HTMLInputElement).value.trim();
    const branch = (document.getElementById("gh-branch") as HTMLInputElement).value.trim();
    const local_clone = (document.getElementById("gh-mode") as HTMLSelectElement).value === "local";
    if (!owner || !repo) return alert("Enter GitHub owner and repository name.");
    try {
      const res = await api.openGitHub({
        owner,
        repo,
        branch: branch || undefined,
        local_clone,
        shallow: true,
      });
      this.workspace = res.workspace;
      this.resetBuffers();
      await this.refreshAll();
      this.switchTab("files");
    } catch (err) {
      alert((err as Error).message);
    }
  }

  private async handleOpenLocal() {
    const path = (document.getElementById("local-path-input") as HTMLInputElement).value.trim();
    if (!path) return;
    try {
      this.workspace = (await api.openLocal(path)).workspace;
      this.resetBuffers();
      await this.refreshAll();
      this.switchTab("files");
    } catch (err) {
      alert((err as Error).message);
    }
  }

  private async refreshGit() {
    if (!this.workspace) return;
    try {
      const [statusRes, diffRes, branchRes, commitsRes] = await Promise.all([
        api.gitStatus(),
        api.gitDiff(),
        api.gitBranches().catch(() => ({ branches: [] })),
        api.gitCommits().catch(() => ({ commits: [] })),
      ]);
      const branchSel = document.getElementById("branch-select") as HTMLSelectElement;
      branchSel.innerHTML = branchRes.branches.length
        ? branchRes.branches
            .map(
              (b) =>
                `<option value="${this.escapeHtml(b.name)}" ${b.is_current ? "selected" : ""}>${this.escapeHtml(b.name)}</option>`
            )
            .join("")
        : `<option value="">Branch...</option>`;

      const list = document.getElementById("git-status-list")!;
      list.innerHTML = statusRes.entries.length
        ? statusRes.entries
            .map(
              (e) =>
                `<div class="list-item"><span>${this.escapeHtml(e.path)}</span><span class="badge dirty">${this.escapeHtml(e.status)}</span></div>`
            )
            .join("")
        : `<span style="font-size:12px; color:var(--muted);">Working tree clean.</span>`;
      document.getElementById("git-diff-preview")!.textContent =
        diffRes.diff || "No uncommitted diffs.";
      const commitsEl = document.getElementById("git-commits-list")!;
      commitsEl.innerHTML = commitsRes.commits.length
        ? `<div style="font-size:11px; color:var(--muted); text-transform:uppercase;">Recent Commits</div>` +
          commitsRes.commits
            .slice(0, 8)
            .map(
              (c) =>
                `<div class="list-item"><span style="overflow:hidden;text-overflow:ellipsis;"><b>${this.escapeHtml(c.short_sha)}</b> ${this.escapeHtml(c.message)}</span><span class="badge">${this.escapeHtml(c.author)}</span></div>`
            )
            .join("")
        : "";
    } catch {
      // ignore if no workspace
    }
  }

  private async handleCommit(push: boolean) {
    const msg = (document.getElementById("commit-msg") as HTMLTextAreaElement).value.trim();
    if (!msg) return alert("Enter a commit message.");
    const isDirect = this.workspace?.mode === "direct_git_hub";
    if ((push || isDirect) && !confirm(isDirect ? "Commit directly to remote GitHub branch?" : "Commit and push to origin remote?")) {
      return;
    }
    try {
      const res = await api.gitCommit(msg, undefined, push);
      (document.getElementById("commit-msg") as HTMLTextAreaElement).value = "";
      this.appendChat("system-note", res.message);
      await this.refreshAll();
    } catch (err) {
      alert((err as Error).message);
    }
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
    stopBtn.style.display = "inline-block";
    try {
      const res = await api.runPrompt(text, this.activeFilePath ?? undefined);
      if (!this.streamingMsgEl && res.reply) {
        this.appendChat("assistant", res.reply);
      }
      if (this.activeFilePath) {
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
        }
      }
      await this.refreshFiles();
    } catch (err) {
      this.appendChat("system-note", `Error: ${(err as Error).message}`);
    } finally {
      stopBtn.style.display = "none";
      sendBtn.style.display = "inline-block";
    }
  }

  private handleAgentEvent(ev: AgentEvent) {
    if (ev.type === "turn_started") {
      this.appendChat("system-note", `${ev.provider} · Context Capsule: ~${ev.capsule_tokens} tokens`);
      this.streamingMsgEl = this.appendChat("assistant", "");
    } else if (ev.type === "usage_updated") {
      const total = ev.input_tokens + ev.output_tokens;
      const pct = ev.context_window > 0 ? Math.min(100, Math.round((total / ev.context_window) * 100)) : 0;
      const ctxPill = document.getElementById("ctx-pill");
      if (ctxPill) {
        ctxPill.textContent = `${pct}% · ${(total / 1000).toFixed(1)}k`;
        ctxPill.title = `${ev.input_tokens} in / ${ev.output_tokens} out of ${ev.context_window} tokens`;
      }
    } else if (ev.type === "text_delta") {
      if (!this.streamingMsgEl) this.streamingMsgEl = this.appendChat("assistant", "");
      this.streamingMsgEl.textContent = (this.streamingMsgEl.textContent ?? "") + ev.text;
    } else if (ev.type === "tool_started") {
      this.appendChat("system-note", `Tool -> ${ev.name}`);
    } else if (ev.type === "diff_proposed") {
      this.appendDiffCard(ev.proposal_id, ev.report, ev.applied);
    } else if (ev.type === "brain_swapped") {
      this.appendChat(
        "system-note",
        `Brain Swapped: ${ev.from_provider} -> ${ev.to_provider} (Context Capsule: ~${ev.capsule_tokens} tokens)`
      );
    } else if (ev.type === "turn_finished") {
      this.streamingMsgEl = null;
    } else if (ev.type === "error") {
      this.appendChat("system-note", `Agent Error: ${ev.message}`);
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

  private appendDiffCard(
    proposalId: string,
    report: { path: string; unified_diff: string; additions: number; deletions: number },
    applied: boolean
  ) {
    const feed = document.getElementById("chat-feed")!;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="row" style="justify-content:space-between; margin-bottom:6px;">
        <strong>${this.escapeHtml(report.path)} (+${report.additions} / -${report.deletions})</strong>
        <span class="badge ${applied ? "" : "dirty"}">${applied ? "Applied" : "Pending"}</span>
      </div>
      <pre class="diff-box" style="max-height:160px;"></pre>
      <div class="row" style="margin-top:8px;">
        ${applied ? "" : `<button class="btn small primary apply-btn">Apply</button><button class="btn small reject-btn">Reject</button>`}
        <button class="btn small inspect-btn">Open File</button>
      </div>
    `;
    card.querySelector("pre")!.textContent = report.unified_diff;
    card.querySelector<HTMLButtonElement>(".inspect-btn")!.onclick = () => this.openFile(report.path);
    const applyBtn = card.querySelector<HTMLButtonElement>(".apply-btn");
    const rejectBtn = card.querySelector<HTMLButtonElement>(".reject-btn");
    const statusBadge = card.querySelector<HTMLElement>(".badge");
    if (applyBtn) {
      applyBtn.onclick = async () => {
        await api.applyPatch(proposalId);
        applyBtn.remove();
        rejectBtn?.remove();
        if (statusBadge) {
          statusBadge.className = "badge";
          statusBadge.textContent = "Applied";
        }
        await this.refreshFiles();
      };
    }
    if (rejectBtn) {
      rejectBtn.onclick = async () => {
        await api.rejectPatch(proposalId);
        applyBtn?.remove();
        rejectBtn.remove();
        if (statusBadge) {
          statusBadge.className = "badge";
          statusBadge.textContent = "Rejected";
        }
      };
    }
    feed.appendChild(card);
    feed.scrollTop = feed.scrollHeight;
  }

  private openBrainModal() {
    const body = this.openModal("Brain Swap (Context Persists)");
    for (const brain of this.brains) {
      const item = document.createElement("div");
      item.className = "list-item";
      const active = brain.id === this.activeBrainId;
      item.innerHTML = `
        <div>
          <div style="font-weight:600">${this.escapeHtml(brain.display_name)}</div>
          <small style="color:var(--muted)">${this.escapeHtml(brain.model)} · ${(brain.context_window / 1000).toFixed(0)}k ctx</small>
        </div>
        <span class="badge">${active ? "Active" : brain.is_free_or_offline ? "Free/Local" : "API"}</span>
      `;
      item.onclick = async () => {
        await api.selectBrain(brain.id);
        this.activeBrainId = brain.id;
        this.updateHeaderPills();
        this.closeModal();
      };
      body.appendChild(item);
    }

    const customCard = document.createElement("div");
    customCard.className = "card";
    customCard.innerHTML = `
      <h3>Add Custom Brain / CLI</h3>
      <div class="col">
        <select id="cb-kind">
          <option value="open_ai_compatible">OpenAI-Compatible / Ollama</option>
          <option value="open_router">OpenRouter Model</option>
          <option value="cli_subprocess">CLI Subprocess (stdin/stdout)</option>
          <option value="local_llama_cpp">Local llama-server</option>
        </select>
        <input id="cb-name" placeholder="Display Name (e.g. Local Qwen 7B)" />
        <input id="cb-model" placeholder="Model ID (e.g. qwen2.5-coder:7b)" />
        <input id="cb-endpoint" placeholder="Base URL or CLI Command (e.g. http://127.0.0.1:11434/v1)" />
        <button id="cb-save" class="btn primary">Save & Switch</button>
      </div>
    `;
    body.appendChild(customCard);
    customCard.querySelector<HTMLButtonElement>("#cb-save")!.onclick = async () => {
      const kind = (customCard.querySelector("#cb-kind") as HTMLSelectElement).value;
      const display_name = (customCard.querySelector("#cb-name") as HTMLInputElement).value.trim();
      const model = (customCard.querySelector("#cb-model") as HTMLInputElement).value.trim();
      const ep = (customCard.querySelector("#cb-endpoint") as HTMLInputElement).value.trim();
      if (!display_name || !model) return alert("Enter display name and model.");
      const id = `custom-${Date.now()}`;
      const profile: BrainProfile = {
        id,
        display_name,
        kind,
        model,
        base_url: kind === "cli_subprocess" ? null : ep || null,
        command: kind === "cli_subprocess" ? ep || model : null,
        args: [],
        context_window: 32000,
        is_free_or_offline: kind !== "open_router",
      };
      await api.upsertBrain(profile);
      await api.selectBrain(id);
      await this.refreshAll();
      this.closeModal();
    };
  }

  private async openKeysModal() {
    const body = this.openModal("API Keys & GitHub OAuth");
    const st = await api.secretStatus().then((r) => r.status).catch(() => ({
      gemini_api_key: false,
      openrouter_api_key: false,
      custom_openai_api_key: false,
      github_token: false,
    }));
    const badge = (ok: boolean) =>
      `<span class="badge ${ok ? "" : "dirty"}">${ok ? "Configured" : "Not Set"}</span>`;
    body.innerHTML = `
      <div class="card">
        <h3>Google Gemini Free Tier Setup (Default)</h3>
        <div style="font-size:12px; color:var(--muted); line-height:1.45;">
          1. Create a free API key in <a href="https://aistudio.google.com/apikey" target="_blank" style="color:var(--text);">Google AI Studio</a>.<br/>
          2. Paste your <code>AIza...</code> key below (stored only in your private vault).
        </div>
      </div>
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">Google Gemini API Key</label>${badge(st.gemini_api_key)}</div>
      <input id="key-gemini" type="password" placeholder="AIza..." />
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">OpenRouter API Key</label>${badge(st.openrouter_api_key)}</div>
      <input id="key-openrouter" type="password" placeholder="sk-or-v1-..." />
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">Custom OpenAI-Compatible API Key</label>${badge(st.custom_openai_api_key)}</div>
      <input id="key-custom-openai" type="password" placeholder="Optional API key for Ollama/vLLM/Groq" />
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">GitHub Personal Access Token</label>${badge(st.github_token)}</div>
      <input id="key-github" type="password" placeholder="ghp_... / github_pat_..." />
      <button id="save-keys-btn" class="btn primary">Save Keys to Vault</button>
      <div class="card" style="margin-top:8px;">
        <h3>GitHub OAuth Device Flow</h3>
        <div class="col">
          <input id="oauth-client-id" placeholder="GitHub OAuth App Client ID" />
          <button id="oauth-start-btn" class="btn small">Start Device Login</button>
          <div id="oauth-status" style="font-size:12px; color:var(--muted);"></div>
        </div>
      </div>
    `;
    document.getElementById("save-keys-btn")!.onclick = async () => {
      const g = (document.getElementById("key-gemini") as HTMLInputElement).value;
      const o = (document.getElementById("key-openrouter") as HTMLInputElement).value;
      const c = (document.getElementById("key-custom-openai") as HTMLInputElement).value;
      const gh = (document.getElementById("key-github") as HTMLInputElement).value;
      if (g) await api.setSecret("gemini_api_key", g);
      if (o) await api.setSecret("openrouter_api_key", o);
      if (c) await api.setSecret("custom_openai_api_key", c);
      if (gh) await api.setSecret("github_token", gh);
      this.closeModal();
    };

    document.getElementById("oauth-start-btn")!.onclick = async () => {
      const clientId = (document.getElementById("oauth-client-id") as HTMLInputElement).value.trim();
      const statusEl = document.getElementById("oauth-status")!;
      try {
        const flow = await api.oauthStart(clientId);
        statusEl.innerHTML = `Enter code <b>${this.escapeHtml(flow.user_code)}</b> at <a href="${this.escapeHtml(flow.verification_uri)}" target="_blank" style="color:var(--accent)">${this.escapeHtml(flow.verification_uri)}</a> <br/><button id="oauth-poll-btn" class="btn small primary" style="margin-top:6px;">Complete / Poll Sign-In</button>`;
        document.getElementById("oauth-poll-btn")!.onclick = async () => {
          const poll = await api.oauthPoll(clientId, flow.device_code);
          if (poll.status === "authorized") {
            statusEl.textContent = "GitHub OAuth token saved to Vault.";
          } else {
            statusEl.textContent = `OAuth status: ${poll.status}`;
          }
        };
      } catch (err) {
        statusEl.textContent = (err as Error).message;
      }
    };
  }

  private async openContextModal() {
    const body = this.openModal(".agent-context/ Knowledge Base");
    try {
      const { context } = await api.getContext();
      body.innerHTML = `
        <div class="card"><h3>architecture.md</h3><pre class="diff-box">${this.escapeHtml(context.architecture_md || "(empty)")}</pre></div>
        <div class="card"><h3>session_ledger.md</h3><pre class="diff-box">${this.escapeHtml(context.session_ledger_md || "(empty)")}</pre></div>
      `;
    } catch (err) {
      body.textContent = (err as Error).message;
    }
  }

  private async openRuntimeInfoModal() {
    const body = this.openModal("Runtime, Remote SSH & Offline Models");
    const [capsRes, tc, tcInst, gguf, inst, llamaRes, ssh] = await Promise.all([
      api.runtimeCapabilities(),
      api.toolchains(),
      api.toolchainInstalled(),
      api.ggufCatalog(),
      api.ggufInstalled(),
      api.llamaStatus(),
      api.listSshTargets(),
    ]);
    const llamaSt = llamaRes.status;
    const caps = capsRes.capabilities;
    const capBadge = (label: string, ok: boolean) =>
      `<span class="badge ${ok ? "" : "dirty"}">${label}: ${ok ? "yes" : "no"}</span>`;
    const instIds = new Set(tcInst.installed.map((i) => i.id));

    body.innerHTML = `
      <div class="card">
        <h3>Host / Device Capabilities (${this.escapeHtml(caps.os)}/${this.escapeHtml(caps.arch)})</h3>
        <div class="row" style="flex-wrap:wrap; gap:6px;">
          ${capBadge("git", caps.has_git)}
          ${capBadge("ssh", caps.has_ssh)}
          ${capBadge("proot", caps.has_proot)}
          ${capBadge("python", caps.has_python)}
          ${capBadge("node", caps.has_node)}
          ${capBadge("clang", caps.has_clang)}
          ${capBadge("rustc", caps.has_rustc)}
          ${capBadge("llama-server", caps.has_llama_server)}
        </div>
      </div>

      <div class="card">
        <h3>Execution Backend (Local Shell / Remote SSH)</h3>
        <div class="col">
          <div class="list-item runtime-opt" data-ssh="">
            <span>Local Workspace Shell / Android PRoot</span>
            <span class="badge">${ssh.active_ssh_target_id ? "Standby" : "Active"}</span>
          </div>
          ${ssh.targets
            .map(
              (t) =>
                `<div class="list-item runtime-opt" data-ssh="${this.escapeHtml(t.id)}">
                  <span>${this.escapeHtml(t.label)} (${this.escapeHtml(t.user)}@${this.escapeHtml(t.host)})</span>
                  <span class="badge">${ssh.active_ssh_target_id === t.id ? "Active" : "SSH"}</span>
                </div>`
            )
            .join("")}
          <div class="row">
            <input id="ssh-label" placeholder="Label (e.g. Home PC)" />
            <input id="ssh-host" placeholder="Host / IP" />
          </div>
          <div class="row">
            <input id="ssh-user" placeholder="SSH User" />
            <input id="ssh-ws" placeholder="Remote Path (e.g. /home/dev/repo)" />
          </div>
          <button id="ssh-add-btn" class="btn small">Add & Activate SSH Target</button>
        </div>
      </div>

      <div class="card">
        <h3>Android PRoot Toolchains (ARM64)</h3>
        ${tc.toolchains
          .map(
            (t) =>
              `<div class="list-item">
                <span>${this.escapeHtml(t.display_name)}</span>
                <div class="row" style="gap:6px;">
                  <span class="badge">${t.approx_size_mb} MB</span>
                  ${
                    instIds.has(t.id)
                      ? `<button class="btn small rm-pack" data-id="${this.escapeHtml(t.id)}">Remove</button>`
                      : `<button class="btn small inst-pack" data-id="${this.escapeHtml(t.id)}">Install</button>`
                  }
                </div>
              </div>`
          )
          .join("")}
      </div>

      <div class="card">
        <h3>Installed Local GGUF Models &amp; llama-server</h3>
        <div class="list-item" style="margin-bottom:8px;">
          <span>llama-server: ${llamaSt.running ? `Running (${this.escapeHtml(llamaSt.model_filename ?? "")} :${llamaSt.port})` : "Stopped"}</span>
          ${
            llamaSt.running
              ? `<button id="llama-stop-btn" class="btn small">Stop Server</button>`
              : `<span class="badge">${llamaSt.binary_found ? "Ready" : "Binary Missing"}</span>`
          }
        </div>
        <div id="gguf-installed-list" class="col">
          ${
            inst.installed.length
              ? inst.installed
                  .map(
                    (m) =>
                      `<div class="list-item"><span style="overflow:hidden;text-overflow:ellipsis;">${this.escapeHtml(m.filename)}</span><div class="row" style="gap:6px;"><button class="btn small primary start-llama" data-file="${this.escapeHtml(m.filename)}">Run</button><button class="btn small del-gguf" data-file="${this.escapeHtml(m.filename)}">Delete</button></div></div>`
                  )
                  .join("")
              : `<span style="font-size:12px;color:var(--muted);">No local GGUF models downloaded.</span>`
          }
        </div>
      </div>
      <div class="card">
        <h3>Curated Offline Coding Models</h3>
        ${gguf.models
          .map(
            (m) =>
              `<div class="list-item"><div><div>${this.escapeHtml(m.display_name)}</div><small style="color:var(--muted)">${m.approx_size_mb} MB · ${m.min_ram_gb}GB RAM</small></div><button class="btn small primary dl-gguf" data-url="${this.escapeHtml(m.download_url)}" data-file="${this.escapeHtml(m.filename)}">Download</button></div>`
          )
          .join("")}
      </div>
    `;

    body.querySelectorAll<HTMLElement>(".runtime-opt").forEach((el) => {
      el.onclick = async () => {
        const sshId = el.dataset.ssh || null;
        await api.selectRuntime(sshId);
        await this.openRuntimeInfoModal();
      };
    });
    document.getElementById("ssh-add-btn")!.onclick = async () => {
      const label = (document.getElementById("ssh-label") as HTMLInputElement).value.trim();
      const host = (document.getElementById("ssh-host") as HTMLInputElement).value.trim();
      const user = (document.getElementById("ssh-user") as HTMLInputElement).value.trim();
      const remote_workspace = (document.getElementById("ssh-ws") as HTMLInputElement).value.trim() || ".";
      if (!host || !user) return alert("Enter SSH host and user.");
      const id = `ssh-${Date.now()}`;
      await api.upsertSshTarget({ id, label: label || host, host, port: 22, user, remote_workspace });
      await api.selectRuntime(id);
      await this.openRuntimeInfoModal();
    };
    body.querySelectorAll<HTMLButtonElement>(".rm-pack").forEach((btn) => {
      btn.onclick = async () => {
        await api.toolchainRemove(btn.dataset.id!);
        await this.openRuntimeInfoModal();
      };
    });
    body.querySelectorAll<HTMLButtonElement>(".inst-pack").forEach((btn) => {
      btn.onclick = async () => {
        const packId = btn.dataset.id!;
        const url = prompt(`Enter tar.gz archive URL for ${packId}:`);
        if (!url?.trim()) return;
        const sha = prompt("Optional expected SHA-256 hex (leave empty to skip):") || undefined;
        try {
          await api.toolchainInstall(packId, url.trim(), sha);
          await this.openRuntimeInfoModal();
        } catch (err) {
          alert((err as Error).message);
        }
      };
    });

    document.getElementById("llama-stop-btn")?.addEventListener("click", async () => {
      await api.llamaStop();
      await this.openRuntimeInfoModal();
    });
    body.querySelectorAll<HTMLButtonElement>(".start-llama").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api.llamaStart(btn.dataset.file!);
          await this.refreshAll();
          await this.openRuntimeInfoModal();
        } catch (err) {
          alert((err as Error).message);
        }
      };
    });
    body.querySelectorAll<HTMLButtonElement>(".del-gguf").forEach((btn) => {
      btn.onclick = async () => {
        await api.ggufDelete(btn.dataset.file!);
        await this.openRuntimeInfoModal();
      };
    });
    body.querySelectorAll<HTMLButtonElement>(".dl-gguf").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = "Downloading...";
        try {
          await api.ggufDownload(btn.dataset.url!, btn.dataset.file!);
          await this.openRuntimeInfoModal();
        } catch (err) {
          alert((err as Error).message);
          btn.disabled = false;
          btn.textContent = "Download";
        }
      };
    });
  }

  private ensureTerminalMounted() {
    if (this.terminal) {
      this.syncTerminalFit();
      return;
    }
    const host = document.getElementById("term-host")!;
    this.terminal = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      theme: {
        background: "#141416",
        foreground: "#f4f4f5",
        cursor: "#ffffff",
        selectionBackground: "#2d2d34",
      },
    });
    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.open(host);
    this.fitAddon.fit();
    this.terminal.writeln("Incode PTY ready. Tap 'Connect PTY' to attach shell.");
    this.terminal.onData((data) => {
      this.termConn?.send(data);
    });
  }

  private syncTerminalFit() {
    if (this.activeTab !== "terminal" || !this.terminal || !this.fitAddon) return;
    this.fitAddon.fit();
    this.termConn?.resize(this.terminal.cols, this.terminal.rows);
  }

  private async connectTerminal() {
    this.ensureTerminalMounted();
    this.termConn?.close();
    this.termConn = await api.connectTerminal(
      (chunk) => this.terminal?.write(chunk),
      (stateMsg) => this.terminal?.writeln(stateMsg)
    );
    this.syncTerminalFit();
  }

  private openModal(title: string): HTMLElement {
    document.getElementById("modal-title")!.textContent = title;
    const body = document.getElementById("modal-body")!;
    body.innerHTML = "";
    document.getElementById("modal")!.classList.add("open");
    return body;
  }

  private closeModal() {
    document.getElementById("modal")!.classList.remove("open");
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}

new IncodeApp().mount();
