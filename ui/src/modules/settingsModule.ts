import {
  BackendMode,
  BrainProfile,
  RecentWorkspace,
  WorkspaceInfo,
  api,
  escapeHtml,
  showcaseBasePrefix,
} from "../api";

export type SettingsCategoryId =
  | "general"
  | "appearance"
  | "notifications"
  | "shortcuts"
  | "models"
  | "providers"
  | "apikeys"
  | "context"
  | "permissions"
  | "agent"
  | "git"
  | "repomode"
  | "editor"
  | "terminal"
  | "runtime"
  | "ssh"
  | "offline"
  | "recent"
  | "project"
  | "feedback"
  | "account";

export interface IdePreferences {
  editorFontSize: number;
  tabSize: number;
  wordWrap: boolean;
  notificationsEnabled: boolean;
  soundAlerts: boolean;
  restoreTabsOnReload: boolean;
  autoContextRefresh: boolean;
  compactDensity: boolean;
}

const PREFS_KEY = "incode.prefs.v1";

export function loadIdePreferences(): IdePreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      return {
        editorFontSize: 14,
        tabSize: 2,
        wordWrap: false,
        notificationsEnabled: true,
        soundAlerts: false,
        restoreTabsOnReload: true,
        autoContextRefresh: true,
        compactDensity: true,
        ...(JSON.parse(raw) as Partial<IdePreferences>),
      };
    }
  } catch {
    // ignore corrupt prefs
  }
  return {
    editorFontSize: 14,
    tabSize: 2,
    wordWrap: false,
    notificationsEnabled: true,
    soundAlerts: false,
    restoreTabsOnReload: true,
    autoContextRefresh: true,
    compactDensity: true,
  };
}

function saveIdePreferences(prefs: IdePreferences) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  document.documentElement.style.setProperty("--editor-font-size", `${prefs.editorFontSize}px`);
}

interface NavGroup {
  label: string;
  items: Array<{ id: SettingsCategoryId; label: string; icon: string }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Preferences",
    items: [
      { id: "general", label: "General", icon: "codicon-settings-gear" },
      { id: "appearance", label: "Appearance", icon: "codicon-color-mode" },
      { id: "notifications", label: "Notifications", icon: "codicon-bell" },
      { id: "shortcuts", label: "Keyboard Shortcuts", icon: "codicon-keyboard" },
    ],
  },
  {
    label: "Agent",
    items: [
      { id: "models", label: "Models & Usage", icon: "codicon-sparkle" },
      { id: "providers", label: "AI Providers", icon: "codicon-layers" },
      { id: "apikeys", label: "API Keys", icon: "codicon-key" },
      { id: "context", label: "Context & Memory", icon: "codicon-book" },
      { id: "permissions", label: "Permissions", icon: "codicon-shield" },
      { id: "agent", label: "Agent Behavior", icon: "codicon-robot" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "git", label: "Git & GitHub", icon: "codicon-source-control" },
      { id: "repomode", label: "Repository Mode", icon: "codicon-repo" },
      { id: "editor", label: "Editor", icon: "codicon-code" },
      { id: "terminal", label: "Terminal", icon: "codicon-terminal" },
      { id: "runtime", label: "Runtime", icon: "codicon-tools" },
      { id: "ssh", label: "Remote SSH", icon: "codicon-remote" },
      { id: "offline", label: "Offline Models", icon: "codicon-desktop-download" },
    ],
  },
  {
    label: "Projects",
    items: [
      { id: "recent", label: "Recent Workspaces", icon: "codicon-folder-opened" },
      { id: "project", label: "Project Settings", icon: "codicon-file-code" },
    ],
  },
];

export interface SettingsCallbacks {
  getWorkspace: () => WorkspaceInfo | null;
  getBackendMode: () => BackendMode;
  getBrains: () => BrainProfile[];
  getActiveBrainId: () => string;
  selectBrain: (id: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  onOpenRecent: (r: RecentWorkspace) => void;
  onOpenGitHub: () => void;
  onOpenLocalFolder: () => void;
  onPreferencesChanged: (prefs: IdePreferences) => void;
  onNotify: (msg: string, kind?: "info" | "ok" | "warn" | "err") => void;
}

/**
 * Integrated Incode Settings editor tab (224px left navigation + #1E1E1E content area).
 * Connects directly to real workspace, vault, provider, runtime, SSH, and offline GGUF APIs.
 * Never fabricates provider quotas, subscription plans, credits, or usage percentages.
 */
export class SettingsController {
  activeCategory: SettingsCategoryId = "models";
  private prefs: IdePreferences = loadIdePreferences();
  private callbacks: SettingsCallbacks;

