import { Page, expect, test } from "@playwright/test";

const SAMPLE_FILES = [
  { path: ".github/workflows/ci.yml", is_dir: false, size: 1240, dirty: false, loaded: true },
  { path: "crates/incode-core/src/agent.rs", is_dir: false, size: 9400, dirty: false, loaded: true },
  { path: "docs/about-project.md", is_dir: false, size: 6200, dirty: false, loaded: true },
  { path: "docs/architecture.md", is_dir: false, size: 8400, dirty: false, loaded: true },
  { path: "docs/backlog.md", is_dir: false, size: 12400, dirty: true, loaded: true },
  { path: "docs/changelog.md", is_dir: false, size: 7100, dirty: false, loaded: true },
  { path: "docs/codebase-map.md", is_dir: false, size: 16200, dirty: false, loaded: true },
  { path: "native/android/IncodeVaultPlugin.kt", is_dir: false, size: 2200, dirty: false, loaded: true },
  { path: "native/cpp/README.md", is_dir: false, size: 1800, dirty: false, loaded: true },
  { path: "scripts/check-docs-sync.mjs", is_dir: false, size: 2100, dirty: false, loaded: true },
  { path: "src-tauri/build.rs", is_dir: false, size: 420, dirty: false, loaded: true },
  { path: "src-tauri/Cargo.toml", is_dir: false, size: 1120, dirty: false, loaded: true },
  { path: "src-tauri/src/lib.rs", is_dir: false, size: 14200, dirty: false, loaded: true },
  { path: "src-tauri/tauri.conf.json", is_dir: false, size: 980, dirty: false, loaded: true },
  { path: "ui/index.html", is_dir: false, size: 480, dirty: false, loaded: true },
  { path: "ui/landing.html", is_dir: false, size: 10200, dirty: false, loaded: true },
  { path: "ui/package.json", is_dir: false, size: 680, dirty: false, loaded: true },
  { path: "ui/tsconfig.json", is_dir: false, size: 320, dirty: false, loaded: true },
  { path: "ui/vite.config.ts", is_dir: false, size: 520, dirty: false, loaded: true },
  { path: "ui/src/main.ts", is_dir: false, size: 15200, dirty: true, loaded: true },
  { path: "ui/src/styles.css", is_dir: false, size: 340, dirty: false, loaded: true },
  { path: ".gitignore", is_dir: false, size: 320, dirty: false, loaded: true },
  { path: "AGENTS.md", is_dir: false, size: 2400, dirty: false, loaded: true },
  { path: "Cargo.toml", is_dir: false, size: 640, dirty: false, loaded: true },
  { path: "README.md", is_dir: false, size: 4200, dirty: false, loaded: true },
  { path: "vercel.json", is_dir: false, size: 290, dirty: false, loaded: true },
];

const SAMPLE_BRAINS = [
  {
    id: "gemini-free",
    display_name: "Gemini 2.5 Flash (Free Tier)",
    kind: "gemini_free",
    model: "gemini-2.5-flash",
    context_window: 1000000,
    is_free_or_offline: true,
  },
  {
    id: "openrouter-claude",
    display_name: "OpenRouter · Claude Sonnet 4",
    kind: "open_router",
    model: "anthropic/claude-sonnet-4",
    context_window: 200000,
    is_free_or_offline: false,
  },
];

