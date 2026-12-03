// Pure logic with no browser or Node imports, so `npm test` can run it directly.

export type Pt = [number, number, number]; // x, y, pressure (world units)

export type Stroke = { id: string; kind: "pen" | "highlighter"; color: string; size: number; pts: Pt[]; pen: boolean };
export type ImageItem = { id: string; kind: "image"; x: number; y: number; w: number; h: number; src: string };
export type WriteItem = { id: string; kind: "write"; x: number; y: number; w: number; h: number; text: string; color: string; born: number };
export type FlagItem = { id: string; kind: "flag"; x: number; y: number; w: number; h: number; text: string; born: number };
export type GraphItem = {
  id: string; kind: "graph"; x: number; y: number; w: number; h: number;
  exprs: string[]; xMin: number; xMax: number; title: string; born: number;
};
export type Item = Stroke | ImageItem | WriteItem | FlagItem | GraphItem;
export const isStroke = (it: Item): it is Stroke => it.kind === "pen" || it.kind === "highlighter";
export type Turn = { who: "you" | "tutor"; text: string; model?: string };
export type Doc = { items: Item[]; turns: Turn[] };
export type Rect = { x: number; y: number; w: number; h: number };

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---------- Model reply ----------

export type Action = {
  kind: "write" | "flag" | "graph";
  box: [number, number, number, number]; // ymin, xmin, ymax, xmax on a 0..1000 grid
  place: "at" | "right" | "below"; // where the mark goes relative to the boxed ink
  text: string;
  exprs: string[];
  xMin: number;
  xMax: number;
};
/** subject/topic: what the page is about, as the tutor sees it. Feeds the study record. */
export type Reply = { respond: boolean; heard: string; say: string; actions: Action[]; subject: string; topic: string };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** The model's JSON comes from outside our code, so check every field before it touches the canvas. */
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "+": "⁺", n: "ⁿ" };
/** Models sometimes write "x^4" or "e^(-2)" despite being asked for Unicode; on paper that should look like x⁴. */
export const superscripts = (t: string) => t.replace(/\^(?:\(([-+]?[0-9n]+)\)|([-+]?[0-9n]+))/g, (_, a?: string, b?: string) => [...(a ?? b ?? "")].map((c) => SUP[c]).join(""));

export function sanitizeReply(raw: unknown): Reply {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const actions: Action[] = [];
  for (const a of Array.isArray(r.actions) ? r.actions.slice(0, 8) : []) {
    if (!a || typeof a !== "object") continue;
    const o = a as Record<string, unknown>;
    const kind = o.kind;
    if (kind !== "write" && kind !== "flag" && kind !== "graph") continue;
    const b = Array.isArray(o.box) ? o.box.map((n) => clamp(num(n, 0), 0, 1000)) : [];
    if (b.length !== 4) continue;
    const box: Action["box"] = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];
    const text = superscripts(str(o.text, 300));
    const exprs = (Array.isArray(o.exprs) ? o.exprs : []).map((e) => str(e, 120)).filter(Boolean).slice(0, 4);
    let xMin = num(o.xMin, -10), xMax = num(o.xMax, 10);
    if (!(xMax > xMin)) [xMin, xMax] = [-10, 10];
    if (kind === "write" && !text) continue;
    if (kind === "graph" && !exprs.length) continue;
    const place = o.place === "right" || o.place === "below" ? o.place : "at";
    actions.push({ kind, box, place, text, exprs, xMin, xMax });
  }
  const respond = r.respond === true;
  return { respond, heard: str(r.heard, 500), say: respond ? str(r.say, 800) : "", actions: respond ? actions : [], subject: str(r.subject, 40), topic: str(r.topic, 80) };
}

/** Map a 0..1000 box from the snapshot back onto the board. `view` is the world rect the snapshot showed. */
export function boxToWorld(box: Action["box"], view: Rect): Rect {
  const [ymin, xmin, ymax, xmax] = box;
  return {
    x: view.x + (xmin / 1000) * view.w,
    y: view.y + (ymin / 1000) * view.h,
    w: Math.max(1, ((xmax - xmin) / 1000) * view.w),
    h: Math.max(1, ((ymax - ymin) / 1000) * view.h),
  };
}

