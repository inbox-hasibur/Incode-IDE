import {
  AgentContextSnapshot,
  AgentEvent,
  ApprovalPolicy,
  AstEdge,
  AstSymbol,
  BrainProfile,
  ChatMessage,
  DiffReport,
  FileEntry,
  GitBranchInfo,
  GitCommitSummary,
  GitStatusEntry,
  IndexedSymbol,
  PendingPatch,
  RecentWorkspace,
  SecretStatus,
  TextMatch,
  WorkspaceInfo,
} from "./api";

interface FsWritableLike {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

interface FsHandleBase {
  kind: "file" | "directory";
  name: string;
}

interface FsFileHandle extends FsHandleBase {
  kind: "file";
  getFile: () => Promise<File>;
  createWritable: () => Promise<FsWritableLike>;
}

interface FsDirHandle extends FsHandleBase {
  kind: "directory";
  values: () => AsyncIterable<FsFileHandle | FsDirHandle>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FsFileHandle>;
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<FsDirHandle>;
  removeEntry: (name: string) => Promise<void>;
}

interface RamFileNode {
  sha: string;
  size: number;
  content?: string;
}

const SECRETS_KEY = "incode.web.secrets.v1";
const CONFIG_KEY = "incode.web.config.v1";

const DEFAULT_BRAINS: BrainProfile[] = [
  {
    id: "gemini-free",
    display_name: "Gemini 2.5 Flash (Free Tier)",
    kind: "gemini_free",
    model: "gemini-2.5-flash",
    base_url: null,
    command: null,
    args: [],
    context_window: 1_000_000,
    is_free_or_offline: true,
  },
  {
    id: "openrouter-claude",
    display_name: "OpenRouter · Claude Sonnet 4",
    kind: "open_router",
    model: "anthropic/claude-sonnet-4",
    base_url: "https://openrouter.ai/api/v1",
    command: null,
    args: [],
    context_window: 200_000,
    is_free_or_offline: false,
  },
  {
    id: "openrouter-deepseek",
    display_name: "OpenRouter · DeepSeek R1 (Free/Low-Cost)",
    kind: "open_router",
    model: "deepseek/deepseek-r1:free",
    base_url: "https://openrouter.ai/api/v1",
    command: null,
    args: [],
    context_window: 128_000,
    is_free_or_offline: true,
  },
  {
    id: "local-ollama",
    display_name: "LAN / Ollama (OpenAI Compatible)",
    kind: "open_ai_compatible",
    model: "qwen2.5-coder:7b",
    base_url: "http://127.0.0.1:11434/v1",
    command: null,
    args: [],
    context_window: 32_768,
    is_free_or_offline: true,
  },
];

interface WebConfigState {
  activeBrainId: string;
  customProfiles: BrainProfile[];
  recentWorkspaces: RecentWorkspace[];
  approvalPolicy: ApprovalPolicy;
}

const IGNORED_DIRS = new Set([".git", "node_modules", "target", "dist", ".agent-context"]);

const BROWSER_TOOLS = [
  {
    name: "read_file",
    description: "Read file contents from the open workspace.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Write or propose updating a file in the open workspace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "list_dir",
    description: "List relative workspace file paths (optionally filtered by prefix).",
    parameters: {
      type: "object",
      properties: { prefix: { type: "string" } },
    },
  },
  {
    name: "search_text",
    description: "Search cached or local workspace files for a text substring.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "git_status",
    description: "Inspect uncommitted changes in the workspace.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "git_diff",
    description: "Show unified diff of uncommitted workspace edits.",
    parameters: { type: "object", properties: {} },
  },
];

/**
 * Pure-browser backend running inside static Vercel hosting without any server process.
 * Combines Direct GitHub API (RAM VFS), File System Access API (Chrome/Edge), and direct CORS AI streaming.
 */
class WebBackend {
  private workspace: WorkspaceInfo | null = null;
  private ramBase: Map<string, RamFileNode> = new Map();
  private ramOverlay: Map<string, string | null> = new Map();
  private localDir: FsDirHandle | null = null;
  private localFiles: Map<string, FsFileHandle> = new Map();
  private localSizes: Map<string, number> = new Map();
  private localDirty: Set<string> = new Set();
  private localBaselines: Map<string, string> = new Map();
  private symbolsCache: Map<string, AstSymbol[]> = new Map();
  private chatMessages: ChatMessage[] = [];
  private sessionLedger = "";
  private architectureMd = "";
  private gitSummaryTxt = "";
  private pendingPatchMap: Map<string, PendingPatch> = new Map();
  private snapshots: Array<{ path: string; previous: string | null }> = [];
  private subscribers: Set<(ev: AgentEvent) => void> = new Set();
  private abortController: AbortController | null = null;

  subscribe(cb: (ev: AgentEvent) => void): () => void {
    this.subscribers.add(cb);
    return () => this.subscribers.delete(cb);
  }

  private emit(ev: AgentEvent) {
    for (const cb of this.subscribers) {
      cb(ev);
    }
  }