  constructor(callbacks: SettingsCallbacks) {
    this.callbacks = callbacks;
    document.documentElement.style.setProperty("--editor-font-size", `${this.prefs.editorFontSize}px`);
  }

  getPreferences(): IdePreferences {
    return this.prefs;
  }

  renderInto(container: HTMLElement, category?: SettingsCategoryId) {
    if (category) this.activeCategory = category;
    const mode = this.callbacks.getBackendMode();
    const modeLabel = mode === "tauri" ? "Native Shell" : mode === "bridge" ? "Local Bridge" : "Browser Web Mode";
    const groupsHtml = NAV_GROUPS.map(
      (g) => `
        <div class="settings-nav-group">
          <div class="settings-group-label">${escapeHtml(g.label)}</div>
          ${g.items
            .map(
              (item) => `
                <button type="button" class="settings-nav-item${this.activeCategory === item.id ? " active" : ""}" data-settings-cat="${item.id}">
                  <span class="codicon ${item.icon}"></span>
                  <span>${escapeHtml(item.label)}</span>
                </button>
              `
            )
            .join("")}
        </div>
      `
    ).join("");

    container.innerHTML = `
      <nav class="settings-nav" aria-label="Settings Categories">
        <div class="settings-nav-groups">${groupsHtml}</div>
        <div class="settings-nav-footer">
          <button type="button" class="settings-nav-item${this.activeCategory === "feedback" ? " active" : ""}" data-settings-cat="feedback">
            <span class="codicon codicon-feedback"></span>
            <span>Give Feedback</span>
          </button>
          <button type="button" class="settings-profile-card" data-settings-cat="account" style="border-color:var(--ide-border);text-align:left;width:100%;">
            <span class="settings-profile-avatar">IN</span>
            <span class="settings-profile-meta">
              <span class="settings-profile-name">Local Workspace</span>
              <span class="settings-profile-sub">${escapeHtml(modeLabel)}</span>
            </span>
          </button>
        </div>
      </nav>
      <div class="settings-content">
        <div id="settings-content-inner" class="settings-content-inner"></div>
      </div>
    `;

    container.querySelectorAll<HTMLButtonElement>("[data-settings-cat]").forEach((btn) => {
      btn.onclick = () => {
        this.activeCategory = btn.dataset.settingsCat as SettingsCategoryId;
        this.renderInto(container, this.activeCategory);
      };
    });

    const target = container.querySelector<HTMLElement>("#settings-content-inner")!;
    void this.renderCategory(target, this.activeCategory);
  }

