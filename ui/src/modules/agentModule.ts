import { AgentEvent, ApprovalPolicy, BrainProfile, api, escapeHtml } from "../api";
import { LayoutController } from "./layoutModule";
import { renderColoredDiff, renderSafeMarkdown } from "./markdown";
import { getProviderIconSvg } from "./providerIcons";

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

interface BackgroundTaskLog {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  elapsedMs?: number;
}

export interface AgentCallbacks {
  getActiveFilePath: () => string | null;
  getWorkspaceName: () => string | null;
  getOpenTabs: () => string[];
  getBrains: () => BrainProfile[];
  getActiveBrainId: () => string;
  selectBrain: (id: string) => Promise<void>;
  openBrainPicker: () => void;
  openSettingsKeys: () => void;
  openSettingsModels: () => void;
  openExtensions: () => void;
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
      <button type="button" id="agent-left-slider-btn" class="icon-btn" title="Conversations Drawer" aria-label="Conversations Drawer">
        <span class="codicon codicon-layout-sidebar-left"></span>
      </button>
      <button type="button" id="agent-search-btn" class="icon-btn" title="Search Conversations" aria-label="Search Conversations">
        <span class="codicon codicon-search"></span>
      </button>
      <span id="agent-session-title" class="agent-session-title">New Conversation</span>
      <button type="button" id="agent-more-btn" class="icon-btn" title="More Actions" aria-label="Agent Actions">
        <span class="codicon codicon-ellipsis"></span>
      </button>
      <button type="button" id="agent-new-btn" class="icon-btn" title="New Conversation" aria-label="New Conversation">
        <span class="codicon codicon-add"></span>
      </button>
      <button type="button" id="agent-right-slider-btn" class="icon-btn" title="Side Context &amp; Tasks Drawer" aria-label="Side Overview Drawer">
        <span class="codicon codicon-layout-sidebar-right"></span>
      </button>
      <button type="button" id="agent-mobile-expand-btn" class="icon-btn mobile-only" title="Toggle Fullscreen Agent" aria-label="Expand Agent">
        <span class="codicon codicon-screen-full"></span>
      </button>
    </div>

    <div class="agent-body-wrap">
      <!-- Left Slide-Over Conversations Drawer (matching screenshot 4 left slider) -->
      <aside id="agent-left-drawer" class="agent-slider agent-slider-left" aria-label="Conversations">
        <div class="agent-slider-head">
          <button type="button" id="slider-left-close" class="icon-btn" title="Close"><span class="codicon codicon-close"></span></button>
          <span class="agent-slider-label">Conversations</span>
        </div>
        <div class="agent-slider-actions">
          <button type="button" id="slider-new-conv" class="agent-slider-action-btn"><span class="codicon codicon-add"></span><span>New Conversation</span></button>
          <button type="button" id="slider-open-ext" class="agent-slider-action-btn"><span class="codicon codicon-extensions"></span><span>Extensions</span></button>
        </div>
        <div class="agent-slider-search-wrap">
          <input id="agent-search-input" placeholder="Search conversations..." autocomplete="off" />
        </div>
        <div id="agent-history-list" class="agent-slider-list"></div>
        <div class="agent-slider-foot">
          <button type="button" id="slider-open-settings" class="agent-slider-action-btn"><span class="codicon codicon-settings-gear"></span><span>Settings</span></button>
        </div>
      </aside>

      <!-- Right Slide-Over Overview & Tasks Drawer (matching screenshot 4 right slider) -->
      <aside id="agent-right-drawer" class="agent-slider agent-slider-right" aria-label="Overview &amp; Tasks">
        <div class="agent-slider-head">
          <span class="agent-slider-label">Overview</span>
          <button type="button" id="slider-right-close" class="icon-btn" title="Close"><span class="codicon codicon-close"></span></button>
        </div>
        <div class="agent-slider-search-wrap">
          <input id="agent-quick-search" placeholder="Search tabs, files and more..." autocomplete="off" />
        </div>
        <div class="agent-overview-scroll">
          <div class="agent-overview-section">
            <div class="popover-group-label">Open Tabs</div>
            <div id="agent-overview-tabs"></div>
          </div>
          <div class="agent-overview-section">
            <div class="popover-group-label">Side Question</div>
            <div class="row" style="gap:4px;padding:0 4px;">
              <input id="agent-side-q-input" placeholder="Quick question..." />
              <button type="button" id="agent-side-q-btn" class="btn small primary">Ask</button>
            </div>
          </div>
          <div class="agent-overview-section">
            <div class="popover-group-label">Tool Tasks (<span id="agent-tasks-count">0</span>)</div>
            <div id="agent-overview-tasks"><div class="accordion-empty" style="padding-left:6px;">No tool runs in this session.</div></div>
          </div>
        </div>
      </aside>

