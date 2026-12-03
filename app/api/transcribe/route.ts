import { AiError, transcribe } from "@/lib/ai";
import { B64, bad, cloudProvider, keyFor } from "@/lib/server";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 3_000_000) return bad("That clip is too long.", 413);
  let body: { provider?: string; audio?: string };
  try { body = JSON.parse(raw); } catch { return bad("Bad request."); }
  const provider = cloudProvider(body.provider);
  if (!provider || (provider.protocol !== "gemini" && !provider.stt)) return bad("That service can't transcribe speech.");
  if (typeof body.audio !== "string" || !B64.test(body.audio)) return bad("Bad audio.");
  const key = keyFor(provider, req);
  if (!key) return bad(`Voice needs a ${provider.name} key for transcription. Add one in Settings.`, 401);
  try {
    const model = provider.protocol === "gemini" ? "gemini-flash-lite-latest" : provider.stt!;
    return Response.json({ text: await transcribe({ provider, key, base: provider.base, model, audio: body.audio }) });
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, e.status);
    console.error("transcribe", e);
    return bad("Couldn't transcribe that.", 502);
  }
}