  private loadSecrets(): Record<string, string> {
    try {
      const raw = localStorage.getItem(SECRETS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  private loadConfig(): WebConfigState {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WebConfigState>;
        return {
          activeBrainId: parsed.activeBrainId || "gemini-free",
          customProfiles: parsed.customProfiles ?? [],
          recentWorkspaces: parsed.recentWorkspaces ?? [],
          approvalPolicy: parsed.approvalPolicy ?? "auto_apply_edits",
        };
      }
    } catch {
      // ignore storage failure
    }
    return {
      activeBrainId: "gemini-free",
      customProfiles: [],
      recentWorkspaces: [],
      approvalPolicy: "auto_apply_edits",
    };
  }

  private saveConfig(cfg: WebConfigState) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    } catch {
      // ignore storage quota
    }
  }

  private allProfiles(): BrainProfile[] {
    const cfg = this.loadConfig();
    const map = new Map<string, BrainProfile>();
    for (const p of DEFAULT_BRAINS) map.set(p.id, p);
    for (const p of cfg.customProfiles) map.set(p.id, p);
    return Array.from(map.values());
  }

  getWorkspace() {
    return { workspace: this.workspace };
  }

  recentWorkspaces() {
    return { recent: this.loadConfig().recentWorkspaces };
  }

  async restoreLastWorkspace() {
    const last = this.loadConfig().recentWorkspaces[0];
    if (last && last.mode === "direct_git_hub" && last.owner && last.repo) {
      return this.openGitHub({
        owner: last.owner,
        repo: last.repo,
        branch: last.branch ?? undefined,
        local_clone: false,
        shallow: true,
      });
    }
    return { workspace: null };
  }

