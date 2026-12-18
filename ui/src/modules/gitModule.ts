import { WorkspaceInfo, api, escapeHtml } from "../api";

export const GIT_PANE_HTML = `
  <section id="pane-git" class="tab-pane">
    <div class="scroll-col">
      <div class="card">
        <h3>Open GitHub Repository (Two-Mode)</h3>
        <div class="col">
          <div class="row">
            <input id="gh-owner" placeholder="Owner (e.g. inbox-hasibur)" />
            <input id="gh-repo" placeholder="Repo (e.g. Incode-IDE)" />
          </div>
          <div class="row">
            <input id="gh-branch" placeholder="Branch (optional)" />
            <select id="gh-mode">
              <option value="direct">Direct GitHub (Zero Storage)</option>
              <option value="local">Local Storage (libgit2 Clone)</option>
            </select>
          </div>
          <button id="open-gh-btn" class="btn primary">Open GitHub Repo</button>
          <button id="upgrade-local-btn" class="btn" style="display:none;">Clone Locally (Upgrade from Direct Mode)</button>
        </div>
      </div>
      <div class="card">
        <h3>Open Local Directory</h3>
        <div class="row">
          <input id="local-path-input" placeholder="Path on device (e.g. C:\\... or /data/...)" />
          <button id="open-local-btn" class="btn">Open</button>
        </div>
      </div>
      <div class="card" id="recent-repos-card" style="display:none;">
        <h3>Recent Repositories</h3>
        <div id="recent-repos-list" class="col"></div>
      </div>
      <div class="card">
        <h3>Branch, Sync &amp; Commit</h3>
        <div class="row" style="margin-bottom:8px;">
          <select id="branch-select"><option value="">Branch...</option></select>
          <button id="new-branch-btn" class="btn small">+ Branch</button>
          <button id="pull-btn" class="btn small">Pull</button>
        </div>
        <div id="git-status-list" class="col" style="margin-bottom:8px;"></div>
        <textarea id="commit-msg" rows="2" placeholder="Commit message..."></textarea>
        <div class="row" style="margin-top:8px;">
          <button id="draft-commit-btn" class="btn small">Draft</button>
          <button id="commit-btn" class="btn primary">Commit</button>
          <button id="commit-push-btn" class="btn">Commit &amp; Push</button>
          <button id="refresh-git-btn" class="btn">Refresh</button>
        </div>
        <pre id="git-diff-preview" class="diff-box" style="margin-top:8px; max-height: 220px;">No diff loaded.</pre>
        <div id="git-commits-list" class="col" style="margin-top:8px;"></div>
      </div>
    </div>
  </section>
`;

export interface GitCallbacks {
  getWorkspace: () => WorkspaceInfo | null;
  setWorkspace: (ws: WorkspaceInfo) => void;
  resetBuffers: (ws?: WorkspaceInfo | null) => void;
  refreshAll: () => Promise<void>;
  switchTab: (tab: "agent" | "code" | "files" | "git" | "terminal") => void;
  appendSystemNote: (text: string) => void;
}