  private async renderCategory(host: HTMLElement, cat: SettingsCategoryId) {
    const ws = this.callbacks.getWorkspace();
    const mode = this.callbacks.getBackendMode();
    const toggleHtml = (id: string, checked: boolean) => `
      <label class="ide-toggle">
        <input id="${id}" type="checkbox" ${checked ? "checked" : ""} />
        <span class="ide-toggle-track"></span>
      </label>
    `;

    if (cat === "general") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">General</h1>
          <p class="settings-desc">Core workspace preferences and recovery behavior for Incode IDE.</p>
        </div>
        <div class="settings-section">
          <h2 class="settings-section-title">Startup &amp; Recovery</h2>
          <div class="settings-card-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Restore open tabs on reload</span>
                <span class="settings-row-desc">Recover unsaved buffers and active file path after WebView process restart.</span>
              </div>
              <div class="settings-row-control">${toggleHtml("pref-restore-tabs", this.prefs.restoreTabsOnReload)}</div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Auto-refresh .agent-context/</span>
                <span class="settings-row-desc">Keep AST symbol map and diff summary synced after edits.</span>
              </div>
              <div class="settings-row-control">${toggleHtml("pref-auto-ctx", this.prefs.autoContextRefresh)}</div>
            </div>
          </div>
        </div>
        <div class="settings-section">
          <h2 class="settings-section-title">Runtime Environment</h2>
          <div class="settings-card-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Active Backend</span>
                <span class="settings-row-desc">${mode === "web" ? "Static browser sandbox (Direct GitHub RAM + File System Access API)." : mode === "tauri" ? "Native Tauri 2.0 Rust shell (IPC only, localhost port disabled on mobile)." : "Local Rust HTTP/WS development bridge."}</span>
              </div>
              <span class="badge ok">${escapeHtml(mode)}</span>
            </div>
          </div>
        </div>
      `;
      this.bindToggle(host, "pref-restore-tabs", "restoreTabsOnReload");
      this.bindToggle(host, "pref-auto-ctx", "autoContextRefresh");
      return;
    }

    if (cat === "appearance") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Appearance</h1>
          <p class="settings-desc">Neutral charcoal IDE workbench with restrained semantic accents.</p>
        </div>
        <div class="settings-section">
          <div class="settings-card-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Color Theme</span>
                <span class="settings-row-desc">Incode Dark (Charcoal #1E1E1E / #252526 / #007ACC status bar).</span>
              </div>
              <span class="badge">Incode Dark</span>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Editor Font Size</span>
                <span class="settings-row-desc">CodeMirror 6 code font size in pixels (11–20px).</span>
              </div>
              <div class="settings-row-control">
                <input id="pref-font-size" type="number" min="11" max="20" value="${this.prefs.editorFontSize}" />
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Compact Tree Density</span>
                <span class="settings-row-desc">Use 22px native Explorer rows on desktop viewports.</span>
              </div>
              <div class="settings-row-control">${toggleHtml("pref-compact", this.prefs.compactDensity)}</div>
            </div>
          </div>
        </div>
      `;
      this.bindToggle(host, "pref-compact", "compactDensity");
      host.querySelector<HTMLInputElement>("#pref-font-size")!.onchange = (e) => {
        const val = Math.min(20, Math.max(11, Number((e.target as HTMLInputElement).value) || 14));
        this.prefs.editorFontSize = val;
        saveIdePreferences(this.prefs);
        this.callbacks.onPreferencesChanged(this.prefs);
      };
      return;
    }

    if (cat === "notifications") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Notifications</h1>
          <p class="settings-desc">Control workspace alerts, save confirmations, and toast messages.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Enable toast notifications</span>
              <span class="settings-row-desc">Show compact bottom-right notifications for saves, syncs, and errors.</span>
            </div>
            <div class="settings-row-control">${toggleHtml("pref-notif", this.prefs.notificationsEnabled)}</div>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Sound alerts</span>
              <span class="settings-row-desc">Optional subtle cue when long-running tasks finish.</span>
            </div>
            <div class="settings-row-control">${toggleHtml("pref-sound", this.prefs.soundAlerts)}</div>
          </div>
        </div>
      `;
      this.bindToggle(host, "pref-notif", "notificationsEnabled");
      this.bindToggle(host, "pref-sound", "soundAlerts");
      return;
    }

    if (cat === "shortcuts") {
      const shortcuts = [
        ["Toggle Explorer Sidebar", "Ctrl+B"],
        ["Toggle Bottom Panel / Terminal", "Ctrl+J"],
        ["Open Settings Tab", "Ctrl+,"],
        ["New File", "Ctrl+Alt+N"],
        ["Open Local Folder", "Ctrl+O"],
        ["Save Active File", "Ctrl+S"],
        ["Find in Active File", "Ctrl+F"],
        ["Search Workspace", "Ctrl+Shift+F"],
        ["Send Agent Prompt", "Enter"],
        ["Insert Newline in Prompt", "Shift+Enter"],
      ];
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Keyboard Shortcuts</h1>
          <p class="settings-desc">Built-in bindings for fast navigation across desktop and external keyboards.</p>
        </div>
        <div class="settings-card-group">
          ${shortcuts
            .map(
              ([label, key]) =>
                `<div class="settings-row"><span class="settings-row-label">${escapeHtml(label)}</span><span class="kbd">${escapeHtml(key)}</span></div>`
            )
            .join("")}
        </div>
      `;
      return;
    }

