import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AiError, type Adapter } from "./ai";
import { JSON_SCHEMA, withoutRespond } from "./prompt";

// Models that take output_config.effort ("low" keeps voice replies quick; Opus 5.5 defaults to medium).
// Not Haiku: on low it answered half of "Check my work" presses with an empty reply (measured 6/12 vs 1/12), and wasn't faster.
const EFFORT = /^claude-(opus|sonnet|fable|mythos)-5|^claude-opus-4-[5-8]|^claude-sonnet-4-6/;
// Models with server-side refusal fallbacks: if one declines, the API retries on a sibling model in the same call.
const FALLBACK = /^claude-(fable-5-[12]|opus-5-5|opus-5|sonnet-5-5)$/;

export const callAnthropic: Adapter = async (c) => {
  const client = new Anthropic({ apiKey: c.key, maxRetries: 1, timeout: Math.max(5_000, c.deadline - Date.now()) });
  const content: Anthropic.ContentBlockParam[] = [];
  if (c.image) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: c.image } });
  content.push({ type: "text", text: c.text });
  const output_config: Anthropic.OutputConfig = {
    ...(EFFORT.test(c.model) ? { effort: "low" as const } : {}),
    format: { type: "json_schema", schema: c.schema?.json ?? (c.asked ? withoutRespond(JSON_SCHEMA) : JSON_SCHEMA) },
  };
  try {
    const res = FALLBACK.test(c.model)
      ? await client.beta.messages.create({
          model: c.model, max_tokens: 16000, system: c.system, output_config,
          messages: [{ role: "user", content: content as Anthropic.Beta.BetaContentBlockParam[] }],
          betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        })
      : await client.messages.create({ model: c.model, max_tokens: 16000, system: c.system, output_config, messages: [{ role: "user", content }] });
    if (res.stop_reason === "refusal") throw new AiError(422, "Claude declined to answer that one. Try rephrasing it?");
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return { text, model: res.model };
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError(401, "Claude didn't accept that API key. Check it in Settings.");
    if (e instanceof Anthropic.NotFoundError) throw new AiError(404, `Claude doesn't have a model called "${c.model}". Pick another one in Settings.`);
    if (e instanceof Anthropic.RateLimitError) throw new AiError(429, "Claude says slow down (rate limit or spend limit). Give it a moment.");
    if (e instanceof Anthropic.BadRequestError) {
      console.error("anthropic 400", e.message);
      throw new AiError(400, /credit|billing/i.test(e.message) ? "Your Anthropic account is out of credit." : "Claude couldn't handle that request. Try again?");
    }
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw new AiError(504, "Claude took too long. Try again?");
    if (e instanceof Anthropic.APIConnectionError) throw new AiError(503, "Couldn't reach Claude. Are you online?");
    if (e instanceof Anthropic.APIError) throw new AiError(503, "Claude is busy right now. Try again in a few seconds.");
    throw e;
  }
};
