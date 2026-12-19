import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { TerminalConnection, api, showcaseBasePrefix } from "../api";

export type BottomPanelTab = "problems" | "output" | "debug" | "terminal" | "diff";

export const TERMINAL_PANE_HTML = `
  <section id="pane-terminal" class="ide-terminal" aria-label="Bottom Panel">
    <div id="split-term" class="splitter splitter-h" title="Drag to resize panel (double-click to reset)"></div>
    <div class="term-header">
      <div class="term-tab-strip" role="tablist">
        <button type="button" class="term-tab-btn" data-termtab="problems">Problems <span id="problems-count" class="term-count-pill">0</span></button>
        <button type="button" class="term-tab-btn" data-termtab="output">Output</button>
        <button type="button" class="term-tab-btn" data-termtab="debug">Debug Console</button>
        <button type="button" class="term-tab-btn active" data-termtab="terminal">Terminal</button>
        <button type="button" class="term-tab-btn" data-termtab="diff">Git Diff</button>
      </div>
      <div class="term-toolbar">
        <button type="button" id="term-connect-group" class="term-shell-label" title="Attach or manage shell session">
          <span class="codicon codicon-terminal"></span>
          <span id="term-shell-name">bash</span>
        </button>
        <button type="button" id="term-new-btn" class="icon-btn" title="New / Reconnect Terminal" aria-label="New Terminal">
          <span class="codicon codicon-add"></span>
        </button>
        <button type="button" id="term-clear-btn" class="icon-btn" title="Clear Active Panel" aria-label="Clear">
          <span class="codicon codicon-trash"></span>
        </button>
        <button type="button" id="runtime-info-btn" class="icon-btn" title="Runtime, SSH &amp; Offline Models" aria-label="Runtime Settings">
          <span class="codicon codicon-settings-gear"></span>
        </button>
        <button type="button" id="term-max-btn" class="icon-btn desktop-only" title="Maximize Panel Size" aria-label="Maximize Panel">
          <span class="codicon codicon-chevron-up"></span>
        </button>
        <button type="button" id="term-close-btn" class="icon-btn desktop-only" title="Close Panel (Ctrl+J)" aria-label="Close Panel">
          <span class="codicon codicon-close"></span>
        </button>
      </div>
    </div>

    <div id="term-view-problems" class="term-panel-view">
      <div id="term-problems-body" class="term-empty-state">No problems have been detected in the workspace.</div>
    </div>

    <div id="term-view-output" class="term-panel-view">
      <pre id="term-output-log" class="term-output-pre">Incode IDE ready.\n</pre>
    </div>

    <div id="term-view-debug" class="term-panel-view">
      <div class="term-empty-state">No active debug session. Use Terminal or Agent tools to run and inspect builds.</div>
    </div>

    <div id="term-view-terminal" class="term-panel-view active">
      <div id="web-shell-wrap" class="term-panel-view" style="display:none;">
        <div class="web-shell">
          <div id="web-shell-out" class="web-shell-out"></div>
          <div class="web-shell-prompt">
            <span class="web-shell-prompt-label">incode-web $</span>
            <input id="web-shell-input" placeholder="help" autocomplete="off" spellcheck="false" />
          </div>
        </div>
      </div>
      <div id="native-pty-wrap" class="term-panel-view active">
        <div id="term-host" class="term-host"></div>
      </div>
    </div>

    <div id="term-view-diff" class="term-panel-view">
      <pre id="term-diff-log" class="term-output-pre">No uncommitted changes.</pre>
    </div>
  </section>
`;

export interface TerminalCallbacks {
  onOpenRuntimeSettings: () => void;
  onOpenFile?: (path: string) => Promise<void>;
  onToggleCollapse?: () => void;
  onToggleMaximize?: () => void;
}

/**
 * Docked native-style #1E1E1E bottom panel: Problems, Output, Debug Console,
 * Terminal (real OS PTY via xterm.js on native/bridge, honest interactive sandbox console on Web),
 * and live Git Diff view.
 */
export class TerminalController {
  private terminal: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private termConn: TerminalConnection | null = null;
  private webMode = false;
  private activePanel: BottomPanelTab = "terminal";
  private callbacks: TerminalCallbacks | null = null;
  private history: string[] = [];
  private historyIdx = -1;

