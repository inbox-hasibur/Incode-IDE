/**
 * Original minimal colored SVG file-type & folder icons for Explorer and Editor Tabs.
 * Zero external icon dumps, zero emoji, uniform 16x16 grid.
 */
function badgeIcon(bg: string, label: string, fg = "#1e1e1e", fontSize = 7.4): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="${bg}"/><text x="8" y="10.8" text-anchor="middle" font-family="Segoe UI,system-ui,sans-serif" font-size="${fontSize}" font-weight="700" fill="${fg}">${label}</text></svg>`;
}

export function getFolderIconSvg(expanded: boolean): string {
  if (expanded) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 3.5h4.2l1.2 1.3h7.6v1.6H3.2L1.5 12.6z" fill="#c09553"/><path d="M2.8 6.8h12.2l-1.5 6.4H1.3z" fill="#dcb67a"/></svg>`;
  }
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 3.5h4.2l1.2 1.3h7.6v8.2h-13z" fill="#c09553"/></svg>`;
}

export function getFileIconSvg(filePath: string): string {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() ?? lower;

  if (base === "incode-settings" || base === "settings") {
    return `<span class="codicon codicon-settings-gear" style="color:#cccccc;font-size:14px;"></span>`;
  }
  if (base === "cargo.toml" || base === "cargo.lock") {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="#dea584" stroke-width="1.8"/><circle cx="8" cy="8" r="2.2" fill="#dea584"/></svg>`;
  }
  if (base === "package.json" || base === "package-lock.json") {
    return badgeIcon("#68a063", "{}", "#111113", 7.8);
  }
  if (base === "tsconfig.json") {
    return badgeIcon("#3178c6", "TS", "#ffffff", 6.8);
  }
  if (base === "vite.config.ts" || base === "vite.config.js") {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,14 2,3 8,5.4 14,3" fill="#9c7dff"/><polygon points="8,11 6.2,5.6 9.9,4.2" fill="#ffd666"/></svg>`;
  }
  if (base === ".gitignore" || base.startsWith(".git")) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,1.5 14.5,8 8,14.5 1.5,8" fill="#f14e32"/><circle cx="8" cy="6.2" r="1.2" fill="#fff"/><circle cx="8" cy="10.2" r="1.2" fill="#fff"/><line x1="8" y1="6.2" x2="8" y2="10.2" stroke="#fff" stroke-width="1.2"/></svg>`;
  }
  if (base.endsWith(".md") || base.endsWith(".mdx")) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10" rx="1.6" fill="none" stroke="#519aba" stroke-width="1.4"/><path d="M4 10.2V5.8l2 2.2 2-2.2v4.4M11.2 5.8v4.2m-1.3-1.4 1.3 1.5 1.3-1.5" fill="none" stroke="#519aba" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (base.endsWith(".ts") || base.endsWith(".tsx")) {
    return badgeIcon("#3178c6", "TS", "#ffffff", 6.8);
  }
  if (base.endsWith(".js") || base.endsWith(".jsx") || base.endsWith(".mjs") || base.endsWith(".cjs")) {
    return badgeIcon("#f1e05a", "JS", "#1e1e1e", 6.8);
  }
  if (base.endsWith(".rs")) {
    return badgeIcon("#dea584", "RS", "#1e1e1e", 6.6);
  }
  if (base.endsWith(".py")) {
    return badgeIcon("#4b8bbe", "PY", "#ffde57", 6.6);
  }
  if (base.endsWith(".c") || base.endsWith(".h")) {
    return badgeIcon("#659ad2", "C", "#ffffff", 7.8);
  }
  if (base.endsWith(".cpp") || base.endsWith(".hpp") || base.endsWith(".cc")) {
    return badgeIcon("#00599c", "C+", "#ffffff", 6.6);
  }
  if (base.endsWith(".html") || base.endsWith(".htm")) {
    return badgeIcon("#e34f26", "<>", "#ffffff", 6.6);
  }
  if (base.endsWith(".css") || base.endsWith(".scss")) {
    return badgeIcon("#563d7c", "#", "#ffffff", 8.2);
  }
  if (base.endsWith(".json")) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><text x="8" y="12" text-anchor="middle" font-family="Consolas,monospace" font-size="11.5" font-weight="700" fill="#cbcb41">{}</text></svg>`;
  }
  if (base.endsWith(".yml") || base.endsWith(".yaml") || base.endsWith(".toml")) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M3 8h7M3 12h10" stroke="#9e9ea7" stroke-width="1.5" stroke-linecap="round"/><circle cx="12.5" cy="8" r="1.4" fill="#d97757"/></svg>`;
  }
  if (base.endsWith(".svg") || base.endsWith(".png") || base.endsWith(".jpg") || base.endsWith(".jpeg") || base.endsWith(".webp")) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.6" fill="none" stroke="#a074c4" stroke-width="1.4"/><circle cx="5.5" cy="6" r="1.2" fill="#a074c4"/><path d="M3 12l3.4-3.4 2.4 2.3 1.9-1.9L13 12" fill="none" stroke="#a074c4" stroke-width="1.2"/></svg>`;
  }
  if (base.endsWith(".sh") || base.endsWith(".ps1") || base.endsWith(".bat")) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.6" fill="#2d333b" stroke="#6e7681"/><path d="M4.2 5.8 6.8 8l-2.6 2.2M8 10.2h3.5" fill="none" stroke="#89d185" stroke-width="1.3" stroke-linecap="round"/></svg>`;
  }
  if (base.endsWith(".kt") || base.endsWith(".java")) {
    return badgeIcon("#a97bff", "KT", "#ffffff", 6.6);
  }
  if (base.endsWith(".swift")) {
    return badgeIcon("#f05138", "SW", "#ffffff", 6.2);
  }
  if (base === "vercel.json") {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,3 14,13 2,13" fill="#e0e0e0"/></svg>`;
  }
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2h6l3 3v9h-9z" fill="none" stroke="#9e9ea7" stroke-width="1.2"/><path d="M9.5 2v3h3" fill="none" stroke="#9e9ea7" stroke-width="1.2"/></svg>`;
}