      <div id="chat-feed" class="agent-messages"></div>
    </div>

    <div class="agent-composer-wrap">
      <!-- Exact Add Context '+' Popover (matching screenshot 3) -->
      <div id="agent-plus-popover" class="agent-popover agent-plus-popover" role="menu">
        <div class="agent-popover-title">Add Context</div>
        <button type="button" class="popover-item" data-plus-act="attach-file">
          <span class="popover-item-left"><span class="codicon codicon-paperclip"></span><span>Files</span></span>
          <span class="menu-shortcut">Active</span>
        </button>
        <button type="button" class="popover-item" data-plus-act="local-upload">
          <span class="popover-item-left"><span class="codicon codicon-cloud-upload"></span><span>Upload File</span></span>
        </button>
        <button type="button" class="popover-item" data-plus-act="attach-folder">
          <span class="popover-item-left"><span class="codicon codicon-folder"></span><span>Folder</span></span>
        </button>
        <button type="button" class="popover-item" data-plus-act="mention">
          <span class="popover-item-left"><span class="codicon codicon-mention"></span><span>Mentions</span></span>
          <span class="menu-shortcut">@</span>
        </button>
        <div class="ide-menu-sep"></div>
        <div class="agent-popover-title">Actions</div>
        <button type="button" class="popover-item" data-chip="Explain this project's architecture using the indexed AST symbols.">
          <span class="popover-item-left"><span class="codicon codicon-symbol-structure"></span><span>Architecture</span></span>
          <span class="menu-shortcut">/arch</span>
        </button>
        <button type="button" class="popover-item" data-chip="Explain the active file clearly, highlighting key types and flow.">
          <span class="popover-item-left"><span class="codicon codicon-edit"></span><span>Explain</span></span>
          <span class="menu-shortcut">/explain</span>
        </button>
        <button type="button" class="popover-item" data-chip="Fix any compiler, type, or logic issues in the active file.">
          <span class="popover-item-left"><span class="codicon codicon-wrench"></span><span>Fix Issues</span></span>
          <span class="menu-shortcut">/fix</span>
        </button>
        <button type="button" class="popover-item" data-chip="Write or update unit tests covering the active file.">
          <span class="popover-item-left"><span class="codicon codicon-beaker"></span><span>Write Tests</span></span>
          <span class="menu-shortcut">/test</span>
        </button>
        <button type="button" class="popover-item" data-chip="Review uncommitted changes and summarize potential risks.">
          <span class="popover-item-left"><span class="codicon codicon-diff"></span><span>Review Diff</span></span>
          <span class="menu-shortcut">/review</span>
        </button>
        <div class="ide-menu-sep"></div>
        <button type="button" class="popover-item" data-plus-act="ctx-modal">
          <span class="popover-item-left"><span class="codicon codicon-database"></span><span>Knowledge Base</span></span>
          <span class="menu-shortcut" style="color:var(--ide-text-link);">Inspect</span>
        </button>
      </div>

      <!-- Exact Model Picker Popover with Colored Provider Icons (matching screenshot 2) -->
      <div id="agent-model-popover" class="agent-popover agent-model-popover" role="menu">
        <div class="agent-model-head">
          <span>Model</span>
          <button type="button" id="model-pop-refresh" class="icon-btn" style="width:20px;height:20px;" title="Refresh models">
            <span class="codicon codicon-refresh" style="font-size:13px;"></span>
          </button>
        </div>
        <div id="agent-model-list" class="agent-model-list"></div>
        <div class="ide-menu-sep"></div>
        <button type="button" id="model-pop-usage" class="popover-item">
          <span class="popover-item-left"><span class="codicon codicon-dashboard"></span><span>View Models &amp; Usage</span></span>
          <span class="codicon codicon-chevron-right" style="font-size:12px;color:var(--ide-text-muted);"></span>
        </button>
        <div class="agent-model-foot">
          <div class="agent-model-foot-info">
            <strong>BYOK &amp; Local Models</strong>
            <span>Configure Gemini Free or OpenRouter</span>
          </div>
          <button type="button" id="model-pop-keys" class="btn small primary">Keys</button>
        </div>
      </div>

