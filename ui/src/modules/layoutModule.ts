export interface MenuEntry {
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  separator?: boolean;
  action?: () => void;
}

const LAYOUT_VERSION = "v2";
const KEY_SIDEBAR = `incode.layout.${LAYOUT_VERSION}.sidebarW`;
const KEY_AGENT = `incode.layout.${LAYOUT_VERSION}.agentW`;
const KEY_TERM = `incode.layout.${LAYOUT_VERSION}.termH`;
const KEY_STATE = `incode.layout.${LAYOUT_VERSION}.collapsed`;

interface CollapsedState {
  explorer: boolean;
  agent: boolean;
  terminal: boolean;
}

/**
 * Owns desktop panel sizing, versioned localStorage persistence, viewport clamping,
 * pointer-capture splitters (with double-click reset), native-style floating menus, and toasts.
 */
export class LayoutController {
  private openMenuEl: HTMLElement | null = null;
  private openMenuBtn: HTMLElement | null = null;
  private onResizeCallback: (() => void) | null = null;

  init(onResize?: () => void) {
    this.onResizeCallback = onResize ?? null;
    this.applySavedDimensions();
    this.applySavedCollapsed();
    this.bindSplitters();

    window.addEventListener("resize", () => this.clampAllToViewport());
    document.addEventListener("pointerdown", (e) => {
      if (!this.openMenuEl) return;
      const target = e.target as Node;
      if (!this.openMenuEl.contains(target) && !this.openMenuBtn?.contains(target)) {
        this.closeMenu();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeMenu();
    });
  }

  get shell(): HTMLElement {
    return document.querySelector(".ide-shell")!;
  }

  toggleExplorer(forceOpen?: boolean) {
    const collapsed = forceOpen === true ? false : forceOpen === false ? true : !this.shell.classList.contains("explorer-collapsed");
    this.shell.classList.remove("editor-maximized");
    this.shell.classList.toggle("explorer-collapsed", collapsed);
    this.syncToggleButtons();
    this.persistCollapsed();
    this.onResizeCallback?.();
  }

  toggleAgent(forceOpen?: boolean) {
    const collapsed = forceOpen === true ? false : forceOpen === false ? true : !this.shell.classList.contains("agent-collapsed");
    this.shell.classList.remove("editor-maximized");
    this.shell.classList.toggle("agent-collapsed", collapsed);
    this.syncToggleButtons();
    this.persistCollapsed();
    this.onResizeCallback?.();
  }

  toggleTerminal(forceOpen?: boolean) {
    const collapsed = forceOpen === true ? false : forceOpen === false ? true : !this.shell.classList.contains("term-collapsed");
    this.shell.classList.remove("editor-maximized", "term-maximized");
    this.shell.classList.toggle("term-collapsed", collapsed);
    this.syncToggleButtons();
    this.persistCollapsed();
    this.onResizeCallback?.();
  }

  toggleMaximizeTerminal() {
    this.shell.classList.remove("term-collapsed", "editor-maximized");
    this.shell.classList.toggle("term-maximized");
    this.onResizeCallback?.();
  }

  toggleMaximizeEditor() {
    const active = this.shell.classList.toggle("editor-maximized");
    if (active) this.shell.classList.remove("term-maximized");
    this.syncToggleButtons();
    this.onResizeCallback?.();
  }

  restoreDefaultLayout() {
    localStorage.removeItem(KEY_SIDEBAR);
    localStorage.removeItem(KEY_AGENT);
    localStorage.removeItem(KEY_TERM);
    document.documentElement.style.removeProperty("--sidebar-width");
    document.documentElement.style.removeProperty("--agent-width");
    document.documentElement.style.removeProperty("--terminal-height");
    this.shell.classList.remove("explorer-collapsed", "agent-collapsed", "term-collapsed", "term-maximized", "editor-maximized");
    this.syncToggleButtons();
    this.persistCollapsed();
    this.onResizeCallback?.();
    this.toast("Restored default IDE layout", "info");
  }

  syncToggleButtons() {
    const expOpen = !this.shell.classList.contains("explorer-collapsed") && !this.shell.classList.contains("editor-maximized");
    const termOpen = !this.shell.classList.contains("term-collapsed") && !this.shell.classList.contains("editor-maximized");
    const agentOpen = !this.shell.classList.contains("agent-collapsed") && !this.shell.classList.contains("editor-maximized");
    document.getElementById("toggle-explorer-btn")?.classList.toggle("active", expOpen);
    document.getElementById("term-toggle-btn")?.classList.toggle("active", termOpen);
    document.getElementById("toggle-agent-btn")?.classList.toggle("active", agentOpen);
  }

  showMenu(anchor: HTMLElement, entries: MenuEntry[]) {
    if (this.openMenuBtn === anchor) {
      this.closeMenu();
      return;
    }
    this.closeMenu();
    const menu = document.createElement("div");
    menu.className = "ide-menu-popup";
    for (const item of entries) {
      if (item.separator) {
        const sep = document.createElement("div");
        sep.className = "ide-menu-sep";
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ide-menu-item";
      btn.disabled = Boolean(item.disabled);
      btn.innerHTML = `<span>${item.label ?? ""}</span>${item.shortcut ? `<span class="menu-shortcut">${item.shortcut}</span>` : ""}`;
      btn.onclick = () => {
        this.closeMenu();
        item.action?.();
      };
      menu.appendChild(btn);
    }
    document.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    const left = Math.min(window.innerWidth - menu.offsetWidth - 8, Math.max(4, rect.left));
    const top = Math.min(window.innerHeight - menu.offsetHeight - 8, rect.bottom + 2);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    anchor.classList.add("open");
    this.openMenuEl = menu;
    this.openMenuBtn = anchor;
  }

  showContextMenu(clientX: number, clientY: number, entries: MenuEntry[]) {
    this.closeMenu();
    const menu = document.createElement("div");
    menu.className = "ide-menu-popup";
    for (const item of entries) {
      if (item.separator) {
        const sep = document.createElement("div");
        sep.className = "ide-menu-sep";
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ide-menu-item";
      btn.disabled = Boolean(item.disabled);
      btn.innerHTML = `<span>${item.label ?? ""}</span>${item.shortcut ? `<span class="menu-shortcut">${item.shortcut}</span>` : ""}`;
      btn.onclick = () => {
        this.closeMenu();
        item.action?.();
      };
      menu.appendChild(btn);
    }
    document.body.appendChild(menu);
    const left = Math.min(window.innerWidth - menu.offsetWidth - 8, Math.max(4, clientX));
    const top = Math.min(window.innerHeight - menu.offsetHeight - 8, Math.max(4, clientY));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    this.openMenuEl = menu;
    this.openMenuBtn = null;
  }

  closeMenu() {
    this.openMenuEl?.remove();
    this.openMenuBtn?.classList.remove("open");
    this.openMenuEl = null;
    this.openMenuBtn = null;
  }

  toast(message: string, kind: "info" | "ok" | "warn" | "err" = "info", durationMs = 2600) {
    let host = document.getElementById("toast-container");
    if (!host) {
      host = document.createElement("div");
      host.id = "toast-container";
      host.className = "toast-container";
      document.body.appendChild(host);
    }
    const el = document.createElement("div");
    el.className = `ide-toast ${kind}`;
    el.textContent = message;
    host.appendChild(el);
    window.setTimeout(() => el.remove(), durationMs);
  }

  private applySavedDimensions() {
    const sw = localStorage.getItem(KEY_SIDEBAR);
    const aw = localStorage.getItem(KEY_AGENT);
    const th = localStorage.getItem(KEY_TERM);
    if (sw) document.documentElement.style.setProperty("--sidebar-width", `${this.clampSidebar(parseFloat(sw))}px`);
    if (aw) document.documentElement.style.setProperty("--agent-width", `${this.clampAgent(parseFloat(aw))}px`);
    if (th) document.documentElement.style.setProperty("--terminal-height", `${this.clampTerm(parseFloat(th))}px`);
  }

  private applySavedCollapsed() {
    try {
      const raw = localStorage.getItem(KEY_STATE);
      if (!raw) return;
      const st = JSON.parse(raw) as Partial<CollapsedState>;
      if (st.explorer) this.shell.classList.add("explorer-collapsed");
      if (st.agent) this.shell.classList.add("agent-collapsed");
      if (st.terminal) this.shell.classList.add("term-collapsed");
    } catch {
      // ignore corrupted preference
    }
  }

  private persistCollapsed() {
    const state: CollapsedState = {
      explorer: this.shell.classList.contains("explorer-collapsed"),
      agent: this.shell.classList.contains("agent-collapsed"),
      terminal: this.shell.classList.contains("term-collapsed"),
    };
    localStorage.setItem(KEY_STATE, JSON.stringify(state));
  }

  private clampSidebar(px: number): number {
    const max = Math.min(440, Math.floor(window.innerWidth * 0.34));
    return Math.round(Math.min(Math.max(180, px || 283), max));
  }

  private clampAgent(px: number): number {
    const max = Math.min(680, Math.floor(window.innerWidth * 0.45));
    return Math.round(Math.min(Math.max(300, px || 490), max));
  }

  private clampTerm(px: number): number {
    const max = Math.min(520, Math.floor(window.innerHeight * 0.55));
    return Math.round(Math.min(Math.max(120, px || 250), max));
  }

  private clampAllToViewport() {
    if (window.innerWidth < 960) return;
    const sw = localStorage.getItem(KEY_SIDEBAR);
    const aw = localStorage.getItem(KEY_AGENT);
    const th = localStorage.getItem(KEY_TERM);
    if (sw) document.documentElement.style.setProperty("--sidebar-width", `${this.clampSidebar(parseFloat(sw))}px`);
    if (aw) document.documentElement.style.setProperty("--agent-width", `${this.clampAgent(parseFloat(aw))}px`);
    if (th) document.documentElement.style.setProperty("--terminal-height", `${this.clampTerm(parseFloat(th))}px`);
    this.onResizeCallback?.();
  }

  private bindSplitters() {
    const bind = (
      id: string,
      key: string,
      cssVar: string,
      axis: "x" | "y",
      invert: boolean,
      measureTarget: string,
      clamp: (v: number) => number
    ) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("dblclick", () => {
        localStorage.removeItem(key);
        document.documentElement.style.removeProperty(cssVar);
        this.onResizeCallback?.();
      });
      el.addEventListener("pointerdown", (startEv) => {
        startEv.preventDefault();
        el.setPointerCapture(startEv.pointerId);
        el.classList.add("dragging");
        const startPos = axis === "x" ? startEv.clientX : startEv.clientY;
        const targetEl = document.querySelector(measureTarget);
        const startSize = targetEl
          ? axis === "x"
            ? targetEl.getBoundingClientRect().width
            : targetEl.getBoundingClientRect().height
          : 260;

        const onMove = (ev: PointerEvent) => {
          const delta = (axis === "x" ? ev.clientX : ev.clientY) - startPos;
          const next = clamp(startSize + (invert ? -delta : delta));
          document.documentElement.style.setProperty(cssVar, `${next}px`);
          localStorage.setItem(key, String(next));
          if (axis === "y") this.onResizeCallback?.();
        };
        const onUp = () => {
          el.classList.remove("dragging");
          el.releasePointerCapture(startEv.pointerId);
          el.removeEventListener("pointermove", onMove);
          el.removeEventListener("pointerup", onUp);
          this.onResizeCallback?.();
        };
        el.addEventListener("pointermove", onMove);
        el.addEventListener("pointerup", onUp);
      });
    };

    bind("split-explorer", KEY_SIDEBAR, "--sidebar-width", "x", false, ".ide-sidebar", (v) => this.clampSidebar(v));
    bind("split-agent", KEY_AGENT, "--agent-width", "x", true, ".ide-agent", (v) => this.clampAgent(v));
    bind("split-term", KEY_TERM, "--terminal-height", "y", true, ".ide-terminal", (v) => this.clampTerm(v));
  }
}
