"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Button, Card, cx, ErrorText, Field, inputCls, Spinner } from "@/components/ui";
import { formatBytes } from "@/lib/api";
import { midiName, ParsedSheet, Part, parseNotesWorkbook, rowsToSong, Song, songToMidi } from "@/lib/excelMidi";
import { SongPlayer, SoundSource } from "@/lib/midiPlayer";

export default function MidiPage() {
  return <AppShell><ExcelToMidi /></AppShell>;
}

const COLORS: Record<Part, string> = { bass: "#f0657a", piano: "#2fd3b5" };
const LABEL: Record<Part, string> = { bass: "Bass guitar", piano: "Piano" };
const WINDOW = 8; // seconds shown in the piano roll

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

function ExcelToMidi() {
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [drag, setDrag] = useState(false);
  const [bpm, setBpm] = useState(120);
  const input = useRef<HTMLInputElement>(null);

  const song = useMemo<Song | null>(() => (sheet && sheet.rows.length ? rowsToSong(sheet.rows) : null), [sheet]);
  const title = file?.name.replace(/\.[^.]+$/, "").replace(/\s*-\s*notes$/i, "").trim() || "Notes";

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { setError("Please choose an Excel workbook (.xlsx). Older .xls files can be saved as .xlsx from Excel or LibreOffice."); return; }
    setError(null);
    setReading(true);
    setFile(f);
    setSheet(null);
    try {
      const parsed = await parseNotesWorkbook(await f.arrayBuffer());
      if (!parsed.rows.length) throw new Error("No notes were found. The sheet needs the columns Time, Bass notes and Piano/Keyboard notes, with note names such as C3 or F#4.");
      setSheet(parsed);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  };

  const download = () => {
    if (!song) return;
    const blob = new Blob([songToMidi(song, bpm, title) as BlobPart], { type: "audio/midi" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `${title}.mid` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const counts = song && { bass: song.notes.filter((n) => n.part === "bass").length, piano: song.notes.filter((n) => n.part === "piano").length };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Excel to MIDI</h1>
        <p className="text-sm text-muted">Upload an Excel sheet with the columns <b>Time</b>, <b>Bass notes</b> and <b>Piano/Keyboard notes</b>. The bass notes are played on bass guitar and the piano/keyboard notes on piano. Listen here, then download the MIDI file.</p>
      </div>

      <Card title="Notes sheet">
        <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void pick(e.dataTransfer.files[0]); }} onClick={() => input.current?.click()}
          className={cx("cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition", drag ? "border-accent bg-accent/5" : "border-line hover:border-muted")}>
          <input ref={input} type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          {reading ? <p className="text-muted"><Spinner small /> Reading {file?.name}…</p>
            : file ? <p><b>{file.name}</b> <span className="text-muted">· {formatBytes(file.size)} · click to choose another</span></p>
              : <p className="text-muted">Drop an Excel file (.xlsx) here or click to browse</p>}
        </div>
        <details className="mt-3 text-xs text-muted">
          <summary className="cursor-pointer">What the sheet should look like</summary>
          <table className="mt-2 border-collapse font-mono">
            <thead><tr>{["Time", "Bass notes", "Piano/Keyboard notes"].map((h) => <th key={h} className="border border-line px-2 py-1 text-left text-ink">{h}</th>)}</tr></thead>
            <tbody>
              {[["00:00.56", "A#1", ""], ["00:02.10", "C2", "C3, E4, G4"], ["00:03.75", "", "Bb3, D4, F4"]].map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i} className="border border-line px-2 py-1">{c}</td>)}</tr>)}
            </tbody>
          </table>
          <p className="mt-2">Time can be an Excel time (mm:ss.00), seconds (e.g. 75.5) or text such as 1:15.5. Notes are names with an octave (middle C = C4); sharps (#) and flats (b) both work; several notes are separated by commas. Each row is the moment the notes are struck: a note keeps sounding until that instrument plays again. The sheet the <i>Played chords</i> page downloads works as it is.</p>
        </details>
        <div className="mt-3"><ErrorText error={error} /></div>
      </Card>

      {sheet && song && counts && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">{sheet.rows.length} rows</Badge>
            <Badge tone="rose">{counts.bass} bass notes</Badge>
            <Badge tone="teal">{counts.piano} piano notes</Badge>
            <Badge>{clock(song.duration)} long</Badge>
            {sheet.warnings.length > 0 && <Badge tone="violet">{sheet.warnings.length} warning{sheet.warnings.length > 1 ? "s" : ""}</Badge>}
          </div>
          {sheet.warnings.length > 0 && (
            <details className="rounded-lg border border-violet/30 bg-violet/5 p-3 text-sm">
              <summary className="cursor-pointer text-violet">Some cells were skipped</summary>
              <ul className="mt-2 max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-muted">
                {sheet.warnings.slice(0, 200).map((w, i) => <li key={i}>{w}</li>)}
                {sheet.warnings.length > 200 && <li>…and {sheet.warnings.length - 200} more</li>}
              </ul>
            </details>
          )}
          <Player key={file?.name + String(file?.lastModified)} song={song} />
          <Card title="MIDI file">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-40">
                <Field label="Tempo (BPM)" hint="Beat grid in DAWs; timing is unchanged">
                  <input type="number" className={inputCls} min={20} max={300} value={bpm} onChange={(e) => setBpm(Math.max(20, Math.min(300, Number(e.target.value) || 120)))} />
                </Field>
              </div>
              <Button variant="primary" onClick={download}>Download MIDI</Button>
              <p className="text-xs text-muted">Track 1 Piano (General MIDI program 1, Acoustic Grand Piano, channel 1) · Track 2 Bass guitar (program 34, Electric Bass finger, channel 2)</p>
            </div>
          </Card>
          <Preview sheet={sheet} />
        </>
      )}
    </div>
  );
}

