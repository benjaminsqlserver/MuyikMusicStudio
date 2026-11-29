"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChordSheetButton from "@/components/tutor/ChordSheetButton";
import KeyVersions, { useVersionParam, withVersion } from "@/components/tutor/KeyVersions";
import StagePiano from "@/components/tutor/StagePiano";
import { useStageSong } from "@/components/tutor/useStageSong";
import { Button, cx, ErrorText, Spinner } from "@/components/ui";
import { formatTime, Job } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { playChord, playNote } from "@/lib/music";
import { chordInfo, chordVocabulary, pretty, stageNotes, stepIndexAt, toSteps } from "@/lib/tutor";

type Mode = "play" | "tutor";

/** Detecting the played notes also separates the instruments and refreshes the chords. */
const isAccurate = (j: Job) => j.jobType === "TranscribeNotes" || /"isolateInstruments"\s*:\s*true/.test(j.parametersJson ?? "");

export default function TutorStagePage() {
  const { me, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && !me) router.replace("/login"); }, [loading, me, router]);
  if (loading || !me) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;
  return <Stage advanced={me.plan.advancedChords} />;
}

function Stage({ advanced }: { advanced: boolean }) {
  const { id } = useParams<{ id: string }>();
  const version = useVersionParam();
  const { detail, jobs, chords: data, error, notice, time, player, audioId, activeJob: jobOf, togglePlay, seek, pauseAt, playPart, startJob } = useStageSong(id, false, false, version);
  const activeJob = jobOf("Analyze") ?? jobOf("TranscribeNotes");
  const [mode, setMode] = useState<Mode>("play");
  const [tutorTime, setTutorTime] = useState(0);      // tutor position is a time, so it survives a re-analysis
  const [revealed, setRevealed] = useState<number | null>(null);  // how many notes are shown (null = all)
  const [speed, setSpeed] = useState(1);
  const [showBass, setShowBass] = useState(true);
  const [autoSound, setAutoSound] = useState(true);
  const [showList, setShowList] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const activeChip = useRef<HTMLButtonElement>(null);

  const steps = useMemo(() => toSteps(data?.chords ?? []), [data]);
  const vocabulary = useMemo(() => chordVocabulary(steps), [steps]);

  const liveIndex = stepIndexAt(steps, time);
  const live = liveIndex >= 0 && time < steps[liveIndex].end ? steps[liveIndex] : undefined;
  const tutorIndex = steps.length ? Math.max(0, stepIndexAt(steps, tutorTime)) : -1;
  const index = mode === "tutor" ? tutorIndex : liveIndex;
  const current = mode === "tutor" ? steps[tutorIndex] : live;
  const chord = current?.chord;
  const info = useMemo(() => (chord ? chordInfo(chord, data) : null), [chord, data]);
  const allNotes = useMemo(() => (chord ? stageNotes(chord, showBass) : []), [chord, showBass]);
  const notes = mode === "tutor" && revealed !== null ? allNotes.slice(0, revealed) : allNotes;
  const prev = index > 0 ? steps[index - 1] : undefined;
  const next = steps[index + 1];

  // ---------------------------------------------------------------- tutor actions

  const goTo = useCallback((i: number, sound = true) => {
    const target = steps[Math.max(0, Math.min(i, steps.length - 1))];
    if (!target) return;
    pauseAt(target.start);
    setTutorTime(target.start);
    setRevealed(null);
    if (sound && autoSound) playChord(stageNotes(target.chord, showBass).map((n) => n.midi), 0.02);
  }, [steps, pauseAt, autoSound, showBass]);

  const switchMode = useCallback((m: Mode) => {
    if (m === mode) return;
    setMode(m);
    setRevealed(null);
    if (m === "tutor") goTo(Math.max(0, liveIndex), false);
    else pauseAt(steps[tutorIndex]?.start ?? 0);
  }, [mode, pauseAt, goTo, liveIndex, steps, tutorIndex]);

  const hearInSong = () => { if (current) playPart(current.start, current.end); };
  const revealNext = () => {
    const n = revealed === null || revealed >= allNotes.length ? 1 : revealed + 1;
    setRevealed(n);
    playNote(allNotes[n - 1].midi, 1.6, 0.6);
  };
  const soundChord = useCallback(() => { setRevealed(null); playChord(allNotes.map((n) => n.midi), 0.02); }, [allNotes]);
  const jump = (i: number) => {
    if (mode === "tutor") goTo(i);
    else seek(steps[i].start);
  };
  /** Jumps to the next place this chord is played (wrapping round). */
  const jumpToChord = (name: string) => {
    const i = steps.findIndex((s) => s.chord === name && s.index > index);
    jump(i >= 0 ? i : steps.findIndex((s) => s.chord === name));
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
        if (mode === "tutor") soundChord(); else togglePlay();
      } else if (k === "Home" && mode === "tutor") { e.preventDefault(); goTo(0); }
      else if (k === "End" && mode === "tutor") { e.preventDefault(); goTo(steps.length - 1); }
      else if (k.toLowerCase() === "t") switchMode(mode === "tutor" ? "play" : "tutor");
      else if (k.toLowerCase() === "f") toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, goTo, tutorIndex, player, soundChord, togglePlay, steps.length, switchMode, toggleFullscreen]);

  useEffect(() => { activeChip.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }); }, [index, steps]);

  // ---------------------------------------------------------------- render

  if (error) return <div className="space-y-3 p-6"><ErrorText error={error} /><Link href="/tutor" className="text-sm underline">Back to Chord Tutor</Link></div>;
  if (!detail || !data) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;

  const chartJob = (j: Job) => (j.jobType === "Analyze" || j.jobType === "TranscribeNotes") && j.status === "Completed";
  // A key version starts with the original's chart moved to its key, so it is as accurate as the original's until it is detected again.
  const finished = (jobs.some(chartJob) ? jobs : detail.jobs.filter((j) => j.inputAudioFileId === detail.project.originalAudioFileId)).filter(chartJob)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  const accurate = finished.length > 0 && isAccurate(finished[0]);
  const failed = jobs.find((j) => j.jobType === "Analyze");
  const duration = player?.duration || detail.project.durationSeconds || 0;

  if (!steps.length) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-bold">{detail.project.title}</h1>
        {activeJob ? <><Spinner /><p className="text-lg text-muted">Detecting the key and chords…</p></>
          : !audioId ? <p className="text-muted">This song has no finished upload. Upload it again from the Chord Tutor page.</p>
          : <>
            <p className="text-muted">{failed?.status === "Failed" ? `Detection failed: ${failed.errorMessage ?? "unknown error"}` : "No chords have been detected for this song yet."}</p>
            <Button variant="primary" onClick={() => startJob("Analyze", { advancedChords: advanced, isolateInstruments: false })}>Detect chords</Button>
          </>}
        <ErrorText error={notice} />
        <Link href="/tutor" className="text-sm text-muted underline">Back to Chord Tutor</Link>
      </div>
    );
  }

  return (
    <div ref={root} className="fixed inset-0 flex flex-col overflow-hidden bg-bg text-ink">
      {/* Header: song, key, mode */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2">
        <Link href="/tutor" className="text-sm text-muted hover:text-ink" aria-label="Back to Chord Tutor">←</Link>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{detail.project.title}</h1>
        {data.key && <span className="rounded-lg bg-accent/15 px-3 py-1 text-lg font-bold text-accent" title={`${Math.round(data.key.confidence * 100)}% confidence`}>Key: {pretty(data.key.tonic)} {data.key.mode}</span>}
        {detail.project.bpm && <span className="text-sm text-muted">{Math.round(detail.project.bpm)} BPM{detail.project.timeSignature && ` · ${detail.project.timeSignature}`}</span>}
        <KeyVersions projectId={id} version={version} />
        <div className="flex overflow-hidden rounded-lg border border-line" role="group" aria-label="Mode">
          {(["play", "tutor"] as Mode[]).map((m) => (
            <button key={m} onClick={() => switchMode(m)} aria-pressed={mode === m}
              className={cx("px-4 py-1.5 text-sm font-semibold", mode === m ? "bg-accent text-accent-ink" : "text-muted hover:text-ink")}>{m === "play" ? "Play along" : "Tutor mode"}</button>
          ))}
        </div>
        <Link href={withVersion(`/tutor/${id}/played`, version)} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs hover:border-muted">Played chords</Link>
        <Link href={withVersion(`/tutor/${id}/notes`, version)} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs hover:border-muted">Actual notes</Link>
        <ChordSheetButton projectId={id} audioFileId={audioId} originalAudioFileId={detail.project.originalAudioFileId} source="audio" beatSeconds={detail.project.bpm ? 60 / detail.project.bpm : undefined} />
        <Button size="sm" onClick={() => setShowList(!showList)} aria-pressed={showList}>All chords ({vocabulary.length})</Button>
        <Button size="sm" onClick={toggleFullscreen}>Full screen</Button>
      </header>

      {(activeJob || !accurate || notice) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-1.5 text-xs text-muted">
          {activeJob ? <><Spinner small /> {isAccurate(activeJob) ? "Removing vocals and drums for a more accurate chart. This takes several minutes; you can use the quick chart meanwhile." : "Detecting chords…"}</>
            : !accurate && <>Quick chart. <button className="underline hover:text-ink" onClick={() => startJob("Analyze", { advancedChords: advanced, isolateInstruments: true })}>Run high-accuracy detection</button> (several minutes).</>}
          {notice && <span className="text-rose">{notice}</span>}
        </div>
      )}

      {/* Chord name */}
      <section className="flex min-h-0 flex-1 items-center gap-4 px-6" style={{ containerType: "size" }}>
        <NeighbourChord label="Previous" chord={prev?.chord} />
        <div className="min-w-0 flex-1 text-center" aria-live={mode === "tutor" ? "polite" : "off"}>
          <div data-testid="current-chord" className={cx("whitespace-nowrap font-extrabold leading-[1.15]", chord ? "text-accent" : "text-muted")}
            style={{ fontSize: `min(46cqh, ${chord && chord.length > 6 ? 9 : 14}cqw)` }}>{chord ? pretty(chord) : "—"}</div>
          {info && (
            <>
              <p className="mt-2 font-semibold" style={{ fontSize: "clamp(14px, 9cqh, 36px)" }}>
                {info.notes.map((n) => pretty(n.label)).join(" – ")}{info.roman && <span className="ml-4 text-teal">{info.roman.replace(/b/g, "♭")}</span>}
              </p>
              {mode === "tutor" && <p className="mt-1 text-muted" style={{ fontSize: "clamp(12px, 5.5cqh, 20px)" }}>{info.fullName}. {info.explanation}</p>}
            </>
          )}
        </div>
        <NeighbourChord label="Next" chord={next?.chord} />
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

      {/* Keyboard */}
      <div style={{ height: "min(38vh, 27vw)" }} className="shrink-0 border-t-4 border-accent/60 bg-black px-1"><StagePiano notes={notes} onPress={(m) => playNote(m)} /></div>

      {/* Chord timeline */}
      <div className="scrollbar-thin flex gap-1 overflow-x-auto border-t border-line bg-surface px-2 py-1.5" aria-label="Chord timeline">
        {steps.map((s) => (
          <button key={s.index} ref={s.index === index ? activeChip : undefined} onClick={() => jump(s.index)} title={`${formatTime(s.start)} · confidence ${Math.round(s.confidence * 100)}%`}
            className={cx("shrink-0 rounded-md border px-2.5 py-1 text-sm font-semibold", s === current ? "border-accent bg-accent text-accent-ink" : "border-line text-muted hover:text-ink",
              s.confidence < 0.6 && s !== current && "border-dashed opacity-70")}>{pretty(s.chord)}</button>
        ))}
      </div>

      {/* Controls */}
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-2">
        {mode === "play" ? (
          <>
            <Button variant="primary" className="w-28" onClick={togglePlay} disabled={!player}>{player?.playing ? "❚❚ Pause" : "▶ Play"}</Button>
            <Button size="sm" onClick={() => player?.skip(-5)} aria-label="Back 5 seconds">−5 s</Button>
            <Button size="sm" onClick={() => player?.skip(5)} aria-label="Forward 5 seconds">+5 s</Button>
            <span className="font-mono text-sm tabular-nums">{formatTime(time)} / {formatTime(duration)}</span>
            <input type="range" className="min-w-[120px] flex-1" min={0} max={duration || 1} step={0.1} value={time} aria-label="Song position"
              onChange={(e) => seek(Number(e.target.value))} />
            <label className="flex items-center gap-1 text-sm text-muted">Speed
              <select className="rounded-md border border-line bg-bg px-2 py-1 text-ink" value={speed} onChange={(e) => { const r = Number(e.target.value); setSpeed(r); player?.setTempo(r); }}>
                {[0.5, 0.6, 0.75, 0.9, 1].map((r) => <option key={r} value={r}>{Math.round(r * 100)}%</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <Button onClick={() => goTo(0)} disabled={tutorIndex <= 0} aria-label="First chord">⏮</Button>
            <Button variant="primary" onClick={() => goTo(tutorIndex - 1)} disabled={tutorIndex <= 0}>◀ Previous chord</Button>
            <span className="min-w-[110px] text-center font-mono text-sm tabular-nums" data-testid="step-counter">{tutorIndex + 1} / {steps.length} · {formatTime(current?.start)}</span>
            <Button variant="primary" onClick={() => goTo(tutorIndex + 1)} disabled={tutorIndex >= steps.length - 1}>Next chord ▶</Button>
            <Button onClick={() => goTo(steps.length - 1)} disabled={tutorIndex >= steps.length - 1} aria-label="Last chord">⏭</Button>
            <span className="mx-1 h-6 w-px bg-line" />
            <Button onClick={soundChord}>Sound chord</Button>
            <Button onClick={revealNext}>One note at a time</Button>
            <Button onClick={hearInSong} disabled={!player}>Hear in song</Button>
            <label className="flex items-center gap-1 text-sm text-muted"><input type="checkbox" checked={autoSound} onChange={(e) => setAutoSound(e.target.checked)} /> Sound on step</label>
          </>
        )}
        <label className="flex items-center gap-1 text-sm text-muted"><input type="checkbox" checked={showBass} onChange={(e) => setShowBass(e.target.checked)} /> Left-hand bass</label>
      </footer>
    </div>
  );
}

function NeighbourChord({ label, chord }: { label: string; chord?: string }) {
  return (
    <div className="hidden w-[15vw] shrink-0 text-center sm:block">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="truncate font-bold text-ink/70" style={{ fontSize: "clamp(18px, 2.6vw, 44px)" }}>{chord ? pretty(chord) : "—"}</p>
    </div>
  );
}
