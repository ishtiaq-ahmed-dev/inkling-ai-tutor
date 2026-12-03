"use client";
import { useEffect, useRef, useState } from "react";
import type { PageStyle } from "@/lib/board";
import { PROVIDERS, providerById, type ProviderId } from "@/lib/providers";
import { baseFor, fetchModels, hasKey, modelFor, pullOllama, sttLabel, sttMode, testConnection, type AiSettings, type ServerInfo, type SttChoice } from "@/lib/tutorClient";
import { Icon } from "./Icon";

export type Settings = AiSettings & {
  level: "nudge" | "guide" | "solve";
  roast: boolean;
  speak: boolean;
  voice: string;
  watch: boolean;
  sensitivity: number;
  finger: "auto" | "always" | "never";
  page: PageStyle;
};

export const DEFAULTS: Settings = {
  provider: "gemini", keys: {}, models: {}, bases: {}, stt: "auto", sttBase: "", sttModel: "",
  level: "nudge", roast: false, speak: true, voice: "", watch: false, sensitivity: 0.5, finger: "auto", page: "grid",
};

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem("margin.settings") || "{}");
    // older versions only knew about a Gemini key
    if (raw.apiKey && !raw.keys) raw.keys = { gemini: raw.apiKey };
    delete raw.apiKey;
    return { ...DEFAULTS, ...raw, keys: { ...raw.keys }, models: { ...raw.models }, bases: { ...raw.bases } };
  } catch { return DEFAULTS; }
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem("margin.settings", JSON.stringify(s)); } catch { /* private mode: settings just won't stick */ }
}

const LEVELS: { id: Settings["level"]; name: string; blurb: string }[] = [
  { id: "nudge", name: "Nudge", blurb: "Hints and questions. Never hands you the answer." },
  { id: "guide", name: "Guide", blurb: "Walks you through one step at a time." },
  { id: "solve", name: "Solve", blurb: "Works it out when you ask. For checking, not cheating." },
];

const STT: { id: SttChoice; name: string }[] = [
  { id: "auto", name: "Automatic" },
  { id: "browser", name: "Browser (free, Chrome/Edge/Safari)" },
  { id: "gemini", name: "Gemini" },
  { id: "openai", name: "OpenAI" },
  { id: "groq", name: "Groq Whisper" },
  { id: "local", name: "Local Whisper server" },
];

const PAGES: { id: PageStyle; name: string }[] = [
  { id: "grid", name: "Grid" }, { id: "lines", name: "Lines" }, { id: "dots", name: "Dots" }, { id: "blank", name: "Blank" },
];

