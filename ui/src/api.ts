import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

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

export const api = {
  getWorkspace: async () =>
    isTauriRuntime()
      ? { workspace: await invoke<WorkspaceInfo | null>("workspace_info") }
      : requestJson<{ workspace: WorkspaceInfo | null }>("/api/workspace"),

  recentWorkspaces: async () =>
    isTauriRuntime()
      ? { recent: await invoke<RecentWorkspace[]>("recent_workspaces") }
      : requestJson<{ recent: RecentWorkspace[] }>("/api/workspace/recent"),

  restoreLastWorkspace: async () =>
    isTauriRuntime()
      ? { workspace: await invoke<WorkspaceInfo | null>("restore_last_workspace") }
      : requestJson<{ workspace: WorkspaceInfo | null }>("/api/workspace/restore-last", {
          method: "POST",
        }),

  openLocal: async (path: string) =>
    isTauriRuntime()
      ? { workspace: await invoke<WorkspaceInfo>("open_local_workspace", { path }) }
      : requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/open-local", {
          method: "POST",
          body: JSON.stringify({ path }),
        }),

  openGitHub: async (payload: {
    owner: string;
    repo: string;
    branch?: string;
    local_clone: boolean;
    shallow: boolean;
  }) =>
    isTauriRuntime()
      ? {
          workspace: await invoke<WorkspaceInfo>("open_github_repo", {
            owner: payload.owner,
            repo: payload.repo,
            branch: payload.branch ?? null,
            localClone: payload.local_clone,
            shallow: payload.shallow,
          }),
        }
      : requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/open-github", {
          method: "POST",
          body: JSON.stringify(payload),
        }),

  upgradeToLocal: async () =>
    isTauriRuntime()
      ? { workspace: await invoke<WorkspaceInfo>("upgrade_direct_to_local") }
      : requestJson<{ workspace: WorkspaceInfo }>("/api/workspace/upgrade-local", { method: "POST" }),

  listFiles: async () =>
    isTauriRuntime()
      ? { files: await invoke<FileEntry[]>("list_files") }
      : requestJson<{ files: FileEntry[] }>("/api/files"),

  readFile: async (path: string) => {
    if (isTauriRuntime()) {
      const [content, symbols] = await Promise.all([
        invoke<string>("read_file", { path }),
        invoke<AstSymbol[]>("file_symbols", { path }).catch(() => []),
      ]);
      return { path, content, symbols };
    }
    return requestJson<{ path: string; content: string; symbols: AstSymbol[] }>(
      `/api/files/read?path=${encodeURIComponent(path)}`
    );
  },

  writeFile: async (path: string, content: string) =>
    isTauriRuntime()
      ? { ok: true, symbols: await invoke<AstSymbol[]>("write_file", { path, content }) }
      : requestJson<{ ok: boolean; symbols: AstSymbol[] }>("/api/files/write", {
          method: "POST",
          body: JSON.stringify({ path, content }),
        }),

  deleteFile: async (path: string) => {
    if (isTauriRuntime()) {
      await invoke("delete_file", { path });
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>("/api/files/delete", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  },

  searchText: async (q: string) =>
    isTauriRuntime()
      ? { matches: await invoke<TextMatch[]>("search_text", { query: q, limit: 40 }) }
      : requestJson<{ matches: TextMatch[] }>(`/api/files/search?q=${encodeURIComponent(q)}`),

  revertFile: async (path: string) => {
    if (isTauriRuntime()) {
      const content = await invoke<string>("revert_file", { path });
      const symbols = await invoke<AstSymbol[]>("file_symbols", { path }).catch(() => []);
      return { path, content, symbols };
    }
    return requestJson<{ path: string; content: string; symbols: AstSymbol[] }>(
      "/api/files/revert",
      { method: "POST", body: JSON.stringify({ path }) }
    );
  },

  fileEdges: async (path: string) =>
    isTauriRuntime()
      ? { edges: await invoke<AstEdge[]>("file_edges", { path }) }
      : requestJson<{ edges: AstEdge[] }>(`/api/index/edges?path=${encodeURIComponent(path)}`),

  searchSymbols: async (q: string) =>
    isTauriRuntime()
      ? { symbols: await invoke<IndexedSymbol[]>("search_symbols", { query: q, limit: 30 }) }
      : requestJson<{ symbols: IndexedSymbol[] }>(`/api/index/hybrid?q=${encodeURIComponent(q)}`),

  rebuildIndex: async () =>
    isTauriRuntime()
      ? { stats: await invoke<unknown>("index_workspace") }
      : requestJson<{ stats: unknown }>("/api/index/rebuild", { method: "POST" }),

  getContext: async () =>
    isTauriRuntime()
      ? { context: await invoke<AgentContextSnapshot>("context_snapshot") }
      : requestJson<{ context: AgentContextSnapshot }>("/api/context"),

  gitStatus: async () =>
    isTauriRuntime()
      ? { entries: await invoke<GitStatusEntry[]>("git_status") }
      : requestJson<{ entries: GitStatusEntry[] }>("/api/git/status"),

  gitDiff: async () =>
    isTauriRuntime()
      ? { diff: await invoke<string>("git_diff_text") }
      : requestJson<{ diff: string }>("/api/git/diff"),

  gitBranches: async () =>
    isTauriRuntime()
      ? { branches: await invoke<GitBranchInfo[]>("git_branches") }
      : requestJson<{ branches: GitBranchInfo[] }>("/api/git/branches"),

  gitCheckout: async (branch: string, create = false) =>
    isTauriRuntime()
      ? { workspace: await invoke<WorkspaceInfo>("git_checkout", { branch, create }) }
      : requestJson<{ workspace: WorkspaceInfo }>("/api/git/checkout", {
          method: "POST",
          body: JSON.stringify({ branch, create }),
        }),

  gitPull: async () =>
    isTauriRuntime()
      ? { message: await invoke<string>("git_pull") }
      : requestJson<{ message: string }>("/api/git/pull", { method: "POST" }),

  gitCommits: async () =>
    isTauriRuntime()
      ? { commits: await invoke<GitCommitSummary[]>("git_recent_commits") }
      : requestJson<{ commits: GitCommitSummary[] }>("/api/git/commits"),

  gitCommit: async (message: string, target_branch?: string, push = false) =>
    isTauriRuntime()
      ? {
          message: await invoke<string>("git_commit_and_push", {
            message,
            targetBranch: target_branch ?? null,
            push,
          }),
        }
      : requestJson<{ message: string }>("/api/git/commit", {
          method: "POST",
          body: JSON.stringify({ message, target_branch, push }),
        }),

  gitCommitDraft: async () =>
    isTauriRuntime()
      ? { message: await invoke<string>("git_commit_draft") }
      : requestJson<{ message: string }>("/api/git/commit-draft"),

  oauthStart: async (client_id: string) =>
    isTauriRuntime()
      ? invoke<DeviceFlowStart>("oauth_device_start", { clientId: client_id })
      : requestJson<DeviceFlowStart>("/api/git/oauth/start", {
          method: "POST",
          body: JSON.stringify({ client_id }),
        }),

  oauthPoll: async (client_id: string, device_code: string) =>
    isTauriRuntime()
      ? invoke<OAuthPollResult>("oauth_device_poll", { clientId: client_id, deviceCode: device_code })
      : requestJson<OAuthPollResult>("/api/git/oauth/poll", {
          method: "POST",
          body: JSON.stringify({ client_id, device_code }),
        }),

  listBrains: async () => {
    if (isTauriRuntime()) {
      const [active_brain_id, profiles] = await invoke<[string, BrainProfile[]]>("list_brains");
      return { active_brain_id, profiles };
    }
    return requestJson<{ active_brain_id: string; profiles: BrainProfile[] }>("/api/brains");
  },

  selectBrain: async (brain_id: string) =>
    isTauriRuntime()
      ? { active: await invoke<BrainProfile>("select_brain", { brainId: brain_id }) }
      : requestJson<{ active: BrainProfile }>("/api/brains/select", {
          method: "POST",
          body: JSON.stringify({ brain_id }),
        }),

  upsertBrain: async (profile: BrainProfile) => {
    if (isTauriRuntime()) {
      await invoke("upsert_brain", { profile });
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>("/api/brains/upsert", {
      method: "POST",
      body: JSON.stringify(profile),
    });
  },

  setSecret: async (key: string, value: string) => {
    if (isTauriRuntime()) {
      await invoke("set_secret", { key, value });
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>("/api/secrets", {
      method: "POST",
      body: JSON.stringify({ key, value }),
    });
  },

  secretStatus: async () =>
    isTauriRuntime()
      ? { status: await invoke<SecretStatus>("secret_status") }
      : requestJson<{ status: SecretStatus }>("/api/secrets/status"),

  runPrompt: async (prompt: string, active_file?: string, cursor_line?: number) =>
    isTauriRuntime()
      ? {
          reply: await invoke<string>("run_agent_prompt", {
            prompt,
            activeFile: active_file ?? null,
            cursorLine: cursor_line ?? null,
          }),
        }
      : requestJson<{ reply: string }>("/api/agent/prompt", {
          method: "POST",
          body: JSON.stringify({ prompt, active_file, cursor_line }),
        }),

  cancelAgent: async () =>
    isTauriRuntime()
      ? { cancelled: await invoke<boolean>("cancel_agent") }
      : requestJson<{ cancelled: boolean }>("/api/agent/cancel", { method: "POST" }),

  applyPatch: async (proposal_id: string) =>
    isTauriRuntime()
      ? { report: await invoke<DiffReport>("apply_pending_patch", { proposalId: proposal_id }) }
      : requestJson<{ report: DiffReport }>("/api/agent/apply-patch", {
          method: "POST",
          body: JSON.stringify({ proposal_id }),
        }),

  rejectPatch: async (proposal_id: string) =>
    isTauriRuntime()
      ? { rejected: await invoke<boolean>("reject_pending_patch", { proposalId: proposal_id }) }
      : requestJson<{ rejected: boolean }>("/api/agent/reject-patch", {
          method: "POST",
          body: JSON.stringify({ proposal_id }),
        }),

  pendingPatches: async () =>
    isTauriRuntime()
      ? { patches: await invoke<PendingPatch[]>("pending_patches") }
      : requestJson<{ patches: PendingPatch[] }>("/api/agent/pending-patches"),

  chatHistory: async () =>
    isTauriRuntime()
      ? { history: await invoke<ChatMessage[]>("chat_history") }
      : requestJson<{ history: ChatMessage[] }>("/api/agent/history"),

  clearChatHistory: async () => {
    if (isTauriRuntime()) {
      await invoke("clear_chat_history");
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>("/api/agent/clear", { method: "POST" });
  },

  rollback: async () =>
    isTauriRuntime()
      ? { reverted_path: await invoke<string | null>("rollback_snapshot") }
      : requestJson<{ reverted_path: string | null }>("/api/agent/rollback", { method: "POST" }),

  setPolicy: async (policy: ApprovalPolicy) => {
    if (isTauriRuntime()) {
      await invoke("set_approval_policy", { policy });
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>("/api/agent/policy", {
      method: "POST",
      body: JSON.stringify({ policy }),
    });
  },

  ggufCatalog: async () =>
    isTauriRuntime()
      ? { models: await invoke<GgufModelSpec[]>("gguf_catalog") }
      : requestJson<{ models: GgufModelSpec[] }>("/api/models/gguf"),

  ggufInstalled: async () =>
    isTauriRuntime()
      ? { installed: await invoke<InstalledGgufModel[]>("gguf_installed") }
      : requestJson<{ installed: InstalledGgufModel[] }>("/api/models/gguf/installed"),

  ggufDownload: async (url: string, filename: string, expected_sha256?: string) =>
    isTauriRuntime()
      ? (() =>
          invoke<[InstalledGgufModel, string]>("gguf_download", {
            url,
            filename,
            expectedSha256: expected_sha256 ?? null,
          }).then(([installed, sha256]) => ({ installed, sha256 })))()
      : requestJson<{ installed: InstalledGgufModel; sha256: string }>("/api/models/gguf/download", {
          method: "POST",
          body: JSON.stringify({ url, filename, expected_sha256 }),
        }),

  ggufDelete: async (filename: string) =>
    isTauriRuntime()
      ? { deleted: await invoke<boolean>("gguf_delete", { filename }) }
      : requestJson<{ deleted: boolean }>("/api/models/gguf/delete", {
          method: "POST",
          body: JSON.stringify({ filename }),
        }),

  llamaStatus: async () =>
    isTauriRuntime()
      ? { status: await invoke<LlamaServerStatus>("llama_status") }
      : requestJson<{ status: LlamaServerStatus }>("/api/models/llama/status"),

  llamaStart: async (filename: string, port = 8080, ctx_size = 16384) =>
    isTauriRuntime()
      ? {
          status: await invoke<LlamaServerStatus>("llama_start", {
            filename,
            port,
            ctxSize: ctx_size,
          }),
        }
      : requestJson<{ status: LlamaServerStatus }>("/api/models/llama/start", {
          method: "POST",
          body: JSON.stringify({ filename, port, ctx_size }),
        }),

  llamaStop: async () =>
    isTauriRuntime()
      ? { stopped: await invoke<boolean>("llama_stop") }
      : requestJson<{ stopped: boolean }>("/api/models/llama/stop", { method: "POST" }),

  runtimeCapabilities: async () =>
    isTauriRuntime()
      ? { capabilities: await invoke<RuntimeCapabilities>("runtime_capabilities") }
      : requestJson<{ capabilities: RuntimeCapabilities }>("/api/runtime/capabilities"),

  toolchains: async () =>
    isTauriRuntime()
      ? { toolchains: await invoke<ToolchainPack[]>("toolchains") }
      : requestJson<{ toolchains: ToolchainPack[] }>("/api/runtime/toolchains"),

  toolchainInstalled: async () =>
    isTauriRuntime()
      ? { installed: await invoke<InstalledToolchain[]>("toolchain_installed") }
      : requestJson<{ installed: InstalledToolchain[] }>("/api/runtime/toolchains/installed"),

  toolchainInstall: async (pack_id: string, url: string, expected_sha256?: string) =>
    isTauriRuntime()
      ? {
          installed: await invoke<InstalledToolchain>("toolchain_install", {
            packId: pack_id,
            url,
            expectedSha256: expected_sha256 ?? null,
          }),
        }
      : requestJson<{ installed: InstalledToolchain }>("/api/runtime/toolchains/install", {
          method: "POST",
          body: JSON.stringify({ pack_id, url, expected_sha256 }),
        }),

  toolchainRemove: async (pack_id: string) =>
    isTauriRuntime()
      ? { removed: await invoke<boolean>("toolchain_remove", { packId: pack_id }) }
      : requestJson<{ removed: boolean }>("/api/runtime/toolchains/remove", {
          method: "POST",
          body: JSON.stringify({ pack_id }),
        }),

  listSshTargets: async () => {
    if (isTauriRuntime()) {
      const [active_ssh_target_id, targets] = await invoke<[string | null, RemoteSshTarget[]]>(
        "list_ssh_targets"
      );
      return { active_ssh_target_id, targets };
    }
    return requestJson<{ active_ssh_target_id: string | null; targets: RemoteSshTarget[] }>(
      "/api/runtime/ssh"
    );
  },

  upsertSshTarget: async (target: RemoteSshTarget) => {
    if (isTauriRuntime()) {
      await invoke("upsert_ssh_target", { target });
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>("/api/runtime/ssh", {
      method: "POST",
      body: JSON.stringify(target),
    });
  },

  selectRuntime: async (ssh_target_id: string | null) =>
    isTauriRuntime()
      ? {
          active: await invoke<string>("select_execution_target", {
            sshTargetId: ssh_target_id,
          }),
        }
      : requestJson<{ active: string }>("/api/runtime/select", {
          method: "POST",
          body: JSON.stringify({ ssh_target_id }),
        }),

  subscribeAgentEvents: (onEvent: (ev: AgentEvent) => void): (() => void) => {
    if (isTauriRuntime()) {
      let unlisten: (() => void) | null = null;
      void listen<AgentEvent>("agent-event", (event) => onEvent(event.payload)).then((fn) => {
        unlisten = fn;
      });
      return () => unlisten?.();
    }
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/agent`);
    ws.onmessage = (msg) => onEvent(JSON.parse(msg.data) as AgentEvent);
    return () => ws.close();
  },

  connectTerminal: async (
    onOutput: (chunk: string) => void,
    onState: (msg: string) => void
  ): Promise<TerminalConnection> => {
    if (isTauriRuntime()) {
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
