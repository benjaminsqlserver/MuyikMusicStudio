"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import NotesPiano, { PLAYER_COLORS } from "@/components/tutor/NotesPiano";
import { useStageSong } from "@/components/tutor/useStageSong";
import { Button, cx, ErrorText, Spinner } from "@/components/ui";
import { formatTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { playChord, playNote } from "@/lib/music";
import { buildSteps, degreeIn, fullName, Granularity, keyboardRange, noteStepAt, Player, PlayerFilter, SoundingNote, soundingAt, tagged } from "@/lib/notes";
import { chordInfo, chordVocabulary, pretty, stepIndexAt, toSteps } from "@/lib/tutor";

type Mode = "play" | "tutor";
/** Steps drawn either side of the current one; a song can have well over a thousand. */
const TIMELINE = 24;

export default function NotesStagePage() {
  const { me, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && !me) router.replace("/login"); }, [loading, me, router]);
  if (loading || !me) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;
  return <Stage advanced={me.plan.advancedChords} />;
}

function Stage({ advanced }: { advanced: boolean }) {
  const { id } = useParams<{ id: string }>();
  const s = useStageSong(id, true);
  const { detail, chords, notes, player, time, audioId, togglePlay, seek, pauseAt, playPart } = s;
  const [mode, setMode] = useState<Mode>("play");
  const [tutorTime, setTutorTime] = useState(0);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [filter, setFilter] = useState<PlayerFilter>("both");
  const [by, setBy] = useState<Granularity>("strike");
  const [showHeld, setShowHeld] = useState(true);
  const [autoSound, setAutoSound] = useState(true);
  const [showList, setShowList] = useState(false);
  const [speed, setSpeed] = useState(1);
  const root = useRef<HTMLDivElement>(null);
  const activeChip = useRef<HTMLButtonElement>(null);

  const song = notes?.notes;
  const steps = useMemo(() => buildSteps(song, filter, by), [song, filter, by]);
  const all = useMemo(() => tagged(song, filter), [song, filter]);
  const range = useMemo(() => keyboardRange(song), [song]);
  const chordSteps = useMemo(() => toSteps(chords?.chords ?? []), [chords]);
  const vocabulary = useMemo(() => chordVocabulary(chordSteps), [chordSteps]);
  const flats = !!chords?.key && (chords.key.tonic.includes("b") || ["F major", "D minor", "G minor", "C minor", "F minor"].includes(chords.key.keyName));

  const tutorIndex = steps.length ? Math.max(0, noteStepAt(steps, tutorTime)) : -1;
  const index = mode === "tutor" ? tutorIndex : noteStepAt(steps, time);
  const step = index >= 0 ? steps[index] : undefined;
  const now = mode === "tutor" ? step?.start ?? 0 : time;
  // A chord often starts a hair after the hands move, so look slightly ahead when stepping.
  const ci = stepIndexAt(chordSteps, now + (mode === "tutor" ? 0.12 : 0));
  const chord = ci >= 0 && now < chordSteps[ci].end ? chordSteps[ci].chord : undefined;
  const info = useMemo(() => (chord ? chordInfo(chord, chords) : null), [chord, chords]);

  const full: SoundingNote[] = mode === "tutor" ? (step?.notes ?? []).filter((n) => showHeld || n.struck) : soundingAt(all, time).filter((n) => showHeld || n.struck);
  const shown = mode === "tutor" && revealed !== null ? full.slice(0, revealed) : full;

  const goTo = useCallback((i: number, sound = true) => {
    const t = steps[Math.max(0, Math.min(i, steps.length - 1))];
    if (!t) return;
    pauseAt(t.start);
    setTutorTime(t.start);
    setRevealed(null);
    if (sound && autoSound) playChord(t.notes.filter((n) => n.struck).map((n) => n.midi), 0);
  }, [steps, pauseAt, autoSound]);

  const switchMode = useCallback((m: Mode) => {
    if (m === mode) return;
    setMode(m);
    setRevealed(null);
    if (m === "tutor") goTo(Math.max(0, noteStepAt(steps, time)), false);
    else pauseAt(steps[tutorIndex]?.start ?? 0);
  }, [mode, goTo, steps, time, tutorIndex, pauseAt]);

  const soundStep = useCallback(() => { setRevealed(null); playChord(full.map((n) => n.midi), 0); }, [full]);
  const revealNext = () => {
    if (!full.length) return;
    const n = revealed === null || revealed >= full.length ? 1 : revealed + 1;
    setRevealed(n);
    playNote(full[n - 1].midi, 1.6, 0.6);
  };
  const jump = (i: number) => { if (mode === "tutor") goTo(i); else if (steps[i]) seek(steps[i].start); };
  /** Next place the chord is played (wrapping round). */
  const jumpToChord = (name: string) => {
    const target = chordSteps.find((c) => c.chord === name && c.start > now + 0.2) ?? chordSteps.find((c) => c.chord === name);
    if (!target) return;
    if (mode === "tutor") {
      const i = steps.findIndex((x) => x.start >= target.start - 0.12);
      goTo(i < 0 ? steps.length - 1 : i);
    } else seek(target.start);
  };
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen(); else root.current?.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || el.closest("select,textarea,input:not([type=checkbox]):not([type=range])")) return;
      const k = e.key;
      if (k === "ArrowLeft" || k === "ArrowRight") {
        e.preventDefault();
        const d = k === "ArrowRight" ? 1 : -1;
        if (mode === "tutor") goTo(tutorIndex + d); else player?.skip(5 * d);
      } else if (k === " ") {
        e.preventDefault();
        if (mode === "tutor") soundStep(); else togglePlay();
      } else if (k === "Home" && mode === "tutor") { e.preventDefault(); goTo(0); }
      else if (k === "End" && mode === "tutor") { e.preventDefault(); goTo(steps.length - 1); }
      else if (k.toLowerCase() === "t") switchMode(mode === "tutor" ? "play" : "tutor");
      else if (k.toLowerCase() === "f") toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, goTo, tutorIndex, player, soundStep, togglePlay, steps.length, switchMode, toggleFullscreen]);

  useEffect(() => { activeChip.current?.scrollIntoView({ inline: "center", block: "nearest" }); }, [index, steps]);

  if (s.error) return <div className="space-y-3 p-6"><ErrorText error={s.error} /><Link href="/tutor" className="text-sm underline">Back to Chord Tutor</Link></div>;
  if (!detail || !chords) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;

  const job = s.activeJob("TranscribeNotes");
  if (!song) {
    const last = detail.jobs.find((j) => j.jobType === "TranscribeNotes");
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-bold">{detail.project.title}</h1>
        {job ? <><Spinner /><p className="max-w-lg text-lg text-muted">Listening to the keyboard and bass players. Separating the instruments and writing down every note takes several minutes.</p></>
          : !audioId ? <p className="text-muted">This song has no finished upload. Upload it again from the Chord Tutor page.</p>
          : <>
            <p className="max-w-lg text-muted">{last?.status === "Failed" ? `Note detection failed: ${last.errorMessage ?? "unknown error"}` : "See the actual notes the keyboard and bass players play, on one keyboard. Detecting them takes several minutes."}</p>
            <Button variant="primary" onClick={() => s.startJob("TranscribeNotes", { advancedChords: advanced })}>Detect keyboard and bass notes</Button>
          </>}
        <ErrorText error={s.notice} />
        <Link href={`/tutor/${id}`} className="text-sm text-muted underline">Back to the chords</Link>
      </div>
    );
  }

  const duration = player?.duration || detail.project.durationSeconds || 0;
  const first = Math.max(0, index - TIMELINE);
  return (
    <div ref={root} className="fixed inset-0 flex flex-col overflow-hidden bg-bg text-ink">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2">
        <Link href="/tutor" className="text-sm text-muted hover:text-ink" aria-label="Back to Chord Tutor">←</Link>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{detail.project.title}</h1>
        {chords.key && <span className="rounded-lg bg-accent/15 px-3 py-1 text-lg font-bold text-accent">Key: {pretty(chords.key.tonic)} {chords.key.mode}</span>}
        {detail.project.bpm && <span className="text-sm text-muted">{Math.round(detail.project.bpm)} BPM{detail.project.timeSignature && ` · ${detail.project.timeSignature}`}</span>}
        <Segmented label="Mode" value={mode} onChange={switchMode} options={[["play", "Play along"], ["tutor", "Tutor mode"]]} />
        <Link href={`/tutor/${id}`} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs hover:border-muted">Chords view</Link>
        <Button size="sm" onClick={() => setShowList(!showList)} aria-pressed={showList}>All chords ({vocabulary.length})</Button>
        <Button size="sm" onClick={toggleFullscreen}>Full screen</Button>
      </header>

      {(job || s.notice) && (
        <div className="flex items-center gap-2 border-b border-line bg-surface px-4 py-1.5 text-xs text-muted">
          {job && <><Spinner small /> Detecting the notes again…</>}{s.notice && <span className="text-rose">{s.notice}</span>}
        </div>
      )}

      <section className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.4fr)] items-center gap-4 px-6" style={{ containerType: "size" }}>
        <PlayerNotes player="bass" title="Bass player" notes={shown} chord={chord} flats={flats} off={filter === "keys"} />
        <div className="min-w-0 text-center">
          <div data-testid="current-chord" className={cx("whitespace-nowrap font-extrabold leading-[1.15]", chord ? "text-accent" : "text-muted")}
            style={{ fontSize: `min(40cqh, ${chord && chord.length > 5 ? 5.5 : 9}cqw)` }}>{chord ? pretty(chord) : "—"}</div>
          {info && <p className="mt-2 font-semibold" style={{ fontSize: "clamp(13px, 8cqh, 28px)" }}>{info.notes.map((n) => pretty(n.label)).join(" – ")}{info.roman && <span className="ml-3 text-teal">{info.roman.replace(/b/g, "♭")}</span>}</p>}
          {mode === "tutor" && info && <p className="mt-1 text-muted" style={{ fontSize: "clamp(11px, 5cqh, 17px)" }}>{info.explanation}</p>}
        </div>
        <PlayerNotes player="keys" title="Keyboard player" notes={shown} chord={chord} flats={flats} off={filter === "bass"} />
      </section>

      {showList && (
        <div className="flex max-h-[14vh] shrink-0 flex-wrap gap-1.5 overflow-y-auto border-t border-line bg-surface p-2">
          {vocabulary.map((v) => (
            <button key={v.chord} onClick={() => jumpToChord(v.chord)} title="Go to the next time this chord is played"
              className={cx("rounded-md border px-2.5 py-1 text-sm", v.chord === chord ? "border-accent text-accent" : "border-line hover:border-muted")}>
              <b>{pretty(v.chord)}</b> <span className="text-muted">{v.count}×</span>
            </button>
          ))}
        </div>
      )}

      <div style={{ height: "min(40vh, 27vw)" }} className="shrink-0 border-t-4 border-accent/60 bg-black px-1">
        <NotesPiano notes={shown} range={range} chord={chord} flats={flats} onPress={(m) => playNote(m)} />
      </div>

      <div className="scrollbar-thin flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-surface px-2 py-1.5" aria-label="Step timeline">
        {steps.slice(first, Math.max(0, index) + TIMELINE + 1).map((x) => (
          <button key={x.index} ref={x.index === index ? activeChip : undefined} onClick={() => jump(x.index)} title={formatTime(x.start)}
            className={cx("shrink-0 rounded-md border px-2 py-1 text-xs font-semibold", x.index === index ? "border-accent bg-accent text-accent-ink" : "border-line text-muted hover:text-ink")}>
            {x.notes.filter((n) => n.struck).slice(0, 4).map((n) => pretty(fullName(n.midi, flats))).join(" ") || "held"}{x.notes.filter((n) => n.struck).length > 4 && " +"}
          </button>
        ))}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-2">
        {mode === "play" ? (
          <>
            <Button variant="primary" className="w-28" onClick={togglePlay} disabled={!player}>{player?.playing ? "❚❚ Pause" : "▶ Play"}</Button>
            <Button size="sm" onClick={() => player?.skip(-5)} aria-label="Back 5 seconds">−5 s</Button>
            <Button size="sm" onClick={() => player?.skip(5)} aria-label="Forward 5 seconds">+5 s</Button>
            <span className="font-mono text-sm tabular-nums">{formatTime(time)} / {formatTime(duration)}</span>
            <input type="range" className="min-w-[100px] flex-1" min={0} max={duration || 1} step={0.1} value={time} aria-label="Song position" onChange={(e) => seek(Number(e.target.value))} />
            <label className="flex items-center gap-1 text-sm text-muted">Speed
              <select className="rounded-md border border-line bg-bg px-2 py-1 text-ink" value={speed} onChange={(e) => { const r = Number(e.target.value); setSpeed(r); player?.setTempo(r); }}>
                {[0.5, 0.6, 0.75, 0.9, 1].map((r) => <option key={r} value={r}>{Math.round(r * 100)}%</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <Button onClick={() => goTo(0)} disabled={tutorIndex <= 0} aria-label="First step">⏮</Button>
            <Button variant="primary" onClick={() => goTo(tutorIndex - 1)} disabled={tutorIndex <= 0}>◀ Previous</Button>
            <span className="min-w-[120px] text-center font-mono text-sm tabular-nums" data-testid="step-counter">{tutorIndex + 1} / {steps.length} · {formatTime(step?.start)}</span>
            <Button variant="primary" onClick={() => goTo(tutorIndex + 1)} disabled={tutorIndex >= steps.length - 1}>Next ▶</Button>
            <Button onClick={() => goTo(steps.length - 1)} disabled={tutorIndex >= steps.length - 1} aria-label="Last step">⏭</Button>
            <Button onClick={soundStep}>Sound notes</Button>
            <Button onClick={revealNext}>One note at a time</Button>
            <Button onClick={() => step && playPart(step.start, Math.max(step.end, step.start + 0.35))} disabled={!player}>Hear in song</Button>
            <Segmented label="Step by" value={by} onChange={setBy} options={[["strike", "Every strike"], ["beat", "Every beat"]]} />
            <label className="flex items-center gap-1 text-sm text-muted"><input type="checkbox" checked={autoSound} onChange={(e) => setAutoSound(e.target.checked)} /> Sound on step</label>
          </>
        )}
        <Segmented label="Player" value={filter} onChange={(f) => { setFilter(f); setRevealed(null); }} options={[["both", "Both"], ["keys", "Keyboard"], ["bass", "Bass"]]} />
        <label className="flex items-center gap-1 text-sm text-muted"><input type="checkbox" checked={showHeld} onChange={(e) => { setShowHeld(e.target.checked); setRevealed(null); }} /> Ringing notes</label>
      </footer>
    </div>
  );
}