      <input id="agent-local-file-input" type="file" style="display:none;" accept=".ts,.tsx,.js,.jsx,.rs,.py,.c,.cpp,.h,.md,.json,.css,.html,.txt,.toml,.yml,.yaml" />

      <div class="agent-composer">
        <textarea id="prompt-input" rows="1" placeholder="Ask anything, @ to mention, / for actions"></textarea>
        <div class="agent-composer-toolbar">
          <div class="composer-left">
            <button type="button" id="agent-plus-btn" class="composer-tool-btn" title="Add Context / Actions" aria-label="Add context">
              <span class="codicon codicon-add"></span>
            </button>
            <button type="button" id="brain-pill" class="composer-model-btn" title="Select AI Model">
              <span id="brain-pill-icon" class="provider-icon-slot"></span>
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
 * Antigravity-style Agent conversation workspace:
 * - Left slider drawer (Conversations + Extensions + Settings)
 * - Right slider drawer (Overview: open tabs, Side Question, real Tool Tasks)
 * - Colored provider model selector popup & '+' Add Context popup
 * - XSS-safe Markdown, clickable file links, inline diffs, IME-safe composer
 */
export class AgentController {
  private layout: LayoutController;
  private callbacks: AgentCallbacks;
  private sessions: AgentSessionSummary[] = [];
  private activeSessionId = "";
  private taskLogs: BackgroundTaskLog[] = [];
  private streamingEl: HTMLElement | null = null;
  private streamingText = "";
  private running = false;
  private isComposing = false;
  private activeToolRows: Map<string, { el: HTMLElement; startedAt: number }> = new Map();

  constructor(layout: LayoutController, callbacks: AgentCallbacks) {
    this.layout = layout;
    this.callbacks = callbacks;
    this.loadSessions();
  }