  async openLocal() {
    const picker = (window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: "read" | "readwrite" }) => Promise<FsDirHandle>;
    }).showDirectoryPicker;
    if (!picker) {
      throw new Error(
        "File System Access API (showDirectoryPicker) is unsupported in this browser. Open Direct GitHub Mode, use desktop Chrome/Edge, or install the native Incode IDE app."
      );
    }
    const handle = await picker({ mode: "readwrite" });
    this.resetWorkspaceData();
    this.localDir = handle;
    await this.scanDirectoryHandle(handle, "");

    const cfg = this.loadConfig();
    const ws: WorkspaceInfo = {
      name: handle.name,
      mode: "local_storage",
      repo_ref: null,
      local_path: `browser-folder://${handle.name}`,
      active_brain_id: cfg.activeBrainId,
      approval_policy: cfg.approvalPolicy,
      tree_truncated: false,
    };
    this.workspace = ws;
    this.architectureMd = `# Browser Local Folder: ${handle.name}\n\n${Array.from(this.localFiles.keys())
      .slice(0, 60)
      .map((p) => `- \`${p}\``)
      .join("\n")}`;
    this.loadSavedChat();
    return { workspace: ws };
  }

  private async scanDirectoryHandle(dir: FsDirHandle, prefix: string) {
    for await (const entry of dir.values()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "directory") {
        await this.scanDirectoryHandle(entry, rel);
      } else {
        this.localFiles.set(rel, entry);
        this.localSizes.set(rel, 0);
      }
    }
  }

  async openGitHub(payload: {
    owner: string;
    repo: string;
    branch?: string;
    local_clone: boolean;
    shallow?: boolean;
  }) {
    if (payload.local_clone) {
      throw new Error(
        "Browser Web Mode runs Zero-Storage Direct GitHub Mode in RAM or Browser Folder Picker (Chrome/Edge). Local libgit2 clones require the Desktop/Android Incode IDE app."
      );
    }
    const { owner, repo } = payload;
    const headers = this.githubHeaders();
    const metaResp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      headers
    );
    const meta = (await metaResp.json()) as { default_branch?: string };
    const branch = payload.branch?.trim() || meta.default_branch || "main";

    const treeResp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      headers
    );
    const treeData = (await treeResp.json()) as {
      truncated?: boolean;
      tree?: Array<{ path: string; type: string; sha: string; size?: number }>;
    };

    this.resetWorkspaceData();
    for (const item of treeData.tree ?? []) {
      if (item.type === "blob") {
        this.ramBase.set(item.path, { sha: item.sha, size: item.size ?? 0 });
      }
    }

    const cfg = this.loadConfig();
    const ws: WorkspaceInfo = {
      name: `${owner}/${repo}`,
      mode: "direct_git_hub",
      repo_ref: { owner, repo, branch },
      local_path: null,
      active_brain_id: cfg.activeBrainId,
      approval_policy: cfg.approvalPolicy,
      tree_truncated: Boolean(treeData.truncated),
    };
    this.workspace = ws;
    this.architectureMd = `# GitHub Direct Workspace: ${owner}/${repo} (${branch})\n${
      treeData.truncated
        ? "\n> Warning: Repository tree truncated by GitHub (>100k entries). Use native app local clone for full repo access.\n"
        : ""
    }\n## Repository Tree\n${Array.from(this.ramBase.keys())
      .slice(0, 60)
      .map((p) => `- \`${p}\``)
      .join("\n")}`;
    this.recordRecent(ws);
    this.loadSavedChat();

    if (treeData.truncated) {
      this.emit({
        type: "error",
        message: `Repository tree for ${owner}/${repo}@${branch} exceeded GitHub API limit and was truncated.`,
      });
    }
    return { workspace: ws };
  }

  private resetWorkspaceData() {
    this.ramBase.clear();
    this.ramOverlay.clear();
    this.localDir = null;
    this.localFiles.clear();
    this.localSizes.clear();
    this.localDirty.clear();
    this.localBaselines.clear();
    this.symbolsCache.clear();
    this.pendingPatchMap.clear();
    this.snapshots = [];
    this.chatMessages = [];
  }

  private recordRecent(ws: WorkspaceInfo) {
    const cfg = this.loadConfig();
    const entry: RecentWorkspace = {
      name: ws.name,
      mode: ws.mode,
      owner: ws.repo_ref?.owner ?? null,
      repo: ws.repo_ref?.repo ?? null,
      branch: ws.repo_ref?.branch ?? null,
      local_path: ws.local_path ?? null,
    };
    cfg.recentWorkspaces = [
      entry,
      ...cfg.recentWorkspaces.filter((r) => !(r.name === entry.name && r.mode === entry.mode)),
    ].slice(0, 8);
    this.saveConfig(cfg);
  }

  listFiles(): { files: FileEntry[] } {
    if (!this.workspace) return { files: [] };
    if (this.workspace.mode === "local_storage") {
      const files = Array.from(this.localFiles.keys())
        .sort()
        .map((path) => ({
          path,
          is_dir: false,
          size: this.localSizes.get(path) ?? 0,
          dirty: this.localDirty.has(path),
          loaded: this.localBaselines.has(path) || this.symbolsCache.has(path),
        }));
      return { files };
    }

    const out: FileEntry[] = [];
    for (const [path, node] of this.ramBase) {
      const ov = this.ramOverlay.get(path);
      if (ov === null) continue;
      out.push({
        path,
        is_dir: false,
        size: ov !== undefined ? ov.length : node.size,
        sha: node.sha,
        dirty: ov !== undefined,
        loaded: ov !== undefined || node.content !== undefined,
      });
    }
    for (const [path, ov] of this.ramOverlay) {
      if (!this.ramBase.has(path) && ov !== null) {
        out.push({ path, is_dir: false, size: ov.length, sha: null, dirty: true, loaded: true });
      }
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return { files: out };
  }

  async readFile(rawPath: string): Promise<{ path: string; content: string; symbols: AstSymbol[] }> {
    const path = normalizePath(rawPath);
    if (!this.workspace) throw new Error("No open workspace.");

    if (this.workspace.mode === "local_storage") {
      const handle = this.localFiles.get(path);
      if (!handle) throw new Error(`File not found: ${path}`);
      const file = await handle.getFile();
      const content = await file.text();
      this.localSizes.set(path, file.size);
      if (!this.localBaselines.has(path)) this.localBaselines.set(path, content);
      const symbols = indexSymbolsQuick(path, content);
      this.symbolsCache.set(path, symbols);
      return { path, content, symbols };
    }

    if (this.ramOverlay.has(path)) {
      const ov = this.ramOverlay.get(path);
      if (ov === null || ov === undefined) throw new Error(`File not found: ${path}`);
      const symbols = indexSymbolsQuick(path, ov);
      this.symbolsCache.set(path, symbols);
      return { path, content: ov, symbols };
    }
    const node = this.ramBase.get(path);
    if (!node) throw new Error(`File not found: ${path}`);
    if (node.content === undefined) {
      const rr = this.workspace.repo_ref!;
      const resp = await this.ghFetch(
        `https://api.github.com/repos/${encodeURIComponent(rr.owner)}/${encodeURIComponent(rr.repo)}/git/blobs/${node.sha}`,
        this.githubHeaders()
      );
      const data = (await resp.json()) as { content?: string; encoding?: string };
      node.content = decodeGitHubBase64(data.content ?? "");
    }
    const symbols = indexSymbolsQuick(path, node.content);
    this.symbolsCache.set(path, symbols);
    return { path, content: node.content, symbols };
  }

  async writeFile(rawPath: string, content: string): Promise<{ ok: boolean; symbols: AstSymbol[] }> {
    const path = normalizePath(rawPath);
    if (!this.workspace) throw new Error("No open workspace.");

    if (this.workspace.mode === "local_storage" && this.localDir) {
      const handle = await this.ensureLocalFileHandle(path);
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      this.localFiles.set(path, handle);
      this.localSizes.set(path, content.length);
      this.localDirty.add(path);
    } else {
      const base = this.ramBase.get(path);
      if (base?.content === content) {
        this.ramOverlay.delete(path);
      } else {
        this.ramOverlay.set(path, content);
      }
    }

    const symbols = indexSymbolsQuick(path, content);
    this.symbolsCache.set(path, symbols);
    return { ok: true, symbols };
  }

  async deleteFile(rawPath: string) {
    const path = normalizePath(rawPath);
    if (!this.workspace) throw new Error("No open workspace.");
    if (this.workspace.mode === "local_storage" && this.localDir) {
      const parts = path.split("/");
      const filename = parts.pop()!;
      let cur = this.localDir;
      for (const p of parts) {
        cur = await cur.getDirectoryHandle(p);
      }
      await cur.removeEntry(filename);
      this.localFiles.delete(path);
      this.localDirty.delete(path);
    } else {
      if (this.ramBase.has(path)) this.ramOverlay.set(path, null);
      else this.ramOverlay.delete(path);
    }
    this.symbolsCache.delete(path);
    return { ok: true };
  }

  async revertFile(rawPath: string) {
    const path = normalizePath(rawPath);
    if (this.workspace?.mode === "local_storage") {
      const orig = this.localBaselines.get(path);
      if (orig !== undefined) {
        await this.writeFile(path, orig);
        this.localDirty.delete(path);
      }
    } else {
      this.ramOverlay.delete(path);
    }
    return this.readFile(path);
  }

  async searchText(q: string): Promise<{ matches: TextMatch[] }> {
    const needle = q.trim().toLowerCase();
    if (!needle) return { matches: [] };
    const matches: TextMatch[] = [];
    for (const entry of this.listFiles().files) {
      const text = this.cachedTextOf(entry.path);
      if (!text) continue;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          matches.push({ path: entry.path, line: i + 1, preview: lines[i].trim().slice(0, 120) });
          if (matches.length >= 40) return { matches };
        }
      }
    }
    return { matches };
  }

  searchSymbols(q: string): { symbols: IndexedSymbol[] } {
    const needle = q.trim().toLowerCase();
    const out: IndexedSymbol[] = [];
    for (const [file_path, syms] of this.symbolsCache) {
      for (const s of syms) {
        if (!needle || s.name.toLowerCase().includes(needle) || file_path.toLowerCase().includes(needle)) {
          out.push({ ...s, file_path });
        }
      }
    }
    return { symbols: out.slice(0, 30) };
  }

  fileEdges(): { edges: AstEdge[] } {
    return { edges: [] };
  }

  rebuildIndex() {
    let files = 0;
    for (const entry of this.listFiles().files) {
      const content = this.cachedTextOf(entry.path);
      if (content !== undefined) {
        this.symbolsCache.set(entry.path, indexSymbolsQuick(entry.path, content));
        files++;
      }
    }
    return { stats: { files_indexed: files, symbols_indexed: this.searchSymbols("").symbols.length } };
  }

  getContext(): { context: AgentContextSnapshot } {
    return {
      context: {
        architecture_md: this.architectureMd,
        session_ledger_md: this.sessionLedger,
        git_summary_txt: this.gitSummaryTxt,
      },
    };
  }

  gitStatus(): { entries: GitStatusEntry[] } {
    if (!this.workspace) return { entries: [] };
    if (this.workspace.mode === "local_storage") {
      return {
        entries: Array.from(this.localDirty).map((path) => ({ path, status: "modified" })),
      };
    }
    const entries: GitStatusEntry[] = [];
    for (const [path, ov] of this.ramOverlay) {
      const status = ov === null ? "deleted" : this.ramBase.has(path) ? "modified" : "added";
      entries.push({ path, status });
    }
    return { entries };
  }

  async gitDiff(): Promise<{ diff: string }> {
    const entries = this.gitStatus().entries;
    const chunks: string[] = [];
    for (const e of entries) {
      const orig =
        this.workspace?.mode === "local_storage"
          ? this.localBaselines.get(e.path) ?? ""
          : this.ramBase.get(e.path)?.content ?? "";
      const cur =
        this.workspace?.mode === "local_storage"
          ? (await this.readFile(e.path).catch(() => ({ content: "" }))).content
          : this.ramOverlay.get(e.path) ?? "";
      chunks.push(simpleUnifiedDiff(e.path, orig, cur));
    }
    return { diff: chunks.join("\n") };
  }

  async gitBranches(): Promise<{ branches: GitBranchInfo[] }> {
    if (!this.workspace?.repo_ref) return { branches: [] };
    const { owner, repo, branch } = this.workspace.repo_ref;
    const resp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=30`,
      this.githubHeaders()
    );
    const list = (await resp.json()) as Array<{ name: string }>;
    return {
      branches: list.map((b) => ({ name: b.name, is_current: b.name === branch })),
    };
  }

  async gitCheckout(branch: string) {
    if (!this.workspace?.repo_ref) throw new Error("Branch checkout in Web Mode requires a GitHub workspace.");
    return this.openGitHub({
      owner: this.workspace.repo_ref.owner,
      repo: this.workspace.repo_ref.repo,
      branch,
      local_clone: false,
    });
  }

  async gitPull() {
    if (!this.workspace?.repo_ref) return { message: "Refreshed browser folder view." };
    const { owner, repo, branch } = this.workspace.repo_ref;
    await this.openGitHub({ owner, repo, branch, local_clone: false });
    return { message: `Refreshed Direct GitHub tree for ${owner}/${repo}@${branch}` };
  }

  async gitCommits(): Promise<{ commits: GitCommitSummary[] }> {
    if (!this.workspace?.repo_ref) return { commits: [] };
    const { owner, repo, branch } = this.workspace.repo_ref;
    const resp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=15`,
      this.githubHeaders()
    );
    const items = (await resp.json()) as Array<{
      sha: string;
      commit?: { message?: string; author?: { name?: string } };
    }>;
    return {
      commits: items.map((c) => ({
        sha: c.sha,
        short_sha: c.sha.slice(0, 7),
        message: (c.commit?.message ?? "").split("\n")[0],
        author: c.commit?.author?.name ?? "unknown",
        timestamp: 0,
      })),
    };
  }

  gitCommitDraft(): { message: string } {
    const entries = this.gitStatus().entries;
    if (!entries.length) return { message: "No pending changes" };
    const name = entries[0].path.split("/").pop() ?? entries[0].path;
    return {
      message: entries.length === 1 ? `Update ${name}` : `Update ${name} and ${entries.length - 1} files`,
    };
  }

  async gitCommit(message: string, targetBranch?: string): Promise<{ message: string }> {
    if (!this.workspace?.repo_ref) {
      this.localDirty.clear();
      return { message: "Saved directly to local browser folder handle." };
    }
    const pat = this.loadSecrets().github_token?.trim();
    if (!pat) {
      throw new Error("Add a GitHub Personal Access Token (repo scope) in Keys before committing.");
    }
    const { owner, repo, branch } = this.workspace.repo_ref;
    const target = targetBranch?.trim() || branch;
    const headers = { ...this.githubHeaders(), "Content-Type": "application/json" };

    const entries = this.gitStatus().entries;
    if (!entries.length) return { message: "No changes to commit." };

    const refResp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
      headers
    );
    const baseSha = ((await refResp.json()) as { object: { sha: string } }).object.sha;
    const commitResp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${baseSha}`,
      headers
    );
    const baseTreeSha = ((await commitResp.json()) as { tree: { sha: string } }).tree.sha;

    const treeEntries: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
    for (const [path, ov] of this.ramOverlay) {
      if (ov === null) {
        treeEntries.push({ path, mode: "100644", type: "blob", sha: null });
      } else {
        const bResp = await this.ghFetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`,
          { ...headers, method: "POST", body: JSON.stringify({ content: ov, encoding: "utf-8" }) }
        );
        const blobSha = ((await bResp.json()) as { sha: string }).sha;
        treeEntries.push({ path, mode: "100644", type: "blob", sha: blobSha });
      }
    }

    const newTreeResp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees`,
      { ...headers, method: "POST", body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }) }
    );
    const newTreeSha = ((await newTreeResp.json()) as { sha: string }).sha;

    const newCommitResp = await this.ghFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits`,
      {
        ...headers,
        method: "POST",
        body: JSON.stringify({ message, tree: newTreeSha, parents: [baseSha] }),
      }
    );
    const newCommitSha = ((await newCommitResp.json()) as { sha: string }).sha;

    const patchResp = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${encodeURIComponent(target)}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ sha: newCommitSha, force: false }),
      }
    );
    if (patchResp.status === 409 || patchResp.status === 422) {
      throw new Error(`Remote branch \`${target}\` moved — refresh/re-sync before committing`);
    }
    if (!patchResp.ok) {
      throw new Error(`GitHub ref update failed (${patchResp.status}): ${await patchResp.text()}`);
    }

    for (const [path, ov] of this.ramOverlay) {
      if (ov === null) this.ramBase.delete(path);
      else this.ramBase.set(path, { sha: newCommitSha, size: ov.length, content: ov });
    }
    this.ramOverlay.clear();
    const summary = `Committed ${entries.length} file(s) remotely to ${target} (${newCommitSha.slice(0, 7)})`;
    this.gitSummaryTxt = summary;
    return { message: summary };
  }

  listBrains() {
    const cfg = this.loadConfig();
    return { active_brain_id: cfg.activeBrainId, profiles: this.allProfiles() };
  }

  selectBrain(brainId: string) {
    const profiles = this.allProfiles();
    const found = profiles.find((p) => p.id === brainId);
    if (!found) throw new Error(`Unknown brain profile: ${brainId}`);
    const cfg = this.loadConfig();
    const prev = cfg.activeBrainId;
    cfg.activeBrainId = brainId;
    this.saveConfig(cfg);
    if (this.workspace) this.workspace.active_brain_id = brainId;
    this.sessionLedger += `\n### Brain Swap: ${prev} -> ${brainId}\n`;
    this.emit({
      type: "brain_swapped",
      from_provider: prev,
      to_provider: brainId,
      capsule_tokens: Math.ceil((this.architectureMd.length + this.sessionLedger.length) / 4),
    });
    return { active: found };
  }

  upsertBrain(profile: BrainProfile) {
    if (profile.kind === "cli_subprocess" || profile.kind === "local_llama_cpp") {
      throw new Error(
        "CLI subprocesses and native llama.cpp require the Desktop/Android Incode IDE app (or use an Ollama/OpenAI HTTP endpoint)."
      );
    }
    const cfg = this.loadConfig();
    cfg.customProfiles = [...cfg.customProfiles.filter((p) => p.id !== profile.id), profile];
    this.saveConfig(cfg);
    return { ok: true };
  }

  setSecret(key: string, value: string) {
    const secrets = this.loadSecrets();
    if (value.trim()) secrets[key] = value.trim();
    else delete secrets[key];
    localStorage.setItem(SECRETS_KEY, JSON.stringify(secrets));
    return { ok: true };
  }

  secretStatus(): { status: SecretStatus } {
    const s = this.loadSecrets();
    return {
      status: {
        gemini_api_key: Boolean(s.gemini_api_key?.trim()),
        openrouter_api_key: Boolean(s.openrouter_api_key?.trim()),
        custom_openai_api_key: Boolean(s.custom_openai_api_key?.trim()),
        github_token: Boolean(s.github_token?.trim()),
      },
    };
  }

  setPolicy(policy: ApprovalPolicy) {
    const cfg = this.loadConfig();
    cfg.approvalPolicy = policy;
    this.saveConfig(cfg);
    if (this.workspace) this.workspace.approval_policy = policy;
    return { ok: true };
  }

  chatHistory() {
    return { history: this.chatMessages };
  }

  clearChatHistory() {
    this.chatMessages = [];
    this.saveChat();
    return { ok: true };
  }

  pendingPatches() {
    return { patches: Array.from(this.pendingPatchMap.values()) };
  }

  async applyPatch(proposalId: string): Promise<{ report: DiffReport }> {
    const patch = this.pendingPatchMap.get(proposalId);
    if (!patch) throw new Error("Patch proposal not found.");
    const prev = await this.readFile(patch.path).then((r) => r.content).catch(() => null);
    this.snapshots.push({ path: patch.path, previous: prev });
    await this.writeFile(patch.path, patch.new_content);
    this.pendingPatchMap.delete(proposalId);
    return { report: patch.report };
  }

  rejectPatch(proposalId: string) {
    return { rejected: this.pendingPatchMap.delete(proposalId) };
  }

  async rollback(): Promise<{ reverted_path: string | null }> {
    const snap = this.snapshots.pop();
    if (!snap) return { reverted_path: null };
    if (snap.previous === null) await this.deleteFile(snap.path);
    else await this.writeFile(snap.path, snap.previous);
    return { reverted_path: snap.path };
  }

  cancelAgent() {
    this.abortController?.abort();
    this.abortController = null;
    return { cancelled: true };
  }

  async runPrompt(prompt: string, activeFile?: string): Promise<{ reply: string }> {
    if (!this.workspace) throw new Error("Open a repository before messaging the agent.");
    const cfg = this.loadConfig();
    const brain = this.allProfiles().find((p) => p.id === cfg.activeBrainId) ?? DEFAULT_BRAINS[0];
    const secrets = this.loadSecrets();

    this.abortController?.abort();
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: prompt };
    this.chatMessages.push(userMsg);

    const activeSnippet = activeFile
      ? await this.readFile(activeFile).then((r) => r.content.slice(0, 6000)).catch(() => "")
      : "";
    const systemPrompt = [
      "You are Incode IDE's coding agent running in Browser Web Mode.",
      `Workspace: ${this.workspace.name} (${this.workspace.mode})`,
      this.architectureMd.slice(0, 3500),
      this.sessionLedger.slice(-2000),
      activeFile ? `Active file (${activeFile}):\n${activeSnippet}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const capsuleTokens = Math.ceil((systemPrompt.length + prompt.length) / 4);
    this.emit({ type: "turn_started", turn_id: `t-${Date.now()}`, provider: brain.display_name, capsule_tokens: capsuleTokens });

    let finalReply = "";
    try {
      if (brain.kind === "gemini_free") {
        const key = secrets.gemini_api_key?.trim();
        if (!key) throw new Error("Paste your free Google Gemini API key under Keys first.");
        finalReply = await this.runGeminiLoop(brain, key, systemPrompt, signal);
      } else if (brain.kind === "open_router" || brain.kind === "open_ai_compatible") {
        const key =
          brain.kind === "open_router"
            ? secrets.openrouter_api_key?.trim()
            : secrets.custom_openai_api_key?.trim();
        if (brain.kind === "open_router" && !key) {
          throw new Error("Paste your OpenRouter API key under Keys first.");
        }
        finalReply = await this.runOpenAiLoop(brain, key, systemPrompt, signal);
      } else {
        throw new Error(
          `${brain.display_name} requires the native Desktop/Android Incode IDE app. Switch Brain to Gemini Free, OpenRouter, or a CORS-enabled HTTP endpoint.`
        );
      }
      this.chatMessages.push({
        id: `a-${Date.now()}`,
        role: "assistant",
        content: finalReply,
        provider_label: brain.id,
      });
      this.saveChat();
      this.emit({ type: "turn_finished", turn_id: `t-${Date.now()}`, final_text: finalReply, steps_used: 1 });
      return { reply: finalReply };
    } catch (err) {
      const msg = signal.aborted ? "Turn cancelled." : (err as Error).message;
      this.emit({ type: "error", message: msg });
      throw new Error(msg);
    } finally {
      this.abortController = null;
    }
  }

  private async runGeminiLoop(
    brain: BrainProfile,
    apiKey: string,
    systemPrompt: string,
    signal: AbortSignal
  ): Promise<string> {
    const base = (brain.base_url || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
    const url = `${base}/v1beta/models/${encodeURIComponent(brain.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const contents: Array<{ role: string; parts: unknown[] }> = this.chatMessages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-12)
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    let accumulated = "";
    for (let step = 0; step < 8; step++) {
      const resp = await fetch(url, {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents,
          tools: [{ functionDeclarations: BROWSER_TOOLS }],
        }),
      });
      if (!resp.ok) throw new Error(`Gemini error (${resp.status}): ${await resp.text()}`);

      const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
      let stepText = "";
      await readSseStream(resp, (payload) => {
        const chunk = JSON.parse(payload) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                text?: string;
                functionCall?: { name: string; args?: Record<string, unknown> };
              }>;
            };
          }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };
        if (chunk.usageMetadata) {
          this.emit({
            type: "usage_updated",
            input_tokens: chunk.usageMetadata.promptTokenCount ?? 0,
            output_tokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
            context_window: brain.context_window,
          });
        }
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) {
            stepText += part.text;
            accumulated += part.text;
            this.emit({ type: "text_delta", text: part.text });
          }
          if (part.functionCall) {
            calls.push({ name: part.functionCall.name, args: part.functionCall.args ?? {} });
          }
        }
      });

      if (!calls.length) break;
      contents.push({
        role: "model",
        parts: [
          ...(stepText ? [{ text: stepText }] : []),
          ...calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })),
        ],
      });
      const responseParts: unknown[] = [];
      for (const call of calls) {
        const result = await this.executeToolCall(call.name, call.args);
        responseParts.push({
          functionResponse: { name: call.name, response: { output: result } },
        });
      }
      contents.push({ role: "user", parts: responseParts });
    }
    return accumulated;
  }

  private async runOpenAiLoop(
    brain: BrainProfile,
    apiKey: string | undefined,
    systemPrompt: string,
    signal: AbortSignal
  ): Promise<string> {
    const base = (brain.base_url || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (brain.kind === "open_router") {
      headers["HTTP-Referer"] = location.origin;
      headers["X-Title"] = "Incode IDE Web";
    }

    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: systemPrompt },
      ...this.chatMessages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .slice(-12)
        .map((m) => ({ role: m.role, content: m.content })),
    ];
    const tools = BROWSER_TOOLS.map((t) => ({ type: "function", function: t }));

    let accumulated = "";
    for (let step = 0; step < 8; step++) {
      const resp = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal,
        headers,
        body: JSON.stringify({ model: brain.model, messages, tools, stream: true }),
      });
      if (!resp.ok) throw new Error(`Provider error (${resp.status}): ${await resp.text()}`);

      const toolAcc = new Map<number, { id: string; name: string; arguments: string }>();
      let stepText = "";
      await readSseStream(resp, (payload) => {
        if (payload === "[DONE]") return;
        const chunk = JSON.parse(payload) as {
          choices?: Array<{
            delta?: {
              content?: string;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        if (chunk.usage) {
          this.emit({
            type: "usage_updated",
            input_tokens: chunk.usage.prompt_tokens ?? 0,
            output_tokens: chunk.usage.completion_tokens ?? 0,
            context_window: brain.context_window,
          });
        }
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) {
          stepText += delta.content;
          accumulated += delta.content;
          this.emit({ type: "text_delta", text: delta.content });
        }
        for (const tc of delta?.tool_calls ?? []) {
          const idx = tc.index ?? 0;
          const entry = toolAcc.get(idx) ?? { id: tc.id || `call_${idx}`, name: "", arguments: "" };
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name = tc.function.name;
          if (tc.function?.arguments) entry.arguments += tc.function.arguments;
          toolAcc.set(idx, entry);
        }
      });

      const calls = Array.from(toolAcc.values());
      if (!calls.length) break;
      messages.push({
        role: "assistant",
        content: stepText || null,
        tool_calls: calls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: c.arguments },
        })),
      });
      for (const c of calls) {
        const parsedArgs = safeJsonParse(c.arguments);
        const out = await this.executeToolCall(c.name, parsedArgs);
        messages.push({ role: "tool", tool_call_id: c.id, content: out });
      }
    }
    return accumulated;
  }

  private async executeToolCall(name: string, args: Record<string, unknown>): Promise<string> {
    this.emit({ type: "tool_started", call_id: `tc-${Date.now()}`, name, arguments: args });
    try {
      let out = "";
      if (name === "read_file") {
        const r = await this.readFile(String(args.path ?? ""));
        out = r.content.slice(0, 16_000);
      } else if (name === "write_file") {
        const path = normalizePath(String(args.path ?? ""));
        const newContent = String(args.content ?? "");
        const prev = await this.readFile(path).then((r) => r.content).catch(() => "");
        const unified_diff = simpleUnifiedDiff(path, prev, newContent);
        const report: DiffReport = {
          path,
          unified_diff,
          additions: unified_diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length,
          deletions: unified_diff.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).length,
        };
        const proposalId = `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const policy = this.loadConfig().approvalPolicy;
        if (policy === "propose_diffs") {
          this.pendingPatchMap.set(proposalId, { id: proposalId, path, new_content: newContent, report });
          this.emit({ type: "diff_proposed", proposal_id: proposalId, report, applied: false });
          out = `Proposed edit for ${path} (awaiting user Apply confirmation).`;
        } else {
          this.snapshots.push({ path, previous: prev || null });
          await this.writeFile(path, newContent);
          this.emit({ type: "diff_proposed", proposal_id: proposalId, report, applied: true });
          out = `Wrote ${path} cleanly.`;
        }
      } else if (name === "list_dir") {
        const prefix = String(args.prefix ?? "").trim();
        out = this.listFiles()
          .files.map((f) => f.path)
          .filter((p) => !prefix || p.startsWith(prefix))
          .slice(0, 150)
          .join("\n");
      } else if (name === "search_text") {
        const hits = await this.searchText(String(args.query ?? ""));
        out = hits.matches.map((m) => `${m.path}:${m.line}: ${m.preview}`).join("\n") || "No cached matches.";
      } else if (name === "git_status") {
        out = JSON.stringify(this.gitStatus().entries);
      } else if (name === "git_diff") {
        out = (await this.gitDiff()).diff || "Clean.";
      } else {
        out = `Tool \`${name}\` requires the native Desktop/Android app.`;
      }
      this.emit({ type: "tool_finished", call_id: "", name, output_preview: out.slice(0, 140), ok: true });
      return out;
    } catch (err) {
      const msg = (err as Error).message;
      this.emit({ type: "tool_finished", call_id: "", name, output_preview: msg, ok: false });
      return `Error: ${msg}`;
    }
  }

  private cachedTextOf(path: string): string | undefined {
    if (this.workspace?.mode === "local_storage") return this.localBaselines.get(path);
    if (this.ramOverlay.has(path)) return this.ramOverlay.get(path) ?? undefined;
    return this.ramBase.get(path)?.content;
  }

  private async ensureLocalFileHandle(relPath: string): Promise<FsFileHandle> {
    if (!this.localDir) throw new Error("Local browser folder is not open.");
    const parts = relPath.split("/");
    const filename = parts.pop()!;
    let cur = this.localDir;
    for (const part of parts) {
      cur = await cur.getDirectoryHandle(part, { create: true });
    }
    return cur.getFileHandle(filename, { create: true });
  }

  private githubHeaders(): Record<string, string> {
    const h: Record<string, string> = { Accept: "application/vnd.github+json" };
    const pat = this.loadSecrets().github_token?.trim();
    if (pat) h.Authorization = `Bearer ${pat}`;
    return h;
  }

  private async ghFetch(url: string, initOrHeaders: RequestInit | Record<string, string>): Promise<Response> {
    const init: RequestInit =
      "headers" in initOrHeaders || "method" in initOrHeaders || "body" in initOrHeaders
        ? (initOrHeaders as RequestInit)
        : { headers: initOrHeaders as Record<string, string> };
    const resp = await fetch(url, init);
    if (!resp.ok) {
      if ((resp.status === 403 || resp.status === 429) && resp.headers.get("x-ratelimit-remaining") === "0") {
        const resetSec = Number(resp.headers.get("x-ratelimit-reset") ?? "0");
        const when = resetSec ? new Date(resetSec * 1000).toLocaleTimeString() : "shortly";
        throw new Error(`GitHub API rate limit exhausted (resets around ${when}). Add a PAT in Keys for 5,000 req/hr.`);
      }
      throw new Error(`GitHub API (${resp.status}): ${await resp.text()}`);
    }
    return resp;
  }

  private loadSavedChat() {
    if (!this.workspace) return;
    try {
      const raw = localStorage.getItem(`incode.web.chat.${this.workspace.name}`);
      if (raw) this.chatMessages = JSON.parse(raw) as ChatMessage[];
    } catch {
      this.chatMessages = [];
    }
  }

  private saveChat() {
    if (!this.workspace) return;
    try {
      localStorage.setItem(`incode.web.chat.${this.workspace.name}`, JSON.stringify(this.chatMessages.slice(-40)));
    } catch {
      // ignore storage errors
    }
  }
}