/**
 * Models are much better at boxing ink that exists than at picking empty space, so the tutor boxes the
 * line it's continuing (an "anchor") and says right/below. We derive the real spot and the text size from it.
 */
export function placeRect(anchor: Rect, place: Action["place"], kind: Action["kind"], text = ""): Rect {
  if (place === "at" || kind === "flag") return anchor;
  const rows = text.split("\n"), lines = rows.length;
  const lineH = kind === "write" ? Math.min(anchor.h, anchor.w * 1.2) : anchor.h; // a tall box around one line is still one line
  const w = kind === "write" ? Math.max(lineH, lineH * 0.55 * Math.max(...rows.map((l) => l.length))) : 0;
  if (place === "right") return { x: anchor.x + anchor.w + lineH * 0.3, y: anchor.y + (anchor.h - lineH) / 2, w, h: kind === "write" ? lineH * lines : 0 };
  return { x: anchor.x, y: anchor.y + anchor.h + lineH * 0.35, w, h: kind === "write" ? lineH * lines : 0 };
}

/** Slide a new card right (then down) until it doesn't cover anyone's writing. Imported pages don't count. */
/** Where a flag's circle and its note actually land (both drawn outside the boxed ink). */
export function flagShape(f: Rect & { text: string }) {
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  const rx = f.w / 2 + Math.max(6, f.h * 0.25), ry = f.h / 2 + Math.max(5, f.h * 0.3);
  const size = Math.max(14, Math.min(40, f.h * 0.55));
  const reach: Rect = { x: cx - rx, y: cy - ry, w: Math.max(2 * rx, f.text.length * size * 0.6), h: 2 * ry + (f.text ? size * 1.5 : 0) };
  return { cx, cy, rx, ry, size, reach };
}

/** First free spot near r, sliding right then down. With `within`, only spots fully inside it (the visible page). */
export function clearSpot(r: Rect, items: Item[], within?: Rect): Rect {
  const boxes = items.filter((i) => i.kind !== "image").map((i) => (i.kind === "flag" ? flagShape(i).reach : bounds([i])!)).filter(Boolean);
  const pad = 12;
  const hit = (c: Rect) => boxes.some((b) => c.x < b.x + b.w + pad && c.x + c.w + pad > b.x && c.y < b.y + b.h + pad && c.y + c.h + pad > b.y);
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 10; col++) {
      const c = { ...r, x: r.x + col * r.w * 0.25, y: r.y + row * r.h * 0.5 };
      if (within && (c.x + c.w > within.x + within.w || c.y + c.h > within.y + within.h)) continue;
      if (!hit(c)) return c;
    }
  return r;
}

/** Ray-casting point-in-polygon, for the lasso. */
export function inPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A drawn loop stays a lasso; a drag that's basically a line (how mouse users select) becomes the
 * rectangle it spans, like a marquee.
 */
export function selectionPolygon(path: [number, number][]): [number, number][] {
  if (path.length < 2) return path;
  const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let area = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) area += (path[j][0] + path[i][0]) * (path[j][1] - path[i][1]);
  const box = (x1 - x0) * (y1 - y0);
  return Math.abs(area / 2) > box * 0.2 ? path : [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** Items the lasso caught: a stroke counts if a third of its points are inside, a box if its centre is. Pages never get picked up. */
export function lassoPick(items: Item[], poly: [number, number][]): string[] {
  if (poly.length < 3) return [];
  return items.filter((it) => {
    if (it.kind === "image") return false;
    if (isStroke(it)) return it.pts.filter(([x, y]) => inPolygon(x, y, poly)).length >= Math.max(1, it.pts.length / 3);
    return inPolygon(it.x + it.w / 2, it.y + it.h / 2, poly);
  }).map((it) => it.id);
}

/** Move items by (dx, dy), returning new objects so undo keeps the old ones. */
export function shift(items: Item[], ids: Set<string>, dx: number, dy: number): Item[] {
  return items.map((it) => {
    if (!ids.has(it.id)) return it;
    if (isStroke(it)) return { ...it, pts: it.pts.map(([x, y, p]) => [x + dx, y + dy, p] as Pt) };
    return { ...it, x: it.x + dx, y: it.y + dy };
  });
}

/** Models wrap JSON in prose or code fences more often than you'd hope. Dig the object out. */
export function parseJson(text: string): Record<string, unknown> {
  const tries = [text, text.replace(/^[\s\S]*?```(?:json)?\s*/i, "").replace(/```[\s\S]*$/, "")];
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) tries.push(text.slice(a, b + 1));
  for (const t of tries) {
    try { const v = JSON.parse(t); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* next */ }
  }
  return {};
}

