import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import {
  AgentEvent,
  BackendMode,
  BrainProfile,
  FileEntry,
  WorkspaceInfo,
  api,
  escapeHtml,
  showcaseBasePrefix,
} from "./api";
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

class IncodeApp {
  private activeTab: TabId = "agent";
  private workspace: WorkspaceInfo | null = null;
  private brains: BrainProfile[] = [];
  private activeBrainId = "gemini-free";
  private backendMode: BackendMode = "bridge";
  private files: FileEntry[] = [];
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
      this.terminal.syncFit(this.activeTab === "terminal");
    });
    this.unsubAgent = api.subscribeAgentEvents((ev) => this.handleAgentEvent(ev));
    window.addEventListener("beforeunload", () => {
      this.unsubAgent?.();
      this.unbindViewport?.();
      this.terminal.dispose();
    });

    this.backendMode = await api.getBackendMode();
    if (this.backendMode === "web") {
      const webPill = document.getElementById("web-mode-pill")!;
      webPill.style.display = "inline-flex";
      const homeUrl = `${showcaseBasePrefix()}/`;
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
    if (!workspace && recent.length > 0) {
      await api.restoreLastWorkspace().catch(() => null);
    }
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
          <div class="pill-row">
            <button id="web-mode-pill" class="pill" style="display:none;" title="Browser Web Mode · Open Incode IDE Showcase &amp; Downloads">Web Mode</button>
            <button id="mode-pill" class="pill">No Repo</button>
            <span id="ctx-pill" class="pill" title="Active context usage">0% ctx</span>
            <button id="brain-pill" class="pill accent">Brain: Gemini Free</button>
            <button id="settings-pill" class="pill">Keys</button>
          </div>
        </header>
        <main class="main-area">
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
              <div class="chat-msg system-note">Open a repository in <b>Git</b> (Direct GitHub RAM or Local Mode) and paste your free Google AI Studio key in <b>Keys</b> to begin.</div>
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
          ${CODE_PANE_HTML}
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
          ${GIT_PANE_HTML}
          ${TERMINAL_PANE_HTML}
        </main>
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
    document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
      btn.onclick = () => this.switchTab(btn.dataset.tab as TabId);
    });
    document.getElementById("brain-pill")!.onclick = () => this.modals.openBrainModal();
    document.getElementById("settings-pill")!.onclick = () => void this.modals.openKeysModal();
    document.getElementById("mode-pill")!.onclick = () => this.switchTab("git");
    document.getElementById("ctx-btn")!.onclick = () => void this.modals.openContextModal();
    document.getElementById("send-prompt")!.onclick = () => void this.submitPrompt();
    document.getElementById("stop-prompt")!.onclick = () => void api.cancelAgent();
    document.getElementById("voice-btn")!.onclick = () => this.startVoicePrompt();

    document.getElementById("prompt-input")!.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void this.submitPrompt();
      }
    });
    document.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.onclick = () => {
        (document.getElementById("prompt-input") as HTMLTextAreaElement).value =
          chip.dataset.chip ?? "";
      };
    });
    document.getElementById("clear-chat-btn")!.onclick = async () => {
      if (!confirm("Clear current chat history? (.agent-context/architecture.md is preserved)")) {
        return;
      }
      await api.clearChatHistory();
      document.getElementById("chat-feed")!.innerHTML =
        `<div class="chat-msg system-note">Chat history cleared. Project knowledge base preserved.</div>`;
    };
    document.getElementById("rollback-btn")!.onclick = async () => {
      const res = await api.rollback();
      this.appendChat(
        "system-note",
        res.reverted_path ? `Rolled back ${res.reverted_path}` : "Nothing to undo."
      );
      if (res.reverted_path && res.reverted_path === this.editor.activeFilePath) {
        await this.editor.openFile(this.editor.activeFilePath);
      }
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
      } catch (err) {
        alert((err as Error).message);
      }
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
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab);
    });
    if (tab === "terminal") {
      this.terminal.ensureMounted();
      this.terminal.syncFit(true);
    } else if (tab === "git") {
      void this.git.refreshGit();
    }
  }

  private async refreshAll() {
    const [{ workspace }, brainsResp] = await Promise.all([api.getWorkspace(), api.listBrains()]);
    this.workspace = workspace;
    this.brains = brainsResp.profiles;
    this.activeBrainId = brainsResp.active_brain_id;
    this.updateHeaderPills();
    await this.git.refreshRecentRepos();
    if (workspace) {
      await Promise.all([
        this.refreshFiles(),
        this.git.refreshGit(),
        this.restoreHistory(),
        this.editor.restoreForWorkspace(workspace),
      ]);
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
      this.files = (await api.listFiles()).files;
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
          list.insertAdjacentHTML("beforeend", `<div class="badge">Hybrid AST + Semantic Hits (${syms.symbols.length})</div>`);
          for (const sym of syms.symbols) {
            const item = document.createElement("div");
            item.className = "list-item";
            item.innerHTML = `<span><b>${escapeHtml(sym.name)}</b> <small style="color:var(--muted)">[${escapeHtml(sym.kind)}] ${escapeHtml(sym.file_path)}:${sym.start_line}</small></span>`;
            item.onclick = () => void this.editor.openFile(sym.file_path, sym.start_line);
            list.appendChild(item);
          }
        }
        if (textRes.matches.length > 0) {
          list.insertAdjacentHTML("beforeend", `<div class="badge">Full-Text Matches (${textRes.matches.length})</div>`);
          for (const m of textRes.matches.slice(0, 40)) {
            const item = document.createElement("div");
            item.className = "list-item";
            item.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;"><b>${escapeHtml(m.path)}:${m.line}</b> <small style="color:var(--muted)">${escapeHtml(m.preview)}</small></span>`;
            item.onclick = () => void this.editor.openFile(m.path, m.line);
            list.appendChild(item);
          }
        }
      } catch {
        // Fallback to filename filtering
      }
    }

    const filtered = this.files.filter((f) => (q ? f.path.toLowerCase().includes(q.toLowerCase()) : true));
    for (const file of filtered.slice(0, 200)) {
      const item = document.createElement("div");
      item.className = "list-item";
      item.innerHTML = `
        <span class="file-name" style="overflow:hidden;text-overflow:ellipsis;flex:1;">${escapeHtml(file.path)}</span>
        <div class="row" style="gap:4px;">
          <span class="badge ${file.dirty ? "dirty" : ""}">${file.dirty ? "dirty" : file.loaded ? "cached" : "lazy"}</span>
          <button class="btn small del-file-btn" title="Delete file" style="padding:2px 6px;">x</button>
        </div>
      `;
      item.querySelector<HTMLElement>(".file-name")!.onclick = () => void this.editor.openFile(file.path);
      item.querySelector<HTMLButtonElement>(".del-file-btn")!.onclick = async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete ${file.path}?`)) return;
        await api.deleteFile(file.path);
        this.editor.deleteBuffer(file.path);
        await this.refreshFiles();
      };
      list.appendChild(item);
    }
  }

  private startVoicePrompt() {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) return alert("Web Speech recognition is not available in this WebView/browser.");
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
    rec.onerror = () => (btn.textContent = "Mic");
    rec.onend = () => (btn.textContent = "Mic");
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
    stopBtn.style.display = "inline-block";
    try {
      const res = await api.runPrompt(text, this.editor.activeFilePath ?? undefined);
      if (!this.streamingMsgEl && res.reply) this.appendChat("assistant", res.reply);
      await this.editor.syncAfterAgentTurn();
      await this.refreshFiles();
    } catch (err) {
      this.appendChat("system-note", `Error: ${(err as Error).message}`);
    } finally {
      stopBtn.style.display = "none";
      sendBtn.style.display = "inline-block";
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
    } catch {
      // Ignore when workspace has no persisted chat history yet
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
      this.appendChat("system-note", `Brain Swapped: ${ev.from_provider} -> ${ev.to_provider} (Context Capsule: ~${ev.capsule_tokens} tokens)`);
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
        <strong>${escapeHtml(report.path)} (+${report.additions} / -${report.deletions})</strong>
        <span class="badge ${applied ? "" : "dirty"}">${applied ? "Applied" : "Pending"}</span>
      </div>
      <pre class="diff-box" style="max-height:160px;"></pre>
      <div class="row" style="margin-top:8px;">
        ${applied ? "" : `<button class="btn small primary apply-btn">Apply</button><button class="btn small reject-btn">Reject</button>`}
        <button class="btn small inspect-btn">Open File</button>
      </div>
    `;
    card.querySelector("pre")!.textContent = report.unified_diff;
    card.querySelector<HTMLButtonElement>(".inspect-btn")!.onclick = () => void this.editor.openFile(report.path);
    const applyBtn = card.querySelector<HTMLButtonElement>(".apply-btn");
    const rejectBtn = card.querySelector<HTMLButtonElement>(".reject-btn");
    const badge = card.querySelector<HTMLElement>(".badge");
    if (applyBtn) {
      applyBtn.onclick = async () => {
        await api.applyPatch(proposalId);
        applyBtn.remove();
        rejectBtn?.remove();
        if (badge) { badge.className = "badge"; badge.textContent = "Applied"; }
        await this.refreshFiles();
      };
    }
    if (rejectBtn) {
      rejectBtn.onclick = async () => {
        await api.rejectPatch(proposalId);
        applyBtn?.remove();
        rejectBtn.remove();
        if (badge) { badge.className = "badge"; badge.textContent = "Rejected"; }
      };
    }
    feed.appendChild(card);
    feed.scrollTop = feed.scrollHeight;
  }
}

new IncodeApp().mount();