export function SettingsDialog({ open, value, onChange, onClose, info }: {
  open: boolean; value: Settings; onChange: (s: Settings) => void; onClose: () => void; info: ServerInfo | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [models, setModels] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [loading, setLoading] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | "running" | null>(null);
  const [pull, setPull] = useState<number | null>(null);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...value, [k]: v });
  const setFor = (k: "keys" | "models" | "bases", id: ProviderId, v: string) => onChange({ ...value, [k]: { ...value[k], [id]: v } });

  const p = providerById(value.provider);
  const serverHas = Boolean(info?.serverKeys[p.id]);
  const mode = sttMode(value, info);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => { setTest(null); }, [value.provider]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => setVoices(speechSynthesis.getVoices().slice().sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)));
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
    return () => speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);

  const preview = () => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance("Hey. Show me what you've got, and I'll tell you where it went sideways.");
    const v = voices.find((x) => x.name === value.voice);
    if (v) { u.voice = v; u.lang = v.lang; }
    speechSynthesis.speak(u);
  };

  const loadModels = async () => {
    setLoading(true);
    try {
      const list = await fetchModels(value, p.id);
      setModels((m) => ({ ...m, [p.id]: list }));
      setTest(list.length ? null : { ok: false, message: p.local ? "No models installed yet. With Ollama, run: ollama pull gemma3:4b" : "No models came back." });
    } catch (e) {
      setTest({ ok: false, message: e instanceof Error ? e.message : "Couldn't load models." });
    }
    setLoading(false);
  };

  const download = async () => {
    const m = modelFor(value, info, "ollama") || "gemma3:4b";
    setPull(0);
    try {
      await pullOllama(value, m, setPull);
      setFor("models", "ollama", m);
      await loadModels();
      setTest({ ok: true, message: `${m} is downloaded. Press Test it.` });
    } catch (e) {
      setTest({ ok: false, message: e instanceof Error ? e.message : "The download didn't finish." });
    }
    setPull(null);
  };

  const runTest = async () => { setTest("running"); setTest(await testConnection(value, info)); };

  const options = [...new Set([...(models[p.id] ?? []), ...p.suggestions])];

  return (
    <dialog ref={ref} className="modal" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-labelledby="settings-title">
      <div className="modal-body">
        <header className="modal-head">
          <h2 id="settings-title">Settings</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings"><Icon name="x" /></button>
        </header>

        <section>
          <h3>Which AI</h3>
          <div className="providers" role="radiogroup" aria-label="AI provider">
            {PROVIDERS.map((x) => (
              <button key={x.id} role="radio" aria-label={x.name} aria-checked={value.provider === x.id} className={`prov${value.provider === x.id ? " on" : ""}`} onClick={() => set("provider", x.id)}>
                <strong>{x.name.replace(/ \(.*\)$/, "")}</strong>
                <small>{x.local ? "On your computer" : hasKey(value, info, x.id) ? "Ready" : "Needs a key"}</small>
              </button>
            ))}
          </div>
          <p className="muted prov-blurb">{p.blurb}</p>

          <div className="fields">
            {!p.local && (
              <label className="field">
                <span>API key {p.keyUrl && <a href={p.keyUrl} target="_blank" rel="noreferrer">get one</a>}</span>
                <input type="password" autoComplete="off" spellCheck={false} value={value.keys[p.id] ?? ""} onChange={(e) => setFor("keys", p.id, e.target.value.trim())}
                  placeholder={serverHas ? "The server already has one. Optional." : "Paste your key"} aria-label={`${p.name} API key`} />
                <small className="muted">Saved only on this device, never on our server. Clear the box to remove it.</small>
              </label>
            )}
            {p.local && (
              <label className="field">
                <span>Server address</span>
                <input value={value.bases[p.id] ?? ""} onChange={(e) => setFor("bases", p.id, e.target.value.trim())} placeholder={p.base || "http://localhost:8000/v1"} spellCheck={false} aria-label="Server address" />
              </label>
            )}
            {p.id === "custom" && (
              <label className="field">
                <span>API key (if it needs one)</span>
                <input type="password" autoComplete="off" value={value.keys[p.id] ?? ""} onChange={(e) => setFor("keys", p.id, e.target.value.trim())} aria-label="Custom server API key" />
              </label>
            )}
            <label className="field">
              <span>Model</span>
              <span className="inline">
                <input list={`models-${p.id}`} value={value.models[p.id] ?? ""} onChange={(e) => setFor("models", p.id, e.target.value.trim())}
                  placeholder={modelFor(value, info, p.id) || "model name"} spellCheck={false} aria-label="Model" />
                <datalist id={`models-${p.id}`}>{options.map((m) => <option key={m} value={m} />)}</datalist>
                <button className="btn ghost" onClick={loadModels} disabled={loading || (!p.local && !hasKey(value, info, p.id)) || (p.local && !baseFor(value, p.id))}>
                  {loading ? "Loading…" : "Load models"}
                </button>
              </span>
            </label>
            {models[p.id] && <p className="muted tiny">{models[p.id]!.length} models found. Click the model box to pick one.</p>}
          </div>

          <div className="test-row">
            <button className="btn" onClick={runTest} disabled={test === "running" || !hasKey(value, info, p.id)}>{test === "running" ? "Testing…" : "Test it"}</button>
            {p.id === "ollama" && (
              <button className="btn ghost" onClick={download} disabled={pull !== null}>
                {pull !== null ? `Downloading… ${pull}%` : `Download ${modelFor(value, info, "ollama") || "gemma3:4b"}`}
              </button>
            )}
            {test && test !== "running" && <p className={`test ${test.ok ? "ok" : "fail"}`} role="status">{test.message}</p>}
          </div>

          {p.local && (
            <p className="muted tiny">
              {p.id === "ollama" && <>Install <a href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a> and that&apos;s it: Inkling starts it when needed and picks a model that can see images. Type a model name and press Download to get another one. </>}
              Your page goes straight from this browser to that server; nothing passes through Inkling&apos;s server.
              If Inkling is running on a website instead of your own computer, allow it on the model server first
              (Ollama: set <code>OLLAMA_ORIGINS</code> to this site&apos;s address and restart it).
            </p>
          )}
          {!p.local && <p className="muted tiny">Keys stay on this device and only go to this app&apos;s own server, which passes them to {p.name}. Free tiers have small daily limits, and background listening uses one request per sentence it hears.</p>}
        </section>

        <section>
          <h3>Voice</h3>
          <div className="rows">
            <label className="row">
              <span><strong>Turning speech into words</strong><small>Right now: {sttLabel[mode]}.</small></span>
              <select aria-label="Speech to text" value={value.stt} onChange={(e) => set("stt", e.target.value as SttChoice)}>
                {STT.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            {value.stt === "local" && (
              <div className="row">
                <span><strong>Whisper server</strong><small>Any OpenAI-compatible /audio/transcriptions server (speaches, LocalAI…).</small></span>
                <span className="inline col">
                  <input value={value.sttBase} onChange={(e) => set("sttBase", e.target.value.trim())} placeholder="http://localhost:8000/v1" aria-label="Whisper server address" />
                  <input value={value.sttModel} onChange={(e) => set("sttModel", e.target.value.trim())} placeholder="whisper-1" aria-label="Whisper model" />
                </span>
              </div>
            )}
            <label className="row">
              <span><strong>Read replies out loud</strong><small>Uses your device&apos;s built-in voice.</small></span>
              <input type="checkbox" className="switch" aria-label="Read replies out loud" checked={value.speak} onChange={(e) => set("speak", e.target.checked)} />
            </label>
            {value.speak && voices.length > 0 && (
              <div className="row">
                <span><strong>Voice</strong></span>
                <span className="inline">
                  <select value={value.voice} onChange={(e) => set("voice", e.target.value)} aria-label="Voice">
                    <option value="">Pick the best one for me</option>
                    {voices.map((v) => <option key={v.name + v.lang} value={v.name}>{v.name} ({v.lang})</option>)}
                  </select>
                  <button className="btn ghost" onClick={preview}>Try it</button>
                </span>
              </div>
            )}
            <label className="row">
              <span><strong>Mic sensitivity</strong><small>Turn it down in a noisy room, up if it misses you.</small></span>
              <input type="range" aria-label="Mic sensitivity" min={0} max={1} step={0.05} value={value.sensitivity} onChange={(e) => set("sensitivity", +e.target.value)} />
            </label>
          </div>
        </section>

        <section>
          <h3>How much help</h3>
          <div className="segmented" role="radiogroup" aria-label="Help level">
            {LEVELS.map((l) => (
              <button key={l.id} role="radio" aria-checked={value.level === l.id} aria-label={`${l.name}: ${l.blurb}`} className={value.level === l.id ? "on" : ""} onClick={() => set("level", l.id)}>
                <strong>{l.name}</strong><span>{l.blurb}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="rows">
          <label className="row">
            <span><strong>Roast me</strong><small>Your tutor gets sarcastic. Still helps, just with commentary.</small></span>
            <input type="checkbox" className="switch" aria-label="Roast me" checked={value.roast} onChange={(e) => set("roast", e.target.checked)} />
          </label>
          <label className="row">
            <span><strong>Watch while I write</strong><small>When you pause, it glances at your work and only speaks up if something&apos;s actually wrong.</small></span>
            <input type="checkbox" className="switch" aria-label="Watch while I write" checked={value.watch} onChange={(e) => set("watch", e.target.checked)} />
          </label>
          <label className="row">
            <span><strong>Paper</strong></span>
            <select value={value.page} onChange={(e) => set("page", e.target.value as PageStyle)} aria-label="Paper style">
              {PAGES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="row">
            <span><strong>Drawing with your finger</strong><small>On &quot;Auto&quot;, once you use a stylus your fingers only scroll and zoom, so your palm won&apos;t leave marks.</small></span>
            <select aria-label="Drawing with your finger" value={value.finger} onChange={(e) => set("finger", e.target.value as Settings["finger"])}>
              <option value="auto">Auto</option>
              <option value="always">Finger draws</option>
              <option value="never">Finger scrolls</option>
            </select>
          </label>
        </section>

        <section>
          <h3>Shortcuts</h3>
          <ul className="keys">
            <li><kbd>P</kbd> pen</li><li><kbd>H</kbd> highlighter</li><li><kbd>E</kbd> eraser</li><li><kbd>L</kbd> lasso</li>
            <li><kbd>Space</kbd> hold to pan</li><li><kbd>M</kbd> mic on/off</li><li><kbd>/</kbd> type a question</li><li><kbd>Del</kbd> delete selection</li>
            <li><kbd>Ctrl/⌘ Z</kbd> undo</li><li><kbd>Ctrl/⌘ ⇧ Z</kbd> redo</li>
          </ul>
        </section>
      </div>
    </dialog>
  );
}
