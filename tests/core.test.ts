import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeReply, boxToWorld, encodeWav, downsample, createVad, hits, niceYRange, tickStep, type Stroke } from "../lib/core.ts";

test("sanitizeReply keeps good actions and drops junk", () => {
  const r = sanitizeReply({
    respond: true, heard: "how do I start", say: "Look at problem one.",
    actions: [
      { kind: "write", box: [500, 600, 400, 300], text: "12x" }, // flipped box gets normalised
      { kind: "graph", box: [0, 0, 100, 100], exprs: [] },       // graph with nothing to plot
      { kind: "delete_everything", box: [0, 0, 1, 1] },          // unknown kind
      { kind: "flag", box: [10, 20, 30, 2000], text: "sign error" }, // out of range gets clamped
      "nonsense",
    ],
  });
  assert.equal(r.actions.length, 2);
  assert.deepEqual(r.actions[0].box, [400, 300, 500, 600]);
  assert.deepEqual(r.actions[1].box, [10, 20, 30, 1000]);
  assert.equal(sanitizeReply(null).respond, false);
  assert.equal(sanitizeReply({ respond: false, say: "hi", actions: [{ kind: "write", box: [0, 0, 1, 1], text: "x" }] }).actions.length, 0);
});

test("boxToWorld maps the snapshot grid onto the board", () => {
  const r = boxToWorld([250, 500, 500, 1000], { x: 100, y: -50, w: 800, h: 400 });
  assert.deepEqual(r, { x: 500, y: 50, w: 400, h: 100 });
});

test("encodeWav writes a valid header", () => {
  const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 16000);
  const v = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint32(40, true), 8);
  assert.equal(v.getInt16(46, true), 32767);
  assert.equal(v.getInt16(48, true), -32768);
  assert.equal(v.getInt16(50, true), 32767); // clipped
});

test("downsample 48k -> 16k keeps the length right", () => {
  assert.equal(downsample(new Float32Array(48000), 48000, 16000).length, 16000);
  assert.equal(downsample(new Float32Array(44100), 44100, 16000).length, 16000);
});

test("VAD finds one utterance in silence-speech-silence and ignores a click", () => {
  const rate = 16000, frame = 512;
  const got: number[] = [];
  const vad = createVad({ rate, onUtterance: (s) => got.push(s.length / rate) });
  const feed = (secs: number, amp: number) => {
    for (let i = 0; i < (secs * rate) / frame; i++) {
      const f = new Float32Array(frame);
      for (let j = 0; j < frame; j++) f[j] = amp * Math.sin((i * frame + j) * 0.2) + (Math.random() - 0.5) * 0.002;
      vad.push(f);
    }
  };
  feed(1, 0);
  feed(0.04, 0.3); // a pen tap: too short to count
  feed(1.5, 0);
  feed(1.2, 0.2);  // speech
  feed(1.5, 0);
  assert.equal(got.length, 1);
  assert.ok(got[0] > 1.2 && got[0] < 2.8, `utterance length ${got[0]}`);
});

test("eraser hits strokes near the line, not far away", () => {
  const s: Stroke = { id: "a", kind: "pen", color: "#000", size: 4, pts: [[0, 0, 0.5], [100, 0, 0.5]], pen: true };
  assert.ok(hits(s, 50, 3, 2));
  assert.ok(!hits(s, 50, 30, 2));
  assert.ok(!hits({ id: "i", kind: "image", x: 0, y: 0, w: 10, h: 10, src: "" }, 5, 5, 5));
});

test("plot helpers ignore asymptotes and pick round ticks", () => {
  const ys = Array.from({ length: 200 }, (_, i) => (i === 100 ? 1e9 : Math.sin(i / 10)));
  const [lo, hi] = niceYRange(ys);
  assert.ok(lo > -2 && hi < 2);
  assert.equal(tickStep(20), 5);
  assert.equal(tickStep(1), 0.2);
});

test("placeRect puts handwriting after or under the boxed line, sized to it", async () => {
  const { placeRect } = await import("../lib/core.ts");
  const line = { x: 100, y: 200, w: 150, h: 40 };
  const right = placeRect(line, "right", "write", "12x");
  assert.ok(right.x > 250 && right.y === 200 && right.h === 40);
  const below = placeRect(line, "below", "write", "a\nb");
  assert.ok(below.x === 100 && below.y > 240 && below.h === 80);
  assert.deepEqual(placeRect(line, "right", "flag", "x"), line); // flags always circle the ink itself
  assert.equal(sanitizeReply({ respond: true, say: "", actions: [{ kind: "write", box: [0, 0, 1, 1], text: "x", place: "sideways" }] }).actions[0].place, "at");
});