// ---------- Audio ----------

/** Average-downsample mono audio. Good enough for speech going to a speech model. */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (to >= from) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const s = Math.floor(i * ratio), e = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = s; j < e; j++) sum += input[j];
    out[i] = sum / Math.max(1, e - s);
  }
  return out;
}

/** 16-bit PCM mono WAV. Every Gemini endpoint accepts WAV, and every browser can produce it. */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE");
  w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = clamp(samples[i], -1, 1);
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export const rms = (f: Float32Array) => { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i]; return Math.sqrt(s / f.length); };

/**
 * Voice activity detector: splits a mic stream into utterances.
 * ponytail: energy + adaptive noise floor, not a neural VAD. It handles a quiet room or a library hum;
 * it will get fooled by loud music or TV. Upgrade path: a small model like Silero VAD (onnx) behind the same push().
 */
export function createVad(opts: { rate: number; sensitivity?: number; onUtterance: (s: Float32Array) => void; onLevel?: (l: number, speaking: boolean) => void }) {
  const sens = clamp(opts.sensitivity ?? 0.5, 0, 1);
  const minLevel = 0.004 + (1 - sens) * 0.03; // absolute floor so silence never counts as speech
  const startMs = 120, endMs = 950, preMs = 350, minMs = 450, maxMs = 20000;
  let noise = 0.005, speaking = false, voicedMs = 0, silentMs = 0, spokenMs = 0;
  let pre: Float32Array[] = [], cur: Float32Array[] = [];
  const ms = (f: Float32Array) => (f.length / opts.rate) * 1000;
  const flush = () => {
    const keep = spokenMs >= minMs;
    const total = cur.reduce((n, f) => n + f.length, 0);
    const out = new Float32Array(total);
    let o = 0;
    for (const f of cur) { out.set(f, o); o += f.length; }
    speaking = false; cur = []; pre = []; voicedMs = silentMs = spokenMs = 0;
    if (keep) opts.onUtterance(out);
  };
  return {
    push(frame: Float32Array) {
      const level = rms(frame), d = ms(frame);
      const loud = level > Math.max(minLevel, noise * (2.2 + (1 - sens) * 2));
      if (!speaking) {
        if (!loud) noise = noise * 0.95 + level * 0.05;
        pre.push(frame);
        while (pre.reduce((n, f) => n + ms(f), 0) > preMs + startMs) pre.shift();
        voicedMs = loud ? voicedMs + d : 0;
        if (voicedMs >= startMs) { speaking = true; cur = pre; pre = []; spokenMs = voicedMs; silentMs = 0; }
      } else {
        cur.push(frame);
        if (loud) { spokenMs += d; silentMs = 0; } else silentMs += d;
        const len = cur.reduce((n, f) => n + ms(f), 0);
        if (silentMs >= endMs || len >= maxMs) flush();
      }
      opts.onLevel?.(level, speaking);
    },
    get speaking() { return speaking; },
    reset() { speaking = false; cur = []; pre = []; voicedMs = silentMs = spokenMs = 0; },
  };
}

// ---------- Geometry ----------

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Does an eraser circle at (x, y) touch this item? Imported pages are never erased by accident. */
export function hits(item: Item, x: number, y: number, r: number): boolean {
  if (item.kind === "image") return false;
  if (isStroke(item)) {
    const p = item.pts, reach = r + item.size / 2;
    if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) <= reach;
    for (let i = 1; i < p.length; i++) if (segDist(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= reach) return true;
    return false;
  }
  return x >= item.x - r && x <= item.x + item.w + r && y >= item.y - r && y <= item.y + item.h + r;
}

