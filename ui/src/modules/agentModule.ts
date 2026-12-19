import { AgentEvent, ApprovalPolicy, BrainProfile, api, escapeHtml } from "../api";
import { LayoutController } from "./layoutModule";
import { renderColoredDiff, renderSafeMarkdown } from "./markdown";

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
}

export interface AgentSessionSummary {
  id: string;
  title: string;
  updatedAt: number;
  messages: Array<{ role: "user" | "assistant" | "system"; text: string; ts: number }>;
}

export interface AgentCallbacks {
  getActiveFilePath: () => string | null;
  getBrains: () => BrainProfile[];
  getActiveBrainId: () => string;
  openBrainPicker: () => void;
  openSettingsKeys: () => void;
  openContextModal: () => void;
  openFile: (path: string) => Promise<void>;
  openGit: () => void;
  refreshFiles: () => Promise<void>;
  syncAfterAgentTurn: () => Promise<void>;
  onTogglePanel: () => void;
  onAppendOutput: (line: string) => void;
  onRefreshDiffPanel: () => void;
  onNotify: (msg: string, kind?: "info" | "ok" | "warn" | "err") => void;
}

const SESSIONS_KEY = "incode.agent.sessions.v1";

export const AGENT_PANE_HTML = `
  <section id="pane-agent" class="ide-agent" aria-label="Incode Agent">
    <div class="agent-header">
      <button id="agent-history-btn" class="icon-btn" title="Conversation History" aria-label="Conversation History">
        <span class="codicon codicon-history"></span>
      </button>
      <button id="agent-search-btn" class="icon-btn" title="Search Conversations" aria-label="Search Conversations">
        <span class="codicon codicon-search"></span>
      </button>
      <span id="agent-session-title" class="agent-session-title">New Conversation</span>
      <button id="agent-more-btn" class="icon-btn" title="More Actions" aria-label="Agent Actions">
        <span class="codicon codicon-ellipsis"></span>
      </button>
      <button id="agent-new-btn" class="icon-btn" title="New Conversation" aria-label="New Conversation">
        <span class="codicon codicon-add"></span>
      </button>
      <button id="agent-close-btn" class="icon-btn desktop-only" title="Toggle Agent Panel" aria-label="Close Agent Panel">
        <span class="codicon codicon-layout-sidebar-right-off"></span>
      </button>
    </div>
    <div id="agent-drawer" class="agent-drawer"></div>
    <div id="chat-feed" class="agent-messages"></div>
    <div class="agent-composer-wrap">
      <div id="agent-plus-popover" class="agent-plus-popover" role="menu">
        <div class="popover-group-label">Context</div>
        <button type="button" class="popover-item" data-plus-act="attach-file">
          <span class="popover-item-left"><span class="codicon codicon-file-code"></span><span>Reference Active File</span></span>
        </button>
        <button type="button" class="popover-item" data-plus-act="ctx-modal">
          <span class="popover-item-left"><span class="codicon codicon-book"></span><span>Inspect .agent-context/</span></span>
        </button>
        <div class="ide-menu-sep"></div>
        <div class="popover-group-label">Actions</div>
        <button type="button" class="popover-item" data-chip="Explain this project's architecture using the indexed AST symbols.">
          <span class="popover-item-left"><span class="codicon codicon-symbol-structure"></span><span>Architecture</span></span>
          <span class="menu-shortcut">/arch</span>
        </button>
        <button type="button" class="popover-item" data-chip="Explain the active file clearly, highlighting key types and flow.">
          <span class="popover-item-left"><span class="codicon codicon-info"></span><span>Explain</span></span>
          <span class="menu-shortcut">/explain</span>
        </button>
        <button type="button" class="popover-item" data-chip="Fix any compiler, type, or logic issues in the active file.">
          <span class="popover-item-left"><span class="codicon codicon-wrench"></span><span>Fix</span></span>
          <span class="menu-shortcut">/fix</span>
        </button>
        <button type="button" class="popover-item" data-chip="Write or update unit tests covering the active file.">
          <span class="popover-item-left"><span class="codicon codicon-beaker"></span><span>Test</span></span>
          <span class="menu-shortcut">/test</span>
        </button>
        <button type="button" class="popover-item" data-chip="Review uncommitted changes and summarize potential risks.">
          <span class="popover-item-left"><span class="codicon codicon-diff"></span><span>Review</span></span>
          <span class="menu-shortcut">/review</span>
        </button>
      </div>
      <div class="agent-composer">
        <textarea id="prompt-input" rows="1" placeholder="Ask anything, @ to mention, / for actions"></textarea>
        <div class="agent-composer-toolbar">
          <div class="composer-left">
            <button type="button" id="agent-plus-btn" class="composer-tool-btn" title="Attach context or actions" aria-label="Add context">
              <span class="codicon codicon-add"></span>
            </button>
            <button type="button" id="brain-pill" class="composer-model-btn" title="Swap AI Brain">
              <span class="codicon codicon-sparkle"></span>
              <span id="brain-pill-label" class="composer-model-label">Gemini 2.5 Flash</span>
              <span class="codicon codicon-chevron-down" style="font-size:12px;"></span>
            </button>
          </div>
          <div class="composer-right">
            <select id="policy-select" class="composer-policy-select" title="Approval Policy">
              <option value="auto_apply_edits">Auto</option>
              <option value="propose_diffs">Review</option>
              <option value="full_autonomous">Full</option>
            </select>
            <button type="button" id="voice-btn" class="composer-tool-btn" title="Voice Input" aria-label="Voice Input">
              <span class="codicon codicon-mic"></span>
            </button>
            <button type="button" id="stop-prompt" class="agent-send-button is-stop" style="display:none;" title="Stop Generation" aria-label="Stop">
              <span class="codicon codicon-debug-stop"></span>
            </button>
            <button type="button" id="send-prompt" class="agent-send-button" title="Send (Enter)" aria-label="Send" disabled>
              <span class="codicon codicon-arrow-up"></span>
            </button>
          </div>
        </div>
      </div>
    </div>
    <div id="split-agent" class="splitter splitter-v" title="Drag to resize Agent panel (double-click to reset)"></div>
  </section>
`;

