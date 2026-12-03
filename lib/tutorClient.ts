// The browser's side of talking to the tutor: picks the server (cloud keys) or a direct call (local models).
import { AiError, listModels, readSyllabus, runTutor, transcribe } from "./ai";
import type { Reply, SyllabusReply } from "./core";
import { browserSpeechAvailable } from "./listen";
import type { TutorRequest } from "./prompt";
import { providerById, type ProviderId } from "./providers";

export type SttChoice = "auto" | "browser" | "gemini" | "openai" | "groq" | "local";
export type AiSettings = {
  provider: ProviderId;
  keys: Partial<Record<ProviderId, string>>;
  models: Partial<Record<ProviderId, string>>;
  bases: Partial<Record<ProviderId, string>>;
  stt: SttChoice;
  sttBase: string;
  sttModel: string;
};
export type ServerInfo = { serverKeys: Partial<Record<ProviderId, boolean>>; defaults: Partial<Record<ProviderId, string>> };

export const modelFor = (ai: AiSettings, info: ServerInfo | null, id: ProviderId) =>
  ai.models[id]?.trim() || info?.defaults[id] || providerById(id).model;
export const baseFor = (ai: AiSettings, id: ProviderId) => ai.bases[id]?.trim() || providerById(id).base;
export const hasKey = (ai: AiSettings, info: ServerInfo | null, id: ProviderId) =>
  Boolean(providerById(id).local || info?.serverKeys[id] || ai.keys[id]?.trim());

async function post<T>(url: string, key: string | undefined, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-api-key": key } : {}) }, body: JSON.stringify(body) });
  } catch { throw new AiError(503, "Couldn't reach the app's server. Are you online?"); }
  const data = await res.json().catch(() => ({ error: "The server sent back something odd. Try again?" }));
  if (!res.ok) throw new AiError(res.status, data.error || "Something went wrong.");
  return data as T;
}

export async function askTutor(ai: AiSettings, info: ServerInfo | null, body: TutorRequest): Promise<Reply & { model: string }> {
  const p = providerById(ai.provider);
  const model = modelFor(ai, info, p.id);
  if (p.local) {
    if (!baseFor(ai, p.id)) throw new AiError(400, "Add the server address for your model in Settings.");
    if (!model) throw new AiError(400, "Pick which model to use in Settings (Load models lists what's installed).");
    return withWake(ai, p.id, () => runTutor({ provider: p, key: ai.keys[p.id] ?? "", model, base: baseFor(ai, p.id) }, body));
  }
  return post("/api/tutor", ai.keys[p.id], { ...body, provider: p.id, model });
}

/** Same routing as askTutor: local models straight from the browser, cloud ones through the app's server. */
export async function askSyllabus(ai: AiSettings, info: ServerInfo | null, input: { text?: string; image?: string }): Promise<SyllabusReply & { model: string }> {
  const p = providerById(ai.provider);
  const model = modelFor(ai, info, p.id);
  if (p.local) return withWake(ai, p.id, () => readSyllabus({ provider: p, key: ai.keys[p.id] ?? "", model, base: baseFor(ai, p.id) }, input));
  return post("/api/tutor", ai.keys[p.id], { ...input, task: "syllabus", provider: p.id, model });
}

export type SttMode = "native" | "browser" | "gemini" | "openai" | "groq" | "local" | "none";

/** Who turns your voice into words for the current setup. */
export function sttMode(ai: AiSettings, info: ServerInfo | null): SttMode {
  const p = providerById(ai.provider);
  if (ai.stt === "auto") {
    if (p.audio) return "native";
    if ((p.id === "openai" || p.id === "groq") && hasKey(ai, info, p.id)) return p.id;
    if (hasKey(ai, info, "gemini")) return "gemini";
    if (hasKey(ai, info, "groq")) return "groq";
    if (hasKey(ai, info, "openai")) return "openai";
    return browserSpeechAvailable() ? "browser" : "none";
  }
  if (ai.stt === "gemini" && p.audio) return "native";
  if (ai.stt === "browser" && !browserSpeechAvailable()) return "none";
  return ai.stt;
}

export const sttLabel: Record<SttMode, string> = {
  native: "the AI hears you directly",
  browser: "your browser's built-in speech recognition",
  gemini: "Gemini transcription",
  openai: "OpenAI transcription",
  groq: "Groq Whisper",
  local: "your local Whisper server",
  none: "nothing available yet (add a key, or use Chrome, Edge or Safari)",
};

export async function transcribeClip(ai: AiSettings, mode: SttMode, audio: string): Promise<string> {
  if (mode === "local") {
    if (!ai.sttBase) throw new AiError(400, "Add your Whisper server address in Settings.");
    return transcribe({ provider: providerById("custom"), key: "", base: ai.sttBase, model: ai.sttModel || "whisper-1", audio });
  }
  if (mode !== "gemini" && mode !== "openai" && mode !== "groq") return "";
  return (await post<{ text: string }>("/api/transcribe", ai.keys[mode], { provider: mode, audio })).text;
}

