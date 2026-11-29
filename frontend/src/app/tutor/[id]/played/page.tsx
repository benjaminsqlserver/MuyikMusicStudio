"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import NotesPiano from "@/components/tutor/NotesPiano";
import ChordSheetButton from "@/components/tutor/ChordSheetButton";
import KeyVersions, { useVersionParam, withVersion } from "@/components/tutor/KeyVersions";
import { PlayerNotes, Segmented } from "@/components/tutor/StageParts";
import { Mix, useStageSong } from "@/components/tutor/useStageSong";
import { Button, cx, ErrorText, Spinner } from "@/components/ui";
import { downloadFile, formatTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { playChord, playNote } from "@/lib/music";
import { buildSteps, fullName, Granularity, keyboardRange, noteStepAt, PlayerFilter, SoundingNote, soundingAt, tagged } from "@/lib/notes";
import { ChordStep, chordSteps, PlayedChord, playedVocabulary, romanOf, withChords } from "@/lib/playedChords";
import { explainChord, pretty } from "@/lib/tutor";

type Mode = "play" | "tutor";
type StepBy = "chord" | Granularity;
const MIXES: [Mix, string][] = [["full", "Full song"], ["both", "Bass + keyboard"], ["bass", "Bass only"], ["keys", "Keyboard only"]];
/** Steps drawn either side of the current one; a song can have well over a thousand. */
const TIMELINE = 24;

export default function PlayedChordsPage() {
  const { me, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && !me) router.replace("/login"); }, [loading, me, router]);
  if (loading || !me) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;
  return <Stage advanced={me.plan.advancedChords} />;
}