function Player({ song }: { song: Song }) {
  const player = useRef<SongPlayer | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [loading, setLoading] = useState<{ done: number; total: number } | null>({ done: 0, total: 1 });
  const [source, setSource] = useState<SoundSource | null>(null);
  const [muted, setMuted] = useState<Record<Part, boolean>>({ bass: false, piano: false });
  const [volume, setVolume] = useState<Record<Part, number>>({ bass: 0.9, piano: 0.8 });

  useEffect(() => {
    const p = new SongPlayer(song);
    player.current = p;
    p.onEnd = () => { setPlaying(false); setPosition(0); };
    let alive = true;
    p.load((done, total) => alive && setLoading({ done, total })).then((s) => { if (alive) { setSource(s); setLoading(null); } });
    return () => { alive = false; p.dispose(); player.current = null; };
  }, [song]);

  const toggle = useCallback(() => {
    const p = player.current;
    if (!p) return;
    if (p.playing) { p.pause(); setPlaying(false); } else { p.play(); setPlaying(true); }
  }, []);
  const stop = () => { player.current?.pause(); player.current?.seek(0); setPlaying(false); setPosition(0); };
  const seek = (t: number) => { player.current?.seek(t); setPosition(t); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,select,textarea,button")) return;
      if (e.code === "Space") { e.preventDefault(); toggle(); }
      if (e.key === "b" || e.key === "B") setMuted((m) => ({ ...m, bass: !m.bass }));
      if (e.key === "p" || e.key === "P") setMuted((m) => ({ ...m, piano: !m.piano }));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [toggle]);

  useEffect(() => { for (const p of ["bass", "piano"] as Part[]) { player.current?.setMuted(p, muted[p]); player.current?.setVolume(p, volume[p]); } }, [muted, volume, loading]);

  // Piano roll + position, redrawn every frame.
  useEffect(() => {
    let raf = 0;
    const pitches = song.notes.map((n) => n.midi);
    const lo = Math.min(...pitches) - 2, hi = Math.max(...pitches) + 2;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const p = player.current, c = canvas.current;
      if (!p || !c) return;
      const t = p.position;
      setPosition((old) => (Math.abs(old - t) > 0.05 ? t : old));
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const row = h / (hi - lo + 1);
      const from = t - WINDOW * 0.25, pxs = w / WINDOW;
      const x = (s: number) => (s - from) * pxs;
      const y = (m: number) => (hi - m) * row;
      for (let m = lo; m <= hi; m++) {
        if ([1, 3, 6, 8, 10].includes(m % 12)) { g.fillStyle = "rgba(255,255,255,0.025)"; g.fillRect(0, y(m), w, row); }
        if (m % 12 === 0) { g.fillStyle = "rgba(139,147,167,0.7)"; g.font = "10px sans-serif"; g.fillText(midiName(m), 4, y(m) + row - 2); g.fillStyle = "rgba(255,255,255,0.06)"; g.fillRect(0, y(m) + row, w, 1); }
      }
      for (const n of song.notes) {
        if (n.end < from || n.start > from + WINDOW) continue;
        const sounding = n.start <= t && t < n.end;
        g.fillStyle = COLORS[n.part];
        g.globalAlpha = muted[n.part] ? 0.15 : sounding ? 1 : 0.55;
        g.fillRect(x(n.start), y(n.midi) + 0.5, Math.max(2, (n.end - n.start) * pxs - 1), Math.max(2, row - 1));
      }
      g.globalAlpha = 1;
      g.fillStyle = "#f2b33d";
      g.fillRect(x(t), 0, 2, h);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [song, muted]);

  return (
    <Card title="Listen" actions={source && (
      <Badge tone={source === "samples" ? "teal" : "muted"}>{source === "samples" ? "Real piano & bass guitar samples" : source === "mixed" ? "Some notes synthesised" : "Built-in synth (samples unavailable offline)"}</Badge>
    )}>
      <canvas ref={canvas} className="h-64 w-full rounded-lg border border-line bg-bg" aria-label="Piano roll: bass guitar in pink, piano in teal" />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={toggle} disabled={!!loading} title="Space">{playing ? "Pause" : "Play"}</Button>
        <Button onClick={stop} disabled={!!loading}>Stop</Button>
        <span className="w-28 font-mono text-sm tabular-nums">{clock(position)} / {clock(song.duration)}</span>
        <input type="range" className="min-w-40 flex-1" min={0} max={song.duration} step={0.1} value={position} onChange={(e) => seek(Number(e.target.value))} aria-label="Position" />
      </div>
      {loading && <p className="mt-2 text-xs text-muted"><Spinner small /> Loading instrument sounds… {loading.done}/{loading.total}</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(["bass", "piano"] as Part[]).map((p) => (
          <div key={p} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
            <span className="h-3 w-3 rounded-sm" style={{ background: COLORS[p] }} />
            <span className="w-24 text-sm font-medium">{LABEL[p]}</span>
            <input type="range" className="flex-1" min={0} max={1} step={0.01} value={volume[p]} onChange={(e) => setVolume((v) => ({ ...v, [p]: Number(e.target.value) }))} aria-label={`${LABEL[p]} volume`} />
            <Button size="sm" variant={muted[p] ? "danger" : "secondary"} onClick={() => setMuted((m) => ({ ...m, [p]: !m[p] }))} title={p === "bass" ? "B" : "P"}>{muted[p] ? "Muted" : "Mute"}</Button>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">Space = play / pause · B = mute bass · P = mute piano</p>
    </Card>
  );
}

function Preview({ sheet }: { sheet: ParsedSheet }) {
  const [all, setAll] = useState(false);
  const rows = all ? sheet.rows : sheet.rows.slice(0, 50);
  return (
    <Card title="Notes read from the sheet" actions={sheet.rows.length > 50 && <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show first 50" : `Show all ${sheet.rows.length}`}</Button>}>
      <div className="max-h-96 overflow-auto scrollbar-thin">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-surface text-muted"><tr><th className="py-1 pr-4">Row</th><th className="py-1 pr-4">{sheet.columns.time}</th><th className="py-1 pr-4 text-rose">{sheet.columns.bass}</th><th className="py-1 text-teal">{sheet.columns.piano}</th></tr></thead>
          <tbody className="font-mono">
            {rows.map((r) => (
              <tr key={r.row} className="border-t border-line/60">
                <td className="py-1 pr-4 text-muted">{r.row}</td>
                <td className="py-1 pr-4">{clock(r.time)}</td>
                <td className="py-1 pr-4">{r.bass.map((m) => midiName(m)).join(", ")}</td>
                <td className="py-1">{r.piano.map((m) => midiName(m)).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