function PlayerNotes({ player, title, notes, chord, flats, off }: { player: Player; title: string; notes: SoundingNote[]; chord?: string; flats: boolean; off: boolean }) {
  const mine = notes.filter((n) => n.player === player);
  return (
    <div className={cx("min-w-0 text-center", off && "opacity-25")} data-testid={`notes-${player}`}>
      <p className="font-semibold uppercase tracking-wide" style={{ color: PLAYER_COLORS[player], fontSize: "clamp(11px, 5cqh, 18px)" }}>{title}</p>
      <div className="mt-1 flex flex-wrap justify-center gap-x-[1.2cqw] gap-y-1 font-bold leading-tight" style={{ fontSize: `min(${mine.length > 6 ? 11 : 15}cqh, 3.4cqw)` }}>
        {mine.length ? mine.map((n) => (
          <span key={n.midi} className={n.struck ? "" : "text-muted"}>{pretty(fullName(n.midi, flats))}<sub className="ml-0.5 text-[0.5em] text-muted">{degreeIn(n.midi, chord)}</sub></span>
        )) : <span className="text-muted">—</span>}
      </div>
    </div>
  );
}

function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex overflow-hidden rounded-lg border border-line" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} onClick={() => onChange(v)} aria-pressed={value === v} className={cx("px-3 py-1.5 text-sm font-semibold", value === v ? "bg-accent text-accent-ink" : "text-muted hover:text-ink")}>{text}</button>
      ))}
    </div>
  );
}