    if (cat === "models") {
      const brains = this.callbacks.getBrains();
      const activeId = this.callbacks.getActiveBrainId();
      const active = brains.find((b) => b.id === activeId);
      const st = await api
        .secretStatus()
        .then((r) => r.status)
        .catch(() => ({
          gemini_api_key: false,
          openrouter_api_key: false,
          custom_openai_api_key: false,
          github_token: false,
        }));
      host.innerHTML = `
        <div class="settings-header">
          <div class="settings-title-row">
            <h1 class="settings-title">Models &amp; Usage</h1>
            <button type="button" id="refresh-models-btn" class="icon-btn" title="Refresh status"><span class="codicon codicon-refresh"></span></button>
          </div>
          <p class="settings-desc">Active AI brain, context window capacity, and real provider status.</p>
        </div>
        <div class="settings-section">
          <h2 class="settings-section-title">Active Model</h2>
          <div class="settings-card-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">${escapeHtml(active?.display_name ?? activeId)}</span>
                <span class="settings-row-desc">Model ID: <code>${escapeHtml(active?.model ?? activeId)}</code> · ${active ? `${(active.context_window / 1000).toFixed(0)}k ctx` : "Unknown ctx"}</span>
              </div>
              <span class="badge ok">Active</span>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <span class="settings-row-label">Provider Quota &amp; Billing</span>
                <span class="settings-row-desc">Quota unavailable from provider. Incode IDE connects directly using your own API keys or local models and does not track subscriptions or credits.</span>
              </div>
              <span class="badge">Unavailable</span>
            </div>
          </div>
        </div>
        <div class="settings-section">
          <h2 class="settings-section-title">Configured Credentials</h2>
          <div class="settings-card-group">
            <div class="settings-row"><span class="settings-row-label">Google Gemini API Key</span><span class="badge ${st.gemini_api_key ? "ok" : "dirty"}">${st.gemini_api_key ? "Configured" : "Not Set"}</span></div>
            <div class="settings-row"><span class="settings-row-label">OpenRouter API Key</span><span class="badge ${st.openrouter_api_key ? "ok" : "dirty"}">${st.openrouter_api_key ? "Configured" : "Not Set"}</span></div>
            <div class="settings-row"><span class="settings-row-label">Custom OpenAI-Compatible Key</span><span class="badge ${st.custom_openai_api_key ? "ok" : "dirty"}">${st.custom_openai_api_key ? "Configured" : "Not Set"}</span></div>
          </div>
        </div>
        <div class="settings-section">
          <h2 class="settings-section-title">Available Brains</h2>
          <div class="settings-card-group">
            ${brains
              .map(
                (b) => `
                  <div class="settings-row">
                    <div class="settings-row-info">
                      <span class="settings-row-label">${escapeHtml(b.display_name)}</span>
                      <span class="settings-row-desc">${escapeHtml(b.model)} · ${(b.context_window / 1000).toFixed(0)}k ctx</span>
                    </div>
                    <button type="button" class="btn small ${b.id === activeId ? "primary" : ""}" data-select-brain="${escapeHtml(b.id)}">${b.id === activeId ? "Active" : "Switch"}</button>
                  </div>
                `
              )
              .join("")}
          </div>
        </div>
      `;
      host.querySelector("#refresh-models-btn")?.addEventListener("click", () => void this.renderCategory(host, "models"));
      host.querySelectorAll<HTMLButtonElement>("[data-select-brain]").forEach((btn) => {
        btn.onclick = async () => {
          await this.callbacks.selectBrain(btn.dataset.selectBrain!);
          void this.renderCategory(host, "models");
        };
      });
      return;
    }

