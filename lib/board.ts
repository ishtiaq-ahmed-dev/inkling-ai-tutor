import { getStroke } from "perfect-freehand";
import { bounds, flagShape, isStroke, niceYRange, prettyExpr, tickStep, type GraphItem, type Item, type Rect, type Stroke } from "./core";

export type Cam = { x: number; y: number; z: number };

const RED = "#e5484d";
const CURVES = ["#2563eb", "#e5484d", "#16a34a", "#9333ea"];
const UI_FONT = `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
export const GRID = 32;

// ---------- caches ----------

const paths = new WeakMap<Stroke, Path2D>();
const images = new Map<string, HTMLImageElement>();
let redraw = () => {};
export const onAssetLoaded = (fn: () => void) => { redraw = fn; };

function strokeOutline(s: Stroke) {
  const hl = s.kind === "highlighter";
  return getStroke(s.pts, {
    size: s.size,
    thinning: hl ? 0 : s.pen ? 0.65 : 0.5,
    smoothing: 0.55,
    streamline: hl ? 0.6 : 0.4,
    simulatePressure: !s.pen && !hl,
    start: { cap: true }, end: { cap: true },
  });
}

function pathOf(s: Stroke, live = false) {
  let p = live ? undefined : paths.get(s);
  if (p) return p;
  const o = strokeOutline(s);
  p = new Path2D();
  if (o.length) {
    p.moveTo(o[0][0], o[0][1]);
    for (let i = 1; i < o.length; i++) {
      const [x0, y0] = o[i], [x1, y1] = o[(i + 1) % o.length];
      p.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    p.closePath();
  }
  if (!live) paths.set(s, p);
  return p;
}

function img(src: string) {
  let im = images.get(src);
  if (!im) {
    im = new Image();
    im.onload = () => redraw();
    im.src = src;
    images.set(src, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}

// math.js is ~200 kB, so it only loads the first time a graph appears.
type Fn = (x: number) => number;
let mathjs: typeof import("mathjs") | null = null;
let mathLoading: Promise<void> | null = null;
const fns = new Map<string, Fn | null>();

function compiled(expr: string): Fn | null | undefined {
  if (fns.has(expr)) return fns.get(expr);
  if (!mathjs) {
    mathLoading ??= import("mathjs").then((m) => { mathjs = m; redraw(); });
    return undefined;
  }
  let fn: Fn | null = null;
  try {
    // Accept "y = ..." / "f(x) = ..." too, since people (and models) write it that way.
    const code = mathjs.compile(expr.replace(/^\s*([a-zA-Z]\w*\s*\(\s*x\s*\)|y)\s*=\s*/, ""));
    fn = (x) => { const v = code.evaluate({ x, e: Math.E, pi: Math.PI }); return typeof v === "number" ? v : NaN; };
    fn(1.234);
  } catch { fn = null; }
  fns.set(expr, fn);
  return fn;
}

// ---------- drawing ----------

export type DrawOpts = {
  font: string; now: number; live?: Stroke | null;
  eraser?: { x: number; y: number; r: number; lw: number } | null;
  /** lasso being drawn, and the selection / focus box, in world units; lw = one screen pixel */
  lasso?: [number, number][] | null; selection?: Rect | null; focus?: Rect | null; lw?: number;
};

const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const reduceMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Draws everything in world space. Returns true while something is still animating. */
export function drawWorld(ctx: CanvasRenderingContext2D, items: Item[], view: Rect, o: DrawOpts): boolean {
  let animating = false;
  const visible = (it: Item) => {
    if (isStroke(it)) return true; // cheap enough; Path2D is cached
    return it.x < view.x + view.w && it.x + it.w > view.x && it.y < view.y + view.h && it.y + it.h > view.y;
  };
  // pages go underneath ink, whatever order they were added in
  for (const it of items) if (it.kind === "image" && visible(it)) {
    const im = img(it.src);
    ctx.fillStyle = "#fff";
    ctx.shadowColor = "rgba(0,0,0,.08)"; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2;
    ctx.fillRect(it.x, it.y, it.w, it.h);
    ctx.shadowColor = "transparent";
    if (im) ctx.drawImage(im, it.x, it.y, it.w, it.h);
  }
  const anim = reduceMotion() ? Infinity : o.now;
  for (const it of items) {
    if (it.kind === "image" || !visible(it)) continue;
    if (isStroke(it)) drawStroke(ctx, it);
    else if (it.kind === "write") animating = drawWrite(ctx, it.text, it, it.color, o.font, (anim - it.born) / Math.max(500, it.text.length * 55)) || animating;
    else if (it.kind === "flag") animating = drawFlag(ctx, it, o.font, (anim - it.born) / 700) || animating;
    else if (it.kind === "graph") animating = drawGraph(ctx, it, (anim - it.born) / 450) || animating;
  }
  if (o.live) drawStroke(ctx, o.live, true);
  if (o.eraser) {
    ctx.beginPath(); ctx.arc(o.eraser.x, o.eraser.y, o.eraser.r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,.04)"; ctx.fill();
    ctx.lineWidth = o.eraser.lw; ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.stroke();
  }
  const px = o.lw ?? 1;
  if (o.lasso && o.lasso.length > 1) {
    ctx.save();
    ctx.beginPath();
    o.lasso.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = "rgba(36,86,214,.06)"; ctx.fill();
    ctx.setLineDash([5 * px, 4 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = "#2456d6"; ctx.stroke();
    ctx.restore();
  }
  for (const [r, color] of [[o.selection, "#2456d6"], [o.focus, "#c27c0e"]] as const) {
    if (!r) continue;
    ctx.save();
    ctx.setLineDash([6 * px, 4 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = color;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  }
  return animating;
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, live = false) {
  ctx.save();
  if (s.kind === "highlighter") { ctx.globalAlpha = 0.32; ctx.globalCompositeOperation = "multiply"; }
  ctx.fillStyle = s.color;
  ctx.fill(pathOf(s, live));
  ctx.restore();
}

function fitFont(ctx: CanvasRenderingContext2D, lines: string[], box: Rect, font: string) {
  let size = Math.max(8, (box.h / lines.length) * 0.82);
  ctx.font = `700 ${size}px ${font}`;
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const limit = Math.max(box.w * 1.35, size * 3);
  if (widest > limit) size = Math.max(size * 0.5, size * (limit / widest));
  return size;
}

function drawWrite(ctx: CanvasRenderingContext2D, text: string, box: Rect, color: string, font: string, t: number) {
  const lines = text.split("\n");
  const size = fitFont(ctx, lines, box, font);
  ctx.save();
  ctx.font = `700 ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  const total = text.length, shown = Math.ceil(ease(t) * total);
  let used = 0;
  lines.forEach((line, i) => {
    const part = line.slice(0, Math.max(0, shown - used));
    used += line.length + 1;
    ctx.fillText(part, box.x, box.y + (i + 0.5) * (box.h / lines.length));
  });
  ctx.restore();
  return t < 1;
}