test("clearSpot moves a graph card off existing writing but ignores imported pages", async () => {
  const { clearSpot } = await import("../lib/core.ts");
  const ink: Stroke = { id: "s", kind: "pen", color: "#000", size: 2, pts: [[0, 0, 0.5], [200, 50, 0.5]], pen: false };
  const page = { id: "p", kind: "image" as const, x: -500, y: -500, w: 2000, h: 2000, src: "" };
  const r = clearSpot({ x: 50, y: 0, w: 100, h: 80 }, [page, ink]);
  assert.ok(r.x > 200, `moved to ${r.x}`);
  assert.deepEqual(clearSpot({ x: 500, y: 500, w: 100, h: 80 }, [page, ink]), { x: 500, y: 500, w: 100, h: 80 });
});

test("lasso picks the strokes it encloses, never imported pages, and shift moves them", async () => {
  const { lassoPick, shift, inPolygon } = await import("../lib/core.ts");
  const square: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
  assert.ok(inPolygon(50, 50, square) && !inPolygon(150, 50, square));
  const inside: Stroke = { id: "in", kind: "pen", color: "#000", size: 2, pts: [[10, 10, 0.5], [20, 20, 0.5]], pen: false };
  const outside: Stroke = { id: "out", kind: "pen", color: "#000", size: 2, pts: [[200, 200, 0.5]], pen: false };
  const page = { id: "pg", kind: "image" as const, x: -10, y: -10, w: 500, h: 500, src: "" };
  assert.deepEqual(lassoPick([inside, outside, page], square), ["in"]);
  const moved = shift([inside, outside], new Set(["in"]), 5, -5);
  assert.deepEqual((moved[0] as Stroke).pts[0], [15, 5, 0.5]);
  assert.equal(moved[1], outside); // untouched items keep identity
  assert.deepEqual(inside.pts[0], [10, 10, 0.5]); // original not mutated, so undo works
});

test("parseJson digs the object out of chatty model replies", async () => {
  const { parseJson } = await import("../lib/core.ts");
  assert.deepEqual(parseJson('{"respond":true}'), { respond: true });
  assert.deepEqual(parseJson('Sure! ```json\n{"respond": false, "say": ""}\n``` hope that helps'), { respond: false, say: "" });
  assert.deepEqual(parseJson('Here you go: {"say":"hi"} cheers'), { say: "hi" });
  assert.deepEqual(parseJson("no json here"), {});
});

test("a straight drag selects the rectangle it spans; a real loop stays a lasso", async () => {
  const { selectionPolygon } = await import("../lib/core.ts");
  assert.deepEqual(selectionPolygon([[0, 0], [50, 20], [100, 40]]), [[0, 0], [100, 0], [100, 40], [0, 40]]);
  const loop: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
  assert.equal(selectionPolygon(loop), loop);
});

test("direct requests get a reply schema with no way to opt out", async () => {
  const { withoutRespond, GEMINI_SCHEMA, JSON_SCHEMA } = await import("../lib/prompt.ts");
  for (const s of [GEMINI_SCHEMA, JSON_SCHEMA]) {
    const t = withoutRespond(s) as typeof s & { propertyOrdering?: string[] };
    assert.ok(!("respond" in t.properties) && !t.required.includes("respond") && !t.propertyOrdering?.includes("respond"));
    assert.ok("say" in t.properties && "respond" in s.properties); // the original is untouched
  }
});

