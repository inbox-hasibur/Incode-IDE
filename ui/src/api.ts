export type RepoMode = "direct_git_hub" | "local_storage";
export type ApprovalPolicy = "auto_apply_edits" | "propose_diffs" | "full_autonomous";

export interface WorkspaceInfo {
  name: string;
  mode: RepoMode;
  repo_ref?: { owner: string; repo: string; branch: string } | null;
  local_path?: string | null;
  active_brain_id: string;
  approval_policy: ApprovalPolicy;
}

export interface FileEntry {
  path: string;
  is_dir: boolean;
  size: number;
  sha?: string | null;
  dirty: boolean;
  loaded: boolean;
}

export interface AstSymbol {
  kind: string;
  name: string;
  signature: string;
  start_line: number;
  end_line: number;
}

export interface IndexedSymbol extends AstSymbol {
  file_path: string;
}

export interface BrainProfile {
  id: string;
  display_name: string;
  kind: string;
  model: string;
  base_url?: string | null;
  command?: string | null;
  context_window: number;
  is_free_or_offline: boolean;
}

export interface DiffReport {
  path: string;
  unified_diff: string;
  additions: number;
  deletions: number;
}

export interface AgentContextSnapshot {
  architecture_md: string;
  session_ledger_md: string;
  git_summary_txt: string;
}

export interface GitStatusEntry {
  path: string;
  status: string;
}

export interface GitBranchInfo {
  name: string;
  is_current: boolean;
}

export interface GgufModelSpec {
  id: string;
  display_name: string;
  filename: string;
  approx_size_mb: number;
  min_ram_gb: number;
  context_window: number;
}

export interface ToolchainPack {
  id: string;
  display_name: string;
  binaries: string[];
  approx_size_mb: number;
  arch: string;
}

export type AgentEvent =
  | { type: "turn_started"; turn_id: string; provider: string; capsule_tokens: number }
  | { type: "reasoning_delta"; text: string }
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; call_id: string; name: string; arguments: unknown }
  | { type: "tool_finished"; call_id: string; name: string; output_preview: string; ok: boolean }
  | { type: "diff_proposed"; proposal_id: string; report: DiffReport; applied: boolean }
  | { type: "brain_swapped"; from_provider: string; to_provider: string; capsule_tokens: number }
  | { type: "turn_finished"; turn_id: string; final_text: string; steps_used: number }
  | { type: "error"; message: string };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
  return data as T;
}

export const api = {
  getWorkspace: () => requestJson<{ workspace: WorkspaceInfo | null }>("/api/workspace"),
  openLocal: (path: string) =>
    requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/open-local", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  openGitHub: (payload: {
    owner: string;
    repo: string;
    branch?: string;
    local_clone: boolean;
    shallow: boolean;
  }) =>
    requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/open-github", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  upgradeToLocal: () =>
    requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/upgrade-local", { method: "POST" }),
  listFiles: () => requestJson<{ files: FileEntry[] }>("/api/files"),
  readFile: (path: string) =>
    requestJson<{ path: string; content: string; symbols: AstSymbol[] }>(
      `/api/files/read?path=${encodeURIComponent(path)}`
    ),
  writeFile: (path: string, content: string) =>
    requestJson<{ ok: boolean; symbols: AstSymbol[] }>("/api/files/write", {
      method: "POST",
      body: JSON.stringify({ path, content }),
    }),
  searchSymbols: (q: string) =>
    requestJson<{ symbols: IndexedSymbol[] }>(`/api/index/symbols?q=${encodeURIComponent(q)}`),
  rebuildIndex: () => requestJson<{ stats: unknown }>("/api/index/rebuild", { method: "POST" }),
  getContext: () => requestJson<{ context: AgentContextSnapshot }>("/api/context"),
  gitStatus: () => requestJson<{ entries: GitStatusEntry[] }>("/api/git/status"),
  gitDiff: () => requestJson<{ diff: string }>("/api/git/diff"),
  gitBranches: () => requestJson<{ branches: GitBranchInfo[] }>("/api/git/branches"),
  gitCommit: (message: string, target_branch?: string, push = false) =>
    requestJson<{ message: string }>("/api/git/commit", {
      method: "POST",
      body: JSON.stringify({ message, target_branch, push }),
    }),
  listBrains: () =>
    requestJson<{ active_brain_id: string; profiles: BrainProfile[] }>("/api/brains"),
  selectBrain: (brain_id: string) =>
    requestJson<{ active: BrainProfile }>("/api/brains/select", {
      method: "POST",
      body: JSON.stringify({ brain_id }),
    }),
  setSecret: (key: string, value: string) =>
    requestJson<{ ok: boolean }>("/api/secrets", {
      method: "POST",
      body: JSON.stringify({ key, value }),
    }),
  runPrompt: (prompt: string, active_file?: string, cursor_line?: number) =>
    requestJson<{ reply: string }>("/api/agent/prompt", {
      method: "POST",
      body: JSON.stringify({ prompt, active_file, cursor_line }),
    }),
  applyPatch: (proposal_id: string) =>
    requestJson<{ report: DiffReport }>("/api/agent/apply-patch", {
      method: "POST",
      body: JSON.stringify({ proposal_id }),
    }),
  rollback: () => requestJson<{ reverted_path: string | null }>("/api/agent/rollback", { method: "POST" }),
  setPolicy: (policy: ApprovalPolicy) =>
    requestJson<{ ok: boolean }>("/api/agent/policy", {
      method: "POST",
      body: JSON.stringify({ policy }),
    }),
  ggufCatalog: () => requestJson<{ models: GgufModelSpec[] }>("/api/models/gguf"),
  toolchains: () => requestJson<{ toolchains: ToolchainPack[] }>("/api/runtime/toolchains"),
};