function Stage({ advanced }: { advanced: boolean }) {
  const { id } = useParams<{ id: string }>();
  const version = useVersionParam();
  const s = useStageSong(id, true, true, version);
  const { detail, chords, notes, player, time, audioId, hasParts, mix, setMix, togglePlay, seek, pauseAt, playPart } = s;
  const [mode, setMode] = useState<Mode>("play");
  const [tutorTime, setTutorTime] = useState(0);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [filter, setFilter] = useState<PlayerFilter>("both");
  const [by, setBy] = useState<StepBy>("chord");
  const [slashNames, setSlashNames] = useState(false);
  const [autoSound, setAutoSound] = useState(true);
  const [showList, setShowList] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const activeChip = useRef<HTMLButtonElement>(null);

  const song = notes?.notes;
  const key = chords?.key;
  const flats = !!key && (key.tonic.includes("b") || ["F major", "D minor", "G minor", "C minor", "F minor"].includes(key.keyName));
  const changes = useMemo(() => chordSteps(song, flats), [song, flats]);
  // The chord always comes from both players; the Show switch only hides one of them.
  const steps: ChordStep[] = useMemo(() => (by === "chord" ? changes : withChords(buildSteps(song, "both", by), flats)), [by, changes, song, flats]);
  const all = useMemo(() => tagged(song, "both"), [song]);
  const range = useMemo(() => keyboardRange(song), [song]);
  const vocabulary = useMemo(() => playedVocabulary(changes), [changes]);

  const tutorIndex = steps.length ? Math.max(0, noteStepAt(steps, tutorTime)) : -1;
  const index = mode === "tutor" ? tutorIndex : noteStepAt(steps, time);
  const step = index >= 0 ? steps[index] : undefined;
  const chord = step && (mode === "tutor" || time < step.end) ? step.chord : null;
  const prev = index > 0 ? steps[index - 1] : undefined;
  const next = steps[index + 1];
  const title = (c: PlayedChord) => (slashNames && c.alias) || c.name;

  const sounding: SoundingNote[] = mode === "tutor" ? step?.notes ?? [] : soundingAt(all, time);
  const full = sounding.filter((n) => filter === "both" || n.player === filter);
  const shown = mode === "tutor" && revealed !== null ? full.slice(0, revealed) : full;

  const goTo = useCallback((i: number, sound = true) => {
    const t = steps[Math.max(0, Math.min(i, steps.length - 1))];
    if (!t) return;
    pauseAt(t.start);
    setTutorTime(t.start);
    setRevealed(null);
    if (sound && autoSound) playChord(t.notes.filter((n) => n.struck && (filter === "both" || n.player === filter)).map((n) => n.midi), 0);
  }, [steps, pauseAt, autoSound, filter]);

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
    const now = mode === "tutor" ? step?.start ?? 0 : time;
    const target = changes.find((c) => c.chord?.name === name && c.start > now + 0.2) ?? changes.find((c) => c.chord?.name === name);
    if (!target) return;
    if (mode === "tutor") {
      const i = steps.findIndex((x) => x.start >= target.start - 0.05);
      goTo(i < 0 ? steps.length - 1 : i);
    } else seek(target.start);
  };
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen(); else root.current?.requestFullscreen().catch(() => {});
  }, []);
  const download = async () => {
    setDownloading(true);
    setDownloadError(null);
    try { await downloadFile(`/api/projects/${id}/notes/export${version ? `?audioFileId=${version}` : ""}`, "notes.xlsx"); } catch (e) { setDownloadError((e as Error).message); } finally { setDownloading(false); }
  };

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
      else if (k.toLowerCase() === "m" && hasParts) setMix(mix === "full" ? "both" : "full");
      else if (k.toLowerCase() === "f") toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, goTo, tutorIndex, player, soundStep, togglePlay, steps.length, switchMode, toggleFullscreen, hasParts, mix, setMix]);

  useEffect(() => { activeChip.current?.scrollIntoView({ inline: "center", block: "nearest" }); }, [index, steps]);

  if (s.error) return <div className="space-y-3 p-6"><ErrorText error={s.error} /><Link href="/tutor" className="text-sm underline">Back to Chord Tutor</Link></div>;
  if (!detail || !chords) return <div className="flex h-screen items-center justify-center text-muted"><Spinner /></div>;

  const job = s.activeJob("TranscribeNotes");
  const last = s.jobs.find((j) => j.jobType === "TranscribeNotes");
  if (!song) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-bold">{detail.project.title}</h1>
        {job ? <><Spinner /><p className="max-w-lg text-lg text-muted">Listening to the bass and keyboard players. Separating the instruments and writing down every note takes several minutes.</p></>
          : !audioId ? <p className="text-muted">This song has no finished upload. Upload it again from the Chord Tutor page.</p>
          : <>
            <p className="max-w-lg text-muted">{last?.status === "Failed" ? `Note detection failed: ${last.errorMessage ?? "unknown error"}` : "The chords on this page are named from the notes the bass and keyboard players really play. Detecting those notes takes several minutes."}</p>
            <Button variant="primary" onClick={() => s.startJob("TranscribeNotes", { advancedChords: advanced })}>Detect bass and keyboard notes</Button>
          </>}
        <ErrorText error={s.notice} />
        <Link href={withVersion(`/tutor/${id}`, version)} className="text-sm text-muted underline">See the quick chart instead</Link>
        <KeyVersions projectId={id} version={version} />
      </div>
    );
  }

  const duration = player?.duration || detail.project.durationSeconds || 0;
  const first = Math.max(0, index - TIMELINE);
  const lowest = mode === "tutor" && chord ? step?.notes.find((n) => n.midi === chord.rootMidi) : undefined;
  const numeral = chord && key ? romanOf(chord, key.tonic) : "";
  return (
    <div ref={root} className="fixed inset-0 flex flex-col overflow-hidden bg-bg text-ink">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2">
        <Link href="/tutor" className="text-sm text-muted hover:text-ink" aria-label="Back to Chord Tutor">←</Link>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{detail.project.title}</h1>
        {key && <span className="rounded-lg bg-accent/15 px-3 py-1 text-lg font-bold text-accent">Key: {pretty(key.tonic)} {key.mode}</span>}
        {detail.project.bpm && <span className="text-sm text-muted">{Math.round(detail.project.bpm)} BPM{detail.project.timeSignature && ` · ${detail.project.timeSignature}`}</span>}
        <KeyVersions projectId={id} version={version} />
        <Segmented label="Mode" value={mode} onChange={switchMode} options={[["play", "Play along"], ["tutor", "Tutor mode"]]} />
        <Button size="sm" onClick={download} loading={downloading} title="Time, bass notes and piano/keyboard notes">Download Excel</Button>
        <ChordSheetButton projectId={id} audioFileId={audioId} originalAudioFileId={detail.project.originalAudioFileId} source="played" beatSeconds={detail.project.bpm ? 60 / detail.project.bpm : undefined}
          chords={() => changes.flatMap((c) => (c.chord ? [{ start: c.start, end: c.end, name: title(c.chord) }] : []))} />
        <Link href={withVersion(`/tutor/${id}/notes`, version)} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs hover:border-muted">Actual notes</Link>
        <Button size="sm" onClick={() => setShowList(!showList)} aria-pressed={showList}>All chords ({vocabulary.length})</Button>
        <Button size="sm" onClick={toggleFullscreen}>Full screen</Button>
      </header>

      {(job || s.notice || downloadError || !hasParts) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-1.5 text-xs text-muted" data-testid="banner">
          {job ? <><Spinner small /> {/"partsOnly"\s*:\s*true/.test(job.parametersJson) ? "Separating the bass and keyboard so that you can hear them alone. This takes several minutes; you can carry on meanwhile." : "Detecting the notes again…"}</>
            : !hasParts && <>{last?.status === "Failed" && <span className="text-rose">Separating the instruments failed: {last.errorMessage ?? "unknown error"}.</span>} To hear only the bass and keyboard, their audio has to be separated once for this song. <button className="underline hover:text-ink" onClick={() => s.startJob("TranscribeNotes", { partsOnly: true })}>Separate bass and keyboard</button> (several minutes).</>}
          {s.notice && <span className="text-rose">{s.notice}</span>}
          {downloadError && <span className="text-rose">{downloadError}</span>}
        </div>
      )}

      <section className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.2fr)] items-center gap-4 px-6" style={{ containerType: "size" }}>
        <PlayerNotes player="bass" title="Bass player" notes={shown} chord={chord?.root} flats={flats} off={filter === "keys"} />
        <div className="min-w-0 text-center" aria-live={mode === "tutor" ? "polite" : "off"}>
          <div data-testid="current-chord" className={cx("whitespace-nowrap font-extrabold leading-[1.15]", chord ? "text-accent" : "text-muted")}
            style={{ fontSize: `min(38cqh, ${chord ? Math.min(11, 42 / title(chord).length + 1.2).toFixed(2) : 11}cqw)` }}>{chord ? title(chord) : "—"}</div>
          {chord && (
            <>
              {chord.alias && <p className="font-semibold text-muted" data-testid="alias" style={{ fontSize: "clamp(12px, 7cqh, 24px)" }}>also called <span className="text-ink">{slashNames ? chord.name : chord.alias}</span></p>}
              <p className="mt-1 font-semibold" style={{ fontSize: "clamp(13px, 8cqh, 28px)" }}>{chord.tones.map((t) => t.label).join(" – ")}{numeral && <span className="ml-3 text-teal">{numeral}</span>}</p>
              {mode === "tutor" && (
                <p className="mt-1 text-muted" style={{ fontSize: "clamp(11px, 5cqh, 17px)" }}>
                  {lowest && `Lowest note: ${pretty(fullName(lowest.midi, flats))} (${lowest.player === "bass" ? "bass" : "keyboard"}), so the chord is named from ${pretty(chord.root)}.`}
                  {key && chord.quality !== "(single note)" && !chord.alias && ["", "m", "7", "maj7", "m7", "dim", "dim7", "m7♭5", "add9", "9", "maj9", "m9", "6", "m6", "sus4", "sus2", "7sus4", "aug"].includes(chord.quality)
                    && ` ${explainChord(chord.root, chord.quality.replace("♭", "b"), key.tonic, key.mode)}`}
                </p>
              )}
              {mode === "play" && <p className="mt-1 text-muted" style={{ fontSize: "clamp(11px, 5.5cqh, 18px)" }}>{prev?.chord && <>{title(prev.chord)} ← </>}now{next?.chord && <> → <b className="text-ink">{title(next.chord)}</b></>}</p>}
            </>
          )}
        </div>
        <PlayerNotes player="keys" title="Keyboard player" notes={shown} chord={chord?.root} flats={flats} off={filter === "bass"} />
      </section>

      {showList && (
        <div className="flex max-h-[14vh] shrink-0 flex-wrap gap-1.5 overflow-y-auto border-t border-line bg-surface p-2">
          {vocabulary.map((v) => (
            <button key={v.name} onClick={() => jumpToChord(v.name)} title="Go to the next time this chord is played"
              className={cx("rounded-md border px-2.5 py-1 text-sm", v.name === chord?.name ? "border-accent text-accent" : "border-line hover:border-muted")}>
              <b>{(slashNames && v.alias) || v.name}</b> <span className="text-muted">{v.count}×</span>
            </button>
          ))}
        </div>
      )}

      <div style={{ height: showList ? "min(26vh, 27vw)" : "min(38vh, 27vw)" }} className="shrink-0 border-t-4 border-accent/60 bg-black px-1">
        <NotesPiano notes={shown} range={range} chord={chord?.root} flats={flats} onPress={(m) => playNote(m)} />
      </div>

      <div className="scrollbar-thin flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-surface px-2 py-1.5" aria-label="Chord timeline">
        {steps.slice(first, Math.max(0, index) + TIMELINE + 1).map((x) => (
          <button key={x.index} ref={x.index === index ? activeChip : undefined} onClick={() => jump(x.index)} title={`${formatTime(x.start)} · ${x.notes.map((n) => pretty(fullName(n.midi, flats))).join(" ")}`}
            className={cx("shrink-0 rounded-md border px-2.5 py-1 text-sm font-semibold", x.index === index ? "border-accent bg-accent text-accent-ink" : "border-line text-muted hover:text-ink")}>
            {x.chord ? title(x.chord).replace(" (single note)", "·") : "—"}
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
            <label className="flex items-center gap-1 text-sm text-muted"><input type="checkbox" checked={autoSound} onChange={(e) => setAutoSound(e.target.checked)} /> Sound on step</label>
          </>
        )}
        <span className="flex items-center gap-1.5 text-sm text-muted">Hear <Segmented label="Hear" value={hasParts ? mix : "full"} onChange={setMix} options={MIXES} disabled={!hasParts}
          title={hasParts ? "Mutes every other instrument and the singing" : "Separate the bass and keyboard first"} /></span>
        <span className="flex items-center gap-1.5 text-sm text-muted">Show <Segmented label="Show" value={filter} onChange={(f) => { setFilter(f); setRevealed(null); }} options={[["both", "Both"], ["bass", "Bass"], ["keys", "Keyboard"]]} /></span>
        <span className="flex items-center gap-1.5 text-sm text-muted">Step by <Segmented label="Step by" value={by} onChange={(v) => { setBy(v); setRevealed(null); }} options={[["chord", "Chord"], ["beat", "Beat"], ["strike", "Strike"]]} /></span>
        <label className="flex items-center gap-1 text-sm text-muted" title="E–G–C is Em♯5 when named from its lowest note, C/E as a slash chord"><input type="checkbox" checked={slashNames} onChange={(e) => setSlashNames(e.target.checked)} /> Slash names</label>
      </footer>
    </div>
  );
}
