"use client";
import { useEffect, useRef, useState } from "react";
import { formatTime } from "@/lib/api";
import { transposeChord } from "@/lib/music";
import { ChordCard } from "../Instruments";
import { Badge, Button, Card, cx, Empty, ErrorText } from "../ui";
import { useStudio } from "./context";

export default function ChordsTab() {
  const s = useStudio();
  const { chords, time, player, chordShift, setChordShift, detail, me } = s;
  const [selected, setSelected] = useState<string | null>(null);
  const [instrument, setInstrument] = useState<"piano" | "guitar" | "both">("both");
  const [useFlats, setUseFlats] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (detail.key?.tonic) setUseFlats(detail.key.tonic.includes("b") || detail.key.tonic === "F"); }, [detail.key]);
  useEffect(() => { activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [time]);

  const list = (chords?.chords ?? []).filter((c) => c.chordName !== "N");
  const current = list.find((c) => time >= c.startSeconds && time < c.endSeconds);
  const shown = selected ?? (current ? current.chordName : list[0]?.chordName);
  const t = (c: string) => transposeChord(c, chordShift, useFlats);
  const analyzing = detail.jobs.some((j) => j.jobType === "Analyze" && (j.status === "Queued" || j.status === "Running"));

  const reanalyze = async () => {
    if (!s.original) return;
    setBusy(true); setError(null);
    try { await s.runJob("Analyze", s.original.audioFileId, { advancedChords: me.plan.advancedChords }); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  let alternatives: { name: string; confidence: number }[] = [];
  try { alternatives = chords?.key?.alternativesJson ? JSON.parse(chords.key.alternativesJson) : []; } catch { /* ignore */ }

  if (!chords?.chords.length) {
    return (
      <Card>
        <Empty>{analyzing ? "Detecting key, tempo and chords…" : "No chords detected yet."}</Empty>
        {!analyzing && <div className="mt-3 text-center"><Button onClick={reanalyze} loading={busy}>Run chord detection</Button></div>}
        <ErrorText error={error} />
      </Card>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <Card title="Song analysis" actions={<Button size="sm" variant="ghost" onClick={reanalyze} loading={busy || analyzing}>Re-analyse</Button>}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Key" value={chords.key ? `${t(chords.key.tonic)} ${chords.key.mode}` : "—"} sub={chords.key ? `${Math.round(chords.key.confidence * 100)}% confidence` : undefined} />
            <Stat label="Tempo" value={detail.project.bpm ? `${Math.round(detail.project.bpm)} BPM` : "—"} />
            <Stat label="Time signature" value={detail.project.timeSignature ?? "—"} />
          </div>
          {alternatives.length > 0 && <p className="mt-2 text-xs text-muted">Other possible keys: {alternatives.map((a) => a.name).join(", ")}</p>}
          {chords.progression.mainProgression && (
            <div className="mt-4">
              <p className="text-xs uppercase tracking-wide text-muted">Main progression ({chords.progression.mainProgressionCount}×)</p>
              <p className="mt-1 text-lg font-semibold">{chords.progression.mainProgression.split(" - ").map(t).join("  →  ")}</p>
              {chords.progression.romanNumerals && (
                <p className="text-sm text-teal">{chords.progression.mainProgression.split(" - ").map((c) => chords.progression.romanNumerals?.[c] ?? "?").join("  →  ")}</p>
              )}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-1.5">
            {chords.progression.uniqueChords.map((c) => (
              <button key={c} onClick={() => setSelected(c)} className={cx("rounded-md border px-2 py-1 text-sm", shown === c ? "border-accent text-accent" : "border-line")}>
                {t(c)} {chords.progression.romanNumerals?.[c] && <span className="text-xs text-muted">{chords.progression.romanNumerals[c]}</span>}
              </button>
            ))}
          </div>
          {chords.progression.extendedHarmonyCount > 0 && <p className="mt-2 text-xs text-violet">{chords.progression.extendedHarmonyCount} extended-harmony chords (9ths/11ths/13ths) detected.</p>}
          {!me.plan.advancedChords && <p className="mt-2 text-xs text-muted">Basic chord vocabulary on the Free plan. Pro detects extended, altered and passing chords.</p>}
        </Card>

        <Card title="Chord sheet (synchronised)" actions={
          <div className="flex items-center gap-1 text-xs">
            <Button size="sm" onClick={() => setChordShift(chordShift - 1)}>♭</Button>
            <span className="w-10 text-center tabular-nums">{chordShift > 0 ? "+" : ""}{chordShift}</span>
            <Button size="sm" onClick={() => setChordShift(chordShift + 1)}>♯</Button>
            <Button size="sm" variant="ghost" onClick={() => setUseFlats(!useFlats)}>{useFlats ? "♭ names" : "♯ names"}</Button>
          </div>}>
          <div className="scrollbar-thin grid max-h-[420px] grid-cols-4 gap-1.5 overflow-y-auto sm:grid-cols-6 md:grid-cols-8">
            {list.map((c) => {
              const active = current?.detectedChordId === c.detectedChordId;
              return (
                <button key={c.detectedChordId} ref={active ? activeRef : undefined}
                  onClick={() => { player.seek(c.startSeconds); setSelected(null); }}
                  className={cx("rounded-md border p-1.5 text-left transition", active ? "border-accent bg-accent/20" : "border-line bg-surface-2/50 hover:border-muted")}
                  title={`${formatTime(c.startSeconds)} · confidence ${Math.round(c.confidence * 100)}%`}>
                  <span className="block truncate font-semibold">{t(c.chordName)}</span>
                  <span className="flex items-center justify-between text-[10px] text-muted">{formatTime(c.startSeconds)}
                    <span className="h-1 w-6 overflow-hidden rounded bg-bg"><span className="block h-full bg-teal" style={{ width: `${c.confidence * 100}%` }} /></span>
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      <div className="space-y-4">
        <Card title={selected ? "Selected chord" : "Now playing"} actions={
          <select className="rounded-md border border-line bg-bg px-2 py-1 text-xs" value={instrument} onChange={(e) => setInstrument(e.target.value as typeof instrument)}>
            <option value="both">Piano + guitar</option><option value="piano">Piano</option><option value="guitar">Guitar</option>
          </select>}>
          {shown ? <ChordCard chord={t(shown)} instrument={instrument} /> : <Empty>Play the song to see chords.</Empty>}
          {selected && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setSelected(null)}>Follow playback</Button>}
        </Card>
        {current && <Badge tone="teal">Confidence {Math.round(current.confidence * 100)}%</Badge>}
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-surface-2/60 p-3">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="text-xl font-semibold">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}
