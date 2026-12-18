import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { TerminalConnection, api, showcaseBasePrefix } from "../api";

export const TERMINAL_PANE_HTML = `
  <section id="pane-terminal" class="tab-pane">
    <div class="row" style="padding: 6px 10px; background: var(--surface); border-bottom: 1px solid var(--border); overflow-x: auto;">
      <button id="connect-term-btn" class="btn small primary">Connect PTY</button>
      <button class="key-btn" data-term="ls&#13;">ls</button>
      <button class="key-btn" data-term="git status&#13;">git status</button>
      <button class="key-btn" data-term="&#x03;">Ctrl+C</button>
      <button class="key-btn" data-term="&#x09;">Tab</button>
      <button id="runtime-info-btn" class="btn small">PRoot &amp; GGUF</button>
    </div>
    <div id="web-term-notice" class="card" style="display:none; margin:12px;">
      <h3>Browser Web Mode — Terminal Notice</h3>
      <div style="font-size:12.5px; color:var(--muted); line-height:1.5; margin-bottom:10px;">
        Native PTY shells, local <code>libgit2</code> clones, Android <code>PRoot</code> compilers, and on-device <code>llama.cpp</code> execution require the Desktop or Android Incode IDE app.
      </div>
      <a id="web-term-dl-link" href="/#downloads" class="btn small primary" style="display:inline-block; text-decoration:none;">Download Native App</a>
    </div>
    <div id="term-host" class="term-host"></div>
  </section>
`;

/**
 * Manages the monochrome xterm.js terminal, FitAddon geometry sync, and Tauri/WebSocket PTY lifecycle.
 */
export class TerminalController {
  private terminal: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private termConn: TerminalConnection | null = null;

  bindControls(onOpenRuntimeModal: () => void) {
    document.getElementById("connect-term-btn")!.onclick = () => void this.connect();
    document.querySelectorAll<HTMLButtonElement>("[data-term]").forEach((btn) => {
      btn.addEventListener("pointerdown", (e) => e.preventDefault());
      btn.onclick = () => this.termConn?.send(btn.dataset.term ?? "");
    });
    document.getElementById("runtime-info-btn")!.onclick = () => onOpenRuntimeModal();
  }

  enableWebModeBanner() {
    const notice = document.getElementById("web-term-notice");
    const dlLink = document.getElementById("web-term-dl-link") as HTMLAnchorElement | null;
    const connectBtn = document.getElementById("connect-term-btn") as HTMLButtonElement | null;
    if (notice) notice.style.display = "block";
    if (dlLink) dlLink.href = `${showcaseBasePrefix()}/#downloads`;
    if (connectBtn) {
      connectBtn.disabled = true;
      connectBtn.textContent = "Native App Required";
    }
  }

  ensureMounted() {
    if (this.terminal) return;
    const host = document.getElementById("term-host");
    if (!host) return;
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

  syncFit(isActiveTab: boolean) {
    if (!isActiveTab || !this.terminal || !this.fitAddon) return;
    this.fitAddon.fit();
    this.termConn?.resize(this.terminal.cols, this.terminal.rows);
  }

  async connect() {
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
}
