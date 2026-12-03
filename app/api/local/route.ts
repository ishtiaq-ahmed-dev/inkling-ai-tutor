// Starts Ollama when Inkling runs on the student's own computer and Ollama is installed but switched off.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const runtime = "nodejs";

const OLLAMA = "http://127.0.0.1:11434"; // fixed address: this route never fetches anything the browser picks
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const up = () => fetch(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

/** Where the installers put it; falls back to whatever "ollama" is on PATH. */
function ollamaBin() {
  const spots = process.platform === "win32"
    ? [join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe")]
    : process.platform === "darwin"
      ? ["/Applications/Ollama.app/Contents/Resources/ollama", "/opt/homebrew/bin/ollama", "/usr/local/bin/ollama"]
      : ["/usr/local/bin/ollama", "/usr/bin/ollama", "/snap/bin/ollama"];
  return spots.find((p) => existsSync(p)) ?? "ollama";
}

export async function POST(req: Request) {
  // Only for a request made on this machine, from this app's own page. Never on a hosted deploy.
  const url = new URL(req.url);
  const origin = req.headers.get("origin");
  if (process.env.VERCEL || !LOOPBACK.has(url.hostname) || (origin && new URL(origin).host !== url.host))
    return Response.json({ state: "remote" });

  if (await up()) return Response.json({ state: "running" });
  try {
    const child = spawn(/*turbopackIgnore: true*/ ollamaBin(), ["serve"], { detached: true, stdio: "ignore", windowsHide: true });
    await new Promise((ok, fail) => { child.once("spawn", ok); child.once("error", fail); });
    child.unref(); // keeps running after Inkling stops, same as opening the Ollama app
  } catch {
    return Response.json({ state: "missing" });
  }
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await up()) return Response.json({ state: "started" });
  }
  return Response.json({ state: "slow" });
}
