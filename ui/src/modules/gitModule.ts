import { GitStatusEntry, RecentWorkspace, WorkspaceInfo, api, escapeHtml } from "../api";

export const GIT_PANE_HTML = `
  <div id="sidebar-git" class="sidebar-view">
    <div class="pane-head">
      <span class="pane-title">Source Control</span>
      <div class="pane-actions">
        <button type="button" id="refresh-git-btn" class="icon-btn" title="Refresh Git Status" aria-label="Refresh Git">
          <span class="codicon codicon-refresh"></span>
        </button>
        <button type="button" id="pull-btn" class="icon-btn" title="Pull Remote Changes" aria-label="Pull">
          <span class="codicon codicon-cloud-download"></span>
        </button>
      </div>
    </div>
    <div class="scm-scroll">
      <div class="scm-section">
        <div class="scm-section-title">Open GitHub Repository</div>
        <div class="col" style="gap:5px;">
          <input id="gh-owner" placeholder="Owner (e.g. inbox-hasibur)" />
          <input id="gh-repo" placeholder="Repo (e.g. Incode-IDE)" />
          <input id="gh-branch" placeholder="Branch (optional)" />
          <select id="gh-mode">
            <option value="direct">Direct GitHub (Zero Storage)</option>
            <option value="local">Local Storage (libgit2 Clone)</option>
          </select>
          <button type="button" id="open-gh-btn" class="btn primary block">Open GitHub Repo</button>
          <button type="button" id="upgrade-local-btn" class="btn block" style="display:none;">Clone Locally (Upgrade)</button>
        </div>
      </div>

      <div class="scm-section">
        <div class="scm-section-title">Open Local Folder</div>
        <div class="row" style="gap:4px;">
          <input id="local-path-input" placeholder="Path on device..." />
          <button type="button" id="open-local-btn" class="btn">Open</button>
        </div>
      </div>

      <div class="scm-section" id="recent-repos-card" style="display:none;">
        <div class="scm-section-title">Recent</div>
        <div id="recent-repos-list" class="col" style="gap:2px;"></div>
      </div>

      <div class="scm-section">
        <div class="scm-section-title">Branch &amp; Changes</div>
        <div class="row" style="gap:4px;">
          <select id="branch-select"><option value="">Branch...</option></select>
          <button type="button" id="new-branch-btn" class="icon-btn" title="Create Branch">
            <span class="codicon codicon-add"></span>
          </button>
        </div>
        <textarea id="commit-msg" rows="2" placeholder="Message (commit changes)..."></textarea>
        <div class="row" style="gap:4px;">
          <button type="button" id="draft-commit-btn" class="btn small">Draft</button>
          <button type="button" id="commit-btn" class="btn small primary" style="flex:1;">Commit</button>
          <button type="button" id="commit-push-btn" class="btn small">Push</button>
        </div>
        <div id="git-status-list" class="col" style="gap:1px;"></div>
      </div>

      <div class="scm-section">
        <div class="scm-section-title">Diff Preview</div>
        <pre id="git-diff-preview" class="scm-diff-box">No diff loaded.</pre>
      </div>

      <div class="scm-section">
        <div class="scm-section-title">Recent Commits</div>
        <div id="git-commits-list" class="col" style="gap:2px;"></div>
      </div>
    </div>
  </div>
`;

export interface GitCallbacks {
  getWorkspace: () => WorkspaceInfo | null;
  setWorkspace: (ws: WorkspaceInfo) => void;
  resetBuffers: (ws?: WorkspaceInfo | null) => void;
  refreshAll: () => Promise<void>;
  switchSidebar: (view: "explorer" | "search" | "git") => void;
  onStatusUpdated: (entries: GitStatusEntry[], branch: string) => void;
  onRecentUpdated: (recent: RecentWorkspace[]) => void;
  onOpenFile: (path: string) => void;
  appendSystemNote: (text: string) => void;
  notify: (msg: string, kind?: "info" | "ok" | "warn" | "err") => void;
}

/**
 * Source Control sidebar controller: Two-Mode GitHub Direct / Local Clone opening,
 * branch switching, pull, commit/push, recent workspaces, and live status sync.
 */
export class GitController {
  private callbacks: GitCallbacks;
  private webMode = false;

  constructor(callbacks: GitCallbacks) {
    this.callbacks = callbacks;
  }

  enableWebModeHints() {
    this.webMode = true;
    const input = document.getElementById("local-path-input") as HTMLInputElement | null;
    const btn = document.getElementById("open-local-btn") as HTMLButtonElement | null;
    if (input) {
      input.placeholder = "Chrome/Edge folder picker";
      input.readOnly = true;
    }
    if (btn) btn.textContent = "Pick";
  }

