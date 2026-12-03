// Talking to AI services with plain fetch, so the same code runs on the server (cloud keys)
// and in the browser (local models on the user's own machine).
import { parseJson, sanitizeReply, type Reply, type SyllabusReply } from "./core";
import { buildPrompt, GEMINI_SCHEMA, SYLLABUS_JSON_HINT, SYLLABUS_PROMPT, SYLLABUS_SCHEMA, withoutRespond, type TutorRequest } from "./prompt";
import type { Provider } from "./providers";

export class AiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export type Call = {
  provider: Provider;
  key: string;
  model: string;
  base: string;
  system: string;
  text: string;
  /** A direct request (typed, Check my work, hold-to-talk): the reply schema has no "respond" flag. */
  asked?: boolean;
  /** A different reply shape than the tutor's (used for reading a syllabus). */
  schema?: { gemini: Record<string, unknown>; json: Record<string, unknown> };
  image?: string;
  audio?: string;
  roast?: boolean;
  deadline: number;
  /** Gemini only: other models to try when the first one is overloaded or out of quota. */
  fallbacks?: string[];
};
export type CallResult = { text: string; model: string };
export type Adapter = (c: Call) => Promise<CallResult>;

const trimSlash = (s: string) => s.replace(/\/+$/, "");
const left = (deadline: number, cap: number) => Math.max(1_000, Math.min(cap, deadline - Date.now()));

/** Turn a provider's error into one sentence a student can act on. */
export function friendly(status: number, body: string, c: Pick<Call, "provider" | "model" | "base">): AiError {
  const who = c.provider.name;
  if (status === 0) {
    return new AiError(c.provider.local ? 0 : 503, c.provider.local
      ? `Can't reach ${who} at ${c.base}. Is it running? (Ollama: open the app or run "ollama serve".)`
      : `Couldn't reach ${who}. Are you online?`);
  }
  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key|unauthori[sz]ed|invalid.*key/i.test(body)))
    return new AiError(401, `${who} didn't accept that API key. Check it in Settings.`);
  if (status === 404 || /model.*(not found|does not exist|not exist)|unknown model|no such model/i.test(body))
    return new AiError(404, `${who} doesn't have a model called "${c.model}". Pick another one in Settings.`);
  if (status === 429 && /PerDay|per day|daily/i.test(body))
    return new AiError(429, `You've used today's free ${who} quota. It resets daily, or switch provider in Settings.`);
  if (status === 429) return new AiError(429, `${who} says slow down (rate limit). Give it a few seconds.`);
  if (status === 408 || status === 504) return new AiError(504, `${who} took too long. Try again?`);
  if (status >= 500) return new AiError(503, `${who} is swamped right now. Give it a few seconds and try again.`);
  if (status === 400 && /image|vision|multimodal/i.test(body))
    return new AiError(400, `"${c.model}" can't look at images. Pick a vision model in Settings.`);
  return new AiError(502, `${who} had a hiccup (${status}). Try again in a moment.`);
}

async function send(url: string, init: RequestInit, ms: number, c: Pick<Call, "provider" | "model" | "base">) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") throw new AiError(504, `${c.provider.name} took too long. Try again?`);
    throw friendly(0, "", c);
  }
}

// ---------- Gemini ----------

// When the first choice is busy and a fallback answers, lead with that fallback for a few minutes
// instead of waiting out the busy model on every request. ponytail: per server process, not shared between instances.
let detour = { model: "", until: 0 };

export const callGemini: Adapter = async (c) => {
  let lastStatus = 0, lastBody = "";
  const order = [c.model, ...(c.fallbacks ?? []).filter((m) => m !== c.model)];
  const detouring = Date.now() < detour.until && order.includes(detour.model);
  if (detouring) order.sort((a, b) => Number(b === detour.model) - Number(a === detour.model));
  for (const model of order) {
    if (c.deadline - Date.now() < 4_000) break;
    const parts: object[] = [{ text: c.text }];
    if (c.image) parts.push({ inlineData: { mimeType: "image/jpeg", data: c.image } });
    if (c.audio) parts.push({ inlineData: { mimeType: "audio/wav", data: c.audio } });
    const body = (thinking: boolean) => JSON.stringify({
      systemInstruction: { parts: [{ text: c.system }] },
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: c.schema?.gemini ?? (c.asked ? withoutRespond(GEMINI_SCHEMA) : GEMINI_SCHEMA),
        temperature: c.roast ? 0.9 : 0.4,
        // Low thinking keeps voice replies snappy. Older models reject the field, so we retry without it.
        ...(thinking ? { thinkingConfig: { thinkingLevel: "low" } } : {}),
      },
    });
    const url = `${trimSlash(c.base)}/models/${encodeURIComponent(model)}:generateContent`;
    const headers = { "content-type": "application/json", "x-goog-api-key": c.key };
    // An overloaded model can hang instead of failing fast, so each attempt gets a slice of the budget.
    // a whole syllabus takes longer than one reply; a normal reply that isn't back in 9s means a busy model, so move on
    const last = model === order.at(-1);
    const ms = left(c.deadline, c.schema ? 40_000 : last ? 20_000 : 9_000);
    let res: Response;
    try {
      res = await send(url, { method: "POST", headers, body: body(true) }, ms, { ...c, model });
      if (res.status === 400 && /thinking/i.test(await res.clone().text())) res = await send(url, { method: "POST", headers, body: body(false) }, ms, { ...c, model });
    } catch (e) {
      if (e instanceof AiError && e.status === 504) { lastStatus = 504; console.warn("gemini", model, "timed out"); continue; }
      throw e;
    }
    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
      if (model !== c.model && !detouring) detour = { model, until: Date.now() + 5 * 60_000 };
      return { text, model };
    }
    lastStatus = res.status; lastBody = await res.text();
    console.warn("gemini", model, res.status, lastBody.slice(0, 200));
    if (![429, 500, 503].includes(res.status)) break;
  }
  throw friendly(lastStatus || 503, lastBody, c);
};