test("study record: ticks syllabus topics, adds new ones, logs without duplicates", async () => {
  const { recordTopic, addSyllabus, streak } = await import("../lib/core.ts");
  let s = addSyllabus({ subjects: [], log: [] }, { subject: "Maths", summary: "Algebra first.", units: [{ name: "Algebra", topics: ["Binomial expansion", "Quadratics"] }] }, 1);
  assert.equal(s.subjects[0].topics.length, 2);
  s = recordTopic(s, "math", "binomial  Expansion!", "nb1", 1000);
  assert.equal(s.subjects.length, 1, "matched the syllabus topic, no new subject");
  assert.deepEqual(s.subjects[0].topics.map((t) => t.covered), [true, false]);
  assert.equal(s.log.at(-1)!.topic, "Binomial expansion", "logged under the syllabus wording");
  s = recordTopic(s, "Maths", "Binomial expansion", "nb1", 2000);
  assert.equal(s.log.length, 1, "same topic, same page, minutes later: one entry");
  s = recordTopic(s, "Physics", "Projectile motion", "nb2", 3000);
  assert.deepEqual(s.subjects.map((x) => x.name), ["Maths", "Physics"]);
  assert.equal(recordTopic(s, "Maths", "  ", "nb1", 4000), s, "blank topic changes nothing");
  // re-reading the syllabus keeps progress
  s = addSyllabus(s, { subject: "maths", summary: "v2", units: [{ name: "Algebra", topics: ["Binomial expansion", "Quadratics", "Logs"] }] }, 5);
  assert.deepEqual(s.subjects[0].topics.map((t) => [t.title, t.covered]), [["Binomial expansion", true], ["Quadratics", false], ["Logs", false]]);
  // streak: today and yesterday count, a gap stops it
  const now = new Date(2026, 10, 26, 18).getTime(), day = 86_400_000;
  const log = [now - 3 * day, now - day, now - 60_000].map((at) => ({ at, subject: "", topic: "t", nb: "" }));
  assert.equal(streak(log, now), 2);
  assert.equal(streak(log.slice(0, 2), now), 1, "yesterday still counts until tonight");
  assert.equal(streak([], now), 0);
});

test("marks snap onto the writing they were aimed at", async () => {
  const { snapToInk, prettyExpr } = await import("../lib/core.ts");
  const s = (x: number, y: number, w: number, h: number) => ({ id: `${x},${y}`, kind: "pen" as const, color: "#000", size: 1, pen: false, pts: [[x, y, 0.5], [x + w, y + h, 0.5]] as [number, number, number][] });
  // line 1: "x² + 9" as four strokes (the ² sits high), line 2 well below
  const ink = [s(100, 100, 30, 40), s(135, 85, 12, 18), s(170, 110, 25, 25), s(215, 100, 25, 42), s(100, 220, 140, 40)];
  // Claude-style miss: box floating above and right of line 1, touching nothing
  const a = snapToInk({ x: 160, y: 30, w: 120, h: 40 }, ink);
  assert.ok(a.y < 100 && a.y > 80 && a.y + a.h > 140 && a.y + a.h < 150, "covers line 1 including the exponent");
  assert.ok(a.x <= 136 && a.x + a.w >= 240, "spans x², + and 9");
  // a tight, correct box on the 9 stays on the 9
  const b = snapToInk({ x: 212, y: 98, w: 30, h: 46 }, ink);
  assert.ok(b.x > 200 && b.w < 40, "didn't swallow its neighbours");
  // nothing nearby: unchanged
  const far = { x: 600, y: 600, w: 50, h: 20 };
  assert.deepEqual(snapToInk(far, ink), far);
  assert.equal(prettyExpr("2*x^3-5*x"), "2x³ − 5x");
  assert.equal(prettyExpr("sin(x)/x"), "sin(x)/x");
});

test("a mark aimed at the right line but far off sideways still lands on that line; graphs stay on screen", async () => {
  const { snapToInk, clearSpot } = await import("../lib/core.ts");
  const s = (x: number, y: number, w: number, h: number) => ({ id: `${x},${y}`, kind: "pen" as const, color: "#000", size: 1, pen: false, pts: [[x, y, 0.5], [x + w, y + h, 0.5]] as [number, number, number][] });
  const ink = [s(100, 100, 300, 40), s(100, 220, 300, 40)];
  const r = snapToInk({ x: 800, y: 95, w: 200, h: 50 }, ink);
  assert.ok(r.x < 120 && r.y < 110 && r.y + r.h < 150, "snapped to line 1, not line 2");
  const view = { x: 0, y: 0, w: 1000, h: 700 };
  const g = clearSpot({ x: 700, y: 100, w: 280, h: 200 }, ink, view);
  assert.ok(g.x + g.w <= 1000 && g.y + g.h <= 700, "inside the visible page");
});

test("caret exponents turn into real superscripts", async () => {
  const { superscripts } = await import("../lib/core.ts");
  assert.equal(superscripts("f(x) = (3x + 1)^4"), "f(x) = (3x + 1)⁴");
  assert.equal(superscripts("e^(-2x)"), "e^(-2x)", "not a plain number: left alone");
  assert.equal(superscripts("x^(-2) + x^10 + 2^n"), "x⁻² + x¹⁰ + 2ⁿ");
});
