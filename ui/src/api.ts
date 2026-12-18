import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { webBackend } from "./webBackend";

export type BackendMode = "tauri" | "bridge" | "web";

export type RepoMode = "direct_git_hub" | "local_storage";
export type ApprovalPolicy = "auto_apply_edits" | "propose_diffs" | "full_autonomous";

export interface OpenBufferSnapshot {
  path: string;
  dirty: boolean;
  unsaved_content?: string | null;
  cursor_line?: number | null;
}

export interface WorkspaceInfo {
  name: string;
  mode: RepoMode;
  repo_ref?: { owner: string; repo: string; branch: string } | null;
  local_path?: string | null;
  active_brain_id: string;
  approval_policy: ApprovalPolicy;
  tree_truncated?: boolean;
  active_file_path?: string | null;
  open_buffers?: OpenBufferSnapshot[];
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
  args?: string[];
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

export interface GitCommitSummary {
  sha: string;
  short_sha: string;
  message: string;
  author: string;
  timestamp: number;
}

export interface AstEdge {
  target_specifier: string;
  kind: string;
}

export interface RuntimeCapabilities {
  os: string;
  arch: string;
  has_git: boolean;
  has_ssh: boolean;
  has_proot: boolean;
  has_python: boolean;
  has_node: boolean;
  has_rustc: boolean;
  has_clang: boolean;
  has_llama_server: boolean;
}

export interface GgufModelSpec {
  id: string;
  display_name: string;
  filename: string;
  download_url: string;
  approx_size_mb: number;
  min_ram_gb: number;
  context_window: number;
}

export interface InstalledGgufModel {
  filename: string;
  path: string;
  size_bytes: number;
}

export interface LlamaServerStatus {
  running: boolean;
  model_filename?: string | null;
  port: number;
  base_url?: string | null;
  pid?: number | null;
  binary_found: boolean;
}

export interface InstalledToolchain {
  id: string;
  archive_path: string;
  sha256: string;
  size_bytes: number;
}

export interface RemoteSshTarget {
  id: string;
  label: string;
  host: string;
  port: number;
  user: string;
  remote_workspace: string;
}

export interface ChatMessage {
  id: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  provider_label?: string | null;
}

export interface PendingPatch {
  id: string;
  path: string;
  new_content: string;
  report: DiffReport;
}

export interface RecentWorkspace {
  name: string;
  mode: RepoMode;
  owner?: string | null;
  repo?: string | null;
  branch?: string | null;
  local_path?: string | null;
}

export interface TextMatch {
  path: string;
  line: number;
  preview: string;
}

export interface SecretStatus {
  gemini_api_key: boolean;
  openrouter_api_key: boolean;
  custom_openai_api_key: boolean;
  github_token: boolean;
}

export interface ToolchainPack {
  id: string;
  display_name: string;
  binaries: string[];
  approx_size_mb: number;
  arch: string;
}

export interface DeviceFlowStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export type OAuthPollResult =
  | { status: "pending" }
  | { status: "slow_down"; interval?: number | null }
  | { status: "authorized"; access_token: string; token_type: string; scope: string }
  | { status: "expired" }
  | { status: "denied"; error_description: string };

export type AgentEvent =
  | { type: "turn_started"; turn_id: string; provider: string; capsule_tokens: number }
  | { type: "usage_updated"; input_tokens: number; output_tokens: number; context_window: number }
  | { type: "reasoning_delta"; text: string }
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; call_id: string; name: string; arguments: unknown }
  | { type: "tool_finished"; call_id: string; name: string; output_preview: string; ok: boolean }
  | { type: "diff_proposed"; proposal_id: string; report: DiffReport; applied: boolean }
  | { type: "brain_swapped"; from_provider: string; to_provider: string; capsule_tokens: number }
  | { type: "turn_finished"; turn_id: string; final_text: string; steps_used: number }
  | { type: "error"; message: string };

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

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

export interface TerminalConnection {
  send: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  close: () => void;
}

let detectedModePromise: Promise<BackendMode> | null = null;

/**
 * Resolves the active backend runtime:
 * - `"tauri"`: Android/iOS/Desktop Tauri 2.0 shell via IPC.
 * - `"bridge"`: Local Rust `incode-bridge` HTTP/WS server responding to `/api/health`.
 * - `"web"`: Pure-browser `WebBackend` (static Vercel / browser hosting).
 */