/**
 * Coordinates repository opening (Direct GitHub / Local Clone), branch switching, commits, diffs, and recent repos.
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
      input.placeholder = "Chrome / Edge: click Pick Folder (no text path needed)";
      input.readOnly = true;
    }
    if (btn) btn.textContent = "Pick Folder";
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
        alert((err as Error).message);
      }
    };

    document.getElementById("branch-select")!.onchange = async (e) => {
      const branch = (e.target as HTMLSelectElement).value;
      if (!branch) return;
      try {
        this.callbacks.setWorkspace((await api.gitCheckout(branch, false)).workspace);
        await this.callbacks.refreshAll();
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("new-branch-btn")!.onclick = async () => {
      const branch = prompt("New branch name:");
      if (!branch?.trim()) return;
      try {
        this.callbacks.setWorkspace((await api.gitCheckout(branch.trim(), true)).workspace);
        await this.callbacks.refreshAll();
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("pull-btn")!.onclick = async () => {
      try {
        const res = await api.gitPull();
        this.callbacks.appendSystemNote(res.message);
        await this.callbacks.refreshAll();
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("draft-commit-btn")!.onclick = async () => {
      try {
        const res = await api.gitCommitDraft();
        (document.getElementById("commit-msg") as HTMLTextAreaElement).value = res.message;
      } catch (err) {
        alert((err as Error).message);
      }
    };

    document.getElementById("commit-btn")!.onclick = () => void this.handleCommit(false);
    document.getElementById("commit-push-btn")!.onclick = () => void this.handleCommit(true);
    document.getElementById("refresh-git-btn")!.onclick = () => void this.refreshGit();
  }

  async refreshRecentRepos() {
    const card = document.getElementById("recent-repos-card");
    const list = document.getElementById("recent-repos-list");
    if (!card || !list) return;
    try {
      const { recent } = await api.recentWorkspaces();
      if (!recent.length) {
        card.style.display = "none";
        return;
      }
      card.style.display = "block";
      list.innerHTML = "";
      for (const r of recent) {
        const item = document.createElement("div");
        item.className = "list-item";
        const modeLabel = r.mode === "direct_git_hub" ? "GitHub Direct" : "Local";
        item.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(r.name)}</span><span class="badge">${modeLabel}</span>`;
        item.onclick = async () => {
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
              this.callbacks.switchTab("files");
            }
          } catch (err) {
            alert((err as Error).message);
          }
        };
        list.appendChild(item);
      }
    } catch {
      card.style.display = "none";
    }
  }

  async refreshGit() {
    if (!this.callbacks.getWorkspace()) return;
    try {
      const [statusRes, diffRes, branchRes, commitsRes] = await Promise.all([
        api.gitStatus(),
        api.gitDiff(),
        api.gitBranches().catch(() => ({ branches: [] })),
        api.gitCommits().catch(() => ({ commits: [] })),
      ]);
      const branchSel = document.getElementById("branch-select") as HTMLSelectElement;
      branchSel.innerHTML = branchRes.branches.length
        ? branchRes.branches
            .map(
              (b) =>
                `<option value="${escapeHtml(b.name)}" ${b.is_current ? "selected" : ""}>${escapeHtml(b.name)}</option>`
            )
            .join("")
        : `<option value="">Branch...</option>`;

      const list = document.getElementById("git-status-list")!;
      list.innerHTML = statusRes.entries.length
        ? statusRes.entries
            .map(
              (e) =>
                `<div class="list-item"><span>${escapeHtml(e.path)}</span><span class="badge dirty">${escapeHtml(e.status)}</span></div>`
            )
            .join("")
        : `<span style="font-size:12px; color:var(--muted);">Working tree clean.</span>`;

      document.getElementById("git-diff-preview")!.textContent =
        diffRes.diff || "No uncommitted diffs.";

      const commitsEl = document.getElementById("git-commits-list")!;
      commitsEl.innerHTML = commitsRes.commits.length
        ? `<div style="font-size:11px; color:var(--muted); text-transform:uppercase;">Recent Commits</div>` +
          commitsRes.commits
            .slice(0, 8)
            .map(
              (c) =>
                `<div class="list-item"><span style="overflow:hidden;text-overflow:ellipsis;"><b>${escapeHtml(c.short_sha)}</b> ${escapeHtml(c.message)}</span><span class="badge">${escapeHtml(c.author)}</span></div>`
            )
            .join("")
        : "";
    } catch {
      // Ignore transient state when repository ref is unavailable
    }
  }

  private async handleOpenGitHub() {
    const owner = (document.getElementById("gh-owner") as HTMLInputElement).value.trim();
    const repo = (document.getElementById("gh-repo") as HTMLInputElement).value.trim();
    const branch = (document.getElementById("gh-branch") as HTMLInputElement).value.trim();
    const local_clone = (document.getElementById("gh-mode") as HTMLSelectElement).value === "local";
    if (!owner || !repo) return alert("Enter GitHub owner and repository name.");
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
      this.callbacks.switchTab("files");
    } catch (err) {
      alert((err as Error).message);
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
      this.callbacks.switchTab("files");
    } catch (err) {
      alert((err as Error).message);
    }
  }

  private async handleCommit(push: boolean) {
    const msg = (document.getElementById("commit-msg") as HTMLTextAreaElement).value.trim();
    if (!msg) return alert("Enter a commit message.");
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
      await this.callbacks.refreshAll();
    } catch (err) {
      alert((err as Error).message);
    }
  }
}