// ---------- OpenAI-compatible (OpenAI, OpenRouter, Groq, xAI, Mistral, Ollama, LM Studio, …) ----------

export const callOpenAI: Adapter = async (c) => {
  const content: object[] = [{ type: "text", text: c.text }];
  if (c.image) content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${c.image}` } });
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (c.key) headers.authorization = `Bearer ${c.key}`;
  if (c.provider.id === "openrouter") headers["x-title"] = "Inkling";
  const url = `${trimSlash(c.base)}/chat/completions`;
  const ms = left(c.deadline, c.provider.local ? 180_000 : 50_000);
  const make = (json: boolean) => JSON.stringify({
    model: c.model,
    messages: [{ role: "system", content: c.system }, { role: "user", content }],
    // Not every server supports JSON mode (LM Studio wants a full schema); we retry without it.
    ...(json ? { response_format: { type: "json_object" } } : {}),
  });
  let res = await send(url, { method: "POST", headers, body: make(true) }, ms, c);
  if (res.status === 400 || res.status === 422) {
    const t = await res.clone().text();
    if (/response_format|json_object|json mode|json_schema/i.test(t)) res = await send(url, { method: "POST", headers, body: make(false) }, ms, c);
  }
  if (!res.ok) throw friendly(res.status, await res.text(), c);
  const data = await res.json();
  const msg = data?.choices?.[0]?.message?.content;
  const text = typeof msg === "string" ? msg : Array.isArray(msg) ? msg.map((p: { text?: string }) => p.text ?? "").join("") : "";
  return { text, model: data?.model || c.model };
};

// ---------- the tutor step, shared by server and browser ----------

export async function runTutor(
  cfg: { provider: Provider; key: string; model: string; base: string; fallbacks?: string[] },
  body: TutorRequest,
  adapters: { anthropic?: Adapter } = {},
  budgetMs = 52_000,
): Promise<Reply & { model: string }> {
  const p = cfg.provider;
  const structured = p.protocol !== "openai";
  // Gemini is trained on the 0-1000 box grid; everyone else places boxes better with a printed ruler.
  const { system, context, trigger, asked } = buildPrompt(body, { jsonHint: !structured, ticks: p.protocol !== "gemini" });
  const adapter = p.protocol === "gemini" ? callGemini : p.protocol === "anthropic" ? adapters.anthropic : callOpenAI;
  if (!adapter) throw new AiError(400, `${p.name} only works through the app's server.`);
  const deadline = Date.now() + (p.local ? 185_000 : budgetMs);
  const call = () => adapter({ ...cfg, system, text: context, asked, image: body.image, audio: p.audio ? body.audio : undefined, roast: body.roast, deadline });
  const read = (text: string) => {
    const parsed = parseJson(text);
    if (!Object.keys(parsed).length) console.warn("tutor: non-JSON reply", text.slice(0, 300));
    if (asked) parsed.respond = true;
    return { parsed, reply: sanitizeReply(parsed) };
  };
  let out = await call();
  let { parsed, reply } = read(out.text);
  // Smaller models now and then answer a direct request with an empty reply. One quiet retry fixes almost all of them.
  if (asked && !reply.say && !reply.actions.length && deadline - Date.now() > 20_000) {
    out = await call();
    ({ parsed, reply } = read(out.text));
  }
  if (reply.respond && !reply.say && !reply.actions.length) {
    console.warn(`tutor: empty reply from ${out.model}`, out.text.slice(0, 400));
    if (asked) reply.say = out.text && !Object.keys(parsed).length ? out.text.slice(0, 600) : "Sorry, I lost my train of thought there. Ask me again?";
    else reply.respond = false;
  }
  if (trigger !== "voice" && trigger !== "ask") reply.heard = ""; // nothing was said; models sometimes echo the context here
  else if (!reply.heard && body.transcript) reply.heard = body.transcript.slice(0, 500);
  return { ...reply, model: out.model };
}