export function getBackendMode(): Promise<BackendMode> {
  if (isTauriRuntime()) return Promise.resolve("tauri");
  if (!detectedModePromise) {
    detectedModePromise = (async (): Promise<BackendMode> => {
      if (new URLSearchParams(location.search).get("mode") === "web") return "web";
      try {
        const ctrl = new AbortController();
        const t = window.setTimeout(() => ctrl.abort(), 1200);
        const resp = await fetch("/api/health", { signal: ctrl.signal });
        window.clearTimeout(t);
        if (!resp.ok) return "web";
        const ctype = resp.headers.get("content-type") || "";
        if (!ctype.includes("application/json")) return "web";
        const data = (await resp.json()) as { ok?: boolean };
        return data?.ok === true ? "bridge" : "web";
      } catch {
        return "web";
      }
    })();
  }
  return detectedModePromise;
}

export function showcaseBasePrefix(): string {
  return location.pathname.startsWith("/incode-ide") ? "/incode-ide" : "";
}

async function route<T>(handlers: {
  tauri: () => Promise<T>;
  bridge: () => Promise<T>;
  web: () => T | Promise<T>;
}): Promise<T> {
  const mode = await getBackendMode();
  if (mode === "tauri") return handlers.tauri();
  if (mode === "web") return await handlers.web();
  return handlers.bridge();
}

