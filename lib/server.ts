import "server-only";
import { PROVIDERS, providerById, type Provider } from "./providers";

/** A key set on the server wins over one sent from the browser, so a deployed app can ship with its own. */
export function keyFor(p: Provider, req: Request) {
  const fromEnv = p.env ? process.env[p.env] : "";
  const fromUser = req.headers.get("x-api-key") || "";
  return (fromEnv || fromUser).slice(0, 300);
}

/** Cloud providers only: local ones are called from the browser, so the server never fetches user-chosen URLs. */
export function cloudProvider(id: unknown): Provider | null {
  const p = providerById(String(id ?? "gemini"));
  return p.id === String(id ?? "gemini") && !p.local ? p : null;
}

export const defaultModel = (p: Provider) => (p.id === "gemini" && process.env.GEMINI_MODEL) || p.model;

// Gemini's free tier is often overloaded, so the default model falls back through these.
export const GEMINI_FALLBACKS = (process.env.GEMINI_FALLBACK_MODELS ?? "gemini-flash-lite-latest,gemini-flash-latest,gemini-3.5-flash")
  .split(",").map((m) => m.trim()).filter(Boolean);

export const serverKeys = () => Object.fromEntries(PROVIDERS.filter((p) => p.env).map((p) => [p.id, Boolean(process.env[p.env!])]));

export const bad = (msg: string, status = 400) => Response.json({ error: msg }, { status });
export const MODEL_RE = /^[\w.:/@+-]{1,120}$/;
export const B64 = /^[A-Za-z0-9+/=]+$/;
