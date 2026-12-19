import { BrainProfile } from "../api";

/**
 * Colored inline SVG icons for AI model providers (Gemini, Claude/Anthropic,
 * DeepSeek, OpenRouter, Ollama/Local GGUF, CLI subprocess).
 */
export function getProviderIconSvg(brainOrId: BrainProfile | string, size = 15): string {
  const text =
    typeof brainOrId === "string"
      ? brainOrId.toLowerCase()
      : `${brainOrId.id} ${brainOrId.kind} ${brainOrId.model} ${brainOrId.display_name}`.toLowerCase();

  if (text.includes("gemini") || text.includes("google")) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><defs><linearGradient id="gm-g" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#4daafc"/><stop offset="0.55" stop-color="#8b7dff"/><stop offset="1" stop-color="#f59e0b"/></linearGradient></defs><path d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z" fill="url(#gm-g)"/></svg>`;
  }
  if (text.includes("claude") || text.includes("anthropic")) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#d97757" aria-hidden="true"><path d="M12 2.5 13.6 9l5.9-3.2-3.2 5.9L22.5 12l-6.2 1.6 3.2 5.9-5.9-3.2L12 22.5l-1.6-6.2-5.9 3.2 3.2-5.9L1.5 12l6.2-1.6-3.2-5.9 5.9 3.2L12 2.5Z"/></svg>`;
  }
  if (text.includes("deepseek")) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#4ec9b0" aria-hidden="true"><path d="M19.5 8.2c-1.8-.4-3.1.4-4.1 1.4-1.3-.9-3-1.4-5-1.3-3.6.2-6.4 2.7-6.4 5.9 0 3.1 2.9 5.3 6.8 5.3 3.7 0 6.5-1.9 7.6-5.1 1-.3 2.2-.9 2.6-2-.7.1-1.3 0-1.9-.3.7-.7 1.1-1.8.4-3.9Z"/><circle cx="10.5" cy="13.5" r="1" fill="#1e1e1e"/></svg>`;
  }
  if (text.includes("open_router") || text.includes("openrouter")) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#9cdcfe" stroke-width="2" aria-hidden="true"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 11 15.5 7M8.5 13 15.5 17"/></svg>`;
  }
  if (text.includes("llama") || text.includes("gguf") || text.includes("ollama") || text.includes("local")) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#89d185" stroke-width="1.8" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 12h7M12 8.5v7"/></svg>`;
  }
  if (text.includes("cli")) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#b5cea8" stroke-width="2" aria-hidden="true"><path d="m5 8 4 4-4 4M11 16h8"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#4daafc" stroke-width="1.9" aria-hidden="true"><path d="M12 3 14.5 9.5 21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/></svg>`;
}
