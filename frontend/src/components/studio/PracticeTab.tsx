"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatTime, SavedLoop } from "@/lib/api";
import { KEYS_12, Metronome, noteIndex, noteName } from "@/lib/music";
import { Badge, Button, Card, cx, ErrorText, inputCls, Slider } from "../ui";
import { trackLabel, useStudio } from "./context";

export default function PracticeTab() {
  const s = useStudio();
  const { player, detail, tempo, setTempo, loop, setLoop, time, chordShift, setChordShift } = s;
  const projectId = detail.project.projectId;
  const bpm = detail.project.bpm ?? 100;
  const [loops, setLoops] = useState<SavedLoop[]>([]);
  const [loopName, setLoopName] = useState("");
  const [a, setA] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadLoops = useCallback(() => { api<SavedLoop[]>(`/api/projects/${projectId}/loops`).then(setLoops).catch(() => {}); }, [projectId]);
  useEffect(loadLoops, [loadLoops]);

  // ---- metronome
  const metro = useRef<Metronome | null>(null);
  const [beat, setBeat] = useState(-1);
  const [metroOn, setMetroOn] = useState(false);
  const [metroBpm, setMetroBpm] = useState(Math.round(bpm));
  const sig = detail.project.timeSignature ?? "4/4";
  const [beatsPerBar, setBeatsPerBar] = useState(sig === "3/4" ? 3 : sig === "6/8" ? 6 : 4);
  const [countIn, setCountIn] = useState(1);
  const [metroVol, setMetroVol] = useState(0.8);
  useEffect(() => {
    const m = new Metronome();
    m.onBeat = setBeat;
    metro.current = m;
    return () => m.stop();
  }, []);
  useEffect(() => { setMetroBpm(Math.round(bpm * tempo)); }, [bpm, tempo]);
  useEffect(() => {
    const m = metro.current!;
    m.bpm = metroBpm; m.beatsPerBar = beatsPerBar; m.volume = metroVol;
  }, [metroBpm, beatsPerBar, metroVol]);
  const toggleMetro = () => {
    const m = metro.current!;
    if (m.running) { m.stop(); setMetroOn(false); } else { m.start(); setMetroOn(true); }
  };
  const playWithCountIn = async () => {
    const m = metro.current!;
    m.bpm = Math.round(bpm * tempo);
    if (loop) player.seek(loop.start);
    await m.countIn(countIn);
    m.bpm = metroBpm;
    player.play();
  };

  // ---- practice session timer
  const startedAt = useRef(Date.now());
  const [notes, setNotes] = useState("");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const saveSession = async () => {
    try {
      await api(`/api/projects/${projectId}/practice-sessions`, { method: "POST", json: {
        durationSeconds: Math.round((Date.now() - startedAt.current) / 1000), tempoPercent: Math.round(tempo * 100), transposeSemitones: chordShift, notes: notes || null } });
      startedAt.current = Date.now();
      setSavedMsg("Practice session saved."); setNotes("");
    } catch (e) { setError((e as Error).message); }
  };

  // ---- transposition
  const source = player.states()[0]?.id ?? s.original?.audioFileId;
  const tonic = detail.key?.tonic;
  const target = tonic ? noteName(noteIndex(tonic) + chordShift, [1, 3, 5, 8, 10].includes(((noteIndex(tonic) + chordShift) % 12 + 12) % 12)) : null;
  const transformed = detail.files.filter((f) => f.audioCategory === "Transformed");
  const pendingTransform = detail.jobs.some((j) => j.jobType === "Transform" && (j.status === "Queued" || j.status === "Running"));
  const render = async () => {
    if (!source) return;
    setBusy(true); setError(null);
    try { await s.runJob("Transform", source, { semitones: chordShift, tempoPercent: 100, format: "wav" }); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const saveLoop = async () => {
    if (!loop) return;
    try {
      await api(`/api/projects/${projectId}/loops`, { method: "POST", json: { name: loopName || `Loop ${formatTime(loop.start)}`, startSeconds: loop.start, endSeconds: loop.end, tempoPercent: Math.round(tempo * 100) } });
      setLoopName(""); loadLoops();
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Tempo (pitch preserved)">
        <div className="mb-3 flex items-baseline gap-3">
          <span className="text-3xl font-bold tabular-nums">{Math.round(bpm * tempo)}</span><span className="text-muted">BPM</span>
          <span className="text-sm text-muted">original {Math.round(bpm)} BPM · {Math.round(tempo * 100)}%</span>
        </div>
        <Slider label="Playback speed" value={Math.round(tempo * 100)} min={50} max={150} onChange={(v) => setTempo(v / 100)} format={(v) => `${v}%`} />
        <div className="mt-2 flex flex-wrap gap-2">
          {[-10, -5, 5, 10].map((d) => <Button key={d} size="sm" onClick={() => setTempo(Math.min(1.5, Math.max(0.5, tempo + d / 100)))}>{d > 0 ? "+" : ""}{d}%</Button>)}
          {[50, 75, 100].map((p) => <Button key={p} size="sm" variant="ghost" onClick={() => setTempo(p / 100)}>{p}%</Button>)}
        </div>
      </Card>

      <Card title="Key transposition">
        <div className="mb-3 flex items-baseline gap-3">
          <span className="text-3xl font-bold">{target ?? "—"}</span>
          <span className="text-sm text-muted">{tonic ? `original ${detail.key?.keyName} · ${chordShift > 0 ? "+" : ""}${chordShift} semitones` : "Key not detected yet"}</span>
        </div>
        <div className="grid grid-cols-6 gap-1 sm:grid-cols-12">
          {KEYS_12.map((k) => {
            const shift = tonic ? ((noteIndex(k) - noteIndex(tonic) + 18) % 12) - 6 : 0;
            return (
              <button key={k} disabled={!tonic} onClick={() => setChordShift(shift)}
                className={cx("rounded-md border py-1.5 text-sm", target && noteIndex(target) === noteIndex(k) ? "border-accent bg-accent/20 text-ink" : "border-line text-muted hover:text-ink")}>{k}</button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setChordShift(Math.max(-6, chordShift - 1))}>− semitone</Button>
          <Button size="sm" onClick={() => setChordShift(Math.min(6, chordShift + 1))}>+ semitone</Button>
          <Button size="sm" variant="primary" onClick={render} loading={busy || pendingTransform} disabled={!chordShift || !source}>
            Render audio in {target ?? "new key"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">Chord symbols transpose instantly. Rendering creates a high-quality pitch-shifted copy (tempo preserved) of “{source ? trackLabel(s.file(source)!) : "—"}”, saved as a new version.</p>
        {transformed.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {transformed.map((f) => (
              <li key={f.audioFileId} className="flex items-center justify-between gap-2">
                <span className="truncate">{trackLabel(f)}</span>
                <Button size="sm" onClick={() => s.setMixIds([f.audioFileId])}>Play this version</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Loop & sections">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setA(time)}>Set A ({a != null ? formatTime(a) : "—"})</Button>
          <Button size="sm" disabled={a == null || time <= (a ?? 0)} onClick={() => { setLoop({ start: a!, end: time }); setA(null); }}>Set B ({formatTime(time)})</Button>
          {loop && <Badge tone="accent">{formatTime(loop.start)} – {formatTime(loop.end)}</Badge>}
          {loop && <Button size="sm" variant="ghost" onClick={() => setLoop(null)}>Clear</Button>}
        </div>
        {loop && (
          <div className="mt-3 flex gap-2">
            <input className={inputCls} placeholder="Section name, e.g. Chorus" value={loopName} onChange={(e) => setLoopName(e.target.value)} />
            <Button variant="primary" onClick={saveLoop}>Save</Button>
          </div>
        )}
        <ul className="mt-3 divide-y divide-line text-sm">
          {loops.map((l) => (
            <li key={l.savedLoopId} className="flex items-center justify-between gap-2 py-2">
              <button className="text-left hover:text-accent" onClick={() => { setLoop({ start: l.startSeconds, end: l.endSeconds }); setTempo(l.tempoPercent / 100); player.seek(l.startSeconds); }}>
                <b>{l.name}</b> <span className="text-muted">{formatTime(l.startSeconds)}–{formatTime(l.endSeconds)} · {l.tempoPercent}%</span>
              </button>
              <button className="text-xs text-muted hover:text-rose" onClick={async () => { await api(`/api/projects/${projectId}/loops/${l.savedLoopId}`, { method: "DELETE" }); loadLoops(); }}>Delete</button>
            </li>
          ))}
          {loops.length === 0 && <li className="py-2 text-muted">Saved sections appear here. Tip: drag on the waveform in the Studio tab to make a loop.</li>}
        </ul>
      </Card>

      <Card title="Metronome & count-in">
        <div className="mb-3 flex items-center gap-2">
          {Array.from({ length: beatsPerBar }, (_, i) => (
            <span key={i} className={cx("h-5 w-5 rounded-full transition", beat === i ? (i === 0 ? "bg-accent scale-125" : "bg-teal scale-110") : "bg-surface-2")} />
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Slider label="BPM" value={metroBpm} min={30} max={260} onChange={setMetroBpm} />
          <Slider label="Click volume" value={metroVol} min={0} max={1} step={0.05} onChange={setMetroVol} format={(v) => `${Math.round(v * 100)}%`} />
          <label className="text-xs text-muted">Time signature
            <select className={inputCls} value={beatsPerBar} onChange={(e) => setBeatsPerBar(Number(e.target.value))}>
              <option value={2}>2/4</option><option value={3}>3/4</option><option value={4}>4/4</option><option value={5}>5/4</option><option value={6}>6/8</option><option value={7}>7/8</option><option value={12}>12/8</option>
            </select>
          </label>
          <label className="text-xs text-muted">Count-in
            <select className={inputCls} value={countIn} onChange={(e) => setCountIn(Number(e.target.value))}>
              <option value={0}>None</option><option value={1}>1 bar</option><option value={2}>2 bars</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant={metroOn ? "danger" : "secondary"} onClick={toggleMetro}>{metroOn ? "Stop metronome" : "Start metronome"}</Button>
          <Button variant="primary" onClick={playWithCountIn}>▶ Play with count-in</Button>
        </div>
      </Card>

      <Card title="Practice log" className="lg:col-span-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={inputCls} placeholder="Notes (what did you work on?)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <Button onClick={saveSession}>Save practice session</Button>
        </div>
        {savedMsg && <p className="mt-2 text-sm text-teal">{savedMsg}</p>}
        <ErrorText error={error} />
      </Card>
    </div>
  );
}