async function mockBridgeApi(page: Page, populated: boolean) {
  await page.routeWebSocket("**/ws/**", (ws) => {
    ws.onMessage(() => {});
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "open-vsx.org") {
      return route.fallback();
    }
    const p = url.pathname;
    const json = (data: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });

    if (p === "/api/health") return json({ ok: true });
    if (p === "/api/brains") return json({ active_brain_id: "gemini-free", profiles: SAMPLE_BRAINS });
    if (p === "/api/secrets/status") {
      return json({
        status: { gemini_api_key: true, openrouter_api_key: false, custom_openai_api_key: false, github_token: true },
      });
    }
    if (p === "/api/runtime/capabilities") {
      return json({
        capabilities: {
          os: "windows",
          arch: "x86_64",
          has_git: true,
          has_ssh: true,
          has_proot: false,
          has_python: true,
          has_node: true,
          has_rustc: true,
          has_clang: false,
          has_llama_server: false,
        },
      });
    }
    if (p === "/api/runtime/ssh") return json({ active_ssh_target_id: null, targets: [] });
    if (p === "/api/models/gguf") return json({ models: [] });
    if (p === "/api/models/gguf/installed") return json({ installed: [] });
    if (p === "/api/models/llama/status") {
      return json({ status: { running: false, model_filename: null, port: 8080, base_url: null, pid: null, binary_found: false } });
    }
    if (!populated) {
      if (p === "/api/workspace") return json({ workspace: null });
      if (p === "/api/workspace/recent") return json({ recent: [] });
      if (p === "/api/files") return json({ files: [] });
      return json({ entries: [], branches: [], commits: [], history: [], patches: [], diff: "" });
    }

    if (p === "/api/workspace") {
      return json({
        workspace: {
          name: "Incode-IDE",
          mode: "local_storage",
          local_path: "C:/Users/demo/Incode-IDE",
          repo_ref: { owner: "inbox-hasibur", repo: "Incode-IDE", branch: "main" },
          active_brain_id: "gemini-free",
          approval_policy: "auto_apply_edits",
          active_file_path: "docs/backlog.md",
          open_buffers: [
            { path: "docs/backlog.md", dirty: false },
            { path: "docs/architecture.md", dirty: false },
          ],
        },
      });
    }
    if (p === "/api/workspace/recent") {
      return json({
        recent: [
          { name: "Incode-IDE", mode: "local_storage", local_path: "C:/Users/demo/Incode-IDE" },
          { name: "inbox-hasibur/Incode-IDE", mode: "direct_git_hub", owner: "inbox-hasibur", repo: "Incode-IDE", branch: "main" },
        ],
      });
    }
    if (p === "/api/files") return json({ files: SAMPLE_FILES });
    if (p === "/api/files/read") {
      const target = url.searchParams.get("path") ?? "README.md";
      if (target.endsWith("main.ts")) {
        return json({
          path: target,
          content: `import { LayoutController } from "./modules/layoutModule";\n\nexport function startIde(mode: string): boolean {\n  // Initialize neutral charcoal workbench\n  const layout = new LayoutController();\n  layout.init();\n  return mode.length > 0;\n}\n`,
          symbols: [{ kind: "fn", name: "startIde", signature: "startIde(mode: string): boolean", start_line: 3, end_line: 8 }],
        });
      }
      return json({
        path: target,
        content: `# ${target}\n\nNeutral charcoal desktop IDE workspace with restrained semantic accents.\n\n- Titlebar: \`#323233\` (35px)\n- Activity Bar: \`#333333\` (44px)\n- Sidebar & Agent: \`#252526\`\n- Editor & Terminal: \`#1E1E1E\`\n- Status Bar: \`#007ACC\` (21px)\n`,
        symbols: [{ kind: "h1", name: target, signature: `# ${target}`, start_line: 1, end_line: 1 }],
      });
    }
    if (p === "/api/index/edges") return json({ edges: [] });
    if (p === "/api/git/status") {
      return json({
        entries: [
          { path: "ui/src/main.ts", status: "M" },
          { path: "docs/backlog.md", status: "M" },
        ],
      });
    }
    if (p === "/api/git/branches") return json({ branches: [{ name: "main", is_current: true }, { name: "mobile-ui", is_current: false }] });
    if (p === "/api/git/diff") {
      return json({ diff: `diff --git a/ui/src/main.ts b/ui/src/main.ts\n@@ -1,3 +1,3 @@\n-const theme = "mono";\n+const theme = "charcoal";\n` });
    }
    if (p === "/api/git/commits") {
      return json({
        commits: [
          { sha: "2e6665b", short_sha: "2e6665b", message: "Polish IDE and Android setup", author: "dev", timestamp: 1700000000 },
          { sha: "433b829", short_sha: "433b829", message: "Add Activity Bar and Web console", author: "dev", timestamp: 1699990000 },
        ],
      });
    }
    if (p === "/api/agent/history") {
      return json({
        history: [
          { id: "1", role: "user", content: "Reconstruct the desktop workspace with charcoal panels and integrated Settings." },
          {
            id: "2",
            role: "assistant",
            content:
              "Rebuilt the desktop shell around the CSS Grid tokens in `ui/src/styles/tokens.css`.\n\n- **Titlebar** `#323233` (35px) with native-style menus\n- **Explorer** `#252526` with `22px` rows and colored file icons\n- **Status Bar** `#007ACC` (21px)\n\n```ts\nconst layout = { titlebar: 35, activitybar: 44, statusbar: 21 };\n```",
          },
        ],
      });
    }
    if (p === "/api/agent/pending-patches") {
      return json({
        patches: [
          {
            id: "patch-1",
            path: "ui/src/styles/tokens.css",
            new_content: "",
            report: {
              path: "ui/src/styles/tokens.css",
              additions: 4,
              deletions: 2,
              unified_diff: `@@ -8,4 +8,6 @@\n-  --bg: #141416;\n-  --statusbar: #181818;\n+  --ide-titlebar: #323233;\n+  --ide-sidebar: #252526;\n+  --ide-editor: #1e1e1e;\n+  --ide-statusbar: #007acc;`,
            },
          },
        ],
      });
    }
    return json({ ok: true });
  });
  await page.route("https://open-vsx.org/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        extensions: [
          { namespace: "ms-python", name: "python", displayName: "Python", description: "Python language support with IntelliSense", version: "2026.2.0", downloadCount: 45200000, averageRating: 4.7 },
          { namespace: "eamodio", name: "gitlens", displayName: "GitLens", description: "Supercharge Git inside your editor", version: "17.0.1", downloadCount: 20300000, averageRating: 4.8 },
          { namespace: "esbenp", name: "prettier-vscode", displayName: "Prettier", description: "Code formatter using prettier", version: "11.0.0", downloadCount: 31400000, averageRating: 4.6 },
        ],
      }),
    });
  });
}

