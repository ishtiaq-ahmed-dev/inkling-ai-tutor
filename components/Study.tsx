"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { addSyllabus, streak, type Study, type Subject, type Topic } from "@/lib/core";
import { syllabusInput } from "@/lib/importers";
import { askSyllabus, type AiSettings, type ServerInfo } from "@/lib/tutorClient";
import { Icon } from "./Icon";

type Meta = { id: string; name: string; updated: number };

const DAY = 86_400_000;
const TINTS = [["#e8efff", "#2456d6"], ["#e6f6ee", "#14915f"], ["#fff1e0", "#b8650a"], ["#f3e9ff", "#7a3cc9"], ["#ffe8ec", "#c8344f"], ["#e3f5f7", "#0f7f8c"]];
const tint = (name: string) => TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];

function ago(t: number, now: number) {
  const m = Math.round((now - t) / 60_000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 20) return `${Math.round(m / 60)} h ago`;
  const d = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY);
  if (d <= 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const greeting = (now: number) => { const h = new Date(now).getHours(); return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };
const covered = (s: Subject) => s.topics.filter((t) => t.covered).length;
const pct = (s: Subject) => (s.topics.length ? Math.round((100 * covered(s)) / s.topics.length) : 0);

export function StudyHome({ open, study, notebooks, ai, info, onChange, onClose, onOpenNotebook, onStudy }: {
  open: boolean; study: Study; notebooks: Meta[]; ai: AiSettings; info: ServerInfo | null;
  onChange: (s: Study) => void; onClose: () => void; onOpenNotebook: (id: string) => void; onStudy: (subject: string, topic: string) => void;
}) {
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Greetings, weekdays and "2 h ago" depend on the viewer's clock and language, so none of it is rendered on the
  // server (its clock is UTC). The contents appear the first time the dashboard opens and stay for the fade-out.
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (open) setSeen(true); }, [open]);
  const now = Date.now();
  const subject = study.subjects.find((s) => s.id === subjectId) ?? null;

  useEffect(() => { if (!open) setSubjectId(null); }, [open]);
  useEffect(() => { root.current?.scrollTo(0, 0); }, [open, subjectId]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !adding) { e.preventDefault(); subjectId ? setSubjectId(null) : onClose(); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, adding, subjectId, onClose]);

  const stats = useMemo(() => {
    const monday = new Date(now); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const week = Array.from({ length: 7 }, (_, i) => {
      const start = monday.getTime() + i * DAY;
      return { label: new Date(start).toLocaleDateString(undefined, { weekday: "narrow" }), on: study.log.some((e) => e.at >= start && e.at < start + DAY), today: now >= start && now < start + DAY };
    });
    const weekTopics = new Set(study.log.filter((e) => e.at >= monday.getTime()).map((e) => e.topic.toLowerCase())).size;
    return { week, weekTopics, streak: streak(study.log, now), covered: study.subjects.reduce((n, s) => n + covered(s), 0), total: study.subjects.reduce((n, s) => n + s.topics.length, 0) };
  }, [study, now]);

  // most recent first, one row per topic
  const recent = useMemo(() => {
    const seen = new Set<string>();
    return [...study.log].reverse().filter((e) => { const k = e.topic.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
  }, [study.log]);

  // next untouched syllabus topics; with no syllabus, things that haven't been looked at in a while
  const next = useMemo(() => {
    const fromSyllabus = study.subjects.flatMap((s) => s.topics.filter((t) => t.unit && !t.covered).slice(0, 2).map((t) => ({ s, t })));
    if (fromSyllabus.length) return { title: "Up next on your syllabus", items: fromSyllabus.slice(0, 4) };
    const stale = study.subjects.flatMap((s) => s.topics.filter((t) => t.last && now - t.last > 3 * DAY).map((t) => ({ s, t }))).sort((a, b) => a.t.last - b.t.last);
    return { title: "Worth a quick revisit", items: stale.slice(0, 4) };
  }, [study.subjects, now]);

  const lastNb = [...notebooks].sort((a, b) => b.updated - a.updated)[0];
  const nbName = (id: string) => notebooks.find((n) => n.id === id)?.name;

  const toggle = (s: Subject, t: Topic) => onChange({ ...study, subjects: study.subjects.map((x) => x !== s ? x : { ...x, topics: x.topics.map((y) => (y === t ? { ...y, covered: !y.covered } : y)) }) });
  const removeSubject = (s: Subject) => {
    if (!confirm(`Remove "${s.name}" and its topic list? Your notebooks stay.`)) return;
    onChange({ ...study, subjects: study.subjects.filter((x) => x !== s) });
    setSubjectId(null);
  };

  return (
    <div ref={root} className={`study${open ? " open" : ""}`} aria-hidden={!open} inert={!open} role="dialog" aria-modal="true" aria-label="Study dashboard">
      <header className="study-bar">
        <span className="brand"><span className="logo">I</span>Inkling</span>
        <button className="btn ghost" onClick={onClose}><Icon name="pen" size={16} />Back to the page</button>
      </header>

      {seen && <main className="study-main">
        {subject ? (
          <SubjectView subject={subject} now={now} onBack={() => setSubjectId(null)} onToggle={(t) => toggle(subject, t)} onStudy={(t) => onStudy(subject.name, t.title)}
            onRemove={() => removeSubject(subject)} onSyllabus={() => setAdding(true)} />
        ) : (
          <>
            <section className="hero">
              <div>
                <h1>{greeting(now)}</h1>
                <p className="muted">
                  {stats.weekTopics ? `You've worked on ${stats.weekTopics} topic${stats.weekTopics === 1 ? "" : "s"} this week.` : "Nothing studied yet this week. A little today goes a long way."}
                  {stats.streak > 1 ? ` That's ${stats.streak} days in a row.` : ""}
                </p>
              </div>
              <div className="hero-actions">
                <button className="btn ghost" onClick={() => setAdding(true)}><Icon name="book" size={16} />Add my syllabus</button>
                {lastNb && <button className="btn" onClick={() => onOpenNotebook(lastNb.id)}>Continue {lastNb.name.length > 22 ? "where I left off" : `"${lastNb.name}"`}</button>}
              </div>
            </section>

            <section className="stats" aria-label="Your week">
              <div className="stat card hot">
                <span>Day streak</span>
                <strong>{stats.streak}</strong>
                <small>{stats.streak ? "Keep it going today" : "Study today to start one"}</small>
              </div>
              <div className="stat card">
                <span>This week</span>
                <div className="week" aria-label="Days you studied this week">
                  {stats.week.map((d, i) => <i key={i} className={`${d.on ? "on" : ""}${d.today ? " today" : ""}`} title={d.label}>{d.label}</i>)}
                </div>
                <small>{stats.week.filter((d) => d.on).length} of 7 days</small>
              </div>
              <div className="stat card">
                <span>Topics covered</span>
                <strong>{stats.covered}{stats.total > stats.covered ? <em> / {stats.total}</em> : null}</strong>
                <small>{study.subjects.length} subject{study.subjects.length === 1 ? "" : "s"}</small>
              </div>
            </section>

            <div className="study-cols">
              <section className="card panel">
                <h2>Recently studied</h2>
                {recent.length ? (
                  <ul className="rows-list">
                    {recent.map((e) => (
                      <li key={e.at}>
                        <button onClick={() => nbName(e.nb) && onOpenNotebook(e.nb)} disabled={!nbName(e.nb)}>
                          <span className="chip" style={{ background: tint(e.subject)[0], color: tint(e.subject)[1] }}>{e.subject.slice(0, 2)}</span>
                          <span className="grow"><strong>{e.topic}</strong><small>{e.subject}{nbName(e.nb) ? ` · ${nbName(e.nb)}` : ""}</small></span>
                          <small className="when">{ago(e.at, now)}</small>
                          {nbName(e.nb) && <Icon name="chevronRight" size={16} />}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="none">Topics show up here by themselves. Write some working and ask the tutor about it, and it notes what you were studying.</p>
                )}
              </section>

              <section className="panel next">
                <span className="pill"><Icon name="sparkle" size={13} />Suggested</span>
                <h2>{next.items.length ? next.title : "Add your syllabus"}</h2>
                {next.items.length ? (
                  <ul>
                    {next.items.map(({ s, t }) => (
                      <li key={s.id + t.title}>
                        <span className="grow"><strong>{t.title}</strong><small>{s.name}{t.unit ? ` · ${t.unit}` : ""}{t.last ? ` · ${ago(t.last, now)}` : ""}</small></span>
                        <button className="btn sm light" onClick={() => onStudy(s.name, t.title)}>Study</button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <>
                    <p>Paste it or snap a photo. I&apos;ll turn it into a checklist, tick topics off as you work, and tell you what to do next.</p>
                    <button className="btn light" onClick={() => setAdding(true)}>Add my syllabus</button>
                  </>
                )}
              </section>
            </div>

            <section>
              <div className="section-head"><h2>My subjects</h2></div>
              {study.subjects.length ? (
                <div className="subjects">
                  {study.subjects.map((s) => {
                    const [bg, fg] = tint(s.name), last = Math.max(0, ...s.topics.map((t) => t.last));
                    return (
                      <button key={s.id} className="subject card" onClick={() => setSubjectId(s.id)}>
                        <span className="band" style={{ background: bg, color: fg }}>{s.name.slice(0, 2)}</span>
                        <strong>{s.name}</strong>
                        <small className="muted">{covered(s)} of {s.topics.length} topics{last ? ` · ${ago(last, now)}` : ""}</small>
                        <span className="bar" aria-label={`${pct(s)}% covered`}><i style={{ width: `${pct(s)}%`, background: fg }} /></span>
                        <small className="pct">{pct(s)}%</small>
                      </button>
                    );
                  })}
                  <button className="subject card add" onClick={() => setAdding(true)}><Icon name="plus" />Add a subject from a syllabus</button>
                </div>
              ) : (
                <p className="none card">No subjects yet. They appear as you study, or add a syllabus to get the full list up front.</p>
              )}
            </section>
          </>
        )}
      </main>}

      <SyllabusDialog open={adding} ai={ai} info={info} onClose={() => setAdding(false)}
        onDone={(r) => {
          const nextStudy = addSyllabus(study, r, Date.now());
          onChange(nextStudy);
          setAdding(false);
          setSubjectId(nextStudy.subjects.find((s) => s.name.toLowerCase() === (r.subject.trim() || "My course").toLowerCase())?.id ?? null);
        }} />
    </div>
  );
}

function SubjectView({ subject, now, onBack, onToggle, onStudy, onRemove, onSyllabus }: {
  subject: Subject; now: number; onBack: () => void; onToggle: (t: Topic) => void; onStudy: (t: Topic) => void; onRemove: () => void; onSyllabus: () => void;
}) {
  const [, fg] = tint(subject.name);
  const units = useMemo(() => {
    const m = new Map<string, Topic[]>();
    for (const t of subject.topics) m.set(t.unit || "Other topics you've studied", [...(m.get(t.unit || "Other topics you've studied") ?? []), t]);
    return [...m];
  }, [subject.topics]);
  return (
    <>
      <button className="back" onClick={onBack}><Icon name="chevronLeft" size={16} />All subjects</button>
      <section className="hero">
        <div>
          <h1>{subject.name}</h1>
          <p className="muted">{covered(subject)} of {subject.topics.length} topics covered</p>
          <span className="bar big"><i style={{ width: `${pct(subject)}%`, background: fg }} /></span>
        </div>
        <div className="hero-actions">
          <button className="btn ghost" onClick={onSyllabus}><Icon name="book" size={16} />{subject.summary ? "Update syllabus" : "Add syllabus"}</button>
          <button className="btn ghost danger" onClick={onRemove}><Icon name="trash" size={16} />Remove</button>
        </div>
      </section>
      {subject.summary && <p className="summary card"><Icon name="sparkle" size={16} />{subject.summary}</p>}
      {units.map(([unit, topics]) => (
        <section key={unit} className="card panel">
          <h2>{unit} <small className="muted">{topics.filter((t) => t.covered).length}/{topics.length}</small></h2>
          <ul className="topics">
            {topics.map((t) => (
              <li key={t.title} className={t.covered ? "done" : ""}>
                <label>
                  <input type="checkbox" checked={t.covered} onChange={() => onToggle(t)} aria-label={`Mark ${t.title} as ${t.covered ? "not covered" : "covered"}`} />
                  <span className="grow"><strong>{t.title}</strong><small>{t.last ? `Studied ${ago(t.last, now)}${t.times > 1 ? ` · ${t.times} sessions` : ""}` : t.covered ? "Ticked off" : "Not started"}</small></span>
                </label>
                <button className="btn sm ghost" onClick={() => onStudy(t)}>{t.covered ? "Revise" : "Study"}</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function SyllabusDialog({ open, ai, info, onClose, onDone }: {
  open: boolean; ai: AiSettings; info: ServerInfo | null; onClose: () => void; onDone: (r: Parameters<typeof addSyllabus>[1]) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); setError(""); }
    if (!open && d.open) d.close();
  }, [open]);

  const go = async () => {
    setBusy(true); setError("");
    try {
      const fromFile = file ? await syllabusInput(file) : {};
      const r = await askSyllabus(ai, info, { text: [text.trim(), fromFile.text ?? ""].filter(Boolean).join("\n\n"), image: fromFile.image });
      if (!r.units.length) { setError(r.summary || "I couldn't find any topics in that."); return; }
      setText(""); setFile(null);
      onDone(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again?");
    } finally { setBusy(false); }
  };

  return (
    <dialog ref={ref} className="modal" onClose={onClose} onClick={(e) => e.target === ref.current && !busy && onClose()} aria-labelledby="syl-title">
      <div className="modal-body">
        <header className="modal-head">
          <h2 id="syl-title">Add your syllabus</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close" disabled={busy}><Icon name="x" /></button>
        </header>
        <p className="muted">Paste the course outline, or add the PDF or a photo of it. I&apos;ll turn it into a topic checklist and tell you where to start.</p>
        <textarea className="syl-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={"e.g.\nUnit 1: Functions and limits\nUnit 2: Derivatives (chain rule, implicit differentiation)…"} rows={8} aria-label="Syllabus text" />
        <label className="file-pick">
          <Icon name="upload" size={16} />
          <span>{file ? file.name : "Or choose a PDF or photo"}</span>
          <input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        {error && <p className="test fail" role="alert">{error}</p>}
        <div className="test-row">
          <button className="btn" onClick={go} disabled={busy || (!text.trim() && !file)}>{busy ? "Reading it…" : "Make my checklist"}</button>
          {busy && <span className="muted tiny">This takes a few seconds.</span>}
        </div>
      </div>
    </dialog>
  );
}