  bindControls() {
    document.getElementById("open-gh-btn")!.onclick = () => void this.handleOpenGitHub();
    document.getElementById("open-local-btn")!.onclick = () => void this.handleOpenLocal();
    document.getElementById("upgrade-local-btn")!.onclick = async () => {
      try {
        const ws = (await api.upgradeToLocal()).workspace;
        this.callbacks.setWorkspace(ws);
        this.callbacks.resetBuffers(ws);
        await this.callbacks.refreshAll();
        this.callbacks.appendSystemNote("Upgraded Direct GitHub workspace to Local Storage clone.");
      } catch (err) {
        this.callbacks.notify((err as Error).message, "err");
      }
    };

    document.getElementById("branch-select")!.onchange = async (e) => {
      const branch = (e.target as HTMLSelectElement).value;
      if (!branch) return;
      try {
        this.callbacks.setWorkspace((await api.gitCheckout(branch, false)).workspace);
        await this.callbacks.refreshAll();
      } catch (err) {
        this.callbacks.notify((err as Error).message, "err");
      }
    };

    document.getElementById("new-branch-btn")!.onclick = async () => {
      const branch = prompt("New branch name:");
      if (!branch?.trim()) return;
      try {
        this.callbacks.setWorkspace((await api.gitCheckout(branch.trim(), true)).workspace);
        await this.callbacks.refreshAll();
      } catch (err) {
        this.callbacks.notify((err as Error).message, "err");
      }
    };

    document.getElementById("pull-btn")!.onclick = async () => {
      try {
        const res = await api.gitPull();
        this.callbacks.appendSystemNote(res.message);
        this.callbacks.notify(res.message, "ok");
        await this.callbacks.refreshAll();
      } catch (err) {
        this.callbacks.notify((err as Error).message, "err");
      }
    };

    document.getElementById("draft-commit-btn")!.onclick = async () => {
      try {
        const res = await api.gitCommitDraft();
        (document.getElementById("commit-msg") as HTMLTextAreaElement).value = res.message;
      } catch (err) {
        this.callbacks.notify((err as Error).message, "err");
      }
    };

    document.getElementById("commit-btn")!.onclick = () => void this.handleCommit(false);
    document.getElementById("commit-push-btn")!.onclick = () => void this.handleCommit(true);
    document.getElementById("refresh-git-btn")!.onclick = () => void this.refreshGit();
  }

  async openRecentRepo(r: RecentWorkspace) {
    try {
      let ws: WorkspaceInfo | null = null;
      if (r.local_path && r.mode === "local_storage") {
        ws = (await api.openLocal(r.local_path)).workspace;
      } else if (r.owner && r.repo) {
        ws = (
          await api.openGitHub({
            owner: r.owner,
            repo: r.repo,
            branch: r.branch ?? undefined,
            local_clone: r.mode === "local_storage",
            shallow: true,
          })
        ).workspace;
      }
      if (ws) {
        this.callbacks.setWorkspace(ws);
        this.callbacks.resetBuffers(ws);
        await this.callbacks.refreshAll();
        this.callbacks.switchSidebar("explorer");
      }
    } catch (err) {
      this.callbacks.notify((err as Error).message, "err");
    }
  }

