import Anthropic from "@anthropic-ai/sdk";
import { AiError, listModels } from "@/lib/ai";
import { bad, cloudProvider, keyFor } from "@/lib/server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const provider = cloudProvider(new URL(req.url).searchParams.get("provider"));
  if (!provider) return bad("Unknown provider.");
  const key = keyFor(provider, req);
  if (!key) return bad(`Add a ${provider.name} API key first.`, 401);
  try {
    if (provider.protocol === "anthropic") {
      const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 });
      const ids: string[] = [];
      for await (const m of client.models.list()) ids.push(m.id);
      return Response.json({ models: ids });
    }
    return Response.json({ models: await listModels({ provider, key, base: provider.base }) });
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, e.status);
    if (e instanceof Anthropic.AuthenticationError) return bad("Claude didn't accept that API key.", 401);
    if (e instanceof Anthropic.APIError) return bad("Couldn't load Claude's model list right now.", 502);
    console.error("models", e);
    return bad("Couldn't load the model list.", 502);
  }
}
