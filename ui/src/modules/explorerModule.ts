import { AstSymbol, FileEntry, GitCommitSummary, GitStatusEntry, RecentWorkspace, WorkspaceInfo, api, escapeHtml } from "../api";
import { getFileIconSvg, getFolderIconSvg } from "./fileIcons";
import { LayoutController } from "./layoutModule";

interface TreeNode {
  name: string;
  path: string;
  dirs: Map<string, TreeNode>;
  files: FileEntry[];
}

export interface ExplorerCallbacks {
  getWorkspace: () => WorkspaceInfo | null;
  getActiveFilePath: () => string | null;
  openFile: (path: string, line?: number) => Promise<void>;
  deleteFile: (path: string) => Promise<void>;
  onCreateFile: (baseDir?: string) => void;
  onCreateFolder: (baseDir?: string) => void;
  onOpenLocalFolder: () => void;
  onOpenGitHub: () => void;
  onOpenRecent: (r: RecentWorkspace) => void;
  onRefreshFiles: () => Promise<void>;
  onJumpToLine: (line: number) => void;
}

export const EXPLORER_VIEW_HTML = `
  <div id="sidebar-explorer" class="sidebar-view active">
    <div class="pane-head">
      <span class="pane-title">Explorer</span>
      <div class="pane-actions">
        <button id="exp-more-btn" class="icon-btn" title="More Actions" aria-label="Explorer actions">
          <span class="codicon codicon-ellipsis"></span>
        </button>
      </div>
    </div>
    <div id="explorer-root-header" class="explorer-root-header" tabindex="0">
      <span class="explorer-root-left">
        <span id="explorer-root-chev" class="codicon codicon-chevron-down"></span>
        <span id="explorer-root-name" class="explorer-root-name">No Folder Opened</span>
      </span>
      <span class="explorer-root-actions" id="explorer-root-actions">
        <button id="new-file-btn" class="icon-btn" title="New File (Ctrl+Alt+N)" aria-label="New File">
          <span class="codicon codicon-new-file"></span>
        </button>
        <button id="new-folder-btn" class="icon-btn" title="New Folder" aria-label="New Folder">
          <span class="codicon codicon-new-folder"></span>
        </button>
        <button id="reindex-btn" class="icon-btn" title="Refresh Explorer" aria-label="Refresh Explorer">
          <span class="codicon codicon-refresh"></span>
        </button>
        <button id="collapse-all-btn" class="icon-btn" title="Collapse Folders in Explorer" aria-label="Collapse All">
          <span class="codicon codicon-collapse-all"></span>
        </button>
      </span>
    </div>
    <div id="files-list" class="explorer-tree" tabindex="0" role="tree" aria-label="File Explorer"></div>
    <div id="explorer-outline" class="explorer-accordion collapsed">
      <button type="button" id="outline-head" class="accordion-head">
        <span class="accordion-head-left">
          <span class="codicon codicon-chevron-right" id="outline-chev"></span>
          <span>Outline</span>
        </span>
        <span class="accordion-count" id="outline-count">0</span>
      </button>
      <div id="outline-body" class="accordion-body">
        <div class="accordion-empty">No symbols in active file.</div>
      </div>
    </div>
    <div id="explorer-timeline" class="explorer-accordion collapsed">
      <button type="button" id="timeline-head" class="accordion-head">
        <span class="accordion-head-left">
          <span class="codicon codicon-chevron-right" id="timeline-chev"></span>
          <span>Timeline</span>
        </span>
        <span class="accordion-count" id="timeline-count">0</span>
      </button>
      <div id="timeline-body" class="accordion-body">
        <div class="accordion-empty">No commits loaded.</div>
      </div>
    </div>
  </div>
`;

export const SEARCH_VIEW_HTML = `
  <div id="sidebar-search" class="sidebar-view">
    <div class="pane-head">
      <span class="pane-title">Search</span>
      <div class="pane-actions">
        <button id="search-clear-btn" class="icon-btn" title="Clear Search Results" aria-label="Clear Search">
          <span class="codicon codicon-clear-all"></span>
        </button>
      </div>
    </div>
    <div class="search-box-wrap">
      <input id="file-filter" placeholder="Search files, symbols, or text..." autocomplete="off" />
    </div>
    <div id="search-results" class="search-results">
      <div class="accordion-empty">Type at least 2 characters to search workspace.</div>
    </div>
  </div>
`;

/**
 * Owns the native-style Explorer file tree (colored icons, Git badges, keyboard nav,
 * context menus, Outline & Timeline accordions) and the dedicated Search sidebar view.
 */