export function bounds(items: Item[]): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    if (isStroke(it)) {
      for (const [x, y] of it.pts) { x0 = Math.min(x0, x - it.size); y0 = Math.min(y0, y - it.size); x1 = Math.max(x1, x + it.size); y1 = Math.max(y1, y + it.size); }
    } else { x0 = Math.min(x0, it.x); y0 = Math.min(y0, it.y); x1 = Math.max(x1, it.x + it.w); y1 = Math.max(y1, it.y + it.h); }
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Models point roughly (Claude and local models more than Gemini), but the page knows exactly where the ink is.
 * Pull a mark's anchor box onto the writing it was aimed at:
 * - box touches ink: keep to the ink inside its sideways span (so a tight box on one symbol stays tight)
 * - box lands in empty space: take the nearest line of writing within one box-height
 * Either way the result is grown along that line (exponents, tall brackets) but never into the line above or below.
 */
export function snapToInk(r: Rect, items: Item[]): Rect {
  const ink = items.filter((it) => isStroke(it) || it.kind === "write").map((it) => bounds([it])!);
  const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const pad = Math.max(r.h, 30);
  const tall = { x: r.x, y: r.y - pad, w: r.w, h: r.h + 2 * pad };
  let pool = ink.some((b) => meets(b, r)) ? ink.filter((b) => meets(b, tall)) : ink.filter((b) => meets(b, { ...tall, x: r.x - pad, w: r.w + 2 * pad }));
  // still nothing: the model got the line right but the sideways position wrong, so look along that line
  if (!pool.length) pool = ink.filter((b) => b.y < tall.y + tall.h && tall.y < b.y + b.h);
  if (!pool.length) return r;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const score = (b: Rect) => (meets(b, r) ? 0 : 1e9) + Math.abs(b.y + b.h / 2 - cy) * 4 + Math.max(0, b.x - (r.x + r.w), r.x - (b.x + b.w)) * 0.01 + Math.abs(b.x + b.w / 2 - cx) * 1e-6;
  const seed = pool.reduce((a, b) => (score(b) < score(a) ? b : a));
  let line = { ...seed };
  const maxH = 2.2 * Math.max(...pool.map((b) => b.h)); // one line of writing, however it was seeded
  for (let grew = true; grew;) {
    grew = false;
    for (const b of pool) {
      const overlap = Math.min(line.y + line.h, b.y + b.h) - Math.max(line.y, b.y);
      const x0 = Math.min(line.x, b.x), y0 = Math.min(line.y, b.y), x1 = Math.max(line.x + line.w, b.x + b.w), y1 = Math.max(line.y + line.h, b.y + b.h);
      if (overlap < 0.2 * Math.min(line.h, b.h) || y1 - y0 > maxH || (x1 - x0 === line.w && y1 - y0 === line.h)) continue;
      line = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      grew = true;
    }
  }
  return line;
}