  bindControls() {
    this.renderSessionHeader();
    this.renderEmptyState();
    this.updateBrainPill(this.callbacks.getActiveBrainId(), "Gemini 2.5 Flash");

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
        this.closePopovers();
        this.closeSliders();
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
    document.getElementById("voice-btn")!.onclick = () => this.startVoicePrompt();
    document.getElementById("agent-new-btn")!.onclick = () => void this.startNewConversation();
    document.getElementById("agent-mobile-expand-btn")?.addEventListener("click", () => {
      document.getElementById("pane-agent")?.classList.toggle("mobile-expanded");
    });

    // Left & right slide-over drawers inside Agent panel
    document.getElementById("agent-left-slider-btn")!.onclick = () => this.toggleLeftSlider();
    document.getElementById("agent-search-btn")!.onclick = () => {
      this.toggleLeftSlider(true);
      document.getElementById("agent-search-input")?.focus();
    };
    document.getElementById("agent-right-slider-btn")!.onclick = () => this.toggleRightSlider();
    document.getElementById("slider-left-close")!.onclick = () => this.closeSliders();
    document.getElementById("slider-right-close")!.onclick = () => this.closeSliders();
    document.getElementById("slider-new-conv")!.onclick = () => void this.startNewConversation();
    document.getElementById("slider-open-ext")!.onclick = () => {
      this.closeSliders();
      this.callbacks.openExtensions();
    };
    document.getElementById("slider-open-settings")!.onclick = () => {
      this.closeSliders();
      this.callbacks.openSettingsModels();
    };
    document.getElementById("agent-search-input")!.addEventListener("input", (e) => {
      this.renderHistoryList((e.target as HTMLInputElement).value.trim().toLowerCase());
    });
    document.getElementById("agent-quick-search")!.addEventListener("input", (e) => {
      this.renderOverviewDrawer((e.target as HTMLInputElement).value.trim().toLowerCase());
    });
    document.getElementById("agent-side-q-btn")!.onclick = () => {
      const sq = document.getElementById("agent-side-q-input") as HTMLInputElement;
      const q = sq.value.trim();
      if (!q) return;
      sq.value = "";
      this.closeSliders();
      input.value = q;
      syncComposer();
      void this.submitPrompt();
    };

    document.getElementById("agent-more-btn")!.onclick = (e) => {
      this.layout.showMenu(e.currentTarget as HTMLElement, [
        { label: "New Conversation", action: () => void this.startNewConversation() },
        { label: "Inspect .agent-context/", action: () => this.callbacks.openContextModal() },
        { label: "Undo Last Edit", action: () => void this.rollbackLastEdit() },
        { separator: true },
        { label: "Clear Conversation", action: () => void this.clearChat() },
        { label: "Hide Agent Panel", action: () => this.callbacks.onTogglePanel() },
      ]);
    };

    // '+' Add Context Popover
    document.getElementById("agent-plus-btn")!.onclick = (e) => {
      e.stopPropagation();
      const pop = document.getElementById("agent-plus-popover")!;
      document.getElementById("agent-model-popover")?.classList.remove("open");
      pop.classList.toggle("open");
    };

    // Model Selector Popover
    document.getElementById("brain-pill")!.onclick = (e) => {
      e.stopPropagation();
      const pop = document.getElementById("agent-model-popover")!;
      document.getElementById("agent-plus-popover")?.classList.remove("open");
      if (!pop.classList.contains("open")) {
        this.renderModelPopover();
        pop.classList.add("open");
      } else {
        pop.classList.remove("open");
      }
    };
    document.getElementById("model-pop-refresh")!.onclick = () => this.renderModelPopover();
    document.getElementById("model-pop-usage")!.onclick = () => {
      this.closePopovers();
      this.callbacks.openSettingsModels();
    };
    document.getElementById("model-pop-keys")!.onclick = () => {
      this.closePopovers();
      this.callbacks.openSettingsKeys();
    };

    document.addEventListener("pointerdown", (e) => {
      const target = e.target as Node;
      const plusPop = document.getElementById("agent-plus-popover");
      const plusBtn = document.getElementById("agent-plus-btn");
      const modelPop = document.getElementById("agent-model-popover");
      const modelBtn = document.getElementById("brain-pill");
      if (plusPop?.classList.contains("open") && !plusPop.contains(target) && !plusBtn?.contains(target)) {
        plusPop.classList.remove("open");
      }
      if (modelPop?.classList.contains("open") && !modelPop.contains(target) && !modelBtn?.contains(target)) {
        modelPop.classList.remove("open");
      }
    });

    const fileInput = document.getElementById("agent-local-file-input") as HTMLInputElement;
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const content = await file.text();
      const snippet = content.slice(0, 6000);
      input.value = `${input.value ? input.value + "\n\n" : ""}Attached \`${file.name}\`:\n\`\`\`\n${snippet}\n\`\`\`\n`;
      fileInput.value = "";
      input.focus();
      syncComposer();
      this.callbacks.onNotify(`Attached ${file.name}`, "ok");
    };

    document.querySelectorAll<HTMLButtonElement>("[data-plus-act]").forEach((btn) => {
      btn.onclick = () => {
        const act = btn.dataset.plusAct;
        this.closePopovers();
        if (act === "attach-file") {
          const active = this.callbacks.getActiveFilePath();
          if (active) {
            input.value = `${input.value ? input.value + " " : ""}@${active} `;
            input.focus();
            syncComposer();
          } else {
            this.callbacks.onNotify("Open a file first to attach it.", "info");
          }
        } else if (act === "local-upload") {
          fileInput.click();
        } else if (act === "attach-folder") {
          const ws = this.callbacks.getWorkspaceName();
          input.value = `${input.value ? input.value + " " : ""}@${ws ? ws + "/" : "./"} `;
          input.focus();
          syncComposer();
        } else if (act === "mention") {
          input.value = `${input.value ? input.value + " " : ""}@`;
          input.focus();
          syncComposer();
        } else if (act === "ctx-modal") {
          this.callbacks.openContextModal();
        }
      };
    });

