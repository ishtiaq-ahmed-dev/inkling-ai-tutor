"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { boxToWorld, bounds, clearSpot, hits, lassoPick, placeRect, recordTopic, selectionPolygon, shift, snapToInk, knownTopics, uid, type Action, type Item, type Rect, type Stroke, type Study, type Turn } from "@/lib/core";
import { drawGrid, drawWorld, exportPng, onAssetLoaded, snapshot, type Cam } from "@/lib/board";
import { startBrowserSpeech, startListening, type Listener } from "@/lib/listen";
import { providerById } from "@/lib/providers";
import { askTutor, hasKey as hasKeyFor, modelFor, ollamaVisionModels, sttMode, transcribeClip, wakeOllama, warmOllama, type ServerInfo } from "@/lib/tutorClient";
import { importFiles } from "@/lib/importers";
import * as store from "@/lib/store";
import { Icon } from "./Icon";
import { DEFAULTS, SettingsDialog, loadSettings, saveSettings, type Settings } from "./Settings";
import { StudyHome } from "./Study";

type Tool = "pen" | "highlighter" | "eraser" | "lasso" | "hand";
type Trigger = "voice" | "ask" | "typed" | "check" | "watch";
type Req = { trigger: Trigger; audio?: string; text?: string; transcript?: string; /** what the history shows instead of text */ label?: string };
type Selection = { ids: string[]; rect: Rect };
type Meta = { id: string; name: string; updated: number };
type Saved = { items: Item[]; turns: Turn[]; cam?: Cam };

const INKS = ["#1c1c1e", "#2456d6", "#d93a3a", "#14915f"];
const MARKERS = ["#ffd43b", "#8ce99a", "#ffa8d2", "#74c0fc"];
const SIZES = [2, 3.5, 6];
const PAPER = "#fbfbf9";
const ZMIN = 0.15, ZMAX = 6;

