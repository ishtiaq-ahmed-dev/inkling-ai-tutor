import { createVad, downsample, encodeWav } from "./core";

export function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const wav16k = (samples: Float32Array, rate: number) => toBase64(encodeWav(downsample(samples, rate, 16000), 16000));

export type Listener = {
  stop(): void;
  /** Ignore the mic (while our own voice is talking, so we don't hear ourselves). */
  mute(on: boolean): void;
  /** Push-to-talk: record everything between hold(true) and hold(false), skipping the VAD. */
  hold(on: boolean): void;
  setSensitivity(s: number): void;
};

export async function startListening(o: {
  sensitivity: number;
  background: boolean;
  onUtterance: (wavB64: string, direct: boolean) => void;
  onLevel: (level: number, speaking: boolean) => void;
}): Promise<Listener> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  });
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  // ponytail: ScriptProcessorNode is deprecated but still the one audio tap that works in every browser
  // without serving a separate worklet file. Upgrade path: an AudioWorklet that posts the same Float32 frames.
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  const silent = ctx.createGain();
  silent.gain.value = 0;
  src.connect(proc); proc.connect(silent); silent.connect(ctx.destination);

  let muted = false, held: Float32Array[] | null = null, sens = o.sensitivity;
  const makeVad = () => createVad({ rate: ctx.sampleRate, sensitivity: sens, onUtterance: (s) => o.onUtterance(wav16k(s, ctx.sampleRate), false), onLevel: o.onLevel });
  let vad = makeVad();

  proc.onaudioprocess = (e) => {
    const frame = new Float32Array(e.inputBuffer.getChannelData(0));
    if (held) { held.push(frame); o.onLevel(Math.sqrt(frame.reduce((a, v) => a + v * v, 0) / frame.length), true); return; }
    if (muted || !o.background) return;
    vad.push(frame);
  };

  return {
    stop() {
      proc.onaudioprocess = null;
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    },
    mute(on) { muted = on; if (on) vad.reset(); },
    hold(on) {
      if (on) { vad.reset(); held = []; return; }
      const chunks = held; held = null;
      if (!chunks || !chunks.length) return;
      const out = new Float32Array(chunks.reduce((n, f) => n + f.length, 0));
      let off = 0;
      for (const f of chunks) { out.set(f, off); off += f.length; }
      if (out.length / ctx.sampleRate >= 0.3) o.onUtterance(wav16k(out, ctx.sampleRate), true);
    },
    setSensitivity(s) { sens = s; vad = makeVad(); },
  };
}

// ---------- the browser's own speech recognition (free; Chrome, Edge, Safari) ----------

type Rec = {
  continuous: boolean; interimResults: boolean; lang: string;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
};
type RecCtor = new () => Rec;

const recCtor = (): RecCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const browserSpeechAvailable = () => recCtor() !== null;

/**
 * Same shape as startListening, but the browser does the speech-to-text and we get words, not audio.
 * Used when the chosen AI can't hear and no transcription key is set up.
 */
export function startBrowserSpeech(o: {
  background: boolean;
  onText: (text: string, direct: boolean) => void;
  onLevel: (level: number, speaking: boolean) => void;
  onError: (message: string) => void;
}): Listener {
  const Ctor = recCtor();
  if (!Ctor) throw new Error("This browser has no built-in speech recognition.");
  let muted = false, stopped = false, bg: Rec | null = null, held: Rec | null = null, heldText = "";
  const lang = navigator.language || "en-US";

  const startBg = () => {
    if (!o.background || stopped || held) return;
    const r = new Ctor();
    r.continuous = true; r.interimResults = true; r.lang = lang;
    r.onspeechstart = () => o.onLevel(0.3, true);
    r.onspeechend = () => o.onLevel(0, false);
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal && !muted) { const t = res[0].transcript.trim(); if (t) o.onText(t, false); }
      }
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        stopped = true;
        o.onError("Speech recognition is blocked. Allow the mic for this site, or pick another transcription option in Settings.");
      }
    };
    // Chrome ends continuous recognition every so often; quietly start again while we're on.
    r.onend = () => { if (bg === r) { bg = null; setTimeout(startBg, 250); } };
    bg = r;
    try { r.start(); } catch { /* already started */ }
  };
  startBg();

  return {
    stop() { stopped = true; const r = bg; bg = null; r?.abort(); held?.abort(); },
    mute(on) { muted = on; },
    hold(on) {
      if (on) {
        const b = bg; bg = null; b?.abort();
        heldText = "";
        const r = new Ctor();
        r.continuous = true; r.interimResults = false; r.lang = lang;
        r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) heldText += " " + e.results[i][0].transcript; };
        r.onend = () => { held = null; const t = heldText.trim(); if (t) o.onText(t, true); setTimeout(startBg, 250); };
        r.onerror = () => {};
        held = r;
        o.onLevel(0.3, true);
        try { r.start(); } catch { /* ignore */ }
      } else {
        o.onLevel(0, false);
        held?.stop(); // final results arrive, then onend hands them over
      }
    },
    setSensitivity() { /* the browser handles this itself */ },
  };
}