export const webBackend = new WebBackend();

function normalizePath(raw: string): string {
  const clean = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!clean || clean.startsWith("/") || clean.includes("..")) {
    throw new Error(`Invalid relative workspace path: ${raw}`);
  }
  return clean;
}

function decodeGitHubBase64(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

async function readSseStream(resp: Response, onData: (payload: string) => void) {
  const reader = resp.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx = buf.indexOf("\n\n");
    while (idx !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("data:")) {
          const payload = line.slice(5).trim();
          if (payload) onData(payload);
        }
      }
      idx = buf.indexOf("\n\n");
    }
  }
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    return (JSON.parse(raw) as Record<string, unknown>) || {};
  } catch {
    return {};
  }
}

function simpleUnifiedDiff(path: string, orig: string, cur: string): string {
  const a = orig.split(/\r?\n/);
  const b = cur.split(/\r?\n/);
  const out = [`--- a/${path}`, `+++ b/${path}`, `@@ -1,${a.length} +1,${b.length} @@`];
  for (const line of a) if (!b.includes(line)) out.push(`-${line}`);
  for (const line of b) if (!a.includes(line)) out.push(`+${line}`);
  return out.join("\n");
}

function indexSymbolsQuick(path: string, source: string): AstSymbol[] {
  const syms: AstSymbol[] = [];
  const patterns = [
    /(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /(?:pub\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
    /(?:export\s+)?(?:class|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
    /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/,
    /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/,
  ];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rx of patterns) {
      const m = line.match(rx);
      if (m?.[1]) {
        syms.push({
          kind: "sym",
          name: m[1],
          signature: line.trim().slice(0, 80),
          start_line: i + 1,
          end_line: i + 1,
        });
        break;
      }
    }
    if (syms.length >= 60) break;
  }
  return path ? syms : [];
}