function drawFlag(ctx: CanvasRenderingContext2D, f: Rect & { text: string; id: string }, font: string, t: number) {
  const p = ease(t);
  const { cx, cy, rx, ry, size } = flagShape(f);
  const lw = Math.max(2, Math.min(5, f.h * 0.08));
  const seed = [...f.id].reduce((n, c) => n + c.charCodeAt(0), 0);
  ctx.save();
  ctx.strokeStyle = RED; ctx.lineWidth = lw; ctx.lineCap = "round";
  // a slightly wonky loop that overshoots its start, like a real pen circle
  ctx.beginPath();
  const start = -2.2 + (seed % 7) * 0.05, sweep = Math.PI * 2.15 * p;
  for (let a = 0; a <= sweep; a += 0.05) {
    const wob = 1 + 0.04 * Math.sin(a * 3 + seed);
    const x = cx + rx * wob * Math.cos(start + a), y = cy + ry * wob * Math.sin(start + a) * (1 - 0.03 * a);
    a === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
  if (f.text && p > 0.6) {
    ctx.globalAlpha = Math.min(1, (p - 0.6) / 0.4);
    ctx.font = `700 ${size}px ${font}`;
    ctx.fillStyle = RED; ctx.textBaseline = "top";
    ctx.fillText(f.text, cx - rx, cy + ry + size * 0.25);
  }
  ctx.restore();
  return t < 1;
}

function drawGraph(ctx: CanvasRenderingContext2D, g: GraphItem, t: number) {
  const fnList = g.exprs.map(compiled);
  const pad = Math.min(g.w, g.h) * 0.1, head = Math.max(16, g.h * 0.12);
  const px = g.x + pad, py = g.y + head + pad * 0.4, pw = g.w - pad * 1.5, ph = g.h - head - pad * 1.4;
  ctx.save();
  ctx.globalAlpha = ease(t);
  ctx.fillStyle = "#fff"; ctx.strokeStyle = "#e4e4e7"; ctx.lineWidth = 1;
  ctx.shadowColor = "rgba(0,0,0,.10)"; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
  ctx.beginPath(); ctx.roundRect(g.x, g.y, g.w, g.h, Math.min(14, g.w * 0.04)); ctx.fill();
  ctx.shadowColor = "transparent"; ctx.stroke();

  // legend
  const fs = Math.max(9, head * 0.55);
  ctx.font = `500 ${fs}px ${UI_FONT}`; ctx.textBaseline = "middle";
  let lx = g.x + pad;
  g.exprs.forEach((e, i) => {
    ctx.fillStyle = CURVES[i % 4]; ctx.fillRect(lx, g.y + head * 0.75 - 1.5, fs * 0.9, 3);
    ctx.fillStyle = "#3f3f46";
    const pe = prettyExpr(e), label = pe.length > 28 ? pe.slice(0, 27) + "…" : pe;
    ctx.fillText(label, lx + fs * 1.2, g.y + head * 0.75);
    lx += fs * 1.6 + ctx.measureText(label).width;
  });

  if (fnList.some((f) => f === undefined)) { ctx.restore(); return true; } // math.js still loading

  const N = Math.max(120, Math.min(800, Math.round(pw)));
  const xs = Array.from({ length: N + 1 }, (_, i) => g.xMin + ((g.xMax - g.xMin) * i) / N);
  const ys = fnList.map((f) => xs.map((x) => (f ? f(x) : NaN)));
  const [yMin, yMax] = niceYRange(ys.flat());
  const sx = (x: number) => px + ((x - g.xMin) / (g.xMax - g.xMin)) * pw;
  const sy = (y: number) => py + ph - ((y - yMin) / (yMax - yMin)) * ph;

  ctx.save();
  ctx.beginPath(); ctx.rect(px, py, pw, ph); ctx.clip();
  // grid + ticks
  ctx.lineWidth = 1; ctx.strokeStyle = "#f1f1f3";
  const xs0 = tickStep(g.xMax - g.xMin), ys0 = tickStep(yMax - yMin);
  for (let x = Math.ceil(g.xMin / xs0) * xs0; x <= g.xMax; x += xs0) { ctx.beginPath(); ctx.moveTo(sx(x), py); ctx.lineTo(sx(x), py + ph); ctx.stroke(); }
  for (let y = Math.ceil(yMin / ys0) * ys0; y <= yMax; y += ys0) { ctx.beginPath(); ctx.moveTo(px, sy(y)); ctx.lineTo(px + pw, sy(y)); ctx.stroke(); }
  // axes
  ctx.strokeStyle = "#a1a1aa"; ctx.lineWidth = 1.25;
  if (yMin < 0 && yMax > 0) { ctx.beginPath(); ctx.moveTo(px, sy(0)); ctx.lineTo(px + pw, sy(0)); ctx.stroke(); }
  if (g.xMin < 0 && g.xMax > 0) { ctx.beginPath(); ctx.moveTo(sx(0), py); ctx.lineTo(sx(0), py + ph); ctx.stroke(); }
  // curves, broken at gaps and asymptotes
  const jump = (yMax - yMin) * 2;
  ys.forEach((col, k) => {
    ctx.strokeStyle = CURVES[k % 4]; ctx.lineWidth = Math.max(1.8, g.w / 180); ctx.lineJoin = "round";
    ctx.beginPath();
    let pen = false;
    col.forEach((y, i) => {
      if (!Number.isFinite(y) || (i && Math.abs(y - col[i - 1]) > jump)) { pen = false; return; }
      pen ? ctx.lineTo(sx(xs[i]), sy(y)) : ctx.moveTo(sx(xs[i]), sy(y));
      pen = true;
    });
    ctx.stroke();
  });
  ctx.restore();

  // tick labels
  const tf = Math.max(8, fs * 0.8);
  ctx.font = `${tf}px ${UI_FONT}`; ctx.fillStyle = "#71717a";
  const fmt = (v: number) => (Math.abs(v) < 1e-10 ? "0" : +v.toPrecision(4) + "");
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  for (let x = Math.ceil(g.xMin / xs0) * xs0; x <= g.xMax + 1e-9; x += xs0 * 2) ctx.fillText(fmt(x), sx(x), py + ph + 3);
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (let y = Math.ceil(yMin / ys0) * ys0; y <= yMax + 1e-9; y += ys0 * 2) ctx.fillText(fmt(y), px - 4, sy(y));
  if (fnList.every((f) => f === null)) {
    ctx.textAlign = "center"; ctx.fillStyle = "#71717a"; ctx.font = `${fs}px ${UI_FONT}`;
    ctx.fillText("Couldn't read that function", px + pw / 2, py + ph / 2);
  }
  ctx.restore();
  return t < 1;
}

export type PageStyle = "grid" | "lines" | "dots" | "blank";

export function drawGrid(ctx: CanvasRenderingContext2D, cam: Cam, w: number, h: number, style: PageStyle = "grid") {
  if (style === "blank") return;
  let step = GRID * cam.z;
  while (step < 14) step *= 4;
  const ox = -((cam.x * cam.z) % step), oy = -((cam.y * cam.z) % step);
  if (style === "dots") {
    ctx.fillStyle = "#c4c9d1";
    const r = Math.max(1, Math.min(2, step / 20));
    for (let x = ox; x < w; x += step) for (let y = oy; y < h; y += step) ctx.fillRect(Math.round(x) - r / 2, Math.round(y) - r / 2, r, r);
    return;
  }
  ctx.beginPath();
  if (style === "grid") for (let x = ox; x < w; x += step) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); }
  for (let y = oy; y < h; y += step) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); }
  ctx.strokeStyle = style === "lines" ? "#dbe2ec" : "#e9ebef"; ctx.lineWidth = 1; ctx.stroke();
}