    document.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.onclick = () => {
        input.value = chip.dataset.chip ?? "";
        this.closePopovers();
        input.focus();
        syncComposer();
      };
    });

    document.getElementById("policy-select")!.onchange = async (e) => {
      const val = (e.target as HTMLSelectElement).value as ApprovalPolicy;
      await api.setPolicy(val);
    };

    document.getElementById("chat-feed")!.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const fileRef = target.closest<HTMLElement>("[data-file-ref]");
      if (fileRef?.dataset.fileRef) {
        void this.callbacks.openFile(fileRef.dataset.fileRef);
        return;
      }
      const copyBtn = target.closest<HTMLElement>("[data-copy-code]");
      if (copyBtn) {
        const txt = document.createElement("textarea");
        txt.innerHTML = copyBtn.dataset.copyCode ?? "";
        void navigator.clipboard?.writeText(txt.value);
        this.callbacks.onNotify("Copied code block", "ok");
      }
    });
  }

  updateBrainLabel(label: string) {
    this.updateBrainPill(this.callbacks.getActiveBrainId(), label);
  }

  private updateBrainPill(brainId: string, label: string) {
    const iconSlot = document.getElementById("brain-pill-icon");
    const labelEl = document.getElementById("brain-pill-label");
    const brain = this.callbacks.getBrains().find((b) => b.id === brainId);
    if (iconSlot) iconSlot.innerHTML = getProviderIconSvg(brain ?? brainId, 14);
    if (labelEl) labelEl.textContent = label;
  }

  private renderModelPopover() {
    const list = document.getElementById("agent-model-list");
    if (!list) return;
    const brains = this.callbacks.getBrains();
    const activeId = this.callbacks.getActiveBrainId();
    const free = brains.filter((b) => b.is_free_or_offline);
    const paid = brains.filter((b) => !b.is_free_or_offline);

    const rowHtml = (b: BrainProfile) => `
      <button type="button" class="model-pop-item${b.id === activeId ? " active" : ""}" data-pop-brain="${escapeHtml(b.id)}">
        <span class="model-pop-left">
          <span class="provider-icon-slot">${getProviderIconSvg(b, 15)}</span>
          <span class="model-pop-name">${escapeHtml(b.display_name.split(" (")[0])}</span>
          <span class="model-pop-ctx">${(b.context_window / 1000).toFixed(0)}k</span>
        </span>
        ${b.id === activeId ? `<span class="codicon codicon-check" style="color:var(--ide-text-strong);"></span>` : `<span class="model-pop-tag">${b.is_free_or_offline ? "Free" : "API"}</span>`}
      </button>
    `;

    list.innerHTML =
      (free.length ? free.map(rowHtml).join("") : "") +
      (paid.length
        ? `<div class="model-pop-divider">Custom &amp; OpenRouter APIs</div>${paid.map(rowHtml).join("")}`
        : "");

    list.querySelectorAll<HTMLButtonElement>("[data-pop-brain]").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.popBrain!;
        await this.callbacks.selectBrain(id);
        this.closePopovers();
      };
    });
  }

  private toggleLeftSlider(forceOpen?: boolean) {
    const left = document.getElementById("agent-left-drawer")!;
    const right = document.getElementById("agent-right-drawer")!;
    const open = forceOpen === true ? true : !left.classList.contains("open");
    right.classList.remove("open");
    left.classList.toggle("open", open);
    document.getElementById("agent-left-slider-btn")?.classList.toggle("active", open);
    document.getElementById("agent-right-slider-btn")?.classList.remove("active");
    if (open) this.renderHistoryList("");
  }

  private toggleRightSlider(forceOpen?: boolean) {
    const left = document.getElementById("agent-left-drawer")!;
    const right = document.getElementById("agent-right-drawer")!;
    const open = forceOpen === true ? true : !right.classList.contains("open");
    left.classList.remove("open");
    right.classList.toggle("open", open);
    document.getElementById("agent-right-slider-btn")?.classList.toggle("active", open);
    document.getElementById("agent-left-slider-btn")?.classList.remove("active");
    if (open) this.renderOverviewDrawer("");
  }

  private closeSliders() {
    document.getElementById("agent-left-drawer")?.classList.remove("open");
    document.getElementById("agent-right-drawer")?.classList.remove("open");
    document.getElementById("agent-left-slider-btn")?.classList.remove("active");
    document.getElementById("agent-right-slider-btn")?.classList.remove("active");
  }

  private closePopovers() {
    document.getElementById("agent-plus-popover")?.classList.remove("open");
    document.getElementById("agent-model-popover")?.classList.remove("open");
  }

  private renderHistoryList(query: string) {
    const list = document.getElementById("agent-history-list");
    if (!list) return;
    const matches = this.sessions.filter((s) => !query || s.title.toLowerCase().includes(query));
    if (!matches.length) {
      list.innerHTML = `<div class="accordion-empty" style="padding-left:8px;">No conversations found.</div>`;
      return;
    }
    list.innerHTML = "";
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
        this.closeSliders();
      };
      list.appendChild(btn);
    }
  }

  private renderOverviewDrawer(query: string) {
    const tabsEl = document.getElementById("agent-overview-tabs");
    const tasksEl = document.getElementById("agent-overview-tasks");
    const countEl = document.getElementById("agent-tasks-count");
    if (tabsEl) {
      const openTabs = this.callbacks.getOpenTabs().filter((t) => !query || t.toLowerCase().includes(query));
      tabsEl.innerHTML = openTabs.length
        ? openTabs
            .map(
              (p) =>
                `<button type="button" class="agent-history-item" data-ov-open="${escapeHtml(p)}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p)}</span></button>`
            )
            .join("")
        : `<div class="accordion-empty" style="padding-left:6px;">No matching open tabs.</div>`;
      tabsEl.querySelectorAll<HTMLButtonElement>("[data-ov-open]").forEach((btn) => {
        btn.onclick = () => {
          void this.callbacks.openFile(btn.dataset.ovOpen!);
          this.closeSliders();
        };
      });
    }
    if (countEl) countEl.textContent = String(this.taskLogs.length);
    if (tasksEl) {
      const filtered = this.taskLogs.filter((t) => !query || t.name.toLowerCase().includes(query));
      tasksEl.innerHTML = filtered.length
        ? filtered
            .map(
              (t) =>
                `<div class="agent-history-item" style="cursor:default;"><span style="display:flex;align-items:center;gap:6px;overflow:hidden;"><span class="codicon ${t.status === "done" ? "codicon-check" : t.status === "error" ? "codicon-error" : "codicon-loading codicon-modifier-spin"}" style="color:${t.status === "done" ? "var(--ide-success)" : t.status === "error" ? "var(--ide-error)" : "var(--ide-text-link)"};"></span><span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}</span></span><span class="agent-history-time">${t.elapsedMs ? `${t.elapsedMs}ms` : "..."}</span></div>`
            )
            .join("")
        : `<div class="accordion-empty" style="padding-left:6px;">No tool runs in this session.</div>`;
    }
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
      this.taskLogs.unshift({ id: ev.call_id, name: ev.name, status: "running" });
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
    const elapsedMs = tracked ? Math.max(1, Math.round(performance.now() - tracked.startedAt)) : undefined;
    const task = this.taskLogs.find((t) => t.id === callId);
    if (task) { task.status = ok ? "done" : "error"; task.elapsedMs = elapsedMs; }
    if (!tracked) return;
    const icon = tracked.el.querySelector(".codicon");
    if (icon) icon.className = `codicon ${ok ? "codicon-check" : "codicon-error"}`;
    const label = tracked.el.querySelector(".agent-tool-name");
    if (label) label.textContent = `${ok ? "Ran" : "Failed"} ${name}`;
    const timeEl = tracked.el.querySelector(".agent-tool-time");
    if (timeEl && elapsedMs !== undefined) {
      timeEl.textContent = elapsedMs >= 1000 ? `${(elapsedMs / 1000).toFixed(1)}s` : `${elapsedMs}ms`;
    }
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
    document.getElementById("chat-feed")!.innerHTML = "";
    this.renderEmptyState();
    this.closeSliders();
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

  private loadSessions() {
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      if (raw) this.sessions = JSON.parse(raw) as AgentSessionSummary[];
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