/**
 * Antigravity-style Agent conversation workspace: dynamic title, conversation history,
 * sanitized Markdown replies, collapsible tool timings, inline diff review cards,
 * and unified 16px-radius composer with IME-safe keyboard handling.
 */
export class AgentController {
  private layout: LayoutController;
  private callbacks: AgentCallbacks;
  private sessions: AgentSessionSummary[] = [];
  private activeSessionId = "";
  private streamingEl: HTMLElement | null = null;
  private streamingText = "";
  private running = false;
  private isComposing = false;
  private activeToolRows: Map<string, { el: HTMLElement; startedAt: number }> = new Map();
  private drawerMode: "closed" | "history" | "search" = "closed";

  constructor(layout: LayoutController, callbacks: AgentCallbacks) {
    this.layout = layout;
    this.callbacks = callbacks;
    this.loadSessions();
  }

  bindControls() {
    this.renderSessionHeader();
    this.renderEmptyState();

    const input = document.getElementById("prompt-input") as HTMLTextAreaElement;
    const sendBtn = document.getElementById("send-prompt") as HTMLButtonElement;
    const syncComposer = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(220, Math.max(30, input.scrollHeight))}px`;
      sendBtn.disabled = this.running || input.value.trim().length === 0;
    };

    input.addEventListener("input", syncComposer);
    input.addEventListener("compositionstart", () => { this.isComposing = true; });
    input.addEventListener("compositionend", () => { this.isComposing = false; syncComposer(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.getElementById("agent-plus-popover")?.classList.remove("open");
        if (this.running) void api.cancelAgent();
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !this.isComposing) {
        e.preventDefault();
        if (input.value.trim() && !this.running) void this.submitPrompt();
      }
    });

    sendBtn.onclick = () => void this.submitPrompt();
    document.getElementById("stop-prompt")!.onclick = () => void api.cancelAgent();
    document.getElementById("brain-pill")!.onclick = () => this.callbacks.openBrainPicker();
    document.getElementById("voice-btn")!.onclick = () => this.startVoicePrompt();
    document.getElementById("agent-close-btn")!.onclick = () => this.callbacks.onTogglePanel();
    document.getElementById("agent-new-btn")!.onclick = () => void this.startNewConversation();
    document.getElementById("agent-history-btn")!.onclick = () => this.toggleDrawer("history");
    document.getElementById("agent-search-btn")!.onclick = () => this.toggleDrawer("search");
    document.getElementById("agent-plus-btn")!.onclick = (e) => {
      e.stopPropagation();
      document.getElementById("agent-plus-popover")?.classList.toggle("open");
    };
    document.getElementById("agent-more-btn")!.onclick = (e) => {
      this.layout.showMenu(e.currentTarget as HTMLElement, [
        { label: "New Conversation", action: () => void this.startNewConversation() },
        { label: "Inspect .agent-context/", action: () => this.callbacks.openContextModal() },
        { label: "Undo Last Edit", action: () => void this.rollbackLastEdit() },
        { separator: true },
        { label: "Clear Conversation", action: () => void this.clearChat() },
      ]);
    };

    document.addEventListener("pointerdown", (e) => {
      const pop = document.getElementById("agent-plus-popover");
      const btn = document.getElementById("agent-plus-btn");
      if (!pop || !pop.classList.contains("open")) return;
      if (!pop.contains(e.target as Node) && !btn?.contains(e.target as Node)) {
        pop.classList.remove("open");
      }
    });

    document.querySelectorAll<HTMLButtonElement>("[data-plus-act]").forEach((btn) => {
      btn.onclick = () => {
        document.getElementById("agent-plus-popover")?.classList.remove("open");
        if (btn.dataset.plusAct === "attach-file") {
          const active = this.callbacks.getActiveFilePath();
          if (active) {
            input.value = `${input.value ? input.value + " " : ""}@${active} `;
            input.focus();
            syncComposer();
          } else {
            this.callbacks.onNotify("Open a file first to reference it.", "info");
          }
        } else if (btn.dataset.plusAct === "ctx-modal") {
          this.callbacks.openContextModal();
        }
      };
    });

    document.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.onclick = () => {
        input.value = chip.dataset.chip ?? "";
        document.getElementById("agent-plus-popover")?.classList.remove("open");
        input.focus();
        syncComposer();
      };
    });

    document.getElementById("policy-select")!.onchange = async (e) => {
      const val = (e.target as HTMLSelectElement).value as ApprovalPolicy;
      await api.setPolicy(val);
    };

    // Delegate click handlers for sanitized Markdown copy & file references
    document.getElementById("chat-feed")!.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const fileRef = target.closest<HTMLElement>("[data-file-ref]");
      if (fileRef?.dataset.fileRef) {
        void this.callbacks.openFile(fileRef.dataset.fileRef);
        return;
      }
      const copyBtn = target.closest<HTMLElement>("[data-copy-code]");
      if (copyBtn) {
        const code = copyBtn.dataset.copyCode ?? "";
        const txt = document.createElement("textarea");
        txt.innerHTML = code;
        void navigator.clipboard?.writeText(txt.value);
        this.callbacks.onNotify("Copied code block", "ok");
      }
    });
  }

  updateBrainLabel(label: string) {
    const el = document.getElementById("brain-pill-label");
    if (el) el.textContent = label;
  }

  updatePolicy(policy: ApprovalPolicy) {
    const sel = document.getElementById("policy-select") as HTMLSelectElement | null;
    if (sel) sel.value = policy;
  }

  async restoreHistory() {
    try {
      const [{ history }, { patches }] = await Promise.all([api.chatHistory(), api.pendingPatches()]);
      const feed = document.getElementById("chat-feed")!;
      if (history.length > 0 || patches.length > 0) {
        feed.innerHTML = "";
        for (const msg of history) {
          if (msg.role === "user") {
            this.appendUserBubble(msg.content);
            this.maybeTitleSession(msg.content);
          } else if (msg.role === "assistant" && msg.content.trim()) {
            this.appendAssistantMarkdown(msg.content);
          }
        }
        for (const p of patches) this.appendDiffCard(p.id, p.report, false);
        this.scrollBottom();
      } else {
        this.renderEmptyState();
      }
    } catch {
      this.renderEmptyState();
    }
  }

  appendSystemNote(text: string, isError = false) {
    this.removeEmptyState();
    const feed = document.getElementById("chat-feed")!;
    const div = document.createElement("div");
    div.className = `agent-system-note${isError ? " error" : ""}`;
    div.textContent = text;
    feed.appendChild(div);
    this.scrollBottom();
  }

  handleEvent(ev: AgentEvent) {
    if (ev.type === "turn_started") {
      this.removeEmptyState();
      this.appendSystemNote(`${ev.provider} · ~${ev.capsule_tokens} ctx tokens`);
      this.streamingText = "";
      this.streamingEl = this.appendAssistantMarkdown("");
    } else if (ev.type === "usage_updated") {
      const total = ev.input_tokens + ev.output_tokens;
      const pct = ev.context_window > 0 ? Math.min(100, Math.round((total / ev.context_window) * 100)) : 0;
      const pill = document.getElementById("status-ctx");
      if (pill) {
        pill.textContent = `${pct}% ctx`;
        pill.title = `${ev.input_tokens} in / ${ev.output_tokens} out of ${ev.context_window}`;
      }
    } else if (ev.type === "text_delta") {
      if (!this.streamingEl) {
        this.streamingText = "";
        this.streamingEl = this.appendAssistantMarkdown("");
      }
      this.streamingText += ev.text;
      this.streamingEl.innerHTML = renderSafeMarkdown(this.streamingText);
      this.scrollBottom();
    } else if (ev.type === "tool_started") {
      this.appendToolStart(ev.call_id, ev.name, ev.arguments);
      this.callbacks.onAppendOutput(`Tool started: ${ev.name}`);
    } else if (ev.type === "tool_finished") {
      this.finishToolRow(ev.call_id, ev.name, ev.output_preview, ev.ok);
    } else if (ev.type === "diff_proposed") {
      this.appendDiffCard(ev.proposal_id, ev.report, ev.applied);
      this.callbacks.onRefreshDiffPanel();
    } else if (ev.type === "brain_swapped") {
      this.appendSystemNote(`Brain swapped: ${ev.from_provider} → ${ev.to_provider}`);
    } else if (ev.type === "turn_finished") {
      if (this.streamingEl && this.streamingText) {
        this.appendMessageFooter(this.streamingText);
        this.recordMessage("assistant", this.streamingText);
      }
      this.streamingEl = null;
      this.streamingText = "";
    } else if (ev.type === "error") {
      this.appendSystemNote(`Error: ${ev.message}`, true);
      this.callbacks.onAppendOutput(`Error: ${ev.message}`);
    }
  }

  private async submitPrompt() {
    const input = document.getElementById("prompt-input") as HTMLTextAreaElement;
    const sendBtn = document.getElementById("send-prompt") as HTMLButtonElement;
    const stopBtn = document.getElementById("stop-prompt") as HTMLButtonElement;
    const text = input.value.trim();
    if (!text) return;

    this.removeEmptyState();
    input.value = "";
    input.style.height = "auto";
    this.appendUserBubble(text);
    this.maybeTitleSession(text);
    this.recordMessage("user", text);

    this.running = true;
    this.streamingEl = null;
    this.streamingText = "";
    sendBtn.style.display = "none";
    stopBtn.style.display = "grid";

    try {
      const res = await api.runPrompt(text, this.callbacks.getActiveFilePath() ?? undefined);
      if (!this.streamingEl && res.reply) {
        this.appendAssistantMarkdown(res.reply);
        this.appendMessageFooter(res.reply);
        this.recordMessage("assistant", res.reply);
      }
      await this.callbacks.syncAfterAgentTurn();
      await this.callbacks.refreshFiles();
    } catch (err) {
      this.appendSystemNote(`Error: ${(err as Error).message}`, true);
    } finally {
      this.running = false;
      stopBtn.style.display = "none";
      sendBtn.style.display = "grid";
      sendBtn.disabled = input.value.trim().length === 0;
    }
  }

  private appendUserBubble(text: string) {
    const feed = document.getElementById("chat-feed")!;
    const div = document.createElement("div");
    div.className = "agent-message-user";
    div.textContent = text;
    feed.appendChild(div);
    this.scrollBottom();
  }

  private appendAssistantMarkdown(markdownText: string): HTMLElement {
    const feed = document.getElementById("chat-feed")!;
    const div = document.createElement("div");
    div.className = "agent-message-assistant";
    div.innerHTML = markdownText ? renderSafeMarkdown(markdownText) : "";
    feed.appendChild(div);
    this.scrollBottom();
    return div;
  }

  private appendMessageFooter(copyText: string) {
    const feed = document.getElementById("chat-feed")!;
    const row = document.createElement("div");
    row.className = "agent-msg-actions";
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    row.innerHTML = `<div class="agent-msg-actions-left"><button type="button" class="icon-btn" title="Copy reply"><span class="codicon codicon-copy"></span></button></div><span>${escapeHtml(time)}</span>`;
    row.querySelector("button")!.onclick = () => {
      void navigator.clipboard?.writeText(copyText);
      this.callbacks.onNotify("Reply copied", "ok");
    };
    feed.appendChild(row);
    this.scrollBottom();
  }

  private appendToolStart(callId: string, name: string, args: unknown) {
    const feed = document.getElementById("chat-feed")!;
    const row = document.createElement("div");
    row.className = "agent-tool-row";
    const argsStr = typeof args === "string" ? args : JSON.stringify(args ?? {}, null, 2);
    row.innerHTML = `
      <button type="button" class="agent-tool-toggle">
        <span class="codicon codicon-loading codicon-modifier-spin"></span>
        <span class="agent-tool-name">Running ${escapeHtml(name)}</span>
        <span class="agent-tool-time">...</span>
      </button>
      <div class="agent-tool-detail">${escapeHtml(argsStr.slice(0, 1200))}</div>
    `;
    row.querySelector<HTMLButtonElement>(".agent-tool-toggle")!.onclick = () => row.classList.toggle("open");
    feed.appendChild(row);
    this.activeToolRows.set(callId, { el: row, startedAt: performance.now() });
    this.scrollBottom();
  }

  private finishToolRow(callId: string, name: string, preview: string, ok: boolean) {
    const tracked = this.activeToolRows.get(callId);
    if (!tracked) return;
    const elapsedMs = Math.max(1, Math.round(performance.now() - tracked.startedAt));
    const icon = tracked.el.querySelector(".codicon");
    if (icon) icon.className = `codicon ${ok ? "codicon-check" : "codicon-error"}`;
    const label = tracked.el.querySelector(".agent-tool-name");
    if (label) label.textContent = `${ok ? "Ran" : "Failed"} ${name}`;
    const timeEl = tracked.el.querySelector(".agent-tool-time");
    if (timeEl) timeEl.textContent = elapsedMs >= 1000 ? `${(elapsedMs / 1000).toFixed(1)}s` : `${elapsedMs}ms`;
    const detail = tracked.el.querySelector(".agent-tool-detail");
    if (detail && preview) {
      detail.textContent = `${detail.textContent}\n\n${preview.slice(0, 1200)}`;
    }
    this.activeToolRows.delete(callId);
  }

  private appendDiffCard(
    proposalId: string,
    report: { path: string; unified_diff: string; additions: number; deletions: number },
    applied: boolean
  ) {
    this.removeEmptyState();
    const feed = document.getElementById("chat-feed")!;
    const card = document.createElement("div");
    card.className = "agent-diff-card";
    card.innerHTML = `
      <div class="agent-diff-head">
        <span class="agent-diff-title">
          <span class="codicon codicon-chevron-down"></span>
          <span class="agent-diff-path">${escapeHtml(report.path)}</span>
          <span class="diff-stat-add">+${report.additions}</span>
          <span class="diff-stat-del">-${report.deletions}</span>
        </span>
        <span class="badge ${applied ? "ok" : "dirty"}">${applied ? "Applied" : "Pending"}</span>
      </div>
      <div class="agent-diff-body">
        <pre class="diff-box">${renderColoredDiff(report.unified_diff)}</pre>
        <div class="agent-diff-foot">
          <button type="button" class="btn small inspect-btn">Open in Editor</button>
          ${applied ? "" : `<button type="button" class="btn small danger reject-btn">Reject</button><button type="button" class="btn small primary apply-btn">Apply</button>`}
        </div>
      </div>
    `;
    card.querySelector(".agent-diff-head")!.addEventListener("click", () => {
      card.classList.toggle("collapsed");
      const chev = card.querySelector(".agent-diff-head .codicon");
      if (chev) chev.className = `codicon codicon-chevron-${card.classList.contains("collapsed") ? "right" : "down"}`;
    });
    card.querySelector<HTMLButtonElement>(".inspect-btn")!.onclick = () => void this.callbacks.openFile(report.path);
    const applyBtn = card.querySelector<HTMLButtonElement>(".apply-btn");
    const rejectBtn = card.querySelector<HTMLButtonElement>(".reject-btn");
    const badge = card.querySelector<HTMLElement>(".badge");
    applyBtn?.addEventListener("click", async () => {
      await api.applyPatch(proposalId);
      applyBtn.remove();
      rejectBtn?.remove();
      if (badge) { badge.className = "badge ok"; badge.textContent = "Applied"; }
      await this.callbacks.refreshFiles();
      this.callbacks.onNotify(`Applied ${report.path}`, "ok");
    });
    rejectBtn?.addEventListener("click", async () => {
      await api.rejectPatch(proposalId);
      applyBtn?.remove();
      rejectBtn?.remove();
      if (badge) { badge.className = "badge err"; badge.textContent = "Rejected"; }
      this.callbacks.onNotify(`Rejected ${report.path}`, "info");
    });
    feed.appendChild(card);
    this.scrollBottom();
  }

  private renderEmptyState() {
    const feed = document.getElementById("chat-feed")!;
    if (feed.querySelector(".agent-message-user, .agent-message-assistant, .agent-diff-card")) return;
    feed.innerHTML = `
      <div class="agent-empty">
        <p class="agent-empty-title">Start a coding session</p>
        <p class="agent-empty-sub">Ask a question, reference files with <code>@</code>, or run actions with <code>/</code>. Repository context stays intact when switching models.</p>
        <div class="agent-empty-actions">
          <button type="button" id="agent-empty-keys" class="btn small primary">Configure Provider</button>
          <button type="button" id="agent-empty-repo" class="btn small">Open Repository</button>
        </div>
      </div>
    `;
    document.getElementById("agent-empty-keys")?.addEventListener("click", () => this.callbacks.openSettingsKeys());
    document.getElementById("agent-empty-repo")?.addEventListener("click", () => this.callbacks.openGit());
  }

  private removeEmptyState() {
    document.querySelector(".agent-empty")?.remove();
  }

  private scrollBottom() {
    const feed = document.getElementById("chat-feed");
    if (feed) feed.scrollTop = feed.scrollHeight;
  }

  private async startNewConversation() {
    await api.clearChatHistory().catch(() => null);
    const id = `s-${Date.now()}`;
    this.activeSessionId = id;
    this.sessions.unshift({ id, title: "New Conversation", updatedAt: Date.now(), messages: [] });
    this.sessions = this.sessions.slice(0, 20);
    this.saveSessions();
    this.renderSessionHeader();
    const feed = document.getElementById("chat-feed")!;
    feed.innerHTML = "";
    this.renderEmptyState();
    this.closeDrawer();
  }

  private async clearChat() {
    if (!confirm("Clear current conversation? (.agent-context/architecture.md is preserved)")) return;
    await api.clearChatHistory();
    const s = this.sessions.find((x) => x.id === this.activeSessionId);
    if (s) s.messages = [];
    this.saveSessions();
    document.getElementById("chat-feed")!.innerHTML = "";
    this.renderEmptyState();
  }

  private async rollbackLastEdit() {
    const res = await api.rollback();
    this.appendSystemNote(res.reverted_path ? `Rolled back ${res.reverted_path}` : "Nothing to undo.");
    if (res.reverted_path && res.reverted_path === this.callbacks.getActiveFilePath()) {
      await this.callbacks.openFile(res.reverted_path);
    }
    await this.callbacks.refreshFiles();
  }

  private toggleDrawer(mode: "history" | "search") {
    const drawer = document.getElementById("agent-drawer")!;
    if (this.drawerMode === mode) {
      this.closeDrawer();
      return;
    }
    this.drawerMode = mode;
    drawer.classList.add("open");
    if (mode === "search") {
      drawer.innerHTML = `<input id="agent-search-input" placeholder="Search conversation history..." />`;
      const input = drawer.querySelector<HTMLInputElement>("#agent-search-input")!;
      input.focus();
      input.oninput = () => this.renderDrawerItems(drawer, input.value.trim().toLowerCase());
      this.renderDrawerItems(drawer, "");
    } else {
      drawer.innerHTML = "";
      this.renderDrawerItems(drawer, "");
    }
  }

  private renderDrawerItems(drawer: HTMLElement, query: string) {
    drawer.querySelectorAll(".agent-history-item, .accordion-empty").forEach((el) => el.remove());
    const matches = this.sessions.filter((s) => !query || s.title.toLowerCase().includes(query));
    if (!matches.length) {
      drawer.insertAdjacentHTML("beforeend", `<div class="accordion-empty">No conversations found.</div>`);
      return;
    }
    for (const s of matches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `agent-history-item${s.id === this.activeSessionId ? " active" : ""}`;
      btn.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.title)}</span><span class="agent-history-time">${new Date(s.updatedAt).toLocaleDateString()}</span>`;
      btn.onclick = () => {
        this.activeSessionId = s.id;
        this.renderSessionHeader();
        const feed = document.getElementById("chat-feed")!;
        feed.innerHTML = "";
        if (s.messages.length) {
          for (const m of s.messages) {
            if (m.role === "user") this.appendUserBubble(m.text);
            else if (m.role === "assistant") {
              this.appendAssistantMarkdown(m.text);
              this.appendMessageFooter(m.text);
            }
          }
        } else {
          this.renderEmptyState();
        }
        this.closeDrawer();
      };
      drawer.appendChild(btn);
    }
  }

  private closeDrawer() {
    this.drawerMode = "closed";
    document.getElementById("agent-drawer")?.classList.remove("open");
  }

  private loadSessions() {
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      if (raw) {
        this.sessions = JSON.parse(raw) as AgentSessionSummary[];
      }
    } catch {
      this.sessions = [];
    }
    if (!this.sessions.length) {
      this.sessions = [{ id: `s-${Date.now()}`, title: "New Conversation", updatedAt: Date.now(), messages: [] }];
    }
    this.activeSessionId = this.sessions[0].id;
  }

  private saveSessions() {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(this.sessions.slice(0, 20)));
    } catch {
      // ignore storage quota errors
    }
  }

  private maybeTitleSession(firstPrompt: string) {
    const s = this.sessions.find((x) => x.id === this.activeSessionId);
    if (!s) return;
    if (s.title === "New Conversation") {
      s.title = firstPrompt.replace(/\s+/g, " ").trim().slice(0, 44) || "New Conversation";
      s.updatedAt = Date.now();
      this.saveSessions();
      this.renderSessionHeader();
    }
  }

  private recordMessage(role: "user" | "assistant" | "system", text: string) {
    const s = this.sessions.find((x) => x.id === this.activeSessionId);
    if (!s) return;
    s.messages.push({ role, text, ts: Date.now() });
    s.updatedAt = Date.now();
    this.saveSessions();
  }

  private renderSessionHeader() {
    const s = this.sessions.find((x) => x.id === this.activeSessionId);
    const el = document.getElementById("agent-session-title");
    if (el) {
      el.textContent = s?.title ?? "New Conversation";
      el.title = s?.title ?? "New Conversation";
    }
  }

  private startVoicePrompt() {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return this.callbacks.onNotify("Voice input is unavailable in this browser.", "warn");
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const t = ev.results?.[0]?.[0]?.transcript ?? "";
      if (t) {
        const box = document.getElementById("prompt-input") as HTMLTextAreaElement;
        box.value = box.value ? `${box.value} ${t}` : t;
        box.dispatchEvent(new Event("input"));
      }
    };
    rec.start();
  }
}
