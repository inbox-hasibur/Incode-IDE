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
import { oneDark } from "@codemirror/theme-one-dark";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
  AgentEvent,
  AstSymbol,
  BrainProfile,
  FileEntry,
  WorkspaceInfo,
  api,
} from "./api";

type TabId = "agent" | "code" | "files" | "git" | "terminal";

class IncodeApp {
  private activeTab: TabId = "agent";
  private workspace: WorkspaceInfo | null = null;
  private brains: BrainProfile[] = [];
  private activeBrainId = "gemini-free";
  private files: FileEntry[] = [];
  private activeFilePath: string | null = null;
  private activeFileDirty = false;
  private currentSymbols: AstSymbol[] = [];
  private editorView: EditorView | null = null;
  private terminal: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private termSocket: WebSocket | null = null;
  private streamingMsgEl: HTMLElement | null = null;

  async mount() {
    this.renderShell();
    this.initEditor("");
    this.connectAgentEvents();
    await this.refreshAll();
  }

  private renderShell() {
    const root = document.getElementById("app")!;
    root.innerHTML = `
      <div class="shell">
        <header class="topbar">
          <div class="brand">
            <span class="brand-dot"></span>
            <span id="ws-title">Incode IDE</span>
          </div>
          <div class="pill-row">
            <button id="mode-pill" class="pill">No Repo</button>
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
              </div>
              <div class="row">
                <textarea id="prompt-input" rows="2" placeholder="Ask any AI brain (context persists across swaps)..."></textarea>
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
                <button id="save-file-btn" class="btn small primary">Save</button>
              </div>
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
                <input id="file-filter" placeholder="Filter files or search Tree-sitter AST symbols..." />
                <button id="reindex-btn" class="btn small">Re-Index</button>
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

              <div class="card">
                <h3>Changes & Commit</h3>
                <div id="git-status-list" class="col" style="margin-bottom:8px;"></div>
                <textarea id="commit-msg" rows="2" placeholder="Commit message..."></textarea>
                <div class="row" style="margin-top:8px;">
                  <button id="commit-btn" class="btn primary">Commit</button>
                  <button id="commit-push-btn" class="btn">Commit & Push</button>
                  <button id="refresh-git-btn" class="btn">Refresh</button>
                </div>
                <pre id="git-diff-preview" class="diff-box" style="margin-top:8px; max-height: 220px;">No diff loaded.</pre>
              </div>
            </div>
          </section>

          <!-- TERMINAL TAB -->
          <section id="pane-terminal" class="tab-pane">
            <div class="row" style="padding: 6px 10px; background: var(--surface); border-bottom: 1px solid var(--border);">
              <button id="connect-term-btn" class="btn small primary">Connect Shell</button>
              <button class="key-btn" data-term="ls&#13;">ls</button>
              <button class="key-btn" data-term="git status&#13;">git status</button>
              <button class="key-btn" data-term="&#x03;">Ctrl+C</button>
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
    document.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.onclick = () => {
        (document.getElementById("prompt-input") as HTMLTextAreaElement).value =
          chip.dataset.chip ?? "";
      };
    });

    document.getElementById("ctx-btn")!.onclick = () => this.openContextModal();
    document.getElementById("rollback-btn")!.onclick = async () => {
      const res = await api.rollback();
      this.appendChat("system-note", res.reverted_path ? `Rolled back ${res.reverted_path}` : "Nothing to undo.");
      if (res.reverted_path && res.reverted_path === this.activeFilePath) {
        await this.openFile(this.activeFilePath);
      }
      await this.refreshFiles();
    };

    document.getElementById("policy-select")!.onchange = async (e) => {
      const val = (e.target as HTMLSelectElement).value as WorkspaceInfo["approval_policy"];
      await api.setPolicy(val);
    };

    document.getElementById("save-file-btn")!.onclick = () => this.saveActiveFile();
    document.getElementById("symbol-jump")!.onchange = (e) => {
      const line = Number((e.target as HTMLSelectElement).value);
      if (line > 0) this.jumpToLine(line);
    };

    document.getElementById("accessory-bar")!.querySelectorAll<HTMLButtonElement>(".key-btn").forEach((btn) => {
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
            selection: { anchor: sel.from + (ins === "{}" || ins === "()" || ins === "[]" ? 1 : ins.length) },
          });
          this.editorView.focus();
        }
      };
    });

    document.getElementById("file-filter")!.oninput = () => this.renderFilesOrSymbols();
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
    document.getElementById("commit-btn")!.onclick = () => this.handleCommit(false);
    document.getElementById("commit-push-btn")!.onclick = () => this.handleCommit(true);
    document.getElementById("refresh-git-btn")!.onclick = () => this.refreshGit();

    document.getElementById("connect-term-btn")!.onclick = () => this.connectTerminal();
    document.querySelectorAll<HTMLButtonElement>("[data-term]").forEach((b) => {
      b.onclick = () => {
        if (this.termSocket && this.termSocket.readyState === WebSocket.OPEN) {
          this.termSocket.send(b.dataset.term ?? "");
        }
      };
    });
    document.getElementById("runtime-info-btn")!.onclick = () => this.openRuntimeInfoModal();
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
    }
    if (tab === "git") {
      void this.refreshGit();
    }
  }

  private initEditor(content: string, path = "") {
    const host = document.getElementById("cm-host")!;
    host.innerHTML = "";
    const langExt = this.languageExtension(path);
    const state = EditorState.create({
      doc: content,
      extensions: [
        basicSetup,
        history(),
        keymap.of(defaultKeymap),
        oneDark,
        ...(langExt ? [langExt] : []),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && this.activeFilePath && !this.activeFileDirty) {
            this.activeFileDirty = true;
            this.updateEditorLabel();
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
      return javascript({ typescript: p.endsWith(".ts") || p.endsWith(".tsx"), jsx: p.endsWith(".tsx") || p.endsWith(".jsx") });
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
    if (workspace) {
      await this.refreshFiles();
      await this.refreshGit();
    }
  }

  private updateHeaderPills() {
    const title = document.getElementById("ws-title")!;
    const modePill = document.getElementById("mode-pill")!;
    const upgradeBtn = document.getElementById("upgrade-local-btn")!;
    if (this.workspace) {
      title.textContent = this.workspace.name;
      const isDirect = this.workspace.mode === "direct_git_hub";
      modePill.textContent = isDirect ? "GitHub Direct" : "Local Clone";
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
        const syms = await api.searchSymbols(q);
        if (syms.symbols.length > 0) {
          const hdr = document.createElement("div");
          hdr.className = "badge";
          hdr.textContent = `AST Symbols (${syms.symbols.length})`;
          list.appendChild(hdr);
          for (const sym of syms.symbols) {
            const item = document.createElement("div");
            item.className = "list-item";
            item.innerHTML = `<span><b>${sym.name}</b> <small style="color:var(--muted)">[${sym.kind}] ${sym.file_path}:${sym.start_line}</small></span>`;
            item.onclick = async () => {
              await this.openFile(sym.file_path, sym.start_line);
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
        <span style="overflow:hidden;text-overflow:ellipsis;">${file.path}</span>
        <span class="badge ${file.dirty ? "dirty" : ""}">${file.dirty ? "dirty" : file.loaded ? "cached" : "lazy"}</span>
      `;
      item.onclick = () => this.openFile(file.path);
      list.appendChild(item);
    }
  }

  private async openFile(path: string, line?: number) {
    try {
      const res = await api.readFile(path);
      this.activeFilePath = path;
      this.activeFileDirty = false;
      this.currentSymbols = res.symbols;
      this.initEditor(res.content, path);
      this.updateEditorLabel();
      this.renderSymbolSelect();
      this.switchTab("code");
      if (line) this.jumpToLine(line);
    } catch (err) {
      alert((err as Error).message);
    }
  }

  private renderSymbolSelect() {
    const sel = document.getElementById("symbol-jump") as HTMLSelectElement;
    sel.innerHTML = `<option value="">Symbols (${this.currentSymbols.length})</option>`;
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
    this.updateEditorLabel();
    this.renderSymbolSelect();
    await this.refreshFiles();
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
      await this.refreshAll();
      this.switchTab("files");
    } catch (err) {
      alert((err as Error).message);
    }
  }

  private async refreshGit() {
    if (!this.workspace) return;
    try {
      const [statusRes, diffRes] = await Promise.all([api.gitStatus(), api.gitDiff()]);
      const list = document.getElementById("git-status-list")!;
      list.innerHTML = statusRes.entries.length
        ? statusRes.entries
            .map((e) => `<div class="list-item"><span>${e.path}</span><span class="badge dirty">${e.status}</span></div>`)
            .join("")
        : `<span style="font-size:12px; color:var(--muted);">Working tree clean.</span>`;
      document.getElementById("git-diff-preview")!.textContent =
        diffRes.diff || "No uncommitted diffs.";
    } catch {
      // ignore if no workspace
    }
  }

  private async handleCommit(push: boolean) {
    const msg = (document.getElementById("commit-msg") as HTMLTextAreaElement).value.trim();
    if (!msg) return alert("Enter a commit message.");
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
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    this.appendChat("user", text);
    this.streamingMsgEl = null;
    try {
      const res = await api.runPrompt(text, this.activeFilePath ?? undefined);
      if (!this.streamingMsgEl && res.reply) {
        this.appendChat("assistant", res.reply);
      }
      if (this.activeFilePath) {
        const refreshed = await api.readFile(this.activeFilePath);
        if (this.editorView && refreshed.content !== this.editorView.state.doc.toString()) {
          this.initEditor(refreshed.content, this.activeFilePath);
        }
      }
      await this.refreshFiles();
    } catch (err) {
      this.appendChat("system-note", `Error: ${(err as Error).message}`);
    }
  }

  private connectAgentEvents() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/agent`);
    ws.onmessage = (msg) => {
      const ev = JSON.parse(msg.data) as AgentEvent;
      this.handleAgentEvent(ev);
    };
  }

  private handleAgentEvent(ev: AgentEvent) {
    if (ev.type === "turn_started") {
      this.appendChat("system-note", `${ev.provider} · Context Capsule: ~${ev.capsule_tokens} tokens`);
      this.streamingMsgEl = this.appendChat("assistant", "");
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

  private appendDiffCard(proposalId: string, report: { path: string; unified_diff: string; additions: number; deletions: number }, applied: boolean) {
    const feed = document.getElementById("chat-feed")!;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="row" style="justify-content:space-between; margin-bottom:6px;">
        <strong>${report.path} (+${report.additions} / -${report.deletions})</strong>
        <span class="badge ${applied ? "" : "dirty"}">${applied ? "Applied" : "Pending"}</span>
      </div>
      <pre class="diff-box" style="max-height:160px;"></pre>
      <div class="row" style="margin-top:8px;">
        ${applied ? "" : `<button class="btn small primary apply-btn">Apply</button>`}
        <button class="btn small inspect-btn">Open File</button>
      </div>
    `;
    card.querySelector("pre")!.textContent = report.unified_diff;
    card.querySelector<HTMLButtonElement>(".inspect-btn")!.onclick = () => this.openFile(report.path);
    const applyBtn = card.querySelector<HTMLButtonElement>(".apply-btn");
    if (applyBtn) {
      applyBtn.onclick = async () => {
        await api.applyPatch(proposalId);
        applyBtn.remove();
        await this.refreshFiles();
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
          <div style="font-weight:600">${brain.display_name}</div>
          <small style="color:var(--muted)">${brain.model} · ${(brain.context_window / 1000).toFixed(0)}k ctx</small>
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
  }

  private openKeysModal() {
    const body = this.openModal("API Keys & GitHub Auth");
    body.innerHTML = `
      <label style="font-size:12px;color:var(--muted)">Google Gemini API Key (Free Tier Default)</label>
      <input id="key-gemini" type="password" placeholder="AIza..." />
      <label style="font-size:12px;color:var(--muted)">OpenRouter API Key</label>
      <input id="key-openrouter" type="password" placeholder="sk-or-v1-..." />
      <label style="font-size:12px;color:var(--muted)">GitHub Personal Access Token (for commits / private repos)</label>
      <input id="key-github" type="password" placeholder="ghp_... / github_pat_..." />
      <button id="save-keys-btn" class="btn primary">Save Keys to Session Vault</button>
    `;
    document.getElementById("save-keys-btn")!.onclick = async () => {
      const g = (document.getElementById("key-gemini") as HTMLInputElement).value;
      const o = (document.getElementById("key-openrouter") as HTMLInputElement).value;
      const gh = (document.getElementById("key-github") as HTMLInputElement).value;
      if (g) await api.setSecret("gemini_api_key", g);
      if (o) await api.setSecret("openrouter_api_key", o);
      if (gh) await api.setSecret("github_token", gh);
      this.closeModal();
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
    const body = this.openModal("Android PRoot Toolchains & Offline GGUF");
    const [tc, gguf] = await Promise.all([api.toolchains(), api.ggufCatalog()]);
    body.innerHTML = `
      <div class="card">
        <h3>Android PRoot Packs (ARM64)</h3>
        ${tc.toolchains.map((t) => `<div class="list-item"><span>${t.display_name}</span><span class="badge">${t.approx_size_mb} MB</span></div>`).join("")}
      </div>
      <div class="card">
        <h3>Offline llama.cpp Models (Zero Login)</h3>
        ${gguf.models.map((m) => `<div class="list-item"><span>${m.display_name}</span><span class="badge">${m.approx_size_mb} MB · ${m.min_ram_gb}GB RAM</span></div>`).join("")}
      </div>
    `;
  }

  private ensureTerminalMounted() {
    if (this.terminal) {
      this.fitAddon?.fit();
      return;
    }
    const host = document.getElementById("term-host")!;
    this.terminal = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      theme: { background: "#000000" },
    });
    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.open(host);
    this.fitAddon.fit();
    this.terminal.writeln("Incode Terminal ready. Tap 'Connect Shell' to attach PTY.");
    this.terminal.onData((data) => {
      if (this.termSocket && this.termSocket.readyState === WebSocket.OPEN) {
        this.termSocket.send(data);
      }
    });
  }

  private connectTerminal() {
    this.ensureTerminalMounted();
    this.termSocket?.close();
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/terminal`);
    ws.onmessage = (ev) => this.terminal?.write(String(ev.data));
    ws.onopen = () => this.terminal?.writeln("\r\n[Connected to Incode shell]");
    ws.onclose = () => this.terminal?.writeln("\r\n[Shell disconnected]");
    this.termSocket = ws;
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
      .replace(/>/g, "&gt;");
  }
}

new IncodeApp().mount();
