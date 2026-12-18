import { BrainProfile, api, escapeHtml } from "../api";

export const MODAL_HTML = `
  <div id="modal" class="modal-backdrop">
    <div class="modal-panel">
      <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
        <strong id="modal-title">Settings</strong>
        <button id="modal-close" class="btn small">Close</button>
      </div>
      <div id="modal-body" class="col"></div>
    </div>
  </div>
`;

export interface ModalsCallbacks {
  getBrains: () => BrainProfile[];
  getActiveBrainId: () => string;
  setActiveBrainId: (id: string) => void;
  updateHeaderPills: () => void;
  refreshAll: () => Promise<void>;
}

/**
 * Manages modal panels for Brain Swap, Credential Vault + OAuth Device Flow,
 * .agent-context inspector, Remote SSH targets, Android PRoot packs, and local GGUF / llama-server.
 */
export class ModalsController {
  private callbacks: ModalsCallbacks;

  constructor(callbacks: ModalsCallbacks) {
    this.callbacks = callbacks;
  }

  bindControls() {
    document.getElementById("modal-close")!.onclick = () => this.closeModal();
    document.getElementById("modal")!.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) this.closeModal();
    });
  }

  openModal(title: string): HTMLElement {
    document.getElementById("modal-title")!.textContent = title;
    const body = document.getElementById("modal-body")!;
    body.innerHTML = "";
    document.getElementById("modal")!.classList.add("open");
    return body;
  }

  closeModal() {
    document.getElementById("modal")!.classList.remove("open");
  }

  openBrainModal() {
    const body = this.openModal("Brain Swap (Context Persists)");
    const activeId = this.callbacks.getActiveBrainId();
    for (const brain of this.callbacks.getBrains()) {
      const item = document.createElement("div");
      item.className = "list-item";
      const active = brain.id === activeId;
      item.innerHTML = `
        <div>
          <div style="font-weight:600">${escapeHtml(brain.display_name)}</div>
          <small style="color:var(--muted)">${escapeHtml(brain.model)} · ${(brain.context_window / 1000).toFixed(0)}k ctx</small>
        </div>
        <span class="badge">${active ? "Active" : brain.is_free_or_offline ? "Free/Local" : "API"}</span>
      `;
      item.onclick = async () => {
        await api.selectBrain(brain.id);
        this.callbacks.setActiveBrainId(brain.id);
        this.callbacks.updateHeaderPills();
        this.closeModal();
      };
      body.appendChild(item);
    }

    const customCard = document.createElement("div");
    customCard.className = "card";
    customCard.innerHTML = `
      <h3>Add Custom Brain / CLI</h3>
      <div class="col">
        <select id="cb-kind">
          <option value="open_ai_compatible">OpenAI-Compatible / Ollama</option>
          <option value="open_router">OpenRouter Model</option>
          <option value="cli_subprocess">CLI Subprocess (stdin/stdout)</option>
          <option value="local_llama_cpp">Local llama-server</option>
        </select>
        <input id="cb-name" placeholder="Display Name (e.g. Local Qwen 7B)" />
        <input id="cb-model" placeholder="Model ID (e.g. qwen2.5-coder:7b)" />
        <input id="cb-endpoint" placeholder="Base URL or CLI Command (e.g. http://127.0.0.1:11434/v1)" />
        <button id="cb-save" class="btn primary">Save &amp; Switch</button>
      </div>
    `;
    body.appendChild(customCard);
    customCard.querySelector<HTMLButtonElement>("#cb-save")!.onclick = async () => {
      const kind = (customCard.querySelector("#cb-kind") as HTMLSelectElement).value;
      const display_name = (customCard.querySelector("#cb-name") as HTMLInputElement).value.trim();
      const model = (customCard.querySelector("#cb-model") as HTMLInputElement).value.trim();
      const ep = (customCard.querySelector("#cb-endpoint") as HTMLInputElement).value.trim();
      if (!display_name || !model) return alert("Enter display name and model.");
      const id = `custom-${Date.now()}`;
      const profile: BrainProfile = {
        id,
        display_name,
        kind,
        model,
        base_url: kind === "cli_subprocess" ? null : ep || null,
        command: kind === "cli_subprocess" ? ep || model : null,
        args: [],
        context_window: 32000,
        is_free_or_offline: kind !== "open_router",
      };
      await api.upsertBrain(profile);
      await api.selectBrain(id);
      await this.callbacks.refreshAll();
      this.closeModal();
    };
  }

  async openKeysModal() {
    const body = this.openModal("API Keys & GitHub OAuth");
    const st = await api
      .secretStatus()
      .then((r) => r.status)
      .catch(() => ({
        gemini_api_key: false,
        openrouter_api_key: false,
        custom_openai_api_key: false,
        github_token: false,
      }));
    const badge = (ok: boolean) =>
      `<span class="badge ${ok ? "" : "dirty"}">${ok ? "Configured" : "Not Set"}</span>`;
    body.innerHTML = `
      <div class="card">
        <h3>Google Gemini Free Tier Setup (Default)</h3>
        <div style="font-size:12px; color:var(--muted); line-height:1.45;">
          1. Create a free API key in <a href="https://aistudio.google.com/apikey" target="_blank" style="color:var(--text);">Google AI Studio</a>.<br/>
          2. Paste your <code>AIza...</code> key below (stored only in your private vault).
        </div>
      </div>
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">Google Gemini API Key</label>${badge(st.gemini_api_key)}</div>
      <input id="key-gemini" type="password" placeholder="AIza..." />
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">OpenRouter API Key</label>${badge(st.openrouter_api_key)}</div>
      <input id="key-openrouter" type="password" placeholder="sk-or-v1-..." />
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">Custom OpenAI-Compatible API Key</label>${badge(st.custom_openai_api_key)}</div>
      <input id="key-custom-openai" type="password" placeholder="Optional API key for Ollama/vLLM/Groq" />
      <div class="row" style="justify-content:space-between;"><label style="font-size:12px;color:var(--muted)">GitHub Personal Access Token</label>${badge(st.github_token)}</div>
      <input id="key-github" type="password" placeholder="ghp_... / github_pat_..." />
      <button id="save-keys-btn" class="btn primary">Save Keys to Vault</button>
      <div class="card" style="margin-top:8px;">
        <h3>GitHub OAuth Device Flow</h3>
        <div class="col">
          <input id="oauth-client-id" placeholder="GitHub OAuth App Client ID" />
          <button id="oauth-start-btn" class="btn small">Start Device Login</button>
          <div id="oauth-status" style="font-size:12px; color:var(--muted);"></div>
        </div>
      </div>
    `;

    document.getElementById("save-keys-btn")!.onclick = async () => {
      const g = (document.getElementById("key-gemini") as HTMLInputElement).value;
      const o = (document.getElementById("key-openrouter") as HTMLInputElement).value;
      const c = (document.getElementById("key-custom-openai") as HTMLInputElement).value;
      const gh = (document.getElementById("key-github") as HTMLInputElement).value;
      if (g) await api.setSecret("gemini_api_key", g);
      if (o) await api.setSecret("openrouter_api_key", o);
      if (c) await api.setSecret("custom_openai_api_key", c);
      if (gh) await api.setSecret("github_token", gh);
      this.closeModal();
    };

    document.getElementById("oauth-start-btn")!.onclick = async () => {
      const clientId = (document.getElementById("oauth-client-id") as HTMLInputElement).value.trim();
      const statusEl = document.getElementById("oauth-status")!;
      try {
        const flow = await api.oauthStart(clientId);
        statusEl.innerHTML = `Enter code <b>${escapeHtml(flow.user_code)}</b> at <a href="${escapeHtml(flow.verification_uri)}" target="_blank" style="color:var(--accent)">${escapeHtml(flow.verification_uri)}</a> <br/><button id="oauth-poll-btn" class="btn small primary" style="margin-top:6px;">Complete / Poll Sign-In</button>`;
        document.getElementById("oauth-poll-btn")!.onclick = async () => {
          const poll = await api.oauthPoll(clientId, flow.device_code);
          statusEl.textContent =
            poll.status === "authorized"
              ? "GitHub OAuth token saved to Vault."
              : `OAuth status: ${poll.status}`;
        };
      } catch (err) {
        statusEl.textContent = (err as Error).message;
      }
    };
  }

  async openContextModal() {
    const body = this.openModal(".agent-context/ Knowledge Base");
    try {
      const { context } = await api.getContext();
      body.innerHTML = `
        <div class="card"><h3>architecture.md</h3><pre class="diff-box">${escapeHtml(context.architecture_md || "(empty)")}</pre></div>
        <div class="card"><h3>session_ledger.md</h3><pre class="diff-box">${escapeHtml(context.session_ledger_md || "(empty)")}</pre></div>
      `;
    } catch (err) {
      body.textContent = (err as Error).message;
    }
  }

  async openRuntimeInfoModal() {
    const body = this.openModal("Runtime, Remote SSH & Offline Models");
    const [capsRes, tc, tcInst, gguf, inst, llamaRes, ssh] = await Promise.all([
      api.runtimeCapabilities(),
      api.toolchains(),
      api.toolchainInstalled(),
      api.ggufCatalog(),
      api.ggufInstalled(),
      api.llamaStatus(),
      api.listSshTargets(),
    ]);
    const llamaSt = llamaRes.status;
    const caps = capsRes.capabilities;
    const capBadge = (label: string, ok: boolean) =>
      `<span class="badge ${ok ? "" : "dirty"}">${label}: ${ok ? "yes" : "no"}</span>`;
    const instIds = new Set(tcInst.installed.map((i) => i.id));

    body.innerHTML = `
      <div class="card">
        <h3>Host / Device Capabilities (${escapeHtml(caps.os)}/${escapeHtml(caps.arch)})</h3>
        <div class="row" style="flex-wrap:wrap; gap:6px;">
          ${capBadge("git", caps.has_git)}
          ${capBadge("ssh", caps.has_ssh)}
          ${capBadge("proot", caps.has_proot)}
          ${capBadge("python", caps.has_python)}
          ${capBadge("node", caps.has_node)}
          ${capBadge("clang", caps.has_clang)}
          ${capBadge("rustc", caps.has_rustc)}
          ${capBadge("llama-server", caps.has_llama_server)}
        </div>
      </div>

      <div class="card">
        <h3>Execution Backend (Local Shell / Remote SSH)</h3>
        <div class="col">
          <div class="list-item runtime-opt" data-ssh="">
            <span>Local Workspace Shell / Android PRoot</span>
            <span class="badge">${ssh.active_ssh_target_id ? "Standby" : "Active"}</span>
          </div>
          ${ssh.targets
            .map(
              (t) =>
                `<div class="list-item runtime-opt" data-ssh="${escapeHtml(t.id)}">
                  <span>${escapeHtml(t.label)} (${escapeHtml(t.user)}@${escapeHtml(t.host)})</span>
                  <span class="badge">${ssh.active_ssh_target_id === t.id ? "Active" : "SSH"}</span>
                </div>`
            )
            .join("")}
          <div class="row">
            <input id="ssh-label" placeholder="Label (e.g. Home PC)" />
            <input id="ssh-host" placeholder="Host / IP" />
          </div>
          <div class="row">
            <input id="ssh-user" placeholder="SSH User" />
            <input id="ssh-ws" placeholder="Remote Path (e.g. /home/dev/repo)" />
          </div>
          <button id="ssh-add-btn" class="btn small">Add &amp; Activate SSH Target</button>
        </div>
      </div>

      <div class="card">
        <h3>Android PRoot Toolchains (ARM64)</h3>
        ${tc.toolchains
          .map(
            (t) =>
              `<div class="list-item">
                <span>${escapeHtml(t.display_name)}</span>
                <div class="row" style="gap:6px;">
                  <span class="badge">${t.approx_size_mb} MB</span>
                  ${
                    instIds.has(t.id)
                      ? `<button class="btn small rm-pack" data-id="${escapeHtml(t.id)}">Remove</button>`
                      : `<button class="btn small inst-pack" data-id="${escapeHtml(t.id)}">Install</button>`
                  }
                </div>
              </div>`
          )
          .join("")}
      </div>

      <div class="card">
        <h3>Installed Local GGUF Models &amp; llama-server</h3>
        <div class="list-item" style="margin-bottom:8px;">
          <span>llama-server: ${llamaSt.running ? `Running (${escapeHtml(llamaSt.model_filename ?? "")} :${llamaSt.port})` : "Stopped"}</span>
          ${
            llamaSt.running
              ? `<button id="llama-stop-btn" class="btn small">Stop Server</button>`
              : `<span class="badge">${llamaSt.binary_found ? "Ready" : "Binary Missing"}</span>`
          }
        </div>
        <div id="gguf-installed-list" class="col">
          ${
            inst.installed.length
              ? inst.installed
                  .map(
                    (m) =>
                      `<div class="list-item"><span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.filename)}</span><div class="row" style="gap:6px;"><button class="btn small primary start-llama" data-file="${escapeHtml(m.filename)}">Run</button><button class="btn small del-gguf" data-file="${escapeHtml(m.filename)}">Delete</button></div></div>`
                  )
                  .join("")
              : `<span style="font-size:12px;color:var(--muted);">No local GGUF models downloaded.</span>`
          }
        </div>
      </div>

      <div class="card">
        <h3>Curated Offline Coding Models</h3>
        ${gguf.models
          .map(
            (m) =>
              `<div class="list-item"><div><div>${escapeHtml(m.display_name)}</div><small style="color:var(--muted)">${m.approx_size_mb} MB · ${m.min_ram_gb}GB RAM</small></div><button class="btn small primary dl-gguf" data-url="${escapeHtml(m.download_url)}" data-file="${escapeHtml(m.filename)}">Download</button></div>`
          )
          .join("")}
      </div>
    `;

    body.querySelectorAll<HTMLElement>(".runtime-opt").forEach((el) => {
      el.onclick = async () => {
        await api.selectRuntime(el.dataset.ssh || null);
        await this.openRuntimeInfoModal();
      };
    });
    document.getElementById("ssh-add-btn")!.onclick = async () => {
      const label = (document.getElementById("ssh-label") as HTMLInputElement).value.trim();
      const host = (document.getElementById("ssh-host") as HTMLInputElement).value.trim();
      const user = (document.getElementById("ssh-user") as HTMLInputElement).value.trim();
      const remote_workspace =
        (document.getElementById("ssh-ws") as HTMLInputElement).value.trim() || ".";
      if (!host || !user) return alert("Enter SSH host and user.");
      const id = `ssh-${Date.now()}`;
      await api.upsertSshTarget({
        id,
        label: label || host,
        host,
        port: 22,
        user,
        remote_workspace,
      });
      await api.selectRuntime(id);
      await this.openRuntimeInfoModal();
    };
    body.querySelectorAll<HTMLButtonElement>(".rm-pack").forEach((btn) => {
      btn.onclick = async () => {
        await api.toolchainRemove(btn.dataset.id!);
        await this.openRuntimeInfoModal();
      };
    });
    body.querySelectorAll<HTMLButtonElement>(".inst-pack").forEach((btn) => {
      btn.onclick = async () => {
        const packId = btn.dataset.id!;
        const url = prompt(`Enter tar.gz archive URL for ${packId}:`);
        if (!url?.trim()) return;
        const sha = prompt("Optional expected SHA-256 hex (leave empty to skip):") || undefined;
        try {
          await api.toolchainInstall(packId, url.trim(), sha);
          await this.openRuntimeInfoModal();
        } catch (err) {
          alert((err as Error).message);
        }
      };
    });
    document.getElementById("llama-stop-btn")?.addEventListener("click", async () => {
      await api.llamaStop();
      await this.openRuntimeInfoModal();
    });
    body.querySelectorAll<HTMLButtonElement>(".start-llama").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api.llamaStart(btn.dataset.file!);
          await this.callbacks.refreshAll();
          await this.openRuntimeInfoModal();
        } catch (err) {
          alert((err as Error).message);
        }
      };
    });
    body.querySelectorAll<HTMLButtonElement>(".del-gguf").forEach((btn) => {
      btn.onclick = async () => {
        await api.ggufDelete(btn.dataset.file!);
        await this.openRuntimeInfoModal();
      };
    });
    body.querySelectorAll<HTMLButtonElement>(".dl-gguf").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = "Downloading...";
        try {
          await api.ggufDownload(btn.dataset.url!, btn.dataset.file!);
          await this.openRuntimeInfoModal();
        } catch (err) {
          alert((err as Error).message);
          btn.disabled = false;
          btn.textContent = "Download";
        }
      };
    });
  }
}