export class ExplorerController {
  private files: FileEntry[] = [];
  private gitStatusMap: Map<string, string> = new Map();
  private recent: RecentWorkspace[] = [];
  private expandedDirs: Set<string> = new Set(["src", "crates", "ui", "docs", "native"]);
  private virtualFolders: Set<string> = new Set();
  private rootExpanded = true;
  private focusedPath: string | null = null;
  private layout: LayoutController;
  private callbacks: ExplorerCallbacks;
  private searchTimer: number | null = null;

  constructor(layout: LayoutController, callbacks: ExplorerCallbacks) {
    this.layout = layout;
    this.callbacks = callbacks;
  }

  bindControls() {
    document.getElementById("explorer-root-header")!.onclick = (e) => {
      if ((e.target as HTMLElement).closest(".explorer-root-actions")) return;
      this.rootExpanded = !this.rootExpanded;
      this.syncRootHeader();
      this.renderTree();
    };
    document.getElementById("new-file-btn")!.onclick = (e) => {
      e.stopPropagation();
      this.callbacks.onCreateFile();
    };
    document.getElementById("new-folder-btn")!.onclick = (e) => {
      e.stopPropagation();
      this.callbacks.onCreateFolder();
    };
    document.getElementById("reindex-btn")!.onclick = async (e) => {
      e.stopPropagation();
      await api.rebuildIndex().catch(() => null);
      await this.callbacks.onRefreshFiles();
      this.layout.toast("Explorer refreshed", "info", 1500);
    };
    document.getElementById("collapse-all-btn")!.onclick = (e) => {
      e.stopPropagation();
      this.expandedDirs.clear();
      this.renderTree();
    };
    document.getElementById("exp-more-btn")!.onclick = (e) => {
      this.layout.showMenu(e.currentTarget as HTMLElement, [
        { label: "New File", shortcut: "Ctrl+Alt+N", action: () => this.callbacks.onCreateFile() },
        { label: "New Folder", action: () => this.callbacks.onCreateFolder() },
        { separator: true },
        { label: "Open Local Folder", shortcut: "Ctrl+O", action: () => this.callbacks.onOpenLocalFolder() },
        { label: "Open GitHub Repository", action: () => this.callbacks.onOpenGitHub() },
        { separator: true },
        { label: "Collapse All Folders", action: () => { this.expandedDirs.clear(); this.renderTree(); } },
        { label: "Refresh Index", action: () => void api.rebuildIndex().then(() => this.callbacks.onRefreshFiles()) },
      ]);
    };

    const toggleAccordion = (sectionId: string, chevId: string, onExpand?: () => void) => {
      const sec = document.getElementById(sectionId)!;
      const collapsed = sec.classList.toggle("collapsed");
      const chev = document.getElementById(chevId);
      if (chev) chev.className = `codicon codicon-chevron-${collapsed ? "right" : "down"}`;
      if (!collapsed) onExpand?.();
    };
    document.getElementById("outline-head")!.onclick = () => toggleAccordion("explorer-outline", "outline-chev");
    document.getElementById("timeline-head")!.onclick = () =>
      toggleAccordion("explorer-timeline", "timeline-chev", () => void this.refreshTimeline());

    const treeEl = document.getElementById("files-list")!;
    treeEl.addEventListener("keydown", (e) => this.handleTreeKey(e));

    const searchInput = document.getElementById("file-filter") as HTMLInputElement;
    searchInput.addEventListener("input", () => {
      if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => void this.runSearch(), 120);
    });
    document.getElementById("search-clear-btn")!.onclick = () => {
      searchInput.value = "";
      document.getElementById("search-results")!.innerHTML =
        `<div class="accordion-empty">Type at least 2 characters to search workspace.</div>`;
    };
  }

  setFiles(files: FileEntry[]) {
    this.files = files;
    this.syncRootHeader();
    this.renderTree();
  }

  setGitStatus(entries: GitStatusEntry[]) {
    this.gitStatusMap.clear();
    for (const entry of entries) {
      this.gitStatusMap.set(entry.path.replace(/\\/g, "/"), entry.status);
    }
    this.renderTree();
  }

  setRecent(recent: RecentWorkspace[]) {
    this.recent = recent;
    if (!this.callbacks.getWorkspace()) this.renderTree();
  }

  addVirtualFolder(folderPath: string) {
    const clean = folderPath.trim().replace(/^\/+|\/+$/g, "");
    if (!clean) return;
    this.virtualFolders.add(clean);
    this.expandedDirs.add(clean);
    this.renderTree();
  }

  revealFile(filePath: string) {
    const parts = filePath.split("/");
    parts.pop();
    let prefix = "";
    for (const p of parts) {
      prefix = prefix ? `${prefix}/${p}` : p;
      this.expandedDirs.add(prefix);
    }
    this.focusedPath = filePath;
    this.renderTree();
  }

  syncRootHeader() {
    const ws = this.callbacks.getWorkspace();
    const nameEl = document.getElementById("explorer-root-name");
    const chevEl = document.getElementById("explorer-root-chev");
    const actionsEl = document.getElementById("explorer-root-actions");
    if (nameEl) nameEl.textContent = ws ? ws.name : "No Folder Opened";
    if (chevEl) chevEl.className = `codicon codicon-chevron-${this.rootExpanded ? "down" : "right"}`;
    if (actionsEl) actionsEl.classList.toggle("always-visible", Boolean(ws));
  }

  renderOutline(symbols: AstSymbol[]) {
    const body = document.getElementById("outline-body");
    const count = document.getElementById("outline-count");
    if (!body || !count) return;
    count.textContent = String(symbols.length);
    if (!symbols.length) {
      body.innerHTML = `<div class="accordion-empty">No symbols in active file.</div>`;
      return;
    }
    body.innerHTML = "";
    for (const sym of symbols) {
      const row = document.createElement("div");
      row.className = "tree-row";
      row.style.paddingLeft = "18px";
      row.innerHTML = `<span class="tree-main"><span class="codicon codicon-symbol-${sym.kind.toLowerCase().includes("fn") || sym.kind.toLowerCase().includes("func") ? "method" : "class"}" style="color:#4daafc;font-size:13px;"></span><span class="tree-label">${escapeHtml(sym.name)}</span></span><span style="color:var(--ide-text-muted);font-size:11px;">:${sym.start_line}</span>`;
      row.onclick = () => this.callbacks.onJumpToLine(sym.start_line);
      body.appendChild(row);
    }
  }

  async refreshTimeline() {
    const body = document.getElementById("timeline-body");
    const count = document.getElementById("timeline-count");
    if (!body || !count) return;
    if (!this.callbacks.getWorkspace()) {
      count.textContent = "0";
      body.innerHTML = `<div class="accordion-empty">No repository open.</div>`;
      return;
    }
    try {
      const { commits } = await api.gitCommits();
      this.renderTimelineCommits(commits);
    } catch {
      count.textContent = "0";
      body.innerHTML = `<div class="accordion-empty">No commits loaded.</div>`;
    }
  }

  private renderTimelineCommits(commits: GitCommitSummary[]) {
    const body = document.getElementById("timeline-body");
    const count = document.getElementById("timeline-count");
    if (!body || !count) return;
    count.textContent = String(commits.length);
    if (!commits.length) {
      body.innerHTML = `<div class="accordion-empty">No commits loaded.</div>`;
      return;
    }
    body.innerHTML = "";
    for (const c of commits.slice(0, 14)) {
      const row = document.createElement("div");
      row.className = "tree-row";
      row.style.paddingLeft = "18px";
      row.title = `${c.short_sha} · ${c.message} (${c.author})`;
      row.innerHTML = `<span class="tree-main"><span class="codicon codicon-git-commit" style="color:var(--ide-text-muted);font-size:13px;"></span><span class="tree-label">${escapeHtml(c.message)}</span></span><span style="color:var(--ide-text-muted);font-size:10.5px;">${escapeHtml(c.short_sha)}</span>`;
      body.appendChild(row);
    }
  }

  renderTree() {
    const list = document.getElementById("files-list");
    if (!list) return;
    list.innerHTML = "";
    const ws = this.callbacks.getWorkspace();
    this.syncRootHeader();

    if (!ws) {
      const recentHtml = this.recent.length
        ? `<div class="explorer-empty-recent"><div class="tree-section-label" style="padding:4px 0 2px;">Recent</div>${this.recent
            .slice(0, 4)
            .map(
              (r, i) =>
                `<button type="button" class="welcome-recent-item" data-recent-idx="${i}"><span>${escapeHtml(r.name)}</span><span class="welcome-recent-mode">${r.mode === "direct_git_hub" ? "GitHub" : "Local"}</span></button>`
            )
            .join("")}</div>`
        : "";
      list.innerHTML = `
        <div class="explorer-empty">
          <span>You have not yet opened a folder.</span>
          <button id="exp-open-dir" class="btn primary block">Open Folder</button>
          <button id="exp-open-gh" class="btn block">Open GitHub Repository</button>
          ${recentHtml}
        </div>
      `;
      document.getElementById("exp-open-dir")?.addEventListener("click", () => this.callbacks.onOpenLocalFolder());
      document.getElementById("exp-open-gh")?.addEventListener("click", () => this.callbacks.onOpenGitHub());
      list.querySelectorAll<HTMLButtonElement>("[data-recent-idx]").forEach((btn) => {
        btn.onclick = () => {
          const r = this.recent[Number(btn.dataset.recentIdx)];
          if (r) this.callbacks.onOpenRecent(r);
        };
      });
      return;
    }

    if (!this.rootExpanded) return;

    const root: TreeNode = { name: "", path: "", dirs: new Map(), files: [] };
    const ensureDir = (dirPath: string) => {
      let cur = root;
      let prefix = "";
      for (const dir of dirPath.split("/").filter(Boolean)) {
        prefix = prefix ? `${prefix}/${dir}` : dir;
        if (!cur.dirs.has(dir)) {
          cur.dirs.set(dir, { name: dir, path: prefix, dirs: new Map(), files: [] });
        }
        cur = cur.dirs.get(dir)!;
      }
      return cur;
    };
    for (const vf of this.virtualFolders) ensureDir(vf);
    for (const f of this.files.slice(0, 600)) {
      const parts = f.path.split("/");
      parts.pop();
      ensureDir(parts.join("/")).files.push(f);
    }

    this.appendTreeNode(list, root, 0);
  }

  private appendTreeNode(container: HTMLElement, node: TreeNode, depth: number) {
    for (const dir of Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name))) {
      const expanded = this.expandedDirs.has(dir.path);
      const row = document.createElement("div");
      row.className = `tree-row is-folder${this.focusedPath === dir.path ? " is-focused" : ""}`;
      row.dataset.path = dir.path;
      row.dataset.kind = "dir";
      row.setAttribute("role", "treeitem");
      row.setAttribute("aria-expanded", String(expanded));
      row.style.paddingLeft = `${8 + depth * 12}px`;
      row.innerHTML = `<span class="tree-main"><span class="tree-chevron"><span class="codicon codicon-chevron-${expanded ? "down" : "right"}"></span></span><span class="file-icon">${getFolderIconSvg(expanded)}</span><span class="tree-label">${escapeHtml(dir.name)}</span></span>`;
      row.onclick = () => {
        this.focusedPath = dir.path;
        if (this.expandedDirs.has(dir.path)) this.expandedDirs.delete(dir.path);
        else this.expandedDirs.add(dir.path);
        this.renderTree();
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        this.layout.showContextMenu(e.clientX, e.clientY, [
          { label: "New File...", action: () => this.callbacks.onCreateFile(dir.path) },
          { label: "New Folder...", action: () => this.callbacks.onCreateFolder(dir.path) },
          { separator: true },
          { label: "Copy Path", action: () => void navigator.clipboard?.writeText(dir.path) },
          { label: expanded ? "Collapse Folder" : "Expand Folder", action: () => row.click() },
        ]);
      };
      container.appendChild(row);
      if (expanded) this.appendTreeNode(container, dir, depth + 1);
    }

    const activePath = this.callbacks.getActiveFilePath();
    for (const file of node.files.sort((a, b) => a.path.localeCompare(b.path))) {
      const label = file.path.split("/").pop() ?? file.path;
      const status = this.gitStatusMap.get(file.path) ?? (file.dirty ? "M" : "");
      const statusClass =
        status.toLowerCase().includes("a") || status.toLowerCase().includes("u")
          ? "added"
          : status.toLowerCase().includes("d")
          ? "deleted"
          : status
          ? "modified"
          : "";
      const statusGlyph = statusClass === "added" ? "U" : statusClass === "deleted" ? "D" : status ? "M" : "";
      const row = document.createElement("div");
      const isSelected = activePath === file.path;
      const isFocused = this.focusedPath === file.path;
      row.className = `tree-row${isSelected ? " is-selected" : ""}${isFocused ? " is-focused" : ""}${file.dirty ? " is-dirty" : ""}`;
      row.dataset.path = file.path;
      row.dataset.kind = "file";
      row.setAttribute("role", "treeitem");
      row.setAttribute("aria-selected", String(isSelected));
      row.style.paddingLeft = `${8 + depth * 12}px`;
      row.title = file.path;
      row.innerHTML = `<span class="tree-main"><span class="tree-chevron spacer"></span><span class="file-icon">${getFileIconSvg(file.path)}</span><span class="tree-label">${escapeHtml(label)}</span></span>${statusGlyph ? `<span class="tree-git-badge ${statusClass}">${statusGlyph}</span>` : ""}`;
      row.onclick = () => {
        this.focusedPath = file.path;
        void this.callbacks.openFile(file.path);
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        this.layout.showContextMenu(e.clientX, e.clientY, [
          { label: "Open File", action: () => void this.callbacks.openFile(file.path) },
          { label: "Copy Relative Path", action: () => void navigator.clipboard?.writeText(file.path) },
          { separator: true },
          { label: "Delete File", action: () => void this.callbacks.deleteFile(file.path) },
        ]);
      };
      container.appendChild(row);
    }
  }

  private handleTreeKey(e: KeyboardEvent) {
    const rows = Array.from(document.querySelectorAll<HTMLElement>("#files-list .tree-row[data-path]"));
    if (!rows.length) return;
    const idx = rows.findIndex((r) => r.dataset.path === this.focusedPath);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = rows[Math.min(rows.length - 1, idx + 1)];
      this.focusedPath = next.dataset.path ?? null;
      this.renderTree();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = rows[Math.max(0, idx <= 0 ? 0 : idx - 1)];
      this.focusedPath = prev.dataset.path ?? null;
      this.renderTree();
    } else if (e.key === "ArrowRight" && idx >= 0) {
      const row = rows[idx];
      if (row.dataset.kind === "dir" && row.dataset.path) {
        e.preventDefault();
        this.expandedDirs.add(row.dataset.path);
        this.renderTree();
      }
    } else if (e.key === "ArrowLeft" && idx >= 0) {
      const row = rows[idx];
      if (row.dataset.kind === "dir" && row.dataset.path) {
        e.preventDefault();
        this.expandedDirs.delete(row.dataset.path);
        this.renderTree();
      }
    } else if (e.key === "Enter" && idx >= 0) {
      e.preventDefault();
      rows[idx].click();
    }
  }

  private async runSearch() {
    const q = (document.getElementById("file-filter") as HTMLInputElement).value.trim();
    const out = document.getElementById("search-results");
    if (!out) return;
    if (!q) {
      out.innerHTML = `<div class="accordion-empty">Type at least 2 characters to search workspace.</div>`;
      return;
    }
    if (!this.callbacks.getWorkspace()) {
      out.innerHTML = `<div class="accordion-empty">Open a repository or folder first.</div>`;
      return;
    }
    out.innerHTML = "";
    const fileHits = this.files.filter((f) => f.path.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
    if (fileHits.length) {
      out.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Files (${fileHits.length})</div>`);
      for (const f of fileHits) {
        const row = document.createElement("div");
        row.className = "tree-row";
        row.style.paddingLeft = "12px";
        row.innerHTML = `<span class="tree-main"><span class="file-icon">${getFileIconSvg(f.path)}</span><span class="tree-label">${escapeHtml(f.path)}</span></span>`;
        row.onclick = () => void this.callbacks.openFile(f.path);
        out.appendChild(row);
      }
    }
    if (q.length >= 2) {
      const [syms, matches] = await Promise.all([
        api.searchSymbols(q).catch(() => ({ symbols: [] })),
        api.searchText(q).catch(() => ({ matches: [] })),
      ]);
      if (syms.symbols.length) {
        out.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Symbols (${syms.symbols.length})</div>`);
        for (const s of syms.symbols) {
          const row = document.createElement("div");
          row.className = "tree-row";
          row.style.paddingLeft = "12px";
          row.innerHTML = `<span class="tree-main"><span class="codicon codicon-symbol-method" style="color:#4daafc;font-size:13px;"></span><span class="tree-label"><b>${escapeHtml(s.name)}</b> <span style="color:var(--ide-text-muted)">${escapeHtml(s.file_path)}:${s.start_line}</span></span></span>`;
          row.onclick = () => void this.callbacks.openFile(s.file_path, s.start_line);
          out.appendChild(row);
        }
      }
      if (matches.matches.length) {
        out.insertAdjacentHTML("beforeend", `<div class="tree-section-label">Text Matches (${matches.matches.length})</div>`);
        for (const m of matches.matches.slice(0, 40)) {
          const row = document.createElement("div");
          row.className = "tree-row";
          row.style.paddingLeft = "12px";
          row.innerHTML = `<span class="tree-main"><span class="tree-label">${escapeHtml(m.path)}:${m.line} <span class="search-match-preview">${escapeHtml(m.preview)}</span></span></span>`;
          row.onclick = () => void this.callbacks.openFile(m.path, m.line);
          out.appendChild(row);
        }
      }
    }
    if (!out.children.length) {
      out.innerHTML = `<div class="accordion-empty">No matches for "${escapeHtml(q)}".</div>`;
    }
  }
}
