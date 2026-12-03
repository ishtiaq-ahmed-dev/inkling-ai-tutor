import "server-only";
import { PROVIDERS, providerById, type Provider } from "./providers";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// ponytail: trusts the Host header. On Vercel that can't point at localhost; a self-hosted server open to the
// internet could be fooled by a forged Host, so don't put keys in its .env without a proxy that sets Host.
/** Opened on the computer that runs the app, not on a hosted deploy. (req.url is Next's own address, so read Host.) */
export function onThisMachine(req: Request) {
  if (process.env.VERCEL) return false;
  try { return LOOPBACK.has(new URL(`http://${req.headers.get("host")}`).hostname); } catch { return false; }
}

/** Server keys are shared with visitors only on the owner's own computer, or when SHARE_SERVER_KEYS=1 says so. */
const sharing = (req: Request) => process.env.SHARE_SERVER_KEYS === "1" || onThisMachine(req);

/** Each person's own key, sent from their browser for this one request. Never stored on the server. */
export function keyFor(p: Provider, req: Request) {
  const own = req.headers.get("x-api-key")?.trim();
  const shared = p.env && sharing(req) ? process.env[p.env] : "";
  return (own || shared || "").slice(0, 300);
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

export const serverKeys = (req: Request) =>
  Object.fromEntries(PROVIDERS.filter((p) => p.env).map((p) => [p.id, sharing(req) && Boolean(process.env[p.env!])]));

export const bad = (msg: string, status = 400) => Response.json({ error: msg }, { status });
export const MODEL_RE = /^[\w.:/@+-]{1,120}$/;
export const B64 = /^[A-Za-z0-9+/=]+$/;
