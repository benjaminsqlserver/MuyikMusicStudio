"use client";
import { useEffect, useRef, useState } from "react";
import { api, downloadFile, LyricSegment } from "@/lib/api";
import { Badge, Button, Card, cx, Empty, ErrorText, inputCls, UpgradeNote } from "../ui";
import { trackLabel, useStudio } from "./context";

const LANGUAGES = [["auto", "Auto-detect"], ["en", "English"], ["yo", "Yoruba"], ["ig", "Igbo"], ["ha", "Hausa"], ["fr", "French"], ["es", "Spanish"], ["pt", "Portuguese"], ["sw", "Swahili"], ["de", "German"], ["it", "Italian"]];

export default function LyricsTab() {
  const s = useStudio();
  const { lyrics, segments, time, player, detail, me } = s;
  const vocalStem = detail.stems.find((x) => x.stemType === "vocals");
  const [source, setSource] = useState<string>(vocalStem?.audioFileId ?? s.original?.audioFileId ?? "");
  const [language, setLanguage] = useState("auto");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const activeLine = useRef<HTMLDivElement>(null);
  const transcribing = detail.jobs.some((j) => j.jobType === "Transcribe" && (j.status === "Queued" || j.status === "Running"));

  useEffect(() => { activeLine.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [Math.floor(time)]); // eslint-disable-line react-hooks/exhaustive-deps

  const transcribe = async () => {
    setBusy(true); setError(null);
    try { await s.runJob("Transcribe", source, { language }); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const startEdit = () => { setText(lyrics?.text ?? ""); setEditing(true); };
  const save = async () => {
    setError(null);
    const lines = text.split("\n");
    // Keep timings when the edit preserves the number of lines (word timings are dropped for changed lines).
    const kept: LyricSegment[] | null = segments.length && lines.length === segments.length
      ? segments.map((seg, i) => (seg.text === lines[i] ? seg : { start: seg.start, end: seg.end, text: lines[i] }))
      : null;
    try {
      await api(`/api/projects/${detail.project.projectId}/lyrics`, { method: "PUT", json: { text, segmentsJson: JSON.stringify(kept ?? []), language: lyrics?.language } });
      await s.reloadLyrics();
      setEditing(false);
    } catch (e) { setError((e as Error).message); }
  };

  const exp = (fmt: string) => downloadFile(`/api/projects/${detail.project.projectId}/lyrics/export?format=${fmt}`, `lyrics.${fmt}`).catch((e) => setError(e.message));

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card title="Lyrics" actions={lyrics && !editing && (
        <>
          <Button size="sm" onClick={startEdit}>Edit</Button>
          <Button size="sm" variant="ghost" onClick={() => exp("txt")}>TXT</Button>
          <Button size="sm" variant="ghost" onClick={() => exp("docx")}>DOCX</Button>
          <Button size="sm" variant="ghost" onClick={() => exp("pdf")}>PDF</Button>
        </>
      )}>
        {editing ? (
          <div className="space-y-2">
            <textarea className={cx(inputCls, "h-96 font-mono")} value={text} onChange={(e) => setText(e.target.value)} />
            <p className="text-xs text-muted">Keep one lyric line per line to preserve synchronisation timings.</p>
            <div className="flex gap-2"><Button variant="primary" onClick={save}>Save</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
          </div>
        ) : !lyrics ? (
          <div className="space-y-3">
            <Empty>{transcribing ? "Transcribing vocals…" : "No lyrics yet. Transcribe automatically or type them in."}</Empty>
            <Button onClick={startEdit}>Type lyrics manually</Button>
          </div>
        ) : segments.length ? (
          <div className="scrollbar-thin max-h-[520px] space-y-1 overflow-y-auto pr-2 text-lg leading-relaxed">
            {segments.map((seg, i) => {
              const active = time >= seg.start && time < seg.end;
              return (
                <div key={i} ref={active ? activeLine : undefined} onClick={() => player.seek(seg.start)}
                  className={cx("cursor-pointer rounded-md px-2 py-1 transition", active ? "bg-surface-2 text-ink" : "text-muted hover:text-ink")}>
                  {seg.words?.length ? seg.words.map((w, j) => (
                    <span key={j} className={cx("transition-colors", time >= w.start && time < w.end + 0.05 ? "text-accent" : active && time >= w.end ? "text-ink" : "")}>{w.word} </span>
                  )) : seg.text}
                </div>
              );
            })}
          </div>
        ) : (
          <pre className="whitespace-pre-wrap font-sans text-lg leading-relaxed">{lyrics.text}</pre>
        )}
        <ErrorText error={error} />
      </Card>

      <div className="space-y-4">
        <Card title="AI transcription">
          {!me.plan.lyricsTranscription ? <UpgradeNote feature="Lyrics transcription" /> : (
            <div className="space-y-3 text-sm">
              <label className="block text-muted">Transcribe from
                <select className={inputCls} value={source} onChange={(e) => setSource(e.target.value)}>
                  {detail.files.filter((f) => f.processingStatus === "Completed" && ["Original", "Vocals", "LeadVocals", "Recording", "Processed"].includes(f.audioCategory)).map((f) => (
                    <option key={f.audioFileId} value={f.audioFileId}>{trackLabel(f)}</option>
                  ))}
                </select>
              </label>
              {!vocalStem && <p className="text-xs text-muted">Tip: separate the vocals first for much better accuracy.</p>}
              <label className="block text-muted">Language
                <select className={inputCls} value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <Button variant="primary" className="w-full" onClick={transcribe} loading={busy || transcribing}>{lyrics ? "Re-transcribe" : "Transcribe lyrics"}</Button>
            </div>
          )}
        </Card>
        {lyrics && (
          <Card title="Details">
            <div className="flex flex-wrap gap-1.5">
              <Badge>{lyrics.engine}</Badge>
              {lyrics.language && <Badge tone="teal">{lyrics.language}</Badge>}
              {lyrics.isEdited && <Badge tone="accent">Edited</Badge>}
              <Badge>{segments.length ? "Synchronised" : "Unsynchronised"}</Badge>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
