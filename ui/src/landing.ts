type PlatformId = "windows" | "macos" | "linux" | "android" | "ios";

interface GitHubAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name?: string;
  html_url?: string;
  assets?: GitHubAsset[];
}

function basePrefix(): string {
  return location.pathname.startsWith("/incode-ide") ? "/incode-ide" : "";
}

function detectVisitorOs(): PlatformId | null {
  const uaData = (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData;
  const raw = `${uaData?.platform ?? ""} ${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (raw.includes("android")) return "android";
  if (raw.includes("iphone") || raw.includes("ipad") || raw.includes("ipod")) return "ios";
  if (raw.includes("mac") && navigator.maxTouchPoints > 1) return "ios";
  if (raw.includes("win")) return "windows";
  if (raw.includes("mac")) return "macos";
  if (raw.includes("linux") || raw.includes("x11")) return "linux";
  return null;
}

const OS_LABELS: Record<PlatformId, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  android: "Android",
  ios: "iOS",
};

function applySubpathLinks() {
  const prefix = basePrefix();
  const ideHref = `${prefix}/ide`;
  for (const id of ["nav-web-link", "nav-launch-btn", "hero-launch-btn", "inline-launch-link", "strip-web-pill", "bottom-launch-btn", "footer-web-link"]) {
    const el = document.getElementById(id) as HTMLAnchorElement | null;
    if (el) el.href = ideHref;
  }
}

function applyOsHighlight() {
  const detected = detectVisitorOs();
  if (!detected) return;

  const heroDlLabel = document.getElementById("hero-dl-label");
  if (heroDlLabel) {
    heroDlLabel.textContent = `Download for ${OS_LABELS[detected]}`;
  }

  document.querySelector<HTMLElement>(`.os-pill[data-os-pill="${detected}"]`)?.classList.add("recommended");

  const card = document.querySelector<HTMLElement>(`.pcard[data-os="${detected}"]`);
  if (card) {
    card.classList.add("recommended");
    const badge = card.querySelector<HTMLElement>(".os-badge");
    if (badge) badge.textContent = "Detected";
  }
}

function wirePreviewTabs() {
  const tabs = document.querySelectorAll<HTMLButtonElement>(".ptab");
  const views = document.querySelectorAll<HTMLElement>(".pview");
  tabs.forEach((btn) => {
    btn.onclick = () => {
      const target = btn.dataset.ptab;
      tabs.forEach((t) => t.classList.toggle("active", t === btn));
      views.forEach((v) => v.classList.toggle("active", v.id === `pview-${target}`));
    };
  });
}

function matchAssetForOs(assets: GitHubAsset[], os: PlatformId): GitHubAsset | undefined {
  const byExt = (exts: string[]) =>
    assets.find((a) => exts.some((ext) => a.name.toLowerCase().endsWith(ext)));
  switch (os) {
    case "windows":
      return byExt([".msi", ".exe"]);
    case "macos":
      return byExt([".dmg", ".app.tar.gz"]);
    case "linux":
      return byExt([".appimage", ".deb", ".rpm"]);
    case "android":
      return byExt([".apk", ".aab"]);
    case "ios":
      return byExt([".ipa"]);
  }
}

async function loadLatestRelease() {
  const pill = document.getElementById("release-version-pill");
  const fallbackUrl = "https://github.com/inbox-hasibur/Incode-IDE/releases";

  try {
    const resp = await fetch(
      "https://api.github.com/repos/inbox-hasibur/Incode-IDE/releases/latest",
      { headers: { Accept: "application/vnd.github+json" } }
    );
    if (!resp.ok) {
      if (pill) {
        pill.textContent =
          resp.status === 404
            ? "Preview Builds · GitHub Releases"
            : `GitHub Releases (${resp.status})`;
      }
      return;
    }

    const rel = (await resp.json()) as GitHubRelease;
    const assets = rel.assets ?? [];
    if (pill) {
      pill.textContent = rel.tag_name
        ? `${rel.tag_name} · Latest Release`
        : "Latest GitHub Release";
    }

    (["windows", "macos", "linux", "android", "ios"] as PlatformId[]).forEach((os) => {
      const link = document.querySelector<HTMLAnchorElement>(`.dl-btn[data-dl="${os}"]`);
      if (!link) return;
      const asset = matchAssetForOs(assets, os);
      if (asset) {
        link.href = asset.browser_download_url;
        link.title = asset.name;
      } else if (rel.html_url) {
        link.href = rel.html_url;
      } else {
        link.href = fallbackUrl;
      }
    });
  } catch {
    if (pill) pill.textContent = "Preview Builds · GitHub Releases";
  }
}

function handleDownloadPathScroll() {
  if (location.pathname.endsWith("/download") || location.hash === "#downloads") {
    requestAnimationFrame(() => {
      document.getElementById("downloads")?.scrollIntoView({ behavior: "smooth" });
    });
  }
}

applySubpathLinks();
applyOsHighlight();
wirePreviewTabs();
void loadLatestRelease();
handleDownloadPathScroll();