/** "2*x^3-5*x" reads better as "2x³ − 5x" on a graph legend. */
export const prettyExpr = (e: string) =>
  e.replace(/(\d)\s*\*\s*(?=[a-z(])/gi, "$1").replace(/\^2(?!\d)/g, "²").replace(/\^3(?!\d)/g, "³").replace(/\s*-\s*/g, " − ").replace(/\s*\+\s*/g, " + ").replace(/\*/g, "·").trim();

/** Pick a y-range for a plot that ignores asymptote blow-ups (5th..95th percentile, padded). */
export function niceYRange(values: number[]): [number, number] {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return [-10, 10];
  let lo = v[Math.floor(v.length * 0.05)], hi = v[Math.ceil(v.length * 0.95) - 1];
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12;
  return [lo - pad, hi + pad];
}

/** Axis tick step: 1, 2 or 5 times a power of ten, nearest (geometrically) to 6 ticks. */
export function tickStep(span: number): number {
  const raw = span / 6, p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p;
  return (n < 1.42 ? 1 : n < 3.17 ? 2 : n < 7.08 ? 5 : 10) * p;
}

// ---------- Study record ----------

export type Topic = { title: string; unit: string; covered: boolean; last: number; times: number };
export type Subject = { id: string; name: string; topics: Topic[]; summary: string; created: number };
export type LogEntry = { at: number; subject: string; topic: string; nb: string };
export type Study = { subjects: Subject[]; log: LogEntry[] };
export type SyllabusReply = { subject: string; summary: string; units: { name: string; topics: string[] }[] };

const DAY = 86_400_000;
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The tutor saw the student working on `topic`: tick it off (or add it) and log it. */
export function recordTopic(s: Study, subject: string, topic: string, nb: string, at: number): Study {
  topic = topic.trim(); subject = subject.trim() || "General";
  if (!topic) return s;
  const t = norm(topic);
  // a syllabus topic with the same name wins, preferring the subject the tutor named
  const owner = [...s.subjects].sort((a, b) => Number(norm(b.name) === norm(subject)) - Number(norm(a.name) === norm(subject)))
    .find((sub) => sub.topics.some((x) => norm(x.title) === t));
  let subjects: Subject[];
  let name: string, title = topic;
  if (owner) {
    name = owner.name;
    subjects = s.subjects.map((sub) => sub !== owner ? sub : {
      ...sub, topics: sub.topics.map((x) => {
        if (norm(x.title) !== t) return x;
        title = x.title;
        return { ...x, covered: true, last: at, times: x.times + 1 };
      }),
    });
  } else {
    const home = s.subjects.find((sub) => norm(sub.name) === norm(subject));
    name = home?.name ?? subject;
    const fresh: Topic = { title, unit: "", covered: true, last: at, times: 1 };
    subjects = home
      ? s.subjects.map((sub) => (sub === home ? { ...sub, topics: [...sub.topics, fresh] } : sub))
      : [...s.subjects, { id: uid(), name, topics: [fresh], summary: "", created: at }];
  }
  const prev = s.log.at(-1);
  const same = prev && prev.nb === nb && norm(prev.topic) === norm(title) && at - prev.at < 30 * 60_000;
  const log = same ? [...s.log.slice(0, -1), { ...prev, at }] : [...s.log, { at, subject: name, topic: title, nb }].slice(-500);
  return { subjects, log };
}

/** Merge what the AI read off a syllabus into the record, keeping anything already ticked off. */
export function addSyllabus(s: Study, r: SyllabusReply, at: number): Study {
  const name = r.subject.trim() || "My course";
  const old = s.subjects.find((sub) => norm(sub.name) === norm(name));
  const known = new Map((old?.topics ?? []).map((x) => [norm(x.title), x]));
  const topics: Topic[] = [];
  for (const u of r.units) for (const title of u.topics) {
    const k = norm(title);
    if (!k || topics.some((x) => norm(x.title) === k)) continue;
    const was = known.get(k);
    topics.push({ title: title.trim(), unit: u.name.trim(), covered: was?.covered ?? false, last: was?.last ?? 0, times: was?.times ?? 0 });
    known.delete(k);
  }
  topics.push(...known.values()); // things they studied that the syllabus doesn't list
  const next: Subject = { id: old?.id ?? uid(), name, topics, summary: r.summary.trim(), created: old?.created ?? at };
  return { ...s, subjects: old ? s.subjects.map((x) => (x === old ? next : x)) : [...s.subjects, next] };
}

/** Days in a row with some studying, counting back from today (or yesterday, so the streak survives until tonight). */
export function streak(log: LogEntry[], now: number): number {
  const day = (t: number) => { const d = new Date(t); return Math.floor((t - d.getTimezoneOffset() * 60_000) / DAY); };
  const days = new Set(log.map((e) => day(e.at)));
  let d = day(now);
  if (!days.has(d)) d--;
  let n = 0;
  while (days.has(d)) { n++; d--; }
  return n;
}

/** Topic names the tutor should reuse: the syllabus's own wording first, then what's already in the log, so one idea doesn't get three names. */
export const knownTopics = (s: Study) => [...new Set([
  ...s.subjects.filter((x) => x.summary || x.topics.some((t) => t.unit)).flatMap((x) => x.topics.map((t) => t.title)),
  ...s.log.slice(-40).reverse().map((e) => e.topic),
])].slice(0, 80);