/** Turn a pasted, scanned or photographed syllabus into subject, units and topics. */
export async function readSyllabus(
  cfg: { provider: Provider; key: string; model: string; base: string; fallbacks?: string[] },
  input: { text?: string; image?: string },
  adapters: { anthropic?: Adapter } = {},
): Promise<SyllabusReply & { model: string }> {
  const p = cfg.provider;
  const adapter = p.protocol === "gemini" ? callGemini : p.protocol === "anthropic" ? adapters.anthropic : callOpenAI;
  if (!adapter) throw new AiError(400, `${p.name} only works through the app's server.`);
  const text = (input.text ?? "").slice(0, 30_000);
  const out = await adapter({
    ...cfg, schema: SYLLABUS_SCHEMA, image: input.image, deadline: Date.now() + (p.local ? 240_000 : 55_000),
    system: p.protocol === "openai" ? `${SYLLABUS_PROMPT}

${SYLLABUS_JSON_HINT}` : SYLLABUS_PROMPT,
    text: text ? `Here's the syllabus:

${text}` : "The syllabus is in the image.",
  });
  const r = parseJson(out.text) as Partial<SyllabusReply>;
  const s = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const cap = (t: string) => t.charAt(0).toLocaleUpperCase() + t.slice(1); // some models answer "limit laws"
  const units = (Array.isArray(r.units) ? r.units : []).slice(0, 20).map((u) => ({
    name: cap(s(u?.name, 80)),
    topics: (Array.isArray(u?.topics) ? u.topics : []).map((t: unknown) => cap(s(t, 80))).filter(Boolean).slice(0, 60),
  })).filter((u) => u.topics.length);
  if (!units.length && !s(r.summary, 10)) throw new AiError(502, "I couldn't make sense of that one. Try pasting the syllabus as text?");
  return { subject: s(r.subject, 60), summary: s(r.summary, 800), units, model: out.model };
}

// ---------- speech to text ----------

const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

export async function transcribe(o: { provider: Provider; key: string; base: string; model: string; audio: string }): Promise<string> {
  const c = { provider: o.provider, model: o.model, base: o.base };
  if (o.provider.protocol === "gemini") {
    const res = await send(`${trimSlash(o.base)}/models/${encodeURIComponent(o.model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": o.key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [
          { text: "Transcribe this speech exactly, in the language spoken. Reply with only the words, nothing else. If there's no speech, reply with nothing." },
          { inlineData: { mimeType: "audio/wav", data: o.audio } },
        ] }],
        generationConfig: { temperature: 0 },
      }),
    }, 20_000, c);
    if (!res.ok) throw friendly(res.status, await res.text(), c);
    const d = await res.json();
    return (d?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "").trim();
  }
  const form = new FormData();
  form.append("file", new Blob([fromB64(o.audio)], { type: "audio/wav" }), "speech.wav");
  form.append("model", o.model);
  form.append("response_format", "json");
  const headers: Record<string, string> = o.key ? { authorization: `Bearer ${o.key}` } : {};
  const res = await send(`${trimSlash(o.base)}/audio/transcriptions`, { method: "POST", headers, body: form }, 30_000, c);
  if (!res.ok) throw friendly(res.status, await res.text(), c);
  const d = await res.json();
  return String(d?.text ?? "").trim();
}

// ---------- model lists ----------

export async function listModels(o: { provider: Provider; key: string; base: string }): Promise<string[]> {
  const c = { provider: o.provider, model: "", base: o.base };
  if (o.provider.protocol === "gemini") {
    const res = await send(`${trimSlash(o.base)}/models?pageSize=200`, { headers: { "x-goog-api-key": o.key } }, 15_000, c);
    if (!res.ok) throw friendly(res.status, await res.text(), c);
    const d = await res.json();
    return (d.models ?? [])
      .filter((m: { supportedGenerationMethods?: string[]; name: string }) => m.supportedGenerationMethods?.includes("generateContent") && !/tts|image|embedding|live|native-audio/.test(m.name))
      .map((m: { name: string }) => m.name.replace(/^models\//, ""));
  }
  const headers: Record<string, string> = o.key ? { authorization: `Bearer ${o.key}` } : {};
  const res = await send(`${trimSlash(o.base)}/models`, { headers }, 15_000, c);
  if (!res.ok) throw friendly(res.status, await res.text(), c);
  const d = await res.json();
  type M = { id: string; architecture?: { input_modalities?: string[] } };
  return ((d.data ?? []) as M[])
    // OpenRouter tells us which models can see; skip the rest so students don't pick a blind one
    .filter((m) => !m.architecture?.input_modalities || m.architecture.input_modalities.includes("image"))
    .map((m) => m.id)
    .filter((id) => !/embed|whisper|tts|dall-e|moderation|bge-|nomic/i.test(id))
    .sort();
}