/**
 * What the tutor sees: the current viewport as a JPEG, without the page grid (it only adds noise).
 * `ticks` prints a faint 0-1000 ruler on the edges; models other than Gemini place boxes far better with it.
 */
export function snapshot(items: Item[], view: Rect, font: string, o: { ticks?: boolean; maxSide?: number } = {}): string {
  const maxSide = o.maxSide ?? 1280;
  const s = Math.min(maxSide / view.w, maxSide / view.h, 2.5);
  const c = document.createElement("canvas");
  c.width = Math.round(view.w * s); c.height = Math.round(view.h * s);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.setTransform(s, 0, 0, s, -view.x * s, -view.y * s);
  drawWorld(ctx, items, view, { font, now: Infinity });
  if (o.ticks) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const fs = Math.max(10, Math.round(Math.min(c.width, c.height) / 70));
    ctx.font = fs + "px ui-sans-serif, system-ui, sans-serif";
    ctx.fillStyle = "#9aa0a6"; ctx.strokeStyle = "#b8bcc2"; ctx.lineWidth = 1;
    for (let k = 100; k < 1000; k += 100) {
      const x = (k / 1000) * c.width, y = (k / 1000) * c.height;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, fs * 0.6); ctx.moveTo(0, y); ctx.lineTo(fs * 0.6, y); ctx.stroke();
      ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.fillText(String(k), x, fs * 0.7);
      ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(String(k), fs * 0.75, y);
    }
  }
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

/** Whole page as a PNG blob, trimmed to what's on it. */
export function exportPng(items: Item[], font: string): Promise<Blob | null> {
  const b = bounds(items);
  if (!b) return Promise.resolve(null);
  const m = 48, view = { x: b.x - m, y: b.y - m, w: b.w + m * 2, h: b.h + m * 2 };
  const s = Math.min(2, 8000 / Math.max(view.w, view.h));
  const c = document.createElement("canvas");
  c.width = Math.round(view.w * s); c.height = Math.round(view.h * s);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.setTransform(s, 0, 0, s, -view.x * s, -view.y * s);
  drawWorld(ctx, items, view, { font, now: Infinity });
  return new Promise((r) => c.toBlob(r, "image/png"));
}