async function waitReady(page: Page) {
  await page.locator(".ide-shell").waitFor({ state: "visible" });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(250);
}

test("empty workspace capture and overflow check", async ({ page }, testInfo) => {
  await mockBridgeApi(page, false);
  await page.goto("/index.html");
  await waitReady(page);
  await page.screenshot({ path: `artifacts/${testInfo.project.name}/01-empty.png`, fullPage: false, animations: "disabled" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
});

test("golden reference state capture and geometry checks", async ({ page }, testInfo) => {
  await mockBridgeApi(page, true);
  await page.goto("/index.html");
  await waitReady(page);

  const isMobile = testInfo.project.name.startsWith("mobile-");

  if (!isMobile) {
    // Expand native/src folders and open Settings tab (Golden Reference State)
    await page.locator("#editor-open-settings").click();
    await page.waitForTimeout(200);
    await page.screenshot({
      path: `artifacts/${testInfo.project.name}/02-golden-settings.png`,
      fullPage: false,
      animations: "disabled",
    });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);

    // Status bar exact color check (#007ACC)
    await expect(page.locator(".ide-statusbar")).toHaveCSS("background-color", "rgb(0, 122, 204)");

    if (testInfo.project.name === "desktop-reference") {
      // Exact reference viewport assertions (1524 x 1031)
      const checks = [
        { selector: ".ide-titlebar", dim: "height", target: 35 },
        { selector: ".ide-activitybar", dim: "width", target: 44 },
        { selector: ".ide-sidebar", dim: "width", target: 283 },
        { selector: ".ide-agent", dim: "width", target: 490 },
        { selector: ".ide-statusbar", dim: "height", target: 21 },
        { selector: ".editor-tabbar", dim: "height", target: 30 },
        { selector: ".term-header", dim: "height", target: 36 },
      ] as const;

      const measured: Record<string, number> = {};
      for (const item of checks) {
        const box = await page.locator(item.selector).boundingBox();
        expect(box, `missing ${item.selector}`).not.toBeNull();
        measured[item.selector] = Math.round(box![item.dim]);
        expect(Math.abs(box![item.dim] - item.target), `${item.selector} ${item.dim}: got ${box![item.dim]} expected ${item.target}`).toBeLessThanOrEqual(3);
      }
      console.log("MEASURED_REFERENCE_GEOMETRY:", JSON.stringify(measured));

      // Active TypeScript code file state with live Code Minimap
      await page.locator('.tree-row[data-path="ui/src"]').click();
      await page.waitForTimeout(100);
      await page.locator('.tree-row[data-path="ui/src/main.ts"]').click();
      await page.waitForTimeout(200);
      await expect(page.locator("#code-minimap")).toBeVisible();
      await page.screenshot({
        path: `artifacts/${testInfo.project.name}/03-code-ts.png`,
        fullPage: false,
        animations: "disabled",
      });

      // Popups: '+' Add Context & Model Picker + Extensions + Agent Sliders
      await page.locator("#agent-plus-btn").click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/07-plus-popover.png`, fullPage: false, animations: "disabled" });
      await page.locator("#brain-pill").click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/08-model-popover.png`, fullPage: false, animations: "disabled" });
      await page.locator("#brain-pill").click();
      await page.locator("#act-extensions").click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/09-extensions.png`, fullPage: false, animations: "disabled" });
      await page.locator("#agent-left-slider-btn").click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/10-agent-left-slider.png`, fullPage: false, animations: "disabled" });
      await page.locator("#agent-right-slider-btn").click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/11-agent-right-slider.png`, fullPage: false, animations: "disabled" });
      await page.locator("#slider-right-close").click();
      await page.locator("#act-explorer").click();
      await expect(page.locator(".ide-sidebar")).toBeVisible();

      // Collapsed states check
      await page.locator("#term-toggle-btn").click();
      await expect(page.locator("#pane-terminal")).toBeHidden();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/04-term-collapsed.png`, fullPage: false, animations: "disabled" });
      await page.locator("#term-toggle-btn").click();
      await expect(page.locator("#pane-terminal")).toBeVisible();

      await page.locator("#toggle-explorer-btn").click();
      await expect(page.locator(".ide-sidebar")).toBeHidden();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/05-explorer-collapsed.png`, fullPage: false, animations: "disabled" });
      await page.locator("#toggle-explorer-btn").click();

      await page.locator("#toggle-agent-btn").click();
      await expect(page.locator(".ide-agent")).toBeHidden();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `artifacts/${testInfo.project.name}/06-agent-collapsed.png`, fullPage: false, animations: "disabled" });
    }
  } else {
    // Mobile screenshots: Half-overlay drawers over live Code + Terminal + Minimap!
    await page.screenshot({ path: `artifacts/${testInfo.project.name}/03-mobile-code.png`, fullPage: false, animations: "disabled" });
    await page.locator('.nav-btn[data-tab="files"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `artifacts/${testInfo.project.name}/04-mobile-files.png`, fullPage: false, animations: "disabled" });
    await page.locator('.nav-btn[data-tab="agent"]').click();
    await page.waitForTimeout(250);
    const compBox = await page.locator(".agent-composer-wrap").boundingBox();
    const navBox = await page.locator(".bottom-nav").boundingBox();
    expect(compBox && navBox && compBox.y + compBox.height <= navBox.y + 1, "agent composer clipped behind mobile bottom nav").toBe(true);
    await page.screenshot({ path: `artifacts/${testInfo.project.name}/02-mobile-agent.png`, fullPage: false, animations: "disabled" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  }
});

test("landing page showcase capture", async ({ page }, testInfo) => {
  await page.route("https://api.github.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ tag_name: "v0.1.0", assets: [] }) })
  );
  await page.goto("/landing.html");
  await page.waitForTimeout(250);
  if (testInfo.project.name === "desktop-reference" || testInfo.project.name === "mobile-390") {
    await page.screenshot({
      path: `artifacts/${testInfo.project.name}/00-landing-full.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
});