  async refreshRecentRepos() {
    const card = document.getElementById("recent-repos-card");
    const list = document.getElementById("recent-repos-list");
    if (!card || !list) return;
    try {
      const { recent } = await api.recentWorkspaces();
      this.callbacks.onRecentUpdated(recent);
      if (!recent.length) {
        card.style.display = "none";
        return;
      }
      card.style.display = "flex";
      list.innerHTML = "";
      for (const r of recent) {
        const item = document.createElement("div");
        item.className = "scm-status-row";
        const modeLabel = r.mode === "direct_git_hub" ? "Direct" : "Local";
        item.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(r.name)}</span><span class="badge">${modeLabel}</span>`;
        item.onclick = () => void this.openRecentRepo(r);
        list.appendChild(item);
      }
    } catch {
      card.style.display = "none";
      this.callbacks.onRecentUpdated([]);
    }
  }

  async refreshGit() {
    const ws = this.callbacks.getWorkspace();
    if (!ws) {
      this.callbacks.onStatusUpdated([], "");
      return;
    }
    try {
      const [statusRes, diffRes, branchRes, commitsRes] = await Promise.all([
        api.gitStatus(),
        api.gitDiff(),
        api.gitBranches().catch(() => ({ branches: [] })),
        api.gitCommits().catch(() => ({ commits: [] })),
      ]);
      const activeBranch =
        branchRes.branches.find((b) => b.is_current)?.name ?? ws.repo_ref?.branch ?? "";
      this.callbacks.onStatusUpdated(statusRes.entries, activeBranch);

      const branchSel = document.getElementById("branch-select") as HTMLSelectElement;
      branchSel.innerHTML = branchRes.branches.length
        ? branchRes.branches
            .map(
              (b) =>
                `<option value="${escapeHtml(b.name)}" ${b.is_current ? "selected" : ""}>${escapeHtml(b.name)}</option>`
            )
            .join("")
        : `<option value="">${escapeHtml(activeBranch || "Branch...")}</option>`;

      const list = document.getElementById("git-status-list")!;
      list.innerHTML = statusRes.entries.length
        ? statusRes.entries
            .map(
              (e) =>
                `<div class="scm-status-row" data-scm-open="${escapeHtml(e.path)}"><span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(e.path)}</span><span class="tree-git-badge modified">${escapeHtml(e.status)}</span></div>`
            )
            .join("")
        : `<span style="font-size:12px;color:var(--ide-text-muted);">Working tree clean.</span>`;
      list.querySelectorAll<HTMLElement>("[data-scm-open]").forEach((row) => {
        row.onclick = () => {
          if (row.dataset.scmOpen) this.callbacks.onOpenFile(row.dataset.scmOpen);
        };
      });

      document.getElementById("git-diff-preview")!.textContent =
        diffRes.diff || "No uncommitted diffs.";

      const commitsEl = document.getElementById("git-commits-list")!;
      commitsEl.innerHTML = commitsRes.commits.length
        ? commitsRes.commits
            .slice(0, 8)
            .map(
              (c) =>
                `<div class="scm-status-row" title="${escapeHtml(c.message)}"><span style="overflow:hidden;text-overflow:ellipsis;"><span style="color:var(--ide-text-muted)">${escapeHtml(c.short_sha)}</span> ${escapeHtml(c.message)}</span></div>`
            )
            .join("")
        : `<span style="font-size:12px;color:var(--ide-text-muted);">No commits loaded.</span>`;
    } catch {
      this.callbacks.onStatusUpdated([], ws.repo_ref?.branch ?? "");
    }
  }

  private async handleOpenGitHub() {
    const owner = (document.getElementById("gh-owner") as HTMLInputElement).value.trim();
    const repo = (document.getElementById("gh-repo") as HTMLInputElement).value.trim();
    const branch = (document.getElementById("gh-branch") as HTMLInputElement).value.trim();
    const local_clone = (document.getElementById("gh-mode") as HTMLSelectElement).value === "local";
    if (!owner || !repo) return this.callbacks.notify("Enter GitHub owner and repository name.", "warn");
    try {
      const res = await api.openGitHub({
        owner,
        repo,
        branch: branch || undefined,
        local_clone,
        shallow: true,
      });
      this.callbacks.setWorkspace(res.workspace);
      this.callbacks.resetBuffers(res.workspace);
      await this.callbacks.refreshAll();
      this.callbacks.switchSidebar("explorer");
      this.callbacks.notify(`Opened ${res.workspace.name}`, "ok");
    } catch (err) {
      this.callbacks.notify((err as Error).message, "err");
    }
  }

  private async handleOpenLocal() {
    const path = (document.getElementById("local-path-input") as HTMLInputElement).value.trim();
    if (!this.webMode && !path) return;
    try {
      const ws = (await api.openLocal(path || ".")).workspace;
      this.callbacks.setWorkspace(ws);
      this.callbacks.resetBuffers(ws);
      await this.callbacks.refreshAll();
      this.callbacks.switchSidebar("explorer");
      this.callbacks.notify(`Opened ${ws.name}`, "ok");
    } catch (err) {
      this.callbacks.notify((err as Error).message, "err");
    }
  }

  private async handleCommit(push: boolean) {
    const msg = (document.getElementById("commit-msg") as HTMLTextAreaElement).value.trim();
    if (!msg) return this.callbacks.notify("Enter a commit message.", "warn");
    const isDirect = this.callbacks.getWorkspace()?.mode === "direct_git_hub";
    if (
      (push || isDirect) &&
      !confirm(isDirect ? "Commit directly to remote GitHub branch?" : "Commit and push to origin remote?")
    ) {
      return;
    }
    try {
      const res = await api.gitCommit(msg, undefined, push);
      (document.getElementById("commit-msg") as HTMLTextAreaElement).value = "";
      this.callbacks.appendSystemNote(res.message);
      this.callbacks.notify(res.message, "ok");
      await this.callbacks.refreshAll();
    } catch (err) {
      this.callbacks.notify((err as Error).message, "err");
    }
  }
}