export const api = {
  getBackendMode,

  getWorkspace: () =>
    route({
      tauri: async () => ({ workspace: await invoke<WorkspaceInfo | null>("workspace_info") }),
      bridge: () => requestJson<{ workspace: WorkspaceInfo | null }>("/api/workspace"),
      web: () => webBackend.getWorkspace(),
    }),

  recentWorkspaces: () =>
    route({
      tauri: async () => ({ recent: await invoke<RecentWorkspace[]>("recent_workspaces") }),
      bridge: () => requestJson<{ recent: RecentWorkspace[] }>("/api/workspace/recent"),
      web: () => webBackend.recentWorkspaces(),
    }),

  restoreLastWorkspace: () =>
    route({
      tauri: async () => ({ workspace: await invoke<WorkspaceInfo | null>("restore_last_workspace") }),
      bridge: () =>
        requestJson<{ workspace: WorkspaceInfo | null }>("/api/workspace/restore-last", {
          method: "POST",
        }),
      web: () => webBackend.restoreLastWorkspace(),
    }),

  openLocal: (path: string) =>
    route({
      tauri: async () => ({ workspace: await invoke<WorkspaceInfo>("open_local_workspace", { path }) }),
      bridge: () =>
        requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/open-local", {
          method: "POST",
          body: JSON.stringify({ path }),
        }),
      web: () => webBackend.openLocal(),
    }),

  openGitHub: (payload: {
    owner: string;
    repo: string;
    branch?: string;
    local_clone: boolean;
    shallow: boolean;
  }) =>
    route({
      tauri: async () => ({
        workspace: await invoke<WorkspaceInfo>("open_github_repo", {
          owner: payload.owner,
          repo: payload.repo,
          branch: payload.branch ?? null,
          localClone: payload.local_clone,
          shallow: payload.shallow,
        }),
      }),
      bridge: () =>
        requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/open-github", {
          method: "POST",
          body: JSON.stringify(payload),
        }),
      web: () => webBackend.openGitHub(payload),
    }),

  upgradeToLocal: () =>
    route({
      tauri: async () => ({ workspace: await invoke<WorkspaceInfo>("upgrade_direct_to_local") }),
      bridge: () =>
        requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/upgrade-local", { method: "POST" }),
      web: () => {
        throw new Error("Local Git clones require the Desktop or Android Incode IDE app.");
      },
    }),

  listFiles: () =>
    route({
      tauri: async () => ({ files: await invoke<FileEntry[]>("list_files") }),
      bridge: () => requestJson<{ files: FileEntry[] }>("/api/files"),
      web: () => webBackend.listFiles(),
    }),

  readFile: (path: string) =>
    route({
      tauri: async () => {
        const [content, symbols] = await Promise.all([
          invoke<string>("read_file", { path }),
          invoke<AstSymbol[]>("file_symbols", { path }).catch(() => []),
        ]);
        return { path, content, symbols };
      },
      bridge: () =>
        requestJson<{ path: string; content: string; symbols: AstSymbol[] }>(
          `/api/files/read?path=${encodeURIComponent(path)}`
        ),
      web: () => webBackend.readFile(path),
    }),

  writeFile: (path: string, content: string) =>
    route({
      tauri: async () => ({ ok: true, symbols: await invoke<AstSymbol[]>("write_file", { path, content }) }),
      bridge: () =>
        requestJson<{ ok: boolean; symbols: AstSymbol[] }>("/api/files/write", {
          method: "POST",
          body: JSON.stringify({ path, content }),
        }),
      web: () => webBackend.writeFile(path, content),
    }),

  deleteFile: (path: string) =>
    route({
      tauri: async () => {
        await invoke("delete_file", { path });
        return { ok: true };
      },
      bridge: () =>
        requestJson<{ ok: boolean }>("/api/files/delete", {
          method: "POST",
          body: JSON.stringify({ path }),
        }),
      web: () => webBackend.deleteFile(path),
    }),

  searchText: (q: string) =>
    route({
      tauri: async () => ({ matches: await invoke<TextMatch[]>("search_text", { query: q, limit: 40 }) }),
      bridge: () => requestJson<{ matches: TextMatch[] }>(`/api/files/search?q=${encodeURIComponent(q)}`),
      web: () => webBackend.searchText(q),
    }),

  revertFile: (path: string) =>
    route({
      tauri: async () => {
        const content = await invoke<string>("revert_file", { path });
        const symbols = await invoke<AstSymbol[]>("file_symbols", { path }).catch(() => []);
        return { path, content, symbols };
      },
      bridge: () =>
        requestJson<{ path: string; content: string; symbols: AstSymbol[] }>("/api/files/revert", {
          method: "POST",
          body: JSON.stringify({ path }),
        }),
      web: () => webBackend.revertFile(path),
    }),

  fileEdges: (path: string) =>
    route({
      tauri: async () => ({ edges: await invoke<AstEdge[]>("file_edges", { path }) }),
      bridge: () => requestJson<{ edges: AstEdge[] }>(`/api/index/edges?path=${encodeURIComponent(path)}`),
      web: () => webBackend.fileEdges(),
    }),

  searchSymbols: (q: string) =>
    route({
      tauri: async () => ({ symbols: await invoke<IndexedSymbol[]>("search_symbols", { query: q, limit: 30 }) }),
      bridge: () => requestJson<{ symbols: IndexedSymbol[] }>(`/api/index/hybrid?q=${encodeURIComponent(q)}`),
      web: () => webBackend.searchSymbols(q),
    }),

  rebuildIndex: () =>
    route({
      tauri: async () => ({ stats: await invoke<unknown>("index_workspace") }),
      bridge: () => requestJson<{ stats: unknown }>("/api/index/rebuild", { method: "POST" }),
      web: () => webBackend.rebuildIndex(),
    }),

  getContext: () =>
    route({
      tauri: async () => ({ context: await invoke<AgentContextSnapshot>("context_snapshot") }),
      bridge: () => requestJson<{ context: AgentContextSnapshot }>("/api/context"),
      web: () => webBackend.getContext(),
    }),

  gitStatus: () =>
    route({
      tauri: async () => ({ entries: await invoke<GitStatusEntry[]>("git_status") }),
      bridge: () => requestJson<{ entries: GitStatusEntry[] }>("/api/git/status"),
      web: () => webBackend.gitStatus(),
    }),

  gitDiff: () =>
    route({
      tauri: async () => ({ diff: await invoke<string>("git_diff_text") }),
      bridge: () => requestJson<{ diff: string }>("/api/git/diff"),
      web: () => webBackend.gitDiff(),
    }),

  gitBranches: () =>
    route({
      tauri: async () => ({ branches: await invoke<GitBranchInfo[]>("git_branches") }),
      bridge: () => requestJson<{ branches: GitBranchInfo[] }>("/api/git/branches"),
      web: () => webBackend.gitBranches(),
    }),

  gitCheckout: (branch: string, create = false) =>
    route({
      tauri: async () => ({ workspace: await invoke<WorkspaceInfo>("git_checkout", { branch, create }) }),
      bridge: () =>
        requestJson<{ workspace: WorkspaceInfo }>("/api/git/checkout", {
          method: "POST",
          body: JSON.stringify({ branch, create }),
        }),
      web: () => webBackend.gitCheckout(branch),
    }),

  gitPull: () =>
    route({
      tauri: async () => ({ message: await invoke<string>("git_pull") }),
      bridge: () => requestJson<{ message: string }>("/api/git/pull", { method: "POST" }),
      web: () => webBackend.gitPull(),
    }),

  gitCommits: () =>
    route({
      tauri: async () => ({ commits: await invoke<GitCommitSummary[]>("git_recent_commits") }),
      bridge: () => requestJson<{ commits: GitCommitSummary[] }>("/api/git/commits"),
      web: () => webBackend.gitCommits(),
    }),

  gitCommit: (message: string, target_branch?: string, push = false) =>
    route({
      tauri: async () => ({
        message: await invoke<string>("git_commit_and_push", {
          message,
          targetBranch: target_branch ?? null,
          push,
        }),
      }),
      bridge: () =>
        requestJson<{ message: string }>("/api/git/commit", {
          method: "POST",
          body: JSON.stringify({ message, target_branch, push }),
        }),
      web: () => webBackend.gitCommit(message, target_branch),
    }),

  gitCommitDraft: () =>
    route({
      tauri: async () => ({ message: await invoke<string>("git_commit_draft") }),
      bridge: () => requestJson<{ message: string }>("/api/git/commit-draft"),
      web: () => webBackend.gitCommitDraft(),
    }),

  oauthStart: (client_id: string) =>
    route({
      tauri: () => invoke<DeviceFlowStart>("oauth_device_start", { clientId: client_id }),
      bridge: () =>
        requestJson<DeviceFlowStart>("/api/git/oauth/start", {
          method: "POST",
          body: JSON.stringify({ client_id }),
        }),
      web: () => {
        throw new Error("GitHub OAuth Device Flow requires the Desktop/Mobile app (CORS). Paste a GitHub PAT above in Browser Web Mode.");
      },
    }),

  oauthPoll: (client_id: string, device_code: string) =>
    route({
      tauri: () =>
        invoke<OAuthPollResult>("oauth_device_poll", { clientId: client_id, deviceCode: device_code }),
      bridge: () =>
        requestJson<OAuthPollResult>("/api/git/oauth/poll", {
          method: "POST",
          body: JSON.stringify({ client_id, device_code }),
        }),
      web: () => {
        throw new Error("GitHub OAuth Device Flow requires the Desktop/Mobile app.");
      },
    }),

  listBrains: () =>
    route({
      tauri: async () => {
        const [active_brain_id, profiles] = await invoke<[string, BrainProfile[]]>("list_brains");
        return { active_brain_id, profiles };
      },
      bridge: () => requestJson<{ active_brain_id: string; profiles: BrainProfile[] }>("/api/brains"),
      web: () => webBackend.listBrains(),
    }),

  selectBrain: (brain_id: string) =>
    route({
      tauri: async () => ({ active: await invoke<BrainProfile>("select_brain", { brainId: brain_id }) }),
      bridge: () =>
        requestJson<{ active: BrainProfile }>("/api/brains/select", {
          method: "POST",
          body: JSON.stringify({ brain_id }),
        }),
      web: () => webBackend.selectBrain(brain_id),
    }),

  upsertBrain: (profile: BrainProfile) =>
    route({
      tauri: async () => {
        await invoke("upsert_brain", { profile });
        return { ok: true };
      },
      bridge: () =>
        requestJson<{ ok: boolean }>("/api/brains/upsert", {
          method: "POST",
          body: JSON.stringify(profile),
        }),
      web: () => webBackend.upsertBrain(profile),
    }),

  setSecret: (key: string, value: string) =>
    route({
      tauri: async () => {
        await invoke("set_secret", { key, value });
        return { ok: true };
      },
      bridge: () =>
        requestJson<{ ok: boolean }>("/api/secrets", {
          method: "POST",
          body: JSON.stringify({ key, value }),
        }),
      web: () => webBackend.setSecret(key, value),
    }),

  secretStatus: () =>
    route({
      tauri: async () => ({ status: await invoke<SecretStatus>("secret_status") }),
      bridge: () => requestJson<{ status: SecretStatus }>("/api/secrets/status"),
      web: () => webBackend.secretStatus(),
    }),

  runPrompt: (prompt: string, active_file?: string, cursor_line?: number) =>
    route({
      tauri: async () => ({
        reply: await invoke<string>("run_agent_prompt", {
          prompt,
          activeFile: active_file ?? null,
          cursorLine: cursor_line ?? null,
        }),
      }),
      bridge: () =>
        requestJson<{ reply: string }>("/api/agent/prompt", {
          method: "POST",
          body: JSON.stringify({ prompt, active_file, cursor_line }),
        }),
      web: () => webBackend.runPrompt(prompt, active_file),
    }),

  cancelAgent: () =>
    route({
      tauri: async () => ({ cancelled: await invoke<boolean>("cancel_agent") }),
      bridge: () => requestJson<{ cancelled: boolean }>("/api/agent/cancel", { method: "POST" }),
      web: () => webBackend.cancelAgent(),
    }),

  applyPatch: (proposal_id: string) =>
    route({
      tauri: async () => ({
        report: await invoke<DiffReport>("apply_pending_patch", { proposalId: proposal_id }),
      }),
      bridge: () =>
        requestJson<{ report: DiffReport }>("/api/agent/apply-patch", {
          method: "POST",
          body: JSON.stringify({ proposal_id }),
        }),
      web: () => webBackend.applyPatch(proposal_id),
    }),

  rejectPatch: (proposal_id: string) =>
    route({
      tauri: async () => ({
        rejected: await invoke<boolean>("reject_pending_patch", { proposalId: proposal_id }),
      }),
      bridge: () =>
        requestJson<{ rejected: boolean }>("/api/agent/reject-patch", {
          method: "POST",
          body: JSON.stringify({ proposal_id }),
        }),
      web: () => webBackend.rejectPatch(proposal_id),
    }),

  pendingPatches: () =>
    route({
      tauri: async () => ({ patches: await invoke<PendingPatch[]>("pending_patches") }),
      bridge: () => requestJson<{ patches: PendingPatch[] }>("/api/agent/pending-patches"),
      web: () => webBackend.pendingPatches(),
    }),

  chatHistory: () =>
    route({
      tauri: async () => ({ history: await invoke<ChatMessage[]>("chat_history") }),
      bridge: () => requestJson<{ history: ChatMessage[] }>("/api/agent/history"),
      web: () => webBackend.chatHistory(),
    }),

  clearChatHistory: () =>
    route({
      tauri: async () => {
        await invoke("clear_chat_history");
        return { ok: true };
      },
      bridge: () => requestJson<{ ok: boolean }>("/api/agent/clear", { method: "POST" }),
      web: () => webBackend.clearChatHistory(),
    }),

  rollback: () =>
    route({
      tauri: async () => ({ reverted_path: await invoke<string | null>("rollback_snapshot") }),
      bridge: () => requestJson<{ reverted_path: string | null }>("/api/agent/rollback", { method: "POST" }),
      web: () => webBackend.rollback(),
    }),

  setPolicy: (policy: ApprovalPolicy) =>
    route({
      tauri: async () => {
        await invoke("set_approval_policy", { policy });
        return { ok: true };
      },
      bridge: () =>
        requestJson<{ ok: boolean }>("/api/agent/policy", {
          method: "POST",
          body: JSON.stringify({ policy }),
        }),
      web: () => webBackend.setPolicy(policy),
    }),

  ggufCatalog: () =>
    route({
      tauri: async () => ({ models: await invoke<GgufModelSpec[]>("gguf_catalog") }),
      bridge: () => requestJson<{ models: GgufModelSpec[] }>("/api/models/gguf"),
      web: () => ({ models: [] as GgufModelSpec[] }),
    }),

  ggufInstalled: () =>
    route({
      tauri: async () => ({ installed: await invoke<InstalledGgufModel[]>("gguf_installed") }),
      bridge: () => requestJson<{ installed: InstalledGgufModel[] }>("/api/models/gguf/installed"),
      web: () => ({ installed: [] as InstalledGgufModel[] }),
    }),

  ggufDownload: (url: string, filename: string, expected_sha256?: string) =>
    route({
      tauri: async () => {
        const [installed, sha256] = await invoke<[InstalledGgufModel, string]>("gguf_download", {
          url,
          filename,
          expectedSha256: expected_sha256 ?? null,
        });
        return { installed, sha256 };
      },
      bridge: () =>
        requestJson<{ installed: InstalledGgufModel; sha256: string }>("/api/models/gguf/download", {
          method: "POST",
          body: JSON.stringify({ url, filename, expected_sha256 }),
        }),
      web: () => {
        throw new Error("GGUF local model downloads require the Desktop/Android Incode IDE app.");
      },
    }),

  ggufDelete: (filename: string) =>
    route({
      tauri: async () => ({ deleted: await invoke<boolean>("gguf_delete", { filename }) }),
      bridge: () =>
        requestJson<{ deleted: boolean }>("/api/models/gguf/delete", {
          method: "POST",
          body: JSON.stringify({ filename }),
        }),
      web: () => ({ deleted: false }),
    }),

  llamaStatus: () =>
    route({
      tauri: async () => ({ status: await invoke<LlamaServerStatus>("llama_status") }),
      bridge: () => requestJson<{ status: LlamaServerStatus }>("/api/models/llama/status"),
      web: () => ({
        status: { running: false, model_filename: null, port: 8080, base_url: null, pid: null, binary_found: false },
      }),
    }),

  llamaStart: (filename: string, port = 8080, ctx_size = 16384) =>
    route({
      tauri: async () => ({
        status: await invoke<LlamaServerStatus>("llama_start", { filename, port, ctxSize: ctx_size }),
      }),
      bridge: () =>
        requestJson<{ status: LlamaServerStatus }>("/api/models/llama/start", {
          method: "POST",
          body: JSON.stringify({ filename, port, ctx_size }),
        }),
      web: () => {
        throw new Error("On-device llama.cpp requires the Desktop/Android Incode IDE app.");
      },
    }),

  llamaStop: () =>
    route({
      tauri: async () => ({ stopped: await invoke<boolean>("llama_stop") }),
      bridge: () => requestJson<{ stopped: boolean }>("/api/models/llama/stop", { method: "POST" }),
      web: () => ({ stopped: false }),
    }),

  runtimeCapabilities: () =>
    route({
      tauri: async () => ({ capabilities: await invoke<RuntimeCapabilities>("runtime_capabilities") }),
      bridge: () => requestJson<{ capabilities: RuntimeCapabilities }>("/api/runtime/capabilities"),
      web: () => ({
        capabilities: {
          os: "browser",
          arch: "wasm/js",
          has_git: false,
          has_ssh: false,
          has_proot: false,
          has_python: false,
          has_node: false,
          has_rustc: false,
          has_clang: false,
          has_llama_server: false,
        },
      }),
    }),

  toolchains: () =>
    route({
      tauri: async () => ({ toolchains: await invoke<ToolchainPack[]>("toolchains") }),
      bridge: () => requestJson<{ toolchains: ToolchainPack[] }>("/api/runtime/toolchains"),
      web: () => ({ toolchains: [] as ToolchainPack[] }),
    }),

  toolchainInstalled: () =>
    route({
      tauri: async () => ({ installed: await invoke<InstalledToolchain[]>("toolchain_installed") }),
      bridge: () => requestJson<{ installed: InstalledToolchain[] }>("/api/runtime/toolchains/installed"),
      web: () => ({ installed: [] as InstalledToolchain[] }),
    }),

  toolchainInstall: (pack_id: string, url: string, expected_sha256?: string) =>
    route({
      tauri: async () => ({
        installed: await invoke<InstalledToolchain>("toolchain_install", {
          packId: pack_id,
          url,
          expectedSha256: expected_sha256 ?? null,
        }),
      }),
      bridge: () =>
        requestJson<{ installed: InstalledToolchain }>("/api/runtime/toolchains/install", {
          method: "POST",
          body: JSON.stringify({ pack_id, url, expected_sha256 }),
        }),
      web: () => {
        throw new Error("Android PRoot toolchains require the Android APK.");
      },
    }),

  toolchainRemove: (pack_id: string) =>
    route({
      tauri: async () => ({ removed: await invoke<boolean>("toolchain_remove", { packId: pack_id }) }),
      bridge: () =>
        requestJson<{ removed: boolean }>("/api/runtime/toolchains/remove", {
          method: "POST",
          body: JSON.stringify({ pack_id }),
        }),
      web: () => ({ removed: false }),
    }),

  listSshTargets: () =>
    route({
      tauri: async () => {
        const [active_ssh_target_id, targets] = await invoke<[string | null, RemoteSshTarget[]]>(
          "list_ssh_targets"
        );
        return { active_ssh_target_id, targets };
      },
      bridge: () =>
        requestJson<{ active_ssh_target_id: string | null; targets: RemoteSshTarget[] }>("/api/runtime/ssh"),
      web: () => ({ active_ssh_target_id: null, targets: [] as RemoteSshTarget[] }),
    }),

  upsertSshTarget: (target: RemoteSshTarget) =>
    route({
      tauri: async () => {
        await invoke("upsert_ssh_target", { target });
        return { ok: true };
      },
      bridge: () =>
        requestJson<{ ok: boolean }>("/api/runtime/ssh", {
          method: "POST",
          body: JSON.stringify(target),
        }),
      web: () => {
        throw new Error("Pure-Rust SSH offload requires the Desktop/Mobile Incode IDE app.");
      },
    }),

  selectRuntime: (ssh_target_id: string | null) =>
    route({
      tauri: async () => ({
        active: await invoke<string>("select_execution_target", { sshTargetId: ssh_target_id }),
      }),
      bridge: () =>
        requestJson<{ active: string }>("/api/runtime/select", {
          method: "POST",
          body: JSON.stringify({ ssh_target_id }),
        }),
      web: () => ({ active: "browser" }),
    }),

  subscribeAgentEvents: (onEvent: (ev: AgentEvent) => void): (() => void) => {
    let disposed = false;
    let cleanup: (() => void) | null = null;

    if (isTauriRuntime()) {
      void listen<AgentEvent>("agent-event", (event) => onEvent(event.payload)).then((fn) => {
        if (disposed) fn();
        else cleanup = fn;
      });
      return () => {
        disposed = true;
        cleanup?.();
      };
    }

    void getBackendMode().then((mode) => {
      if (disposed) return;
      if (mode === "web") {
        cleanup = webBackend.subscribe(onEvent);
      } else {
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const ws = new WebSocket(`${proto}//${location.host}/ws/agent`);
        ws.onmessage = (msg) => onEvent(JSON.parse(msg.data) as AgentEvent);
        cleanup = () => ws.close();
      }
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  },

  connectTerminal: async (
    onOutput: (chunk: string) => void,
    onState: (msg: string) => void
  ): Promise<TerminalConnection> => {
    const mode = await getBackendMode();
    if (mode === "tauri") {
      const sessionId = await invoke<string>("terminal_spawn");
      const unlisten = await listen<{ session_id: string; data: string }>(
        "terminal-output",
        (ev) => {
          if (ev.payload.session_id === sessionId) {
            onOutput(ev.payload.data);
          }
        }
      );
      onState("\r\n[Connected to Incode PTY (Tauri)]\r\n");
      return {
        send: (data) => void invoke("terminal_send", { sessionId, data }),
        resize: (cols, rows) => void invoke("terminal_resize", { sessionId, cols, rows }),
        close: () => {
          unlisten();
          void invoke("terminal_kill", { sessionId });
          onState("\r\n[PTY disconnected]\r\n");
        },
      };
    }

    if (mode === "web") {
      onState(
        "\r\n[Browser Web Mode] Native PTY shells & compilers require the Desktop or Android app.\r\n"
      );
      return {
        send: () => {},
        resize: () => {},
        close: () => {},
      };
    }

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/terminal`);
    ws.onmessage = (ev) => onOutput(String(ev.data));
    ws.onopen = () => onState("\r\n[Connected to Incode PTY]\r\n");
    ws.onclose = () => onState("\r\n[PTY disconnected]\r\n");
    return {
      send: (data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      },
      resize: (cols, rows) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "resize", cols, rows }));
        }
      },
      close: () => ws.close(),
    };
  },
};