export async function fetchModels(ai: AiSettings, id: ProviderId): Promise<string[]> {
  const p = providerById(id);
  if (p.local) return withWake(ai, id, () => listModels({ provider: p, key: ai.keys[id] ?? "", base: baseFor(ai, id) }));
  let res: Response;
  try { res = await fetch(`/api/models?provider=${id}`, { headers: ai.keys[id] ? { "x-api-key": ai.keys[id]! } : {} }); }
  catch { throw new AiError(503, "Couldn't reach the app's server."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AiError(res.status, data.error || "Couldn't load models.");
  return data.models ?? [];
}

/** A tiny page with "7 × 8 =" on it: proves the key works, the model can see, and it answers in our format. */
function testPage(): string {
  const c = document.createElement("canvas");
  c.width = 480; c.height = 200;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#111"; g.font = "bold 64px 'Segoe Print', 'Bradley Hand', cursive";
  g.fillText("7 × 8 =", 60, 125);
  return c.toDataURL("image/jpeg", 0.9).split(",")[1];
}

export async function testConnection(ai: AiSettings, info: ServerInfo | null): Promise<{ ok: boolean; message: string }> {
  const t0 = performance.now();
  try {
    const r = await askTutor(ai, info, {
      trigger: "typed", level: "solve", image: testPage(),
      text: "Connection check: read the sum on the page and tell me the answer in one short sentence. No actions.",
    });
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const saw = /56|fifty[- ]six/i.test(r.say);
    return {
      ok: true,
      message: saw
        ? `Working: ${r.model} answered in ${secs}s and read the test page ("${r.say}").`
        : `Connected to ${r.model} (${secs}s), but it misread the test page ("${r.say}"). It may not see images well.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "That didn't work." };
  }
}

// ---------- Ollama on this computer ----------

const ollamaRoot = (ai: AiSettings) => baseFor(ai, "ollama").replace(/\/v1\/?$/, "");
export type WakeState = "running" | "started" | "missing" | "remote" | "slow" | "off";

/** Is Ollama answering? If not, and it's on this computer, ask Inkling's server to start it. */
export async function wakeOllama(ai: AiSettings): Promise<WakeState> {
  const root = ollamaRoot(ai);
  try { if ((await fetch(`${root}/api/version`, { signal: AbortSignal.timeout(1500) })).ok) return "running"; } catch { /* off */ }
  try { if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(root).hostname)) return "off"; } catch { return "off"; }
  try { return (await (await fetch("/api/local", { method: "POST" })).json()).state ?? "off"; } catch { return "off"; }
}

/** Ollama switched off is the usual reason a local call fails: start it and try once more. */
async function withWake<T>(ai: AiSettings, id: ProviderId, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (id !== "ollama" || !(e instanceof AiError) || e.status !== 0) throw e;
    const state = await wakeOllama(ai);
    if (state === "running" || state === "started") return fn();
    if (state === "missing") throw new AiError(0, "Ollama isn't installed on this computer. Get it from ollama.com, or pick another AI in Settings.");
    throw e;
  }
}

const FITS = 10e9; // ponytail: "fits" = under 10 GB on disk; a real VRAM check would need the server to ask the GPU.

/** Installed models that can see images: the biggest one that comfortably fits comes first. */
export async function ollamaVisionModels(ai: AiSettings): Promise<string[]> {
  const root = ollamaRoot(ai);
  const tags = await fetch(`${root}/api/tags`).then((r) => r.json()).catch(() => ({}));
  const all = (tags.models ?? []) as { name: string; size: number }[];
  const sees = await Promise.all(all.map((m) =>
    fetch(`${root}/api/show`, { method: "POST", body: JSON.stringify({ model: m.name }) })
      .then((r) => r.json()).then((d) => Boolean(d.capabilities?.includes("vision")), () => false)));
  return all.filter((_, i) => sees[i])
    .sort((a, b) => Number(a.size > FITS) - Number(b.size > FITS) || b.size - a.size)
    .map((m) => m.name);
}

/** Load the model into memory ahead of time, so the first question isn't the slow one. */
export function warmOllama(ai: AiSettings, model: string) {
  fetch(`${ollamaRoot(ai)}/api/generate`, { method: "POST", body: JSON.stringify({ model, keep_alive: "30m" }) }).catch(() => {});
}

/** Download a model through Ollama, reporting progress in percent. */
export async function pullOllama(ai: AiSettings, model: string, onPct: (pct: number) => void) {
  const res = await withWake(ai, "ollama", () => fetch(`${ollamaRoot(ai)}/api/pull`, { method: "POST", body: JSON.stringify({ model }) })
    .catch(() => { throw new AiError(0, "Can't reach Ollama."); }));
  if (!res.ok || !res.body) throw new AiError(res.status, `Ollama couldn't download "${model}".`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (buf + value).split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      const d = JSON.parse(line);
      if (d.error) throw new AiError(500, `Ollama: ${d.error}`);
      if (d.total) onPct(Math.floor((100 * (d.completed ?? 0)) / d.total));
    }
  }
}
