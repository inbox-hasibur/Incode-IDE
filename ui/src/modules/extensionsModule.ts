import { escapeHtml } from "../api";

interface OpenVsxExtension {
  name: string;
  namespace: string;
  displayName?: string;
  description?: string;
  version?: string;
  downloadCount?: number;
  averageRating?: number;
  files?: { icon?: string };
}

interface OpenVsxSearchResponse {
  extensions?: OpenVsxExtension[];
}

export const EXTENSIONS_VIEW_HTML = `
  <div id="sidebar-extensions" class="sidebar-view">
    <div class="pane-head">
      <span class="pane-title">Extensions</span>
      <div class="pane-actions">
        <button type="button" id="ext-refresh-btn" class="icon-btn" title="Refresh Open VSX Registry" aria-label="Refresh Extensions">
          <span class="codicon codicon-refresh"></span>
        </button>
      </div>
    </div>
    <div class="search-box-wrap">
      <input id="ext-search-input" placeholder="Search Extensions in Open VSX..." autocomplete="off" />
      <div class="ext-note">Powered by <a href="https://open-vsx.org/" target="_blank" rel="noopener noreferrer">Open VSX Registry</a>. Native <code>.vsix</code> runtime planned for desktop/mobile builds.</div>
    </div>
    <div id="ext-list" class="ext-scroll"></div>
  </div>
`;

const BUILTIN_MODULES = [
  { name: "Tree-sitter AST Index", id: "incode.treesitter", desc: "Rust, TypeScript, JS, Python & C symbol + edge parser" },
  { name: "Direct GitHub RAM Mode", id: "incode.github-ram", desc: "Zero-storage recursive tree loader & Git Data API commits" },
  { name: "Brain Swap Context", id: "incode.context", desc: "Persistent .agent-context/ capsule across model swaps" },
  { name: "Code Minimap Scrubber", id: "incode.minimap", desc: "Interactive right-edge syntax-tinted code preview" },
  { name: "Open VSX Browser", id: "incode.openvsx", desc: "Live search over the open-source VS Code extension registry" },
];

/**
 * Live Extensions Marketplace sidebar backed by the public CORS-enabled Open VSX Registry API.
 * Honestly displays real marketplace listings without faking .vsix installation in browser mode.
 */
export class ExtensionsController {
  private searchTimer: number | null = null;
  private loaded = false;

  bindControls() {
    const input = document.getElementById("ext-search-input") as HTMLInputElement | null;
    if (input) {
      input.addEventListener("input", () => {
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = window.setTimeout(() => void this.loadRegistry(input.value.trim()), 260);
      });
    }
    document.getElementById("ext-refresh-btn")?.addEventListener("click", () => {
      const q = (document.getElementById("ext-search-input") as HTMLInputElement | null)?.value.trim() ?? "";
      void this.loadRegistry(q);
    });
  }

  ensureLoaded() {
    if (!this.loaded) {
      this.loaded = true;
      void this.loadRegistry("");
    }
  }

  private async loadRegistry(query: string) {
    const list = document.getElementById("ext-list");
    if (!list) return;

    const builtinHtml = `
      <div class="ext-section-head"><span>Built-in Modules</span><span class="accordion-count">${BUILTIN_MODULES.length}</span></div>
      ${BUILTIN_MODULES.map(
        (m) => `
          <div class="ext-card">
            <div class="ext-icon-box builtin"><span class="codicon codicon-extensions"></span></div>
            <div class="ext-meta">
              <div class="ext-title-row"><strong>${escapeHtml(m.name)}</strong><span class="badge ok">Active</span></div>
              <div class="ext-desc">${escapeHtml(m.desc)}</div>
              <div class="ext-sub">${escapeHtml(m.id)}</div>
            </div>
          </div>
        `
      ).join("")}
      <div class="ext-section-head"><span>Open VSX Marketplace</span><span class="accordion-count">${query ? "Search" : "Popular"}</span></div>
      <div id="ext-registry-body"><div class="accordion-empty">Loading from open-vsx.org...</div></div>
    `;
    list.innerHTML = builtinHtml;

    const target = document.getElementById("ext-registry-body")!;
    try {
      const qParam = encodeURIComponent(query || "python");
      const url = query
        ? `https://open-vsx.org/api/-/search?size=16&query=${qParam}`
        : `https://open-vsx.org/api/-/search?size=16&sortBy=downloadCount&sortOrder=desc`;
      const resp = await fetch(url, { headers: { Accept: "application/json" } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as OpenVsxSearchResponse;
      const exts = data.extensions ?? [];
      if (!exts.length) {
        target.innerHTML = `<div class="accordion-empty">No Open VSX extensions matched "${escapeHtml(query)}".</div>`;
        return;
      }
      target.innerHTML = exts
        .map((ext) => {
          const title = ext.displayName || ext.name;
          const downloads = formatDownloads(ext.downloadCount ?? 0);
          const rating = ext.averageRating ? ` · ★ ${ext.averageRating.toFixed(1)}` : "";
          const listingUrl = `https://open-vsx.org/extension/${encodeURIComponent(ext.namespace)}/${encodeURIComponent(ext.name)}`;
          const iconHtml = ext.files?.icon
            ? `<img src="${escapeHtml(ext.files.icon)}" alt="" loading="lazy" />`
            : `<span class="codicon codicon-package"></span>`;
          return `
            <a class="ext-card link" href="${listingUrl}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(title)} on Open VSX">
              <div class="ext-icon-box">${iconHtml}</div>
              <div class="ext-meta">
                <div class="ext-title-row"><strong>${escapeHtml(title)}</strong><span class="ext-dl">${downloads}${rating}</span></div>
                <div class="ext-desc">${escapeHtml(ext.description || "")}</div>
                <div class="ext-sub"><span>${escapeHtml(ext.namespace)}</span><span>v${escapeHtml(ext.version || "0.0.0")}</span></div>
              </div>
            </a>
          `;
        })
        .join("");
    } catch {
      target.innerHTML = `<div class="accordion-empty">Could not reach open-vsx.org. Check network or browse <a href="https://open-vsx.org/" target="_blank" rel="noopener noreferrer">Open VSX directly</a>.</div>`;
    }
  }
}

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}