  bindControls(callbacks: TerminalCallbacks) {
    this.callbacks = callbacks;

    document.querySelectorAll<HTMLButtonElement>("[data-termtab]").forEach((btn) => {
      btn.onclick = () => this.switchPanelTab(btn.dataset.termtab as BottomPanelTab);
    });
    document.getElementById("term-connect-group")!.onclick = () => {
      if (this.webMode) location.href = `${showcaseBasePrefix()}/landing.html#downloads`;
      else void this.connect();
    };
    document.getElementById("term-new-btn")!.onclick = () => {
      if (this.webMode) {
        this.switchPanelTab("terminal");
        document.getElementById("web-shell-input")?.focus();
      } else {
        void this.connect();
      }
    };
    document.getElementById("term-clear-btn")!.onclick = () => this.clearActive();
    document.getElementById("runtime-info-btn")!.onclick = () => callbacks.onOpenRuntimeSettings();
    document.getElementById("term-max-btn")!.onclick = () => callbacks.onToggleMaximize?.();
    document.getElementById("term-close-btn")!.onclick = () => callbacks.onToggleCollapse?.();

    const webInput = document.getElementById("web-shell-input") as HTMLInputElement;
    webInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const cmd = webInput.value.trim();
        webInput.value = "";
        if (cmd) {
          this.history.unshift(cmd);
          this.historyIdx = -1;
        }
        void this.runWebCommand(cmd);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (this.historyIdx + 1 < this.history.length) {
          this.historyIdx++;
          webInput.value = this.history[this.historyIdx];
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (this.historyIdx > 0) {
          this.historyIdx--;
          webInput.value = this.history[this.historyIdx];
        } else {
          this.historyIdx = -1;
          webInput.value = "";
        }
      }
    });
  }

  enableWebModeBanner() {
    this.webMode = true;
    const webWrap = document.getElementById("web-shell-wrap");
    const nativeWrap = document.getElementById("native-pty-wrap");
    const shellLabel = document.getElementById("term-shell-name");
    if (nativeWrap) {
      nativeWrap.classList.remove("active");
      nativeWrap.style.display = "none";
    }
    if (webWrap) {
      webWrap.style.display = "flex";
      webWrap.classList.add("active");
    }
    if (shellLabel) {
      shellLabel.textContent = "web console";
    }
    const out = document.getElementById("web-shell-out");
    if (out && !out.textContent?.trim()) {
      const notice = document.createElement("div");
      notice.className = "term-web-notice";
      notice.innerHTML = `Browser sandbox console — native PTY &amp; compilers require the <a href="${showcaseBasePrefix()}/landing.html#downloads">Desktop or Android app</a>. Type 'help'.`;
      out.appendChild(notice);
    }
  }

  appendOutput(line: string) {
    const pre = document.getElementById("term-output-log");
    if (!pre) return;
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    pre.textContent = `${pre.textContent ?? ""}[${ts}] ${line}\n`;
    pre.scrollTop = pre.scrollHeight;
  }

  async refreshDiffPanel() {
    const pre = document.getElementById("term-diff-log");
    if (!pre) return;
    try {
      const { diff } = await api.gitDiff();
      pre.textContent = diff || "Working tree clean — no uncommitted diffs.";
    } catch {
      pre.textContent = "Open a repository to view git diffs.";
    }
  }

  ensureMounted() {
    if (this.webMode || this.terminal) return;
    const host = document.getElementById("term-host");
    if (!host) return;
    this.terminal = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.35,
      theme: {
        background: "#1e1e1e",
        foreground: "#cccccc",
        cursor: "#cccccc",
        selectionBackground: "#264f78",
        green: "#89d185",
        cyan: "#4ec9b0",
        yellow: "#e2c08d",
        red: "#f48771",
        blue: "#4daafc",
      },
    });
    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.open(host);
    this.fitAddon.fit();
    this.terminal.writeln("Incode PTY ready. Click 'bash' or '+' to attach shell.");
    this.terminal.onData((data) => {
      this.termConn?.send(data);
    });
  }

  syncFit(isActiveTab: boolean) {
    if (this.webMode || !isActiveTab || !this.terminal || !this.fitAddon) return;
    try {
      this.fitAddon.fit();
      this.termConn?.resize(this.terminal.cols, this.terminal.rows);
    } catch {
      // ignore fit while container hidden
    }
  }

  async connect() {
    if (this.webMode) return;
    this.ensureMounted();
    this.termConn?.close();
    this.termConn = await api.connectTerminal(
      (chunk) => this.terminal?.write(chunk),
      (stateMsg) => this.terminal?.writeln(stateMsg)
    );
    this.syncFit(true);
  }

  dispose() {
    this.termConn?.close();
  }

  switchPanelTab(tab: BottomPanelTab) {
    this.activePanel = tab;
    document.querySelectorAll<HTMLButtonElement>("[data-termtab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.termtab === tab);
    });
    for (const id of ["problems", "output", "debug", "terminal", "diff"] as const) {
      document.getElementById(`term-view-${id}`)?.classList.toggle("active", id === tab);
    }
    if (tab === "diff") void this.refreshDiffPanel();
    if (tab === "terminal") this.syncFit(true);
  }

  private clearActive() {
    if (this.activePanel === "output") {
      const pre = document.getElementById("term-output-log");
      if (pre) pre.textContent = "";
    } else if (this.activePanel === "terminal") {
      if (this.webMode) {
        const out = document.getElementById("web-shell-out");
        if (out) out.textContent = "";
      } else {
        this.terminal?.clear();
      }
    }
  }

  private appendWebLine(text: string) {
    const out = document.getElementById("web-shell-out");
    if (!out) return;
    const div = document.createElement("div");
    div.textContent = text;
    out.appendChild(div);
    out.scrollTop = out.scrollHeight;
  }

  private async runWebCommand(raw: string) {
    if (!raw) return;
    this.appendWebLine(`incode-web $ ${raw}`);
    const [cmd, ...rest] = raw.split(/\s+/);
    const arg = rest.join(" ");

    try {
      if (cmd === "clear") {
        const out = document.getElementById("web-shell-out");
        if (out) out.textContent = "";
      } else if (cmd === "help") {
        this.appendWebLine("help | ls | cat <path> | open <path> | status | diff | git log | pwd | date | whoami | clear");
      } else if (cmd === "pwd") {
        const { workspace } = await api.getWorkspace();
        this.appendWebLine(workspace ? `/${workspace.name}` : "/");
      } else if (cmd === "whoami") {
        this.appendWebLine("incode-web (browser sandbox)");
      } else if (cmd === "date") {
        this.appendWebLine(new Date().toString());
      } else if (cmd === "ls") {
        const { files } = await api.listFiles();
        this.appendWebLine(
          files.length
            ? files.slice(0, 60).map((f) => f.path).join("  ")
            : "(no files open — open a repository or local folder)"
        );
      } else if (cmd === "cat") {
        if (!arg) return this.appendWebLine("Usage: cat <relative-path>");
        this.appendWebLine((await api.readFile(arg)).content.slice(0, 4000));
      } else if (cmd === "open") {
        if (!arg) return this.appendWebLine("Usage: open <relative-path>");
        await this.callbacks?.onOpenFile?.(arg);
        this.appendWebLine(`Opened ${arg}`);
      } else if (cmd === "status" || (cmd === "git" && rest[0] === "status")) {
        const { entries } = await api.gitStatus();
        this.appendWebLine(
          entries.length ? entries.map((e) => `${e.status}\t${e.path}`).join("\n") : "Working tree clean."
        );
      } else if (cmd === "diff") {
        this.appendWebLine((await api.gitDiff()).diff || "No uncommitted diffs.");
      } else if (cmd === "git" && rest[0] === "log") {
        const { commits } = await api.gitCommits();
        this.appendWebLine(
          commits.length
            ? commits.slice(0, 8).map((c) => `${c.short_sha}  ${c.message} (${c.author})`).join("\n")
            : "No commits found."
        );
      } else {
        this.appendWebLine(`'${cmd}' requires a native OS PTY (Desktop/Android app). Type 'help'.`);
      }
    } catch (err) {
      this.appendWebLine(`error: ${(err as Error).message}`);
    }
  }
}
