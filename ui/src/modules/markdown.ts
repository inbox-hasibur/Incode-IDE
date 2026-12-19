import { escapeHtml } from "../api";

/**
 * XSS-safe lightweight Markdown renderer for Agent replies.
 * Escapes ALL input HTML first before applying strict formatting transforms.
 */
const KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "async", "await",
  "export", "import", "from", "class", "interface", "type", "fn", "pub", "struct", "enum",
  "impl", "match", "use", "mod", "def", "try", "catch", "new", "true", "false", "null", "void",
  "mut", "where", "trait", "self", "Self", "in", "of", "as", "extends", "implements",
]);

function highlightCode(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped.replace(
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/g,
    (full, cmt, str, num, word) => {
      if (cmt) return `<span class="tok-cmt">${cmt}</span>`;
      if (str) return `<span class="tok-str">${str}</span>`;
      if (num) return `<span class="tok-num">${num}</span>`;
      if (word) {
        if (KEYWORDS.has(word)) return `<span class="tok-kw">${word}</span>`;
        if (/^[A-Z][A-Za-z0-9_]+$/.test(word)) return `<span class="tok-type">${word}</span>`;
      }
      return full;
    }
  );
}

function isLikelyFilePath(token: string): boolean {
  if (/^https?:\/\//.test(token)) return false;
  if (token.includes(" ") || token.length < 3 || token.length > 120) return false;
  return /^[a-zA-Z0-9._\-/]+\.(ts|tsx|js|jsx|mjs|rs|py|c|cpp|h|hpp|css|html|json|md|toml|yml|yaml|kt|swift|sh|ps1|sql)(:\d+)?$/.test(
    token
  );
}

function formatInline(raw: string): string {
  const codeSpans: string[] = [];
  let s = raw.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const trimmed = code.trim();
    const idx = codeSpans.length;
    if (isLikelyFilePath(trimmed)) {
      const cleanPath = trimmed.replace(/:\d+$/, "");
      codeSpans.push(
        `<button type="button" class="md-file-ref" data-file-ref="${escapeHtml(cleanPath)}" title="Open ${escapeHtml(cleanPath)}">${escapeHtml(trimmed)}</button>`
      );
    } else {
      codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    }
    return `\u0000CODE${idx}\u0000`;
  });

  s = escapeHtml(s);
  // Safe links (http/https only)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeSpans[Number(idx)] ?? "");
  return s;
}

export function renderSafeMarkdown(rawInput: string): string {
  const text = rawInput.replace(/\r\n/g, "\n");
  const blocks: string[] = [];
  const fenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  const codeBlocks: string[] = [];

  const withPlaceholders = text.replace(fenceRe, (_m, lang: string, body: string) => {
    const idx = codeBlocks.length;
    const label = escapeHtml(lang || "code");
    const encoded = escapeHtml(body.replace(/\n$/, ""));
    codeBlocks.push(
      `<div class="md-code-block"><div class="md-code-head"><span>${label}</span><button type="button" class="md-code-copy" data-copy-code="${encoded}"><span class="codicon codicon-copy"></span>Copy</button></div><pre><code>${highlightCode(body.replace(/\n$/, ""))}</code></pre></div>`
    );
    return `\n\u0000BLOCK${idx}\u0000\n`;
  });

  const lines = withPlaceholders.split("\n");
  let listType: "ul" | "ol" | null = null;
  let para: string[] = [];

  const flushPara = () => {
    if (!para.length) return;
    blocks.push(`<p>${para.map(formatInline).join("<br/>")}</p>`);
    para = [];
  };
  const closeList = () => {
    if (!listType) return;
    blocks.push(`</${listType}>`);
    listType = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const blockMatch = /^\u0000BLOCK(\d+)\u0000$/.exec(trimmed);
    if (blockMatch) {
      flushPara();
      closeList();
      blocks.push(codeBlocks[Number(blockMatch[1])] ?? "");
      continue;
    }
    if (!trimmed) {
      flushPara();
      closeList();
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushPara();
      closeList();
      const lvl = heading[1].length;
      blocks.push(`<h${lvl}>${formatInline(heading[2])}</h${lvl}>`);
      continue;
    }
    const bq = /^>\s?(.*)$/.exec(trimmed);
    if (bq) {
      flushPara();
      closeList();
      blocks.push(`<blockquote>${formatInline(bq[1])}</blockquote>`);
      continue;
    }
    const ul = /^[-*]\s+(.*)$/.exec(trimmed);
    if (ul) {
      flushPara();
      if (listType !== "ul") {
        closeList();
        blocks.push("<ul>");
        listType = "ul";
      }
      blocks.push(`<li>${formatInline(ul[1])}</li>`);
      continue;
    }
    const ol = /^\d+\.\s+(.*)$/.exec(trimmed);
    if (ol) {
      flushPara();
      if (listType !== "ol") {
        closeList();
        blocks.push("<ol>");
        listType = "ol";
      }
      blocks.push(`<li>${formatInline(ol[1])}</li>`);
      continue;
    }
    closeList();
    para.push(line);
  }
  flushPara();
  closeList();
  return blocks.join("");
}

export function renderColoredDiff(unifiedDiff: string): string {
  return unifiedDiff
    .split("\n")
    .map((line) => {
      const esc = escapeHtml(line);
      if (line.startsWith("+") && !line.startsWith("+++")) {
        return `<span class="diff-line-add">${esc}</span>`;
      }
      if (line.startsWith("-") && !line.startsWith("---")) {
        return `<span class="diff-line-del">${esc}</span>`;
      }
      if (line.startsWith("@@")) {
        return `<span class="diff-line-hunk">${esc}</span>`;
      }
      return esc;
    })
    .join("\n");
}
