import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { TerminalConnection, api, showcaseBasePrefix } from "../api";

export const TERMINAL_PANE_HTML = `
  <section id="pane-terminal" class="tab-pane">
    <div class="term-tabs">
      <div class="row" style="gap:0;">
        <button class="term-tab-btn active" data-termtab="shell">Terminal</button>
        <button class="term-tab-btn" data-termtab="output">Output</button>
        <button class="term-tab-btn" data-termtab="diff">Git Diff</button>
      </div>
      <div class="row" style="gap:2px;">
        <button id="term-connect-group" class="pill" style="font-size:11px;padding:2px 7px;">Attach PTY</button>
        <button id="term-clear-btn" class="icon-btn" title="Clear Console" style="width:22px;height:22px;">
          <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
        </button>
        <button id="runtime-info-btn" class="icon-btn" title="Runtime, SSH &amp; GGUF" style="width:22px;height:22px;">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3"/></svg>
        </button>
        <button id="term-close-btn" class="icon-btn" title="Hide Panel (Ctrl+J)" style="width:22px;height:22px;">
          <svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
    </div>

    <div id="term-view-shell" class="term-panel-view active">
      <div id="web-shell-wrap" class="term-panel-view" style="display:none;">
        <div class="web-shell">
          <div id="web-shell-out" class="web-shell-out"></div>
          <div class="web-shell-prompt">
            <span>incode-web $</span>
            <input id="web-shell-input" placeholder="help | ls | cat README.md | status | diff | git log | clear" autocomplete="off" spellcheck="false" />
          </div>
        </div>
      </div>
      <div id="native-pty-wrap" class="term-panel-view active">
        <div id="term-host" class="term-host"></div>
      </div>
    </div>

    <div id="term-view-output" class="term-panel-view">
      <pre id="term-output-log" class="term-output-pre">Incode IDE ready.\n</pre>
    </div>

    <div id="term-view-diff" class="term-panel-view">
      <pre id="term-diff-log" class="term-output-pre">No uncommitted changes.</pre>
    </div>
  </section>
`;

export interface TerminalCallbacks {
  onOpenRuntimeModal: () => void;
  onOpenFile?: (path: string) => Promise<void>;
  onToggleCollapse?: () => void;
}

/**
 * Antigravity-style bottom panel: Terminal (real OS PTY on native/bridge, interactive safe console on Web),
 * Output log stream, and live Git Diff view.
 */
export class TerminalController {
  private terminal: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private termConn: TerminalConnection | null = null;
  private webMode = false;
  private activePanel: "shell" | "output" | "diff" = "shell";
  private callbacks: TerminalCallbacks | null = null;
  private history: string[] = [];
  private historyIdx = -1;

  bindControls(callbacks: TerminalCallbacks) {
    this.callbacks = callbacks;

    document.querySelectorAll<HTMLButtonElement>("[data-termtab]").forEach((btn) => {
      btn.onclick = () => this.switchPanelTab(btn.dataset.termtab as "shell" | "output" | "diff");
    });

    document.getElementById("term-connect-group")!.onclick = () => {
      if (this.webMode) location.href = `${showcaseBasePrefix()}/landing.html#downloads`;
      else void this.connect();
    };
    document.getElementById("term-clear-btn")!.onclick = () => this.clearActive();
    document.getElementById("runtime-info-btn")!.onclick = () => callbacks.onOpenRuntimeModal();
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
    const connectBtn = document.getElementById("term-connect-group") as HTMLButtonElement | null;

    if (nativeWrap) {
      nativeWrap.classList.remove("active");
      nativeWrap.style.display = "none";
    }
    if (webWrap) {
      webWrap.style.display = "flex";
      webWrap.classList.add("active");
    }
    if (connectBtn) {
      connectBtn.textContent = "Get App";
      connectBtn.title = "Native OS PTY & compilers require the Desktop or Android app";
    }

    const out = document.getElementById("web-shell-out");
    if (out && !out.textContent?.trim()) {
      this.appendWebLine("Incode Web Console · browser sandbox (native PTY available in Desktop/Android app)");
      this.appendWebLine("Type 'help' for commands: ls, cat, open, status, diff, git log, clear.");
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
      fontSize: 12.5,
      theme: {
        background: "#181818",
        foreground: "#e4e4e7",
        cursor: "#ffffff",
        selectionBackground: "#333338",
      },
    });
    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.open(host);
    this.fitAddon.fit();
    this.terminal.writeln("Incode PTY ready. Click 'Attach PTY' to start shell.");
    this.terminal.onData((data) => {
      this.termConn?.send(data);
    });
  }

  syncFit(isActiveTab: boolean) {
    if (this.webMode || !isActiveTab || !this.terminal || !this.fitAddon) return;
    this.fitAddon.fit();
    this.termConn?.resize(this.terminal.cols, this.terminal.rows);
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

  private switchPanelTab(tab: "shell" | "output" | "diff") {
    this.activePanel = tab;
    document.querySelectorAll<HTMLButtonElement>("[data-termtab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.termtab === tab);
    });
    document.getElementById("term-view-shell")?.classList.toggle("active", tab === "shell");
    document.getElementById("term-view-output")?.classList.toggle("active", tab === "output");
    document.getElementById("term-view-diff")?.classList.toggle("active", tab === "diff");
    if (tab === "diff") void this.refreshDiffPanel();
    if (tab === "shell") this.syncFit(true);
  }

  private clearActive() {
    if (this.activePanel === "output") {
      const pre = document.getElementById("term-output-log");
      if (pre) pre.textContent = "";
    } else if (this.activePanel === "shell") {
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
    out.textContent = `${out.textContent ?? ""}${text}\n`;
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
        this.appendWebLine(files.length ? files.slice(0, 60).map((f) => f.path).join("  ") : "(no files open — open a repo or local folder)");
      } else if (cmd === "cat") {
        if (!arg) return this.appendWebLine("Usage: cat <relative-path>");
        this.appendWebLine((await api.readFile(arg)).content.slice(0, 4000));
      } else if (cmd === "open") {
        if (!arg) return this.appendWebLine("Usage: open <relative-path>");
        await this.callbacks?.onOpenFile?.(arg);
        this.appendWebLine(`Opened ${arg}`);
      } else if (cmd === "status" || (cmd === "git" && rest[0] === "status")) {
        const { entries } = await api.gitStatus();
        this.appendWebLine(entries.length ? entries.map((e) => `${e.status}\t${e.path}`).join("\n") : "Working tree clean.");
      } else if (cmd === "diff") {
        this.appendWebLine((await api.gitDiff()).diff || "No uncommitted diffs.");
      } else if (cmd === "git" && rest[0] === "log") {
        const { commits } = await api.gitCommits();
        this.appendWebLine(commits.length ? commits.slice(0, 8).map((c) => `${c.short_sha}  ${c.message} (${c.author})`).join("\n") : "No commits found.");
      } else {
        this.appendWebLine(`'${cmd}' requires a native OS PTY (use Desktop/Android app). Type 'help'.`);
      }
    } catch (err) {
      this.appendWebLine(`error: ${(err as Error).message}`);
    }
  }
}
