"use client";
import { useEffect, useState } from "react";
import { audioUrl, formatTime } from "@/lib/api";
import { transposeChord } from "@/lib/music";
import { Badge, Button, Card, cx, ErrorText, inputCls } from "../ui";
import { CATEGORY_COLORS, trackLabel, useStudio } from "./context";
import Waveform from "./Waveform";

const LANE_H = 72;

export default function StudioTab() {
  const s = useStudio();
  const { player, detail, mixIds, setMixIds, loop, setLoop } = s;
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [zoom, setZoom] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [fmt, setFmt] = useState("wav");

  useEffect(() => { try { const m = localStorage.getItem("mms.editorMode"); if (m === "advanced") setMode("advanced"); } catch { /* ignore */ } }, []);
  const switchMode = (m: "simple" | "advanced") => { setMode(m); try { localStorage.setItem("mms.editorMode", m); } catch { /* ignore */ } };

  const tracks = player.states();
  const available = detail.files.filter((f) => f.processingStatus === "Completed" && !mixIds.includes(f.audioFileId));
  const duration = player.duration || detail.project.durationSeconds || 0;
  const width = zoom > 0 && duration ? `${Math.round(duration * zoom)}px` : "100%";

  const exportMix = async () => {
    if (!tracks.length) return;
    setExporting(true); setError(null);
    try {
      await s.runJob("Mixdown", tracks[0].id, {
        extraAudioFileIds: tracks.slice(1).map((t) => t.id),
        tracks: tracks.map((t) => ({ gain: t.volume, pan: t.pan, mute: t.muted || (tracks.some((x) => x.solo) && !t.solo) })),
        format: fmt, quality: s.me.plan.maxExportQuality,
      });
    } catch (e) { setError((e as Error).message); } finally { setExporting(false); }
  };

  const mixdowns = detail.files.filter((f) => f.audioCategory === "Mixdown");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line p-0.5 text-sm">
          {(["simple", "advanced"] as const).map((m) => (
            <button key={m} onClick={() => switchMode(m)} className={cx("rounded-md px-3 py-1", mode === m ? "bg-surface-2 text-ink" : "text-muted")}>
              {m === "simple" ? "Simple Practice Mode" : "Advanced Production Mode"}
            </button>
          ))}
        </div>
        {mode === "advanced" && (
          <label className="flex items-center gap-2 text-xs text-muted">Zoom
            <input type="range" min={0} max={200} step={10} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
            <span className="w-14 tabular-nums">{zoom ? `${zoom}px/s` : "fit"}</span>
          </label>
        )}
        <label className="ml-auto flex items-center gap-2 text-xs text-muted">Master
          <input type="range" min={0} max={1.5} step={0.01} defaultValue={1} onChange={(e) => player.setMasterVolume(Number(e.target.value))} />
        </label>
      </div>

      {mode === "simple" ? (
        <Card>
          {tracks[0] && player.element(tracks[0].id) && (
            <Waveform key={tracks[0].id} media={player.element(tracks[0].id)!} height={96} timeline loop={loop}
              onLoopSelect={(a, b) => setLoop({ start: a, end: b })} onSeek={(t) => player.seek(t)}
              color={CATEGORY_COLORS[s.file(tracks[0].id)?.audioCategory ?? "Original"]} />
          )}
          <p className="mt-1 text-xs text-muted">Drag across the waveform to create a practice loop. Space = play/pause, ←/→ = 5 s.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tracks.map((t) => <TrackControls key={t.id} id={t.id} compact />)}
          </div>
        </Card>
      ) : (
        <Card>
          <div className="flex">
            <div className="w-56 shrink-0 space-y-0 border-r border-line pr-2">
              <div className="h-[18px]" />
              {tracks.map((t) => <div key={t.id} style={{ height: LANE_H }} className="py-1"><TrackControls id={t.id} /></div>)}
              <div className="flex h-8 items-center text-xs text-muted">Chords</div>
              <div className="flex h-8 items-center text-xs text-muted">Lyrics</div>
            </div>
            <div className="scrollbar-thin min-w-0 flex-1 overflow-x-auto pl-2">
              <div style={{ width }}>
                <Ruler duration={duration} />
                {tracks.map((t, i) => {
                  const el = player.element(t.id);
                  return (
                    <div key={t.id} style={{ height: LANE_H }} className="border-b border-line/50 py-1">
                      {el && <Waveform media={el} height={LANE_H - 10} color={CATEGORY_COLORS[s.file(t.id)?.audioCategory ?? "Other"] ?? "#a6adbb"}
                        loop={i === 0 ? loop : undefined} onLoopSelect={i === 0 ? (a, b) => setLoop({ start: a, end: b }) : undefined}
                        onSeek={(x) => player.seek(x)} />}
                    </div>
                  );
                })}
                <ChordLane duration={duration} />
                <LyricLane duration={duration} />
              </div>
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Tracks in the mixer">
          <div className="flex flex-wrap gap-2">
            {tracks.map((t) => (
              <Badge key={t.id}>{t.name} <button className="ml-1 text-muted hover:text-rose" onClick={() => setMixIds(mixIds.filter((x) => x !== t.id))} aria-label={`Remove ${t.name}`}>×</button></Badge>
            ))}
          </div>
          {available.length > 0 && (
            <select className={cx(inputCls, "mt-3")} value="" onChange={(e) => e.target.value && setMixIds([...mixIds, e.target.value])}>
              <option value="">+ Add a track (stems, recordings, versions)…</option>
              {available.map((f) => <option key={f.audioFileId} value={f.audioFileId}>{trackLabel(f)} · {f.audioCategory}</option>)}
            </select>
          )}
        </Card>
        <Card title="Export multitrack mix">
          <p className="mb-3 text-sm text-muted">Renders the current mixer (levels, pans, mutes and solos) to a new audio file stored in your project.</p>
          <div className="flex gap-2">
            <select className={inputCls} value={fmt} onChange={(e) => setFmt(e.target.value)}>
              <option value="wav">WAV</option><option value="mp3">MP3</option><option value="flac">FLAC</option>
            </select>
            <Button variant="primary" onClick={exportMix} loading={exporting}>Export mix</Button>
          </div>
          <ErrorText error={error} />
          {mixdowns.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {mixdowns.map((m) => (
                <li key={m.audioFileId} className="flex justify-between"><span className="truncate">{m.fileName}</span>
                  <a className="text-accent" href={audioUrl(m.audioFileId, "download")}>Download</a></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function TrackControls({ id, compact }: { id: string; compact?: boolean }) {
  const { player, file } = useStudio();
  const t = player.states().find((x) => x.id === id);
  if (!t) return null;
  const f = file(id);
  const color = CATEGORY_COLORS[f?.audioCategory ?? "Other"] ?? "#a6adbb";
  return (
    <div className={cx("rounded-lg bg-surface-2/60 px-2 py-1.5", compact && "border border-line")}>
      <div className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={t.name}>{t.name}</span>
        <button onClick={() => player.update(id, { muted: !t.muted })} className={cx("h-6 w-6 rounded text-[11px] font-bold", t.muted ? "bg-rose text-black" : "bg-bg text-muted")} aria-pressed={t.muted} title="Mute">M</button>
        <button onClick={() => player.update(id, { solo: !t.solo })} className={cx("h-6 w-6 rounded text-[11px] font-bold", t.solo ? "bg-accent text-black" : "bg-bg text-muted")} aria-pressed={t.solo} title="Solo">S</button>
        <a href={audioUrl(id, "download")} className="text-xs text-muted hover:text-ink" title="Download stem">⤓</a>
      </div>
      <div className="mt-1 grid grid-cols-[1fr_auto] items-center gap-2">
        <input type="range" min={0} max={1.5} step={0.01} value={t.volume} onChange={(e) => player.update(id, { volume: Number(e.target.value) })} aria-label={`${t.name} volume`} />
        <input type="range" min={-1} max={1} step={0.05} value={t.pan} onChange={(e) => player.update(id, { pan: Number(e.target.value) })}
          onDoubleClick={() => player.update(id, { pan: 0 })} className="w-16" aria-label={`${t.name} pan`} title={`Pan ${t.pan === 0 ? "C" : t.pan < 0 ? `L${Math.round(-t.pan * 100)}` : `R${Math.round(t.pan * 100)}`}`} />
      </div>
    </div>
  );
}

function Ruler({ duration }: { duration: number }) {
  if (!duration) return <div className="h-[18px]" />;
  const step = duration > 300 ? 30 : duration > 120 ? 15 : 5;
  return (
    <div className="relative h-[18px] border-b border-line text-[10px] text-muted">
      {Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => (
        <span key={i} className="absolute top-0 border-l border-line pl-1" style={{ left: `${((i * step) / duration) * 100}%` }}>{formatTime(i * step)}</span>
      ))}
    </div>
  );
}

function ChordLane({ duration }: { duration: number }) {
  const { chords, time, player, chordShift } = useStudio();
  if (!duration) return null;
  return (
    <div className="relative h-8 border-b border-line/50">
      {chords?.chords.filter((c) => c.chordName !== "N").map((c) => (
        <button key={c.detectedChordId} onClick={() => player.seek(c.startSeconds)}
          className={cx("absolute top-1 h-6 overflow-hidden rounded border px-1 text-left text-[11px]",
            time >= c.startSeconds && time < c.endSeconds ? "border-accent bg-accent/30 text-ink" : "border-line bg-surface-2 text-muted")}
          style={{ left: `${(c.startSeconds / duration) * 100}%`, width: `${((c.endSeconds - c.startSeconds) / duration) * 100}%` }}>
          {transposeChord(c.chordName, chordShift)}
        </button>
      ))}
    </div>
  );
}

function LyricLane({ duration }: { duration: number }) {
  const { segments, time, player } = useStudio();
  if (!duration) return null;
  return (
    <div className="relative h-8">
      {segments.map((seg, i) => (
        <button key={i} onClick={() => player.seek(seg.start)}
          className={cx("absolute top-1 h-6 overflow-hidden whitespace-nowrap rounded px-1 text-left text-[11px]",
            time >= seg.start && time < seg.end ? "bg-teal/30 text-ink" : "bg-surface-2 text-muted")}
          style={{ left: `${(seg.start / duration) * 100}%`, width: `${((seg.end - seg.start) / duration) * 100}%` }} title={seg.text}>
          {seg.text}
        </button>
      ))}
    </div>
  );
}
