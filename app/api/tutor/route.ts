import { AiError, readSyllabus, runTutor } from "@/lib/ai";
import { callAnthropic } from "@/lib/anthropic";
import { PROVIDERS } from "@/lib/providers";
import type { TutorRequest } from "@/lib/prompt";
import { B64, GEMINI_FALLBACKS, MODEL_RE, bad, cloudProvider, defaultModel, keyFor, serverKeys } from "@/lib/server";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
  return Response.json({
    serverKeys: serverKeys(req),
    defaults: Object.fromEntries(PROVIDERS.map((p) => [p.id, defaultModel(p)])),
  });
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 4_000_000) return bad("That request is too big. Try zooming in on the part you need help with.", 413);
  let body: TutorRequest & { provider?: string; model?: string; task?: string };
  try { body = JSON.parse(raw); } catch { return bad("Bad request."); }

  const provider = cloudProvider(body.provider);
  if (!provider) return bad("Local models run straight from your browser, not through the server.");
  const key = keyFor(provider, req);
  if (!key) return bad(`No ${provider.name} API key yet. Add one in Settings.`, 401);
  const model = body.model && MODEL_RE.test(body.model) ? body.model : defaultModel(provider);
  if (body.image && (typeof body.image !== "string" || !B64.test(body.image))) return bad("Bad image.");
  if (body.audio && (typeof body.audio !== "string" || !B64.test(body.audio))) return bad("Bad audio.");
  const cfg = { provider, key, model, base: provider.base, fallbacks: provider.id === "gemini" && model === defaultModel(provider) ? GEMINI_FALLBACKS : undefined };

  try {
    if (body.task === "syllabus") {
      if (!body.image && !(typeof body.text === "string" && body.text.trim())) return bad("Paste the syllabus or add a photo of it first.");
      return Response.json(await readSyllabus(cfg, { text: typeof body.text === "string" ? body.text : "", image: body.image }, { anthropic: callAnthropic }));
    }
    if ((body.trigger === "voice" || body.trigger === "ask") && !body.audio && !body.transcript) return bad("Missing audio.");
    const reply = await runTutor(cfg, body, { anthropic: callAnthropic });
    return Response.json(reply);
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, e.status);
    console.error("tutor", e);
    return bad("Something went wrong on the server. Try again?", 500);
  }
}