const pickVoice = (voices: SpeechSynthesisVoice[], wanted: string) => {
  if (wanted) { const v = voices.find((x) => x.name === wanted); if (v) return v; }
  const lang = (navigator.language || "en").slice(0, 2);
  const mine = voices.filter((v) => v.lang.toLowerCase().startsWith(lang));
  const pool = mine.length ? mine : voices;
  return pool.find((v) => /natural|neural|premium|enhanced|siri/i.test(v.name)) ?? pool.find((v) => /google|samantha|daniel|aria|jenny/i.test(v.name)) ?? pool.find((v) => v.default) ?? pool[0];
};

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export default function Notebook() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const meterRef = useRef<HTMLSpanElement>(null);
  const askRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // ---- document state ----
  const [notebooks, setNotebooks] = useState<Meta[]>([]);
  const [nbId, setNbId] = useState("");
  const [items, setItemsState] = useState<Item[]>([]);
  const [turns, setTurnsState] = useState<Turn[]>([]);
  const itemsRef = useRef<Item[]>([]);
  const turnsRef = useRef<Turn[]>([]);
  const undoStack = useRef<Item[][]>([]);
  const redoStack = useRef<Item[][]>([]);
  const cam = useRef<Cam>({ x: -60, y: -60, z: 1 });
  const [zoom, setZoom] = useState(1);
  const [ready, setReady] = useState(false);

  // ---- tools & settings ----
  const [tool, setTool] = useState<Tool>("pen");
  const [ink, setInk] = useState(INKS[0]);
  const [marker, setMarker] = useState(MARKERS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [settings, setSettingsState] = useState<Settings>(DEFAULTS);
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [sel, setSelState] = useState<Selection | null>(null);
  const [focus, setFocusState] = useState<Rect | null>(null);
  const [, setCamTick] = useState(0); // re-renders the selection menu when the camera moves

  // ---- tutor state ----
  const [listening, setListening] = useState(false);
  const [hearing, setHearing] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [holding, setHolding] = useState(false);
  const [heard, setHeard] = useState<{ text: string; forMe: boolean } | null>(null);
  const [reply, setReply] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [question, setQuestion] = useState("");

  // ---- chrome ----
  const [sidebar, setSidebar] = useState(false);
  const [home, setHome] = useState(false);
  const [study, setStudyState] = useState<Study>({ subjects: [], log: [] });
  const studyRef = useRef(study);
  const setStudy = (s: Study) => { studyRef.current = s; setStudyState(s); store.set("study", s).catch(() => {}); };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [clearMenu, setClearMenu] = useState(false);
  const [toast, setToast] = useState("");
  const [dragging, setDragging] = useState(false);
  const [renaming, setRenaming] = useState("");
  const [mini, setMini] = useState(false);

  // Event handlers live outside React's render cycle, so they read the latest values from here.
  const S = useRef({ tool, ink, marker, size, settings, nbId });
  S.current = { tool, ink, marker, size, settings, nbId };

  const hasKey = hasKeyFor(settings, info, settings.provider);
  const infoRef = useRef<ServerInfo | null>(null);
  infoRef.current = info;
  const selRef = useRef<Selection | null>(null);
  const focusRef = useRef<Rect | null>(null);
  const setSel = (v: Selection | null) => { selRef.current = v; setSelState(v); };
  const setFocus = (v: Rect | null) => { focusRef.current = v; setFocusState(v); };

  // ======================= rendering =======================
  const fontRef = useRef("cursive");
  const live = useRef<{
    stroke: Stroke | null; pid: number; erased: Set<string> | null; eraser: { x: number; y: number } | null;
    lasso: [number, number][] | null; move: { x: number; y: number; base: Item[]; ids: Set<string>; rect: Rect } | null;
  }>({ stroke: null, pid: -1, erased: null, eraser: null, lasso: null, move: null });
  const raf = useRef(0);

  const view = useCallback(() => {
    const c = canvasRef.current!, { x, y, z } = cam.current;
    return { x, y, w: c.clientWidth / z, h: c.clientHeight / z };
  }, []);

  const draw = useCallback(() => {
    raf.current = 0;
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!, dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, w, h);
    drawGrid(ctx, cam.current, w, h, S.current.settings.page);
    const { x, y, z } = cam.current;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -x * z * dpr, -y * z * dpr);
    const L = live.current;
    const list = L.erased?.size ? itemsRef.current.filter((i) => !L.erased!.has(i.id)) : itemsRef.current;
    const er = L.eraser && S.current.tool === "eraser" ? { ...L.eraser, r: 12 / z, lw: 1 / z } : null;
    const animating = drawWorld(ctx, list, view(), {
      font: fontRef.current, now: Date.now(), live: L.stroke, eraser: er,
      lasso: L.lasso, selection: selRef.current?.rect, focus: focusRef.current, lw: 1 / z,
    });
    if (animating) raf.current = requestAnimationFrame(draw);
  }, [view]);

  const requestDraw = useCallback(() => { if (!raf.current) raf.current = requestAnimationFrame(draw); }, [draw]);

  useEffect(() => {
    onAssetLoaded(requestDraw);
    const c = canvasRef.current!;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(c.clientWidth * dpr); c.height = Math.round(c.clientHeight * dpr);
      requestDraw();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    fit();
    // canvas text needs the handwriting font actually loaded, not just declared
    const f = getComputedStyle(document.documentElement).getPropertyValue("--font-hand").trim();
    if (f) {
      fontRef.current = `${f}, "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive`;
      document.fonts.load(`700 24px ${f}`).finally(requestDraw);
    }
    return () => ro.disconnect();
  }, [requestDraw]);

  // ======================= persistence =======================
  const saveT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushSave = useCallback(() => {
    clearTimeout(saveT.current);
    const id = S.current.nbId;
    if (!id) return;
    store.set(`doc:${id}`, { items: itemsRef.current, turns: turnsRef.current, cam: cam.current } satisfies Saved).catch(() => setToast("Couldn't save. Your device storage might be full."));
    setNotebooks((list) => {
      const next = list.map((n) => (n.id === id ? { ...n, updated: Date.now() } : n));
      store.set("notebooks", next).catch(() => {});
      return next;
    });
  }, []);
  const scheduleSave = useCallback(() => { clearTimeout(saveT.current); saveT.current = setTimeout(flushSave, 300); }, [flushSave]);

  const setItems = useCallback((next: Item[], record = true) => {
    if (record) {
      undoStack.current.push(itemsRef.current);
      if (undoStack.current.length > 150) undoStack.current.shift();
      redoStack.current = [];
    }
    itemsRef.current = next;
    setItemsState(next);
    requestDraw();
    scheduleSave();
  }, [requestDraw, scheduleSave]);

  const setTurns = useCallback((next: Turn[]) => { turnsRef.current = next; setTurnsState(next); scheduleSave(); }, [scheduleSave]);

  const openNotebook = useCallback(async (id: string) => {
    const d = (await store.get<Saved>(`doc:${id}`)) ?? { items: [], turns: [] };
    itemsRef.current = d.items; turnsRef.current = d.turns;
    setItemsState(d.items); setTurnsState(d.turns);
    cam.current = d.cam ?? { x: -60, y: -60, z: 1 };
    setZoom(cam.current.z);
    undoStack.current = []; redoStack.current = [];
    setHeard(null); setReply(d.turns.filter((t) => t.who === "tutor").at(-1)?.text ?? "");
    selRef.current = null; setSelState(null); focusRef.current = null; setFocusState(null);
    setNbId(id);
    try { localStorage.setItem("margin.current", id); } catch {}
    requestDraw();
  }, [requestDraw]);

  useEffect(() => {
    setSettingsState(loadSettings());
    fetch("/api/tutor").then((r) => r.json()).then((d: ServerInfo) => setInfo(d)).catch(() => setInfo({ serverKeys: {}, defaults: {} }));
    (async () => {
      try {
        let list = (await store.get<Meta[]>("notebooks")) ?? [];
        if (!list.length) {
          list = [{ id: uid(), name: "My notebook", updated: Date.now() }];
          await store.set("notebooks", list);
        }
        setNotebooks(list);
        let cur = "";
        try { cur = localStorage.getItem("margin.current") || ""; } catch {}
        await openNotebook(list.some((n) => n.id === cur) ? cur : list[0].id);
        const saved = await store.get<Study>("study");
        if (saved) { studyRef.current = saved; setStudyState(saved); }
      } catch {
        setToast("This browser is blocking storage (private mode?). Your work won't be saved.");
        setNotebooks([{ id: "temp", name: "Scratch", updated: Date.now() }]);
        setNbId("temp");
      }
      setReady(true);
    })();
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {});
      // dev chunks aren't content-hashed, so a leftover offline cache would serve stale code
      else navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
    }
    const bye = () => flushSave();
    window.addEventListener("pagehide", bye);
    document.addEventListener("visibilitychange", bye);
    return () => { window.removeEventListener("pagehide", bye); document.removeEventListener("visibilitychange", bye); };
  }, [openNotebook, flushSave]);

  const updateSettings = (s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
    S.current.settings = s;
    requestDraw();
    if (s.sensitivity !== settings.sensitivity) listener.current?.setSensitivity(s.sensitivity);
  };

  /** No key for the chosen AI: fall back to Ollama on this computer if it's installed (starting it if it's off). */
  const switchToLocal = async (s: Settings): Promise<Settings | null> => {
    // Only when Inkling itself runs on this computer. A hosted copy can't reach the visitor's localhost (the browser
    // blocks it), and quietly probing it would just leave an error in the console.
    if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return null;
    const state = await wakeOllama(s);
    if (state !== "running" && state !== "started") return null;
    const seen = await ollamaVisionModels(s);
    if (!seen.length) { setToast("Ollama is running, but none of its models can see images. Settings → Ollama can download one."); return null; }
    const model = seen.includes(s.models.ollama ?? "") ? s.models.ollama! : seen[0];
    const next: Settings = { ...s, provider: "ollama", models: { ...s.models, ollama: model } };
    updateSettings(next);
    warmOllama(next, model);
    setToast(`No API key yet, so I'm using ${model} on your computer through Ollama.`);
    return next;
  };

  // Once we know which keys the server has: wake and preload Ollama if it's the chosen AI, or fall back to it if nothing else is set up.
  const autoLocal = useRef(false);
  useEffect(() => {
    if (!info || autoLocal.current) return;
    autoLocal.current = true;
    const s = S.current.settings;
    if (s.provider === "ollama") {
      void wakeOllama(s).then((st) => { const m = modelFor(s, info, "ollama"); if ((st === "running" || st === "started") && m) warmOllama(s, m); });
    } else if (!hasKeyFor(s, info, s.provider)) void switchToLocal(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 5000); return () => clearTimeout(t); }, [toast]);

  // ======================= undo / camera =======================
  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(itemsRef.current);
    setItems(prev, false);
  }, [setItems]);
  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(itemsRef.current);
    setItems(next, false);
  }, [setItems]);

  const zoomAt = useCallback((factor: number, sx?: number, sy?: number) => {
    const c = canvasRef.current!, c0 = cam.current;
    const px = sx ?? c.clientWidth / 2, py = sy ?? c.clientHeight / 2;
    const z = Math.min(ZMAX, Math.max(ZMIN, c0.z * factor));
    const wx = px / c0.z + c0.x, wy = py / c0.z + c0.y;
    cam.current = { x: wx - px / z, y: wy - py / z, z };
    setZoom(z); requestDraw(); scheduleSave();
    if (selRef.current) setCamTick((t) => t + 1);
  }, [requestDraw, scheduleSave]);

  const fitAll = () => {
    const c = canvasRef.current!, b = bounds(itemsRef.current);
    if (!b) { cam.current = { x: -60, y: -60, z: 1 }; setZoom(1); requestDraw(); return; }
    const z = Math.min(ZMAX, Math.max(ZMIN, Math.min(c.clientWidth / (b.w + 160), c.clientHeight / (b.h + 160))));
    cam.current = { x: b.x + b.w / 2 - c.clientWidth / 2 / z, y: b.y + b.h / 2 - c.clientHeight / 2 / z, z };
    setZoom(z); requestDraw(); scheduleSave();
  };

  // ======================= pointer input =======================
  const pointers = useRef(new Map<number, { x: number; y: number; type: string }>());
  const gesture = useRef<null | { kind: "pan"; x: number; y: number } | { kind: "pinch"; cx: number; cy: number; d: number }>(null);
  const penSeen = useRef(false);
  const spaceDown = useRef(false);
  const watchT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastWatch = useRef(0);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const toWorld = (e: { clientX: number; clientY: number }) => {
    const [sx, sy] = local(e), { x, y, z } = cam.current;
    return [sx / z + x, sy / z + y] as const;
  };
  const pinchInfo = () => {
    const t = [...pointers.current.values()].filter((p) => p.type === "touch").slice(0, 2);
    const r = canvasRef.current!.getBoundingClientRect();
    return { cx: (t[0].x + t[1].x) / 2 - r.left, cy: (t[0].y + t[1].y) / 2 - r.top, d: Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y) || 1 };
  };

  const eraseAt = (wx: number, wy: number) => {
    const L = live.current, r = 12 / cam.current.z;
    L.eraser = { x: wx, y: wy };
    if (L.erased) for (const it of itemsRef.current) if (!L.erased.has(it.id) && hits(it, wx, wy, r)) L.erased.add(it.id);
    requestDraw();
  };

  const cancelLive = () => { live.current.stroke = null; live.current.pid = -1; requestDraw(); };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    clearTimeout(watchT.current);
    setClearMenu(false);
    if (e.pointerType === "pen") penSeen.current = true;
    const L = live.current;
    // palm rejection: while the pencil is down, ignore every finger
    if (e.pointerType === "touch" && L.stroke?.pen) return;
    c.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    const s = S.current;
    const touches = [...pointers.current.values()].filter((p) => p.type === "touch").length;
    const fingerDraws = s.settings.finger === "always" || (s.settings.finger === "auto" && !penSeen.current);

    if (e.pointerType === "touch" && touches >= 2) {
      if (L.stroke && !L.stroke.pen) cancelLive();
      L.erased = null;
      gesture.current = { kind: "pinch", ...pinchInfo() };
      return;
    }
    if (e.button === 1 || s.tool === "hand" || spaceDown.current || (e.pointerType === "touch" && !fingerDraws)) {
      gesture.current = { kind: "pan", x: e.clientX, y: e.clientY };
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const [wx, wy] = toWorld(e);
    if (s.tool === "lasso") {
      L.pid = e.pointerId;
      const cur = selRef.current;
      if (cur && cur.ids.length && wx >= cur.rect.x && wx <= cur.rect.x + cur.rect.w && wy >= cur.rect.y && wy <= cur.rect.y + cur.rect.h) {
        L.move = { x: wx, y: wy, base: itemsRef.current, ids: new Set(cur.ids), rect: cur.rect };
      } else {
        setSel(null);
        L.lasso = [[wx, wy]];
      }
      requestDraw();
      return;
    }
    if (s.tool === "eraser" || (e.buttons & 32) !== 0) {
      L.erased = new Set(); L.pid = e.pointerId;
      eraseAt(wx, wy);
      return;
    }
    const hl = s.tool === "highlighter";
    L.pid = e.pointerId;
    L.stroke = {
      id: uid(), kind: hl ? "highlighter" : "pen", color: hl ? s.marker : s.ink,
      size: (hl ? s.size * 5 : s.size) * (e.pointerType === "pen" ? 1.15 : 1),
      pts: [[wx, wy, e.pointerType === "pen" ? e.pressure || 0.5 : 0.5]], pen: e.pointerType === "pen",
    };
    requestDraw();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const L = live.current;
    if (!pointers.current.has(e.pointerId)) {
      if (e.pointerType === "mouse" && S.current.tool === "eraser") { const [wx, wy] = toWorld(e); L.eraser = { x: wx, y: wy }; requestDraw(); }
      return;
    }
    const prev = pointers.current.get(e.pointerId)!;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    const g = gesture.current;
    if (g?.kind === "pinch" && e.pointerType === "touch") {
      if ([...pointers.current.values()].filter((p) => p.type === "touch").length < 2) return;
      const n = pinchInfo(), c0 = cam.current;
      const z = Math.min(ZMAX, Math.max(ZMIN, c0.z * (n.d / g.d)));
      const wx = g.cx / c0.z + c0.x, wy = g.cy / c0.z + c0.y;
      cam.current = { x: wx - n.cx / z, y: wy - n.cy / z, z };
      gesture.current = { kind: "pinch", ...n };
      setZoom(z); requestDraw();
      return;
    }
    if (g?.kind === "pan") {
      const z = cam.current.z;
      cam.current = { ...cam.current, x: cam.current.x - (e.clientX - prev.x) / z, y: cam.current.y - (e.clientY - prev.y) / z };
      requestDraw();
      if (selRef.current) setCamTick((t) => t + 1);
      return;
    }
    if (e.pointerId !== L.pid) return;
    const evs = typeof e.nativeEvent.getCoalescedEvents === "function" ? e.nativeEvent.getCoalescedEvents() : [];
    const list = evs.length ? evs : [e.nativeEvent];
    if (L.erased) { for (const ev of list) { const [wx, wy] = toWorld(ev); eraseAt(wx, wy); } return; }
    if (L.lasso) { for (const ev of list) L.lasso.push([...toWorld(ev)] as [number, number]); requestDraw(); return; }
    if (L.move) {
      const [wx, wy] = toWorld(e), m = L.move, dx = wx - m.x, dy = wy - m.y;
      itemsRef.current = shift(m.base, m.ids, dx, dy);
      selRef.current = { ids: [...m.ids], rect: { ...m.rect, x: m.rect.x + dx, y: m.rect.y + dy } };
      requestDraw();
      return;
    }
    if (L.stroke) {
      for (const ev of list) {
        const [wx, wy] = toWorld(ev);
        L.stroke.pts.push([wx, wy, L.stroke.pen ? ev.pressure || 0.5 : 0.5]);
      }
      requestDraw();
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    const L = live.current, g = gesture.current;
    if (g) {
      const touches = [...pointers.current.values()].filter((p) => p.type === "touch").length;
      if (g.kind === "pinch" && touches < 2) gesture.current = null;
      if (g.kind === "pan" && !pointers.current.size) { gesture.current = null; scheduleSave(); }
      if (!gesture.current) scheduleSave();
      return;
    }
    if (e.pointerId !== L.pid) return;
    L.pid = -1;
    if (L.lasso) {
      const poly = selectionPolygon(L.lasso);
      L.lasso = null;
      const ids = lassoPick(itemsRef.current, poly);
      const picked = itemsRef.current.filter((i) => ids.includes(i.id));
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      const loop = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      const tight = ids.length ? bounds(picked)! : loop;
      const pad = 8 / cam.current.z;
      // a scribble with no area isn't a selection
      if (loop.w * cam.current.z > 12 && loop.h * cam.current.z > 12) setSel({ ids, rect: { x: tight.x - pad, y: tight.y - pad, w: tight.w + pad * 2, h: tight.h + pad * 2 } });
      requestDraw();
      return;
    }
    if (L.move) {
      const m = L.move;
      L.move = null;
      if (itemsRef.current !== m.base) {
        const moved = itemsRef.current;
        itemsRef.current = m.base;
        setItems(moved); // records one undo step for the whole drag
        setSel(selRef.current);
      }
      return;
    }
    if (L.erased) {
      const gone = L.erased;
      L.erased = null;
      if (gone.size) setItems(itemsRef.current.filter((i) => !gone.has(i.id)));
      requestDraw();
      return;
    }
    const s = L.stroke;
    L.stroke = null;
    if (s && e.type !== "pointercancel") {
      setItems([...itemsRef.current, s]);
      if (S.current.settings.watch) {
        watchT.current = setTimeout(() => {
          if (Date.now() - lastWatch.current < 15000) return;
          lastWatch.current = Date.now();
          ask({ trigger: "watch" });
        }, 4000);
      }
    } else requestDraw();
  };

  // wheel / trackpad: scroll pans, pinch (ctrl+wheel) zooms
  useEffect(() => {
    const c = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const [sx, sy] = local(e);
        zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.01)), sx, sy);
      } else {
        const k = e.deltaMode ? 16 : 1, z = cam.current.z;
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        cam.current = { ...cam.current, x: cam.current.x + (dx * k) / z, y: cam.current.y + (dy * k) / z };
        requestDraw(); scheduleSave();
        if (selRef.current) setCamTick((t) => t + 1);
      }
    };
    // Safari trackpad pinch
    const stop = (e: Event) => e.preventDefault();
    c.addEventListener("wheel", onWheel, { passive: false });
    c.addEventListener("gesturestart", stop);
    return () => { c.removeEventListener("wheel", onWheel); c.removeEventListener("gesturestart", stop); };
  }, [zoomAt, requestDraw, scheduleSave]);

  // ======================= the tutor =======================
  const listener = useRef<Listener | null>(null);
  const pttOnly = useRef<Listener | null>(null);
  const holdingRef = useRef(false);
  const inflight = useRef(false);
  const pending = useRef<Req | null>(null);

  const speak = useCallback((text: string) => {
    if (!S.current.settings.speak || !("speechSynthesis" in window) || !text) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(synth.getVoices(), S.current.settings.voice);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 1.04;
    let done = false;
    // iOS sometimes never fires onend, so there's a backstop
    const backstop = setTimeout(() => end(), 5000 + text.length * 90);
    function end() {
      if (done) return;
      done = true; clearTimeout(backstop);
      setSpeaking(false);
      setTimeout(() => listener.current?.mute(false), 450);
    }
    lastSpoken.current = text;
    u.onstart = () => setSpeaking(true);
    u.onend = end; u.onerror = end;
    listener.current?.mute(true);
    synth.speak(u);
  }, []);

  const lastSpoken = useRef("");
  const stopSpeaking = () => { window.speechSynthesis?.cancel(); setSpeaking(false); listener.current?.mute(false); };

  const toItem = (a: Action, v: ReturnType<typeof view>, i: number): Item => {
    const anchor = snapToInk(boxToWorld(a.box, v), itemsRef.current);
    // a sloppy box from a weak model shouldn't produce poster-sized handwriting
    const maxLine = Math.min(v.h * 0.1, 90);
    if (a.kind === "write" && anchor.h > maxLine) { anchor.y += (anchor.h - maxLine) / 2; anchor.h = maxLine; }
    const r = placeRect(anchor, a.place, a.kind, a.text), born = Date.now() + i * 450, id = uid();
    if (a.kind === "write") return { id, kind: "write", ...r, text: a.text, color: S.current.ink, born };
    if (a.kind === "flag") return { id, kind: "flag", ...r, text: a.text, born };
    const z = cam.current.z, w = Math.max(r.w, 320 / z), h = Math.max(r.h, w * 0.72);
    const spot = clearSpot({ x: r.x, y: r.y, w, h }, itemsRef.current, v);
    return { id, kind: "graph", x: spot.x, y: spot.y, w, h, exprs: a.exprs, xMin: a.xMin, xMax: a.xMax, title: "", born };
  };

  /** The tutor saw what this page is about: log it, and give an unnamed notebook a real name. */
  const noteTopic = (subject: string, topic: string) => {
    const nb = S.current.nbId;
    setStudy(recordTopic(studyRef.current, subject, topic, nb, Date.now()));
    setNotebooks((list) => {
      if (!list.some((n) => n.id === nb && /^(Notebook \d+|My notebook)$/.test(n.name))) return list;
      const next = list.map((n) => (n.id === nb ? { ...n, name: topic } : n));
      store.set("notebooks", next).catch(() => {});
      return next;
    });
  };

  const ask = useCallback(async function ask(req: Req) {
    let s = S.current.settings;
    if (!hasKeyFor(s, infoRef.current, s.provider)) {
      if (req.trigger === "watch" || req.trigger === "voice") return;
      const local = await switchToLocal(s);
      if (!local) { setToast(`I need a ${providerById(s.provider).name} API key first. Add it in Settings.`); setSettingsOpen(true); return; }
      s = local;
    }
    const prov = providerById(s.provider);
    if (inflight.current) { if (req.trigger !== "watch") pending.current = req; return; }
    inflight.current = true;
    // a lassoed region gets the tutor's full attention (and a sharper, cheaper image)
    const v = focusRef.current ?? view();
    const quiet = req.trigger === "watch" || req.trigger === "voice";
    if (!quiet) setThinking(true);
    try {
      const r = await askTutor(s, infoRef.current, {
        trigger: req.trigger, audio: req.audio, text: req.text, transcript: req.transcript, level: s.level, roast: s.roast,
        turns: turnsRef.current.slice(-8), focused: Boolean(focusRef.current), topics: knownTopics(studyRef.current),
        image: snapshot(itemsRef.current, v, fontRef.current, { ticks: prov.protocol !== "gemini", maxSide: prov.local ? 1024 : 1280 }),
      });
      const spoken = req.trigger === "voice" || req.trigger === "ask";
      const said = req.label || req.text || (spoken ? r.heard || req.transcript || "" : "");
      if (!r.respond) {
        if (req.trigger === "voice" && r.heard) setHeard({ text: r.heard, forMe: false });
        return;
      }
      setHeard(said ? { text: said, forMe: true } : null);
      setReply(r.say);
      if (r.topic) noteTopic(r.subject, r.topic);
      const add: Turn[] = [];
      if (said) add.push({ who: "you", text: said });
      else if (req.trigger === "check") add.push({ who: "you", text: "Check my work" });
      if (r.say) add.push({ who: "tutor", text: r.say, model: r.model });
      setTurns([...turnsRef.current, ...add].slice(-60));
      if (r.actions.length) setItems([...itemsRef.current, ...r.actions.map((a, i) => toItem(a, v, i))]);
      speak(r.say);
    } catch (e) {
      if (!quiet || req.trigger === "voice") setToast(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      inflight.current = false;
      setThinking(false);
      const next = pending.current;
      pending.current = null;
      if (next) ask(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, setItems, setTurns, speak]);


  const unlockSpeech = () => {
    // iOS only lets a page talk after it has spoken once during a tap
    if ("speechSynthesis" in window && !speechSynthesis.speaking) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); }
  };

  const micError = (e: unknown) => {
    if (!window.isSecureContext) setToast("The mic only works over HTTPS (or on localhost). Open the app through https:// to talk to it.");
    else if (e instanceof DOMException && e.name === "NotAllowedError") setToast("Mic access is blocked. Allow it in your browser's site settings, then try again.");
    else if (e instanceof DOMException && e.name === "NotFoundError") setToast("I can't find a microphone on this device.");
    else setToast("Couldn't start the mic.");
  };

  const onLevel = (l: number, sp: boolean) => {
    if (meterRef.current) meterRef.current.style.transform = `scaleX(${Math.min(1, l * 12)})`;
    setHearing((h) => (h === sp ? h : sp));
  };

  /** A finished mic clip: send the audio itself if the AI can hear, otherwise turn it into words first. */
  const onClip = async (audio: string, direct: boolean) => {
    const s = S.current.settings, mode = sttMode(s, infoRef.current), trigger = direct ? "ask" : "voice";
    if (mode === "native") return ask({ trigger, audio });
    try {
      const transcript = await transcribeClip(s, mode, audio);
      if (transcript.trim()) ask({ trigger, transcript });
      else if (direct) setToast("I didn't catch that. Try again?");
    } catch (e) { setToast(e instanceof Error ? e.message : "Couldn't transcribe that."); }
  };

  /** Starts whichever kind of ear fits the settings: our own mic + VAD, or the browser's speech recognition. */
  const startEar = async (background: boolean): Promise<Listener | null> => {
    const s = S.current.settings, mode = sttMode(s, infoRef.current);
    if (mode === "none") {
      setToast(`${providerById(s.provider).name} can't hear audio, and there's no transcription set up. Pick one under Voice in Settings, or use Chrome/Edge/Safari.`);
      setSettingsOpen(true);
      return null;
    }
    if (mode === "browser") {
      return startBrowserSpeech({ background, onLevel, onError: setToast, onText: (t, direct) => ask({ trigger: direct ? "ask" : "voice", transcript: t }) });
    }
    return startListening({ sensitivity: s.sensitivity, background, onLevel, onUtterance: onClip });
  };

  const toggleMic = useCallback(async () => {
    if (listener.current) { listener.current.stop(); listener.current = null; setListening(false); setHearing(false); return; }
    unlockSpeech();
    try {
      const l = await startEar(true);
      if (!l) return;
      listener.current = l;
      setListening(true);
    } catch (e) { micError(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const holdStart = async (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    holdingRef.current = true; setHolding(true);
    stopSpeaking(); unlockSpeech();
    let l = listener.current;
    if (!l) {
      try { l = pttOnly.current = await startEar(false); } catch (err) { micError(err); }
      if (!l) { holdingRef.current = false; setHolding(false); return; }
    }
    if (holdingRef.current) l.hold(true); else holdEnd();
  };
  const holdEnd = () => {
    if (!holdingRef.current && !pttOnly.current) return;
    holdingRef.current = false; setHolding(false);
    (listener.current ?? pttOnly.current)?.hold(false);
    // give the browser's recogniser a moment to hand over its last words before the mic closes
    const once = pttOnly.current;
    pttOnly.current = null;
    if (once) setTimeout(() => once.stop(), 1500);
  };

  useEffect(() => () => { listener.current?.stop(); pttOnly.current?.stop(); }, []);

  const submitQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    setQuestion("");
    unlockSpeech();
    ask({ trigger: "typed", text: q });
  };

  // ======================= lasso selection =======================
  const askAboutSelection = (check: boolean) => {
    const cur = selRef.current;
    if (!cur) return;
    setFocus(cur.rect);
    setSel(null);
    setTool("pen");
    if (check) { unlockSpeech(); ask({ trigger: "check" }); } else askRef.current?.focus();
    requestDraw();
  };
  const deleteSelection = () => {
    const cur = selRef.current;
    if (!cur?.ids.length) return;
    const gone = new Set(cur.ids);
    setItems(itemsRef.current.filter((i) => !gone.has(i.id)));
    setSel(null);
  };

  // ======================= files =======================
  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    const v = view();
    setToast("Bringing your pages in…");
    try {
      // start just below the tutor card so the top of the sheet isn't hidden behind it
      const below = (document.querySelector(".tutor")?.getBoundingClientRect().bottom ?? 0) - (canvasRef.current?.getBoundingClientRect().top ?? 0) + 16;
      const added = await importFiles(files, v.x + 40 / cam.current.z, v.y + Math.max(90, below) / cam.current.z);
      if (!added.length) { setToast("I can open PDFs and images (PNG, JPG, HEIC on Apple devices)."); return; }
      setItems([...itemsRef.current, ...added]);
      // on small screens, zoom so the page fits the width instead of starting half off-screen
      const c = canvasRef.current!, first = added[0];
      if (first.w * cam.current.z > c.clientWidth - 24) {
        const z = Math.max(ZMIN, (c.clientWidth - 24) / first.w);
        cam.current = { x: first.x - 12 / z, y: first.y - (c.clientWidth < 600 ? 250 : 90) / z, z };
        setZoom(z); requestDraw();
      }
      setToast(added.length > 1 ? `Added ${added.length} pages.` : "Added.");
    } catch (err) {
      console.error(err);
      setToast("Couldn't open that file. Is it a normal PDF or image?");
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target)) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { e.preventDefault(); addFiles(files); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const download = async () => {
    const blob = await exportPng(itemsRef.current, fontRef.current);
    if (!blob) { setToast("Nothing to export yet."); return; }
    const name = (notebooks.find((n) => n.id === nbId)?.name || "notebook").replace(/[^\w\- ]+/g, "") + ".png";
    const file = new File([blob], name, { type: "image/png" });
    // On phones and tablets the share sheet is the natural "save"
    if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ files: [file] }); return; } catch { /* cancelled */ return; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // ======================= notebooks =======================
  const newNotebook = async () => {
    flushSave();
    const n: Meta = { id: uid(), name: `Notebook ${notebooks.length + 1}`, updated: Date.now() };
    const list = [n, ...notebooks];
    setNotebooks(list);
    await store.set("notebooks", list).catch(() => {});
    await openNotebook(n.id);
    setSidebar(false);
  };
  /** "Study" on a topic: a fresh page with the topic as its heading, and the tutor gets it started. */
  const studyTopic = async (subject: string, topic: string) => {
    flushSave();
    const n: Meta = { id: uid(), name: topic, updated: Date.now() };
    const list = [n, ...notebooks];
    setNotebooks(list);
    await store.set("notebooks", list).catch(() => {});
    await openNotebook(n.id);
    setHome(false); setSidebar(false);
    const v = view(), z = cam.current.z;
    const below = (document.querySelector(".tutor")?.getBoundingClientRect().bottom ?? 0) - (canvasRef.current?.getBoundingClientRect().top ?? 0) + 24;
    // the heading gives the tutor ink to anchor its first question to; low enough that the reply card won't cover it
    setItems([{ id: uid(), kind: "write", x: v.x + 48 / z, y: v.y + Math.max(270, below) / z, w: Math.min(620, v.w * z - 96) / z, h: 46 / z, text: topic, color: INKS[1], born: Date.now() }], false);
    setTimeout(() => ask({ trigger: "typed", text: `I want to study "${topic}" (${subject}). Explain the key idea in two or three sentences, then write one practice question below the heading for me to try. Don't solve it.`, label: `Teach me: ${topic}` }), 900);
  };
  const openFromHome = async (id: string) => { setHome(false); if (id !== nbId) { flushSave(); await openNotebook(id); } };
  const switchTo = async (id: string) => { if (id === nbId) return; flushSave(); await openNotebook(id); setSidebar(false); };
  const rename = (id: string, name: string) => {
    const list = notebooks.map((n) => (n.id === id ? { ...n, name: name.trim() || n.name } : n));
    setNotebooks(list); store.set("notebooks", list).catch(() => {}); setRenaming("");
  };
  const remove = async (id: string) => {
    const n = notebooks.find((x) => x.id === id);
    if (!n || !confirm(`Delete "${n.name}"? This can't be undone.`)) return;
    const list = notebooks.filter((x) => x.id !== id);
    await store.del(`doc:${id}`).catch(() => {});
    if (!list.length) list.push({ id: uid(), name: "My notebook", updated: Date.now() });
    setNotebooks(list);
    await store.set("notebooks", list).catch(() => {});
    if (id === nbId) { S.current.nbId = ""; await openNotebook(list[0].id); }
  };

  // ======================= keyboard =======================
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && k === "y") { e.preventDefault(); redo(); return; }
      if (mod && (k === "=" || k === "+")) { e.preventDefault(); zoomAt(1.2); return; }
      if (mod && k === "-") { e.preventDefault(); zoomAt(1 / 1.2); return; }
      if (mod || e.altKey) return;
      if (e.key === " ") { e.preventDefault(); spaceDown.current = true; return; }
      if (k === "p") setTool("pen");
      else if (k === "h") setTool("highlighter");
      else if (k === "e") setTool("eraser");
      else if (k === "l") setTool("lasso");
      else if ((e.key === "Delete" || e.key === "Backspace") && selRef.current) { e.preventDefault(); deleteSelection(); }
      else if (k === "m") toggleMic();
      else if (e.key === "/") { e.preventDefault(); askRef.current?.focus(); }
      else if (e.key === "Escape") { setClearMenu(false); setSidebar(false); setSel(null); requestDraw(); }
    };
    const up = (e: KeyboardEvent) => { if (e.key === " ") spaceDown.current = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo, redo, zoomAt, toggleMic]);

  useEffect(() => {
    live.current.eraser = null;
    if (tool !== "lasso") { selRef.current = null; setSelState(null); }
    requestDraw();
  }, [tool, requestDraw]);

  // ======================= view =======================
  const status = speaking ? "speaking" : thinking ? "thinking" : holding ? "hearing" : hearing && listening ? "hearing" : listening ? "listening" : "off";
  const label = { speaking: "Talking", thinking: "Thinking", hearing: "Hearing you", listening: "Listening", off: "Mic off" }[status];
  const tutorMarks = items.some((i) => i.kind === "write" || i.kind === "flag" || i.kind === "graph");
  const empty = ready && items.length === 0;
  const current = notebooks.find((n) => n.id === nbId);
  const prov = providerById(settings.provider);
  const selBox = sel && canvasRef.current ? (() => {
    const { x, y, z } = cam.current;
    return { left: (sel.rect.x - x) * z, top: (sel.rect.y - y) * z, width: sel.rect.w * z };
  })() : null;

  return (
    <div
      ref={wrapRef}
      className={`app tool-${tool}${dragging ? " dragging" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.target === wrapRef.current || e.target === canvasRef.current) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles([...e.dataTransfer.files]); }}
    >
      <canvas
        ref={canvasRef}
        className="board"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { if (S.current.tool === "eraser" && !pointers.current.size) { live.current.eraser = null; requestDraw(); } }}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Notebook page. Draw with a pen, mouse or finger."
        role="img"
      />

      {empty && (
        <div className="empty" aria-hidden="true">
          <p className="hand">Write anything.</p>
          <p>Drop in a PDF of your homework, turn the mic on, and just ask out loud.<br />&quot;How do I start the first one?&quot; works fine.</p>
        </div>
      )}
      {sel && selBox && (
        <div className="sel-menu card" style={{ left: Math.max(8, Math.min(selBox.left, (canvasRef.current?.clientWidth ?? 800) - 340)), top: Math.max(8, selBox.top - 46) }} role="toolbar" aria-label="Selection">
          <button className="btn ghost sm" onClick={() => askAboutSelection(false)}><Icon name="help" size={15} />Ask about this</button>
          <button className="btn ghost sm" onClick={() => askAboutSelection(true)}><Icon name="check" size={15} />Check this</button>
          {sel.ids.length > 0 && <button className="btn ghost sm danger" onClick={deleteSelection}><Icon name="trash" size={15} />Delete</button>}
        </div>
      )}
      {dragging && <div className="drop"><div><Icon name="upload" size={28} /><p>Drop your homework here</p></div></div>}

      {/* ---------- tutor card ---------- */}
      <section className={`tutor card${mini ? " mini" : ""}`} aria-label="Tutor">
        <div className="tutor-top">
          <button className="icon-btn" onClick={() => setSidebar(true)} aria-label="Notebooks"><Icon name="panel" /></button>
          <button className="icon-btn" onClick={() => setHome(true)} aria-label="Study dashboard" title="Study dashboard"><Icon name="home" /></button>
          <span className="nb-name" title={current?.name}>{current?.name ?? ""}</span>
          <span className={`status s-${status}`} role="status" aria-live="polite">
            <span className="dot" />{label}
            {listening && <span className="meter" aria-hidden="true"><span ref={meterRef} /></span>}
          </span>
          <button className="icon-btn sm" onClick={() => setMini((m) => !m)} aria-expanded={!mini} aria-label={mini ? "Show tutor" : "Tuck tutor away"} title={mini ? "Show" : "Tuck away"}>
            <Icon name={mini ? "chevronDown" : "chevronUp"} size={16} />
          </button>
        </div>

        {!hasKey && info !== null ? (
          <form className="setup" onSubmit={(e) => {
            e.preventDefault();
            const key = String(new FormData(e.currentTarget).get("key") ?? "").trim();
            if (key) { updateSettings({ ...settings, keys: { ...settings.keys, [prov.id]: key } }); setToast(`Saved. ${prov.name} is ready, so ask away.`); }
          }}>
            <p>Paste your {prov.name} API key to get started{prov.id === "gemini" ? ". It's free and takes a minute" : ""}. It stays on this device.</p>
            <span className="inline">
              <input name="key" type="password" autoComplete="off" spellCheck={false} placeholder={`${prov.name} API key`} aria-label={`${prov.name} API key`} />
              <button className="btn" type="submit">Save</button>
            </span>
            <small className="muted">
              {prov.keyUrl && <><a href={prov.keyUrl} target="_blank" rel="noreferrer">Get a free key</a> · </>}
              <button type="button" className="linkish" onClick={() => setSettingsOpen(true)}>Use Claude, OpenAI or another AI</button>
            </small>
          </form>
        ) : (
          <>
            {heard && <p className={`heard${heard.forMe ? "" : " not-me"}`}>{heard.forMe ? "You: " : "Heard: "}&ldquo;{heard.text}&rdquo;{!heard.forMe && <em> (not for me)</em>}</p>}
            {thinking && <p className="reply thinking"><span /><span /><span /></p>}
            {!thinking && reply && <p className="reply" aria-live="polite">{reply}</p>}
            {!thinking && !reply && !heard && <p className="hint">{listening ? "I'm listening in the background. Ask me something when you're stuck." : "Turn the mic on, hold the wave to talk, or type below."}</p>}
          </>
        )}

        {showHistory && turns.length > 0 && (
          <ol className="history">
            {turns.map((t, i) => <li key={i} className={t.who}><b>{t.who === "you" ? "You" : "Inkling"}</b> {t.text}{t.model && <small className="model"> · {t.model}</small>}</li>)}
          </ol>
        )}

        {focus && (
          <p className="focus-chip">
            <span>Looking at the part you circled</span>
            <button className="icon-btn sm" onClick={() => { setFocus(null); requestDraw(); }} aria-label="Stop focusing on the circled part" title="Look at the whole screen again"><Icon name="x" size={14} /></button>
          </p>
        )}
        <form className="ask" onSubmit={submitQuestion}>
          <button type="button" className={`icon-btn mic${listening ? " on" : ""}`} onClick={toggleMic} aria-pressed={listening} aria-label={listening ? "Stop listening" : "Listen in the background"} title={listening ? "Stop listening (M)" : "Listen in the background (M)"}>
            <Icon name={listening ? "mic" : "micOff"} />
          </button>
          <button type="button" className={`icon-btn ptt${holding ? " on" : ""}`} onPointerDown={holdStart} onPointerUp={holdEnd} onPointerCancel={holdEnd} onContextMenu={(e) => e.preventDefault()} aria-label="Hold to talk" title="Hold to talk">
            <Icon name="wave" />
          </button>
          <input ref={askRef} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={focus ? "Ask about the circled part…" : "Ask about this page…"} aria-label="Type a question" enterKeyHint="send" />
          {speaking ? (
            <button type="button" className="icon-btn" onClick={stopSpeaking} aria-label="Stop talking"><Icon name="stop" /></button>
          ) : (
            <button type="submit" className="icon-btn" disabled={!question.trim()} aria-label="Send"><Icon name="send" /></button>
          )}
        </form>
        <div className="tutor-actions">
          <button className="btn ghost sm" onClick={() => { unlockSpeech(); ask({ trigger: "check" }); }} disabled={thinking || !items.length}><Icon name="check" size={15} />Check my work</button>
          {turns.length > 0 && <button className="btn ghost sm" onClick={() => setShowHistory((h) => !h)} aria-expanded={showHistory}><Icon name="history" size={15} />{showHistory ? "Hide" : "History"}</button>}
          {reply && settings.speak && !speaking && <button className="icon-btn sm" onClick={() => { unlockSpeech(); speak(lastSpoken.current || reply); }} aria-label="Say that again" title="Say that again"><Icon name="volume" size={15} /></button>}
          <button className="level" onClick={() => setSettingsOpen(true)} title="Change in Settings">{prov.name.replace(/ \(.*\)$/, "")} · {settings.level}{settings.roast ? " · roast" : ""}</button>
        </div>
      </section>

      {/* ---------- toolbar ---------- */}
      <nav className="toolbar card" aria-label="Tools">
        <div className="group" role="radiogroup" aria-label="Tool">
          {([["pen", "Pen (P)"], ["highlighter", "Highlighter (H)"], ["eraser", "Eraser (E)"], ["lasso", "Lasso: circle something to ask about it, move it or delete it (L)"], ["hand", "Move around (hold Space)"]] as const).map(([t, name]) => (
            <button key={t} role="radio" aria-checked={tool === t} className={`tbtn${tool === t ? " on" : ""}`} onClick={() => setTool(t)} aria-label={name} title={name}><Icon name={t} /></button>
          ))}
        </div>
        {(tool === "pen" || tool === "highlighter") && (
          <>
            <span className="sep" />
            <div className="group" role="radiogroup" aria-label="Color">
              {(tool === "pen" ? INKS : MARKERS).map((c) => {
                const on = (tool === "pen" ? ink : marker) === c;
                return <button key={c} role="radio" aria-checked={on} aria-label={`Color ${c}`} className={`swatch${on ? " on" : ""}`} style={{ "--c": c } as React.CSSProperties} onClick={() => (tool === "pen" ? setInk(c) : setMarker(c))} />;
              })}
            </div>
            <span className="sep" />
            <div className="group" role="radiogroup" aria-label="Thickness">
              {SIZES.map((s) => (
                <button key={s} role="radio" aria-checked={size === s} aria-label={`Thickness ${s}`} className={`tbtn size${size === s ? " on" : ""}`} onClick={() => setSize(s)}>
                  <span style={{ width: s * 2 + 2, height: s * 2 + 2 }} />
                </button>
              ))}
            </div>
          </>
        )}
        <span className="sep" />
        <div className="group">
          <button className="tbtn" onClick={undo} disabled={!undoStack.current.length} aria-label="Undo" title="Undo (Ctrl/⌘ Z)"><Icon name="undo" /></button>
          <button className="tbtn" onClick={redo} disabled={!redoStack.current.length} aria-label="Redo" title="Redo (Ctrl/⌘ ⇧ Z)"><Icon name="redo" /></button>
          <button className="tbtn" onClick={() => fileRef.current?.click()} aria-label="Import a PDF or image" title="Import a PDF or image"><Icon name="upload" /></button>
          <button className="tbtn" onClick={download} aria-label="Save as image" title="Save as image"><Icon name="download" /></button>
          <span className="pop-wrap">
            <button className="tbtn" onClick={() => setClearMenu((m) => !m)} aria-label="Clear" aria-expanded={clearMenu} title="Clear"><Icon name="trash" /></button>
            {clearMenu && (
              <div className="pop card" role="menu">
                <button role="menuitem" disabled={!tutorMarks} onClick={() => { setItems(itemsRef.current.filter((i) => i.kind !== "write" && i.kind !== "flag" && i.kind !== "graph")); setClearMenu(false); }}>Remove the tutor&apos;s marks</button>
                <button role="menuitem" disabled={!items.length} onClick={() => { setItems([]); setClearMenu(false); setToast("Page cleared. Undo brings it back."); }}>Clear the whole page</button>
              </div>
            )}
          </span>
          <button className="tbtn" onClick={() => setSettingsOpen(true)} aria-label="Settings" title="Settings"><Icon name="sliders" /></button>
        </div>
      </nav>
      <input ref={fileRef} type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />

      {/* ---------- zoom ---------- */}
      <div className="zoom card" aria-label="Zoom">
        <button className="tbtn" onClick={() => zoomAt(1 / 1.25)} aria-label="Zoom out"><Icon name="minus" /></button>
        <button className="zoom-pct" onClick={() => zoomAt(1 / cam.current.z)} title="Back to 100%">{Math.round(zoom * 100)}%</button>
        <button className="tbtn" onClick={() => zoomAt(1.25)} aria-label="Zoom in"><Icon name="plus" /></button>
        <button className="tbtn" onClick={fitAll} aria-label="Fit everything on screen" title="Fit everything"><Icon name="fit" /></button>
      </div>

      {/* ---------- notebooks ---------- */}
      {sidebar && <div className="scrim" onClick={() => setSidebar(false)} />}
      <aside className={`sidebar${sidebar ? " open" : ""}`} aria-label="Notebooks" aria-hidden={!sidebar} inert={!sidebar}>
        <header>
          <h2>Notebooks</h2>
          <button className="icon-btn" onClick={() => setSidebar(false)} aria-label="Close"><Icon name="x" /></button>
        </header>
        <button className="btn new" onClick={newNotebook}><Icon name="plus" size={16} />New notebook</button>
        <button className="btn ghost new" onClick={() => { setSidebar(false); setHome(true); }}><Icon name="home" size={16} />Study dashboard</button>
        <ul>
          {notebooks.map((n) => (
            <li key={n.id} className={n.id === nbId ? "on" : ""}>
              {renaming === n.id ? (
                <input autoFocus defaultValue={n.name} onBlur={(e) => rename(n.id, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") rename(n.id, e.currentTarget.value); if (e.key === "Escape") setRenaming(""); }} aria-label="Notebook name" />
              ) : (
                <button className="nb" onClick={() => switchTo(n.id)} onDoubleClick={() => setRenaming(n.id)}>
                  <span>{n.name}</span>
                  <small>{new Date(n.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small>
                </button>
              )}
              <button className="icon-btn sm" onClick={() => setRenaming(n.id)} aria-label={`Rename ${n.name}`} title="Rename"><Icon name="pen" size={14} /></button>
              <button className="icon-btn sm" onClick={() => remove(n.id)} aria-label={`Delete ${n.name}`} title="Delete"><Icon name="trash" size={14} /></button>
            </li>
          ))}
        </ul>
        <p className="muted tiny foot">Everything is saved on this device. Nothing leaves it except the page you ask about.</p>
      </aside>

      <StudyHome open={home} study={study} notebooks={notebooks} ai={settings} info={info} onChange={setStudy} onClose={() => setHome(false)}
        onOpenNotebook={openFromHome} onStudy={studyTopic} />

      <SettingsDialog open={settingsOpen} value={settings} onChange={updateSettings} onClose={() => setSettingsOpen(false)} info={info} />

      {toast && <div className="toast" role="alert" onClick={() => setToast("")}>{toast}</div>}
    </div>
  );
}
