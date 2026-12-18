import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function walkFiles(relDir, filterExt = null) {
  const full = path.join(root, relDir);
  if (!fs.existsSync(full)) return [];
  const results = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const childRel = path.posix.join(relDir.replace(/\\/g, "/"), entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(childRel, filterExt));
    } else if (!filterExt || filterExt.some((ext) => entry.name.endsWith(ext))) {
      results.push(childRel);
    }
  }
  return results;
}

const codebaseMap = read("docs/codebase-map.md");
const changelog = read("docs/changelog.md");
const backlog = read("docs/backlog.md");
const tauriLib = read("src-tauri/src/lib.rs");

const trackedFiles = [
  ...walkFiles("crates", [".rs"]),
  ...walkFiles("src-tauri/src", [".rs"]),
  ...walkFiles("ui/src", [".ts", ".css"]),
  ...walkFiles("ui/public"),
  ...walkFiles("native"),
  ...walkFiles("docs/assets"),
  ...walkFiles("scripts", [".mjs"]),
];

const missingInMap = trackedFiles.filter((file) => !codebaseMap.includes(path.posix.basename(file)));

const errors = [];
if (missingInMap.length > 0) {
  errors.push(`Files missing from docs/codebase-map.md: ${missingInMap.join(", ")}`);
}

if (!/^## \[Unreleased\]/m.test(changelog)) {
  errors.push("docs/changelog.md must contain an active '## [Unreleased]' section.");
}

if (!/^## Progress Overview/m.test(backlog)) {
  errors.push("docs/backlog.md must contain a '## Progress Overview' summary table.");
}

const handlerMatch = tauriLib.match(/tauri::generate_handler!\[([\s\S]*?)\]/);
if (!handlerMatch) {
  errors.push("Could not parse tauri::generate_handler![] in src-tauri/src/lib.rs.");
} else {
  const cmds = handlerMatch[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//"));
  if (!codebaseMap.includes(`${cmds.length} #[tauri::command]`)) {
    errors.push(`docs/codebase-map.md Tauri command count out of sync (expected ${cmds.length}).`);
  }
  if (!backlog.includes(`\`${cmds.length}\` Tauri commands`)) {
    errors.push(`docs/backlog.md Tauri command count out of sync (expected ${cmds.length}).`);
  }
}

if (errors.length > 0) {
  console.error("Docs sync audit failed:\n- " + errors.join("\n- "));
  process.exit(1);
}

console.log(`Docs sync audit passed (${trackedFiles.length} tracked files verified).`);