    if (cat === "providers") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">AI Providers</h1>
          <p class="settings-desc">Add custom OpenAI-compatible endpoints, OpenRouter models, CLI subprocesses, or local llama-server profiles.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-key-stack">
            <select id="st-cb-kind">
              <option value="open_ai_compatible">OpenAI-Compatible / Ollama / Groq</option>
              <option value="open_router">OpenRouter Model</option>
              <option value="cli_subprocess">CLI Subprocess (stdin/stdout)</option>
              <option value="local_llama_cpp">Local llama-server</option>
            </select>
            <input id="st-cb-name" placeholder="Display Name (e.g. Local Qwen 7B)" />
            <input id="st-cb-model" placeholder="Model ID (e.g. qwen2.5-coder:7b)" />
            <input id="st-cb-endpoint" placeholder="Base URL or CLI command (e.g. http://127.0.0.1:11434/v1)" />
            <div><button type="button" id="st-cb-save" class="btn primary">Save &amp; Activate Provider</button></div>
          </div>
        </div>
      `;
      host.querySelector<HTMLButtonElement>("#st-cb-save")!.onclick = async () => {
        const kind = (host.querySelector("#st-cb-kind") as HTMLSelectElement).value;
        const display_name = (host.querySelector("#st-cb-name") as HTMLInputElement).value.trim();
        const model = (host.querySelector("#st-cb-model") as HTMLInputElement).value.trim();
        const ep = (host.querySelector("#st-cb-endpoint") as HTMLInputElement).value.trim();
        if (!display_name || !model) return this.callbacks.onNotify("Enter display name and model ID.", "warn");
        const id = `custom-${Date.now()}`;
        await api.upsertBrain({
          id,
          display_name,
          kind,
          model,
          base_url: kind === "cli_subprocess" ? null : ep || null,
          command: kind === "cli_subprocess" ? ep || model : null,
          args: [],
          context_window: 32000,
          is_free_or_offline: kind !== "open_router",
        });
        await this.callbacks.selectBrain(id);
        await this.callbacks.refreshAll();
        this.callbacks.onNotify(`Switched to ${display_name}`, "ok");
      };
      return;
    }

    if (cat === "apikeys") {
      const st = await api
        .secretStatus()
        .then((r) => r.status)
        .catch(() => ({
          gemini_api_key: false,
          openrouter_api_key: false,
          custom_openai_api_key: false,
          github_token: false,
        }));
      const b = (ok: boolean) => `<span class="badge ${ok ? "ok" : "dirty"}">${ok ? "Configured" : "Not Set"}</span>`;
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">API Keys</h1>
          <p class="settings-desc">${mode === "web" ? "Stored strictly inside your browser's localStorage — never sent to an Incode backend." : "Stored in the local credential vault (or native Keystore / Keychain on mobile)."}</p>
        </div>
        <div class="settings-note-banner">
          <span class="codicon codicon-info"></span>
          <span>Default zero-cost setup: create a free API key at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a> and paste your <code>AIza...</code> key below.</span>
        </div>
        <div class="settings-card-group">
          <div class="settings-key-stack">
            <div class="settings-key-row">
              <div class="settings-key-header"><label for="st-key-gemini">Google Gemini API Key</label>${b(st.gemini_api_key)}</div>
              <input id="st-key-gemini" type="password" placeholder="AIza..." />
            </div>
            <div class="settings-key-row">
              <div class="settings-key-header"><label for="st-key-or">OpenRouter API Key</label>${b(st.openrouter_api_key)}</div>
              <input id="st-key-or" type="password" placeholder="sk-or-v1-..." />
            </div>
            <div class="settings-key-row">
              <div class="settings-key-header"><label for="st-key-custom">Custom OpenAI-Compatible API Key</label>${b(st.custom_openai_api_key)}</div>
              <input id="st-key-custom" type="password" placeholder="Optional API key for Ollama / vLLM / Groq" />
            </div>
            <div class="settings-key-row">
              <div class="settings-key-header"><label for="st-key-gh">GitHub Personal Access Token</label>${b(st.github_token)}</div>
              <input id="st-key-gh" type="password" placeholder="ghp_... / github_pat_..." />
            </div>
            <div><button type="button" id="st-save-keys" class="btn primary">Save Keys</button></div>
          </div>
        </div>
      `;
      host.querySelector<HTMLButtonElement>("#st-save-keys")!.onclick = async () => {
        const g = (host.querySelector("#st-key-gemini") as HTMLInputElement).value.trim();
        const o = (host.querySelector("#st-key-or") as HTMLInputElement).value.trim();
        const c = (host.querySelector("#st-key-custom") as HTMLInputElement).value.trim();
        const gh = (host.querySelector("#st-key-gh") as HTMLInputElement).value.trim();
        if (g) await api.setSecret("gemini_api_key", g);
        if (o) await api.setSecret("openrouter_api_key", o);
        if (c) await api.setSecret("custom_openai_api_key", c);
        if (gh) await api.setSecret("github_token", gh);
        this.callbacks.onNotify("Credentials saved", "ok");
        void this.renderCategory(host, "apikeys");
      };
      return;
    }

    if (cat === "context") {
      const ctx = ws ? await api.getContext().then((r) => r.context).catch(() => null) : null;
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Context &amp; Memory</h1>
          <p class="settings-desc">Persistent <code>.agent-context/</code> snapshot injected across every AI Brain Swap.</p>
        </div>
        ${
          ctx
            ? `
              <div class="settings-section">
                <h2 class="settings-section-title">architecture.md</h2>
                <pre class="scm-diff-box" style="max-height:220px;">${escapeHtml(ctx.architecture_md || "(empty)")}</pre>
              </div>
              <div class="settings-section">
                <h2 class="settings-section-title">session_ledger.md</h2>
                <pre class="scm-diff-box" style="max-height:200px;">${escapeHtml(ctx.session_ledger_md || "(empty)")}</pre>
              </div>
            `
            : `<div class="settings-note-banner"><span class="codicon codicon-info"></span><span>Open a repository to inspect its persistent knowledge base.</span></div>`
        }
      `;
      return;
    }

    if (cat === "permissions" || cat === "agent") {
      const policy = ws?.approval_policy ?? "auto_apply_edits";
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">${cat === "permissions" ? "Permissions" : "Agent Behavior"}</h1>
          <p class="settings-desc">Control how file edits proposed by the AI agent are reviewed and applied.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Edit Approval Policy</span>
              <span class="settings-row-desc">Choose whether proposed patches apply automatically or wait for manual review.</span>
            </div>
            <div class="settings-row-control">
              <select id="st-policy-sel">
                <option value="auto_apply_edits" ${policy === "auto_apply_edits" ? "selected" : ""}>Auto-Apply Edits</option>
                <option value="propose_diffs" ${policy === "propose_diffs" ? "selected" : ""}>Review Diffs First</option>
                <option value="full_autonomous" ${policy === "full_autonomous" ? "selected" : ""}>Full Autonomous</option>
              </select>
            </div>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Secret Redaction</span>
              <span class="settings-row-desc">SecretRedactor automatically strips API keys and tokens from outbound context snapshots.</span>
            </div>
            <span class="badge ok">Always On</span>
          </div>
        </div>
      `;
      host.querySelector<HTMLSelectElement>("#st-policy-sel")!.onchange = async (e) => {
        const val = (e.target as HTMLSelectElement).value as WorkspaceInfo["approval_policy"];
        await api.setPolicy(val);
        this.callbacks.onNotify(`Policy updated to ${val}`, "ok");
      };
      return;
    }

    if (cat === "git" || cat === "repomode") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">${cat === "git" ? "Git & GitHub" : "Repository Mode"}</h1>
          <p class="settings-desc">Switch between Direct GitHub (Zero Storage RAM mode) and Local Storage libgit2 clones.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Current Workspace</span>
              <span class="settings-row-desc">${ws ? `${escapeHtml(ws.name)} (${ws.mode === "direct_git_hub" ? "Direct GitHub RAM" : "Local Storage"})` : "No repository open"}</span>
            </div>
            <div class="settings-row-control">
              <button type="button" id="st-open-gh" class="btn primary small">Open GitHub Repo</button>
              <button type="button" id="st-open-local" class="btn small">Open Local Folder</button>
            </div>
          </div>
          ${
            ws?.mode === "direct_git_hub"
              ? `<div class="settings-row">
                   <div class="settings-row-info">
                     <span class="settings-row-label">Upgrade to Local Storage Clone</span>
                     <span class="settings-row-desc">Clone full repo via libgit2 for offline builds and terminal access (Desktop/Mobile app).</span>
                   </div>
                   <button type="button" id="st-upgrade-btn" class="btn small">Clone Locally</button>
                 </div>`
              : ""
          }
        </div>
      `;
      host.querySelector("#st-open-gh")?.addEventListener("click", () => this.callbacks.onOpenGitHub());
      host.querySelector("#st-open-local")?.addEventListener("click", () => this.callbacks.onOpenLocalFolder());
      host.querySelector("#st-upgrade-btn")?.addEventListener("click", async () => {
        try {
          await api.upgradeToLocal();
          await this.callbacks.refreshAll();
          this.callbacks.onNotify("Upgraded to local storage clone", "ok");
        } catch (err) {
          this.callbacks.onNotify((err as Error).message, "err");
        }
      });
      return;
    }

    if (cat === "editor") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Editor</h1>
          <p class="settings-desc">CodeMirror 6 editing behavior and mobile keyboard settings.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Tab Size</span>
              <span class="settings-row-desc">Number of spaces per indentation level.</span>
            </div>
            <div class="settings-row-control">
              <select id="pref-tabsize">
                <option value="2" ${this.prefs.tabSize === 2 ? "selected" : ""}>2 spaces</option>
                <option value="4" ${this.prefs.tabSize === 4 ? "selected" : ""}>4 spaces</option>
              </select>
            </div>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Word Wrap</span>
              <span class="settings-row-desc">Wrap long lines inside the editor viewport.</span>
            </div>
            <div class="settings-row-control">${toggleHtml("pref-wrap", this.prefs.wordWrap)}</div>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Code IME Protection</span>
              <span class="settings-row-desc">Disables autocorrect, autocapitalize, and spellcheck on mobile keyboards.</span>
            </div>
            <span class="badge ok">Enabled</span>
          </div>
        </div>
      `;
      host.querySelector<HTMLSelectElement>("#pref-tabsize")!.onchange = (e) => {
        this.prefs.tabSize = Number((e.target as HTMLSelectElement).value) || 2;
        saveIdePreferences(this.prefs);
        this.callbacks.onPreferencesChanged(this.prefs);
      };
      this.bindToggle(host, "pref-wrap", "wordWrap");
      return;
    }

    if (cat === "terminal" || cat === "runtime" || cat === "ssh" || cat === "offline") {
      const [capsRes, ssh, gguf, inst, llamaRes] = await Promise.all([
        api.runtimeCapabilities(),
        api.listSshTargets(),
        api.ggufCatalog(),
        api.ggufInstalled(),
        api.llamaStatus(),
      ]);
      const caps = capsRes.capabilities;
      const capRow = (name: string, ok: boolean) =>
        `<span class="badge ${ok ? "ok" : ""}">${name}: ${ok ? "yes" : "no"}</span>`;
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">${cat === "terminal" ? "Terminal" : cat === "runtime" ? "Runtime" : cat === "ssh" ? "Remote SSH" : "Offline Models"}</h1>
          <p class="settings-desc">${mode === "web" ? "Native PTY shells, pure-Rust SSH, and llama.cpp GGUF models require the Desktop or Android app." : "Manage execution backends, pure-Rust SSH targets, and local GGUF inference."}</p>
        </div>
        <div class="settings-section">
          <h2 class="settings-section-title">Host Capabilities (${escapeHtml(caps.os)}/${escapeHtml(caps.arch)})</h2>
          <div class="card" style="display:flex;flex-wrap:wrap;gap:6px;">
            ${capRow("git", caps.has_git)}${capRow("ssh", caps.has_ssh)}${capRow("proot", caps.has_proot)}
            ${capRow("python", caps.has_python)}${capRow("node", caps.has_node)}${capRow("clang", caps.has_clang)}
            ${capRow("rustc", caps.has_rustc)}${capRow("llama-server", caps.has_llama_server)}
          </div>
        </div>
        ${
          cat === "ssh" || cat === "runtime"
            ? `<div class="settings-section">
                 <h2 class="settings-section-title">Remote SSH Targets</h2>
                 <div class="settings-card-group">
                   <div class="settings-row">
                     <span class="settings-row-label">Local Shell / PRoot</span>
                     <span class="badge ${ssh.active_ssh_target_id ? "" : "ok"}">${ssh.active_ssh_target_id ? "Standby" : "Active"}</span>
                   </div>
                   ${ssh.targets
                     .map(
                       (t) => `<div class="settings-row"><span class="settings-row-label">${escapeHtml(t.label)} (${escapeHtml(t.user)}@${escapeHtml(t.host)})</span><span class="badge ${ssh.active_ssh_target_id === t.id ? "ok" : ""}">${ssh.active_ssh_target_id === t.id ? "Active" : "SSH"}</span></div>`
                     )
                     .join("")}
                 </div>
               </div>`
            : ""
        }
        ${
          cat === "offline" || cat === "runtime"
            ? `<div class="settings-section">
                 <h2 class="settings-section-title">Local GGUF / llama-server</h2>
                 <div class="settings-card-group">
                   <div class="settings-row">
                     <span class="settings-row-label">llama-server status</span>
                     <span class="badge ${llamaRes.status.running ? "ok" : ""}">${llamaRes.status.running ? `Running :${llamaRes.status.port}` : llamaRes.status.binary_found ? "Stopped" : "Binary unavailable"}</span>
                   </div>
                   <div class="settings-row">
                     <span class="settings-row-label">Installed GGUF Models</span>
                     <span class="badge">${inst.installed.length}</span>
                   </div>
                   ${gguf.models
                     .map(
                       (m) => `<div class="settings-row"><div class="settings-row-info"><span class="settings-row-label">${escapeHtml(m.display_name)}</span><span class="settings-row-desc">${m.approx_size_mb} MB · ${m.min_ram_gb} GB RAM</span></div><button type="button" class="btn small primary" data-dl-gguf="${escapeHtml(m.download_url)}" data-dl-file="${escapeHtml(m.filename)}">Download</button></div>`
                     )
                     .join("")}
                 </div>
               </div>`
            : ""
        }
        ${
          mode === "web"
            ? `<div class="settings-note-banner"><span class="codicon codicon-desktop-download"></span><span>Download the Desktop or Android build from <a href="${showcaseBasePrefix()}/landing.html#downloads">Incode IDE Downloads</a> for native PTY, PRoot compilers, SSH offload, and offline GGUF models.</span></div>`
            : ""
        }
      `;
      host.querySelectorAll<HTMLButtonElement>("[data-dl-gguf]").forEach((btn) => {
        btn.onclick = async () => {
          btn.disabled = true;
          btn.textContent = "Downloading...";
          try {
            await api.ggufDownload(btn.dataset.dlGguf!, btn.dataset.dlFile!);
            void this.renderCategory(host, cat);
          } catch (err) {
            this.callbacks.onNotify((err as Error).message, "err");
            btn.disabled = false;
            btn.textContent = "Download";
          }
        };
      });
      return;
    }

    if (cat === "recent") {
      const { recent } = await api.recentWorkspaces().catch(() => ({ recent: [] }));
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Recent Workspaces</h1>
          <p class="settings-desc">Quickly reopen recent GitHub Direct or local workspaces.</p>
        </div>
        <div class="settings-card-group">
          ${
            recent.length
              ? recent
                  .map(
                    (r, i) => `<div class="settings-row"><div class="settings-row-info"><span class="settings-row-label">${escapeHtml(r.name)}</span><span class="settings-row-desc">${r.mode === "direct_git_hub" ? "GitHub Direct (RAM)" : escapeHtml(r.local_path ?? "Local Clone")}</span></div><button type="button" class="btn small primary" data-st-recent="${i}">Open</button></div>`
                  )
                  .join("")
              : `<div class="settings-row"><span class="settings-row-desc">No recent workspaces yet.</span></div>`
          }
        </div>
      `;
      host.querySelectorAll<HTMLButtonElement>("[data-st-recent]").forEach((btn) => {
        btn.onclick = () => {
          const r = recent[Number(btn.dataset.stRecent)];
          if (r) this.callbacks.onOpenRecent(r);
        };
      });
      return;
    }

    if (cat === "project") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Project Settings</h1>
          <p class="settings-desc">Metadata and workspace flags for the active repository.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-row"><span class="settings-row-label">Name</span><span>${escapeHtml(ws?.name ?? "None")}</span></div>
          <div class="settings-row"><span class="settings-row-label">Mode</span><span>${escapeHtml(ws?.mode ?? "—")}</span></div>
          <div class="settings-row"><span class="settings-row-label">Active File</span><span>${escapeHtml(ws?.active_file_path ?? "—")}</span></div>
        </div>
      `;
      return;
    }

    if (cat === "feedback") {
      host.innerHTML = `
        <div class="settings-header">
          <h1 class="settings-title">Give Feedback</h1>
          <p class="settings-desc">Report bugs or request features directly on GitHub.</p>
        </div>
        <div class="settings-card-group">
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-label">Incode IDE Repository</span>
              <span class="settings-row-desc">Open an issue or browse source code on GitHub.</span>
            </div>
            <a class="btn primary small" href="https://github.com/inbox-hasibur/Incode-IDE/issues" target="_blank" rel="noopener noreferrer">Open GitHub Issues</a>
          </div>
        </div>
      `;
      return;
    }

    host.innerHTML = `
      <div class="settings-header">
        <h1 class="settings-title">Account</h1>
        <p class="settings-desc">Incode IDE runs locally with zero mandatory Incode account login.</p>
      </div>
      <div class="settings-card-group">
        <div class="settings-row">
          <div class="settings-row-info">
            <span class="settings-row-label">Local Profile</span>
            <span class="settings-row-desc">No cloud account, subscription, or telemetry required. API keys stay strictly on this device.</span>
          </div>
          <span class="badge ok">Local-Only</span>
        </div>
      </div>
    `;
  }

  private bindToggle(host: HTMLElement, id: string, key: keyof IdePreferences) {
    const input = host.querySelector<HTMLInputElement>(`#${id}`);
    if (!input) return;
    input.onchange = () => {
      (this.prefs[key] as boolean) = input.checked;
      saveIdePreferences(this.prefs);
      this.callbacks.onPreferencesChanged(this.prefs);
    };
  }
}
