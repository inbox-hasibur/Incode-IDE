import { EditorView } from "@codemirror/view";

/**
 * Interactive high-DPI canvas Code Minimap / right-side quick scroll scrubber.
 * Renders real syntax-tinted horizontal bars for every line of the active document
 * and allows click + drag/scrub navigation on both desktop and mobile touchscreens.
 */
export class CodeMinimapController {
  private canvas: HTMLCanvasElement | null = null;
  private slider: HTMLElement | null = null;
  private wrap: HTMLElement | null = null;
  private view: EditorView | null = null;
  private dragging = false;
  private rafId: number | null = null;
  private lastDocText = "";

  mount(wrap: HTMLElement, view: EditorView) {
    this.wrap = wrap;
    this.view = view;
    wrap.innerHTML = `<canvas class="minimap-canvas" aria-hidden="true"></canvas><div class="minimap-slider"></div>`;
    this.canvas = wrap.querySelector("canvas");
    this.slider = wrap.querySelector(".minimap-slider");

    const scrollDom = view.scrollDOM;
    scrollDom.addEventListener("scroll", () => this.scheduleSync(), { passive: true });
    window.addEventListener("resize", () => this.scheduleRender(true));

    wrap.addEventListener("pointerdown", (e) => {
      if (!this.view) return;
      e.preventDefault();
      this.dragging = true;
      wrap.setPointerCapture(e.pointerId);
      this.scrubTo(e.clientY);
    });
    wrap.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      this.scrubTo(e.clientY);
    });
    wrap.addEventListener("pointerup", (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      wrap.releasePointerCapture(e.pointerId);
    });
    wrap.addEventListener("pointercancel", () => {
      this.dragging = false;
    });

    this.scheduleRender(true);
  }

  scheduleRender(force = false) {
    if (!this.view || !this.wrap || !this.canvas) return;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.renderNow(force);
    });
  }

  scheduleSync() {
    if (!this.view || !this.wrap || !this.slider) return;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.syncSlider();
    });
  }

  private renderNow(force: boolean) {
    if (!this.view || !this.wrap || !this.canvas) return;
    const text = this.view.state.doc.toString();
    const rect = this.wrap.getBoundingClientRect();
    const w = Math.max(24, Math.floor(rect.width));
    const h = Math.max(60, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (force || this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    } else if (!force && text === this.lastDocText) {
      this.syncSlider();
      return;
    }

    this.lastDocText = text;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const lines = text.split("\n");
    const total = lines.length;
    if (total === 0) return;

    const lineStep = Math.min(4, Math.max(1.2, (h - 8) / total));
    const barH = Math.max(1, Math.min(2, lineStep * 0.65));
    const usableW = Math.max(10, w - 8);

    for (let i = 0; i < total; i++) {
      const y = 4 + i * lineStep;
      if (y > h - 2) break;
      const raw = lines[i];
      if (!raw.trim()) continue;
      const trimmed = raw.trimStart();
      const indentPx = Math.min(usableW * 0.35, (raw.length - trimmed.length) * 0.8);
      const lenPx = Math.min(usableW - indentPx, Math.max(3, trimmed.length * 0.75));
      ctx.fillStyle = pickLineColor(trimmed);
      ctx.fillRect(4 + indentPx, y, lenPx, barH);
    }

    this.syncSlider();
  }

  private syncSlider() {
    if (!this.view || !this.wrap || !this.slider) return;
    const scrollDom = this.view.scrollDOM;
    const mapH = this.wrap.getBoundingClientRect().height;
    const totalLines = this.view.state.doc.lines;
    const contentH = Math.max(1, scrollDom.scrollHeight);
    const viewH = Math.max(1, scrollDom.clientHeight);
    const renderedH = Math.min(mapH, Math.max(24, totalLines * Math.min(4, Math.max(1.2, (mapH - 8) / Math.max(1, totalLines)))));

    const sliderH = Math.max(22, Math.min(mapH, (viewH / contentH) * renderedH));
    const maxScroll = Math.max(1, contentH - viewH);
    const ratio = scrollDom.scrollHeight <= scrollDom.clientHeight ? 0 : scrollDom.scrollTop / maxScroll;
    const maxTop = Math.max(0, renderedH - sliderH);

    this.slider.style.height = `${Math.round(sliderH)}px`;
    this.slider.style.top = `${Math.round(ratio * maxTop)}px`;
  }

  private scrubTo(clientY: number) {
    if (!this.view || !this.wrap) return;
    const rect = this.wrap.getBoundingClientRect();
    const scrollDom = this.view.scrollDOM;
    const maxScroll = Math.max(0, scrollDom.scrollHeight - scrollDom.clientHeight);
    if (maxScroll <= 0) return;

    const totalLines = this.view.state.doc.lines;
    const renderedH = Math.min(rect.height, Math.max(24, totalLines * Math.min(4, Math.max(1.2, (rect.height - 8) / Math.max(1, totalLines)))));
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, renderedH)));
    scrollDom.scrollTop = ratio * maxScroll;
    this.syncSlider();
  }
}

function pickLineColor(trimmed: string): string {
  if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("* ") || trimmed.startsWith("# ")) {
    return trimmed.startsWith("# ") ? "rgba(86, 156, 214, 0.72)" : "rgba(106, 153, 85, 0.58)";
  }
  if (/^(import|export|from|const|let|var|function|pub|fn|struct|impl|class|interface|return|async|def)\b/.test(trimmed)) {
    return "rgba(86, 156, 214, 0.65)";
  }
  if (trimmed.includes('"') || trimmed.includes("'") || trimmed.includes("`")) {
    return "rgba(206, 145, 120, 0.56)";
  }
  if (trimmed.startsWith("-") || trimmed.startsWith("+")) {
    return trimmed.startsWith("+") ? "rgba(137, 209, 133, 0.6)" : "rgba(244, 135, 113, 0.55)";
  }
  return "rgba(190, 190, 196, 0.44)";
}
