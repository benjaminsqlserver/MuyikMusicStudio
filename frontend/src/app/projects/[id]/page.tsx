"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Button, cx, ErrorText, Spinner, Tabs } from "@/components/ui";
import { StudioContext, StudioCtx, trackLabel } from "@/components/studio/context";
import StudioTab from "@/components/studio/StudioTab";
import PracticeTab from "@/components/studio/PracticeTab";
import ChordsTab from "@/components/studio/ChordsTab";
import LyricsTab from "@/components/studio/LyricsTab";
import SeparationTab from "@/components/studio/SeparationTab";
import MasteringTab from "@/components/studio/MasteringTab";
import VoiceTab from "@/components/studio/VoiceTab";
import FilesTab from "@/components/studio/FilesTab";
import { api, audioUrl, ChordsResponse, formatTime, Job, LyricSegment, Lyrics, ProjectDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { transposeChord } from "@/lib/music";
import { MultitrackPlayer } from "@/lib/player";
import { useJobUpdates } from "@/lib/realtime";

type TabId = "studio" | "practice" | "chords" | "lyrics" | "separation" | "mastering" | "voice" | "files";

export default function ProjectPage() {
  return <AppShell><Project /></AppShell>;
}

function Project() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("studio");
  const [player, setPlayer] = useState<MultitrackPlayer | null>(null);
  const [time, setTime] = useState(0);
  const [, force] = useState(0);
  const [mixIds, setMixIds] = useState<string[]>([]);
  const [loop, setLoopState] = useState<{ start: number; end: number } | null>(null);
  const [tempo, setTempoState] = useState(1);
  const [chordShift, setChordShift] = useState(0);
  const [chords, setChords] = useState<ChordsResponse | null>(null);
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const initialMix = useRef(false);

  const reload = useCallback(async () => {
    try { setDetail(await api<ProjectDetail>(`/api/projects/${id}`)); } catch (e) { setError((e as Error).message); }
  }, [id]);
  const reloadChords = useCallback(async () => { setChords(await api<ChordsResponse>(`/api/projects/${id}/chords`).catch(() => null)); }, [id]);
  const reloadLyrics = useCallback(async () => { setLyrics((await api<Lyrics | undefined>(`/api/projects/${id}/lyrics`).catch(() => undefined)) ?? null); }, [id]);

  useEffect(() => { reload(); reloadChords(); reloadLyrics(); }, [reload, reloadChords, reloadLyrics]);

  useEffect(() => {
    const p = new MultitrackPlayer();
    p.onTime = setTime;
    p.onState = () => force((n) => n + 1);
    setPlayer(p);
    return () => p.dispose();
  }, []);

  useJobUpdates((u) => {
    if (u.projectId !== id) return;
    setDetail((d) => d && ({ ...d, jobs: d.jobs.some((j) => j.jobId === u.jobId)
      ? d.jobs.map((j) => j.jobId === u.jobId ? { ...j, status: u.status, progress: u.progress, errorMessage: u.error } : j)
      : [{ jobId: u.jobId, projectId: u.projectId, jobType: u.jobType, status: u.status, progress: u.progress, errorMessage: u.error } as Job, ...d.jobs] }));
    if (u.status === "Completed" || u.status === "Failed") {
      reload();
      if (u.jobType === "Analyze") reloadChords();
      if (u.jobType === "Transcribe") reloadLyrics();
    }
  });

  const original = detail?.files.find((f) => f.audioFileId === detail.project.originalAudioFileId);

  // Default mix: latest stems if separated, otherwise the original mix.
  useEffect(() => {
    if (!detail || initialMix.current || !original || original.processingStatus !== "Completed") return;
    initialMix.current = true;
    const stems = detail.stems.filter((s) => s.sourceAudioFileId === original.audioFileId);
    setMixIds(stems.length ? stems.map((s) => s.audioFileId) : [original.audioFileId]);
  }, [detail, original]);

  // Keep the player's tracks in sync with mixIds.
  useEffect(() => {
    if (!player || !detail) return;
    const current = player.states().map((s) => s.id);
    current.filter((c) => !mixIds.includes(c)).forEach((c) => player.removeTrack(c));
    mixIds.filter((m) => !current.includes(m)).forEach((m) => {
      const f = detail.files.find((x) => x.audioFileId === m);
      if (f) player.addTrack(m, trackLabel(f), audioUrl(m));
    });
    force((n) => n + 1);
  }, [player, mixIds, detail]);

  const setLoop = useCallback((l: { start: number; end: number } | null) => { setLoopState(l); if (player) player.loop = l; }, [player]);
  const setTempo = useCallback((t: number) => { setTempoState(t); player?.setTempo(t); }, [player]);

  const segments = useMemo<LyricSegment[]>(() => { try { return lyrics ? JSON.parse(lyrics.segmentsJson) : []; } catch { return []; } }, [lyrics]);

  const runJob = useCallback(async (jobType: string, audioFileId: string, parameters?: Record<string, unknown>) => {
    const job = await api<Job>(`/api/projects/${id}/jobs`, { method: "POST", json: { jobType, audioFileId, parameters } });
    setDetail((d) => d && ({ ...d, jobs: [job, ...d.jobs.filter((j) => j.jobId !== job.jobId)] }));
    return job;
  }, [id]);

  // Keyboard shortcuts: space = play/pause, arrows = ±5 s.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!player || (e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.code === "Space") { e.preventDefault(); if (player.playing) player.pause(); else player.play(); }
      if (e.code === "ArrowLeft") player.skip(-5);
      if (e.code === "ArrowRight") player.skip(5);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  if (error) return <ErrorText error={error} />;
  if (!detail || !player || !me) return <div className="py-20 text-center text-muted"><Spinner /></div>;

  const ctx: StudioCtx = {
    me, detail, reload, player, time, duration: player.duration, playing: player.playing, mixIds, setMixIds, loop, setLoop,
    tempo, setTempo, chordShift, setChordShift, chords, lyrics, segments, reloadLyrics, runJob, original,
    fileName: (fid) => detail.files.find((f) => f.audioFileId === fid)?.fileName ?? fid,
    file: (fid) => detail.files.find((f) => f.audioFileId === fid),
  };
  const p = detail.project;
  const plan = me.plan;
  const ready = original?.processingStatus === "Completed";
  const analyzing = detail.jobs.some((j) => j.jobType === "Analyze" && (j.status === "Queued" || j.status === "Running"));
  const current = chords?.chords.find((c) => time >= c.startSeconds && time < c.endSeconds);
  const next = current ? chords?.chords.find((c) => c.startSeconds >= current.endSeconds && c.chordName !== "N") : undefined;

  const tabs: { id: TabId; label: string; locked?: boolean }[] = [
    { id: "studio", label: "Studio" }, { id: "practice", label: "Practice" }, { id: "chords", label: "Chords" },
    { id: "lyrics", label: "Lyrics", locked: !plan.lyricsTranscription }, { id: "separation", label: "Stems & Isolation" },
    { id: "mastering", label: "Mastering", locked: !plan.mastering }, { id: "voice", label: "Voice Studio", locked: !plan.voiceStudio },
    { id: "files", label: "Files & Jobs" },
  ];

  return (
    <StudioContext.Provider value={ctx}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Link href="/dashboard" className="text-xs text-muted hover:text-ink">← Projects</Link>
            <h1 className="truncate text-2xl font-bold">{p.title}</h1>
            <p className="text-sm text-muted">{p.artist || "Unknown artist"}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {analyzing && <Badge tone="violet"><Spinner small /> <span className="ml-1">Analysing…</span></Badge>}
            {detail.key && <Badge tone="accent">Key {chordShift ? transposeChord(detail.key.tonic, chordShift, detail.key.tonic.includes("b")) + " " + detail.key.mode : detail.key.keyName}</Badge>}
            {p.bpm && <Badge tone="teal">{Math.round(p.bpm)} BPM{tempo !== 1 && ` → ${Math.round(p.bpm * tempo)}`}</Badge>}
            {p.timeSignature && <Badge>{p.timeSignature}</Badge>}
            {original?.sampleRate && <Badge>{(original.sampleRate / 1000).toFixed(1)} kHz{original.numberOfChannels === 1 ? " mono" : " stereo"}</Badge>}
          </div>
        </div>

        {!ready ? (
          <div className="rounded-xl border border-line bg-surface p-6 text-center text-muted">
            {original?.processingStatus === "Failed" ? "The upload failed validation. Delete this project and upload again." : "Audio is still uploading…"}
          </div>
        ) : (
          <>
            {/* Transport */}
            <div className="sticky top-0 z-20 rounded-xl border border-line bg-surface/95 p-3 backdrop-blur">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => player.skip(-5)} aria-label="Rewind 5 seconds">⏪</Button>
                <Button size="sm" variant="primary" onClick={() => (player.playing ? player.pause() : player.play())} className="w-20">{player.playing ? "❚❚ Pause" : "▶ Play"}</Button>
                <Button size="sm" variant="ghost" onClick={() => player.stop()} aria-label="Stop">■</Button>
                <Button size="sm" variant="ghost" onClick={() => player.skip(5)} aria-label="Fast-forward 5 seconds">⏩</Button>
                <span className="font-mono text-sm tabular-nums">{formatTime(time)} / {formatTime(player.duration || p.durationSeconds)}</span>
                <input type="range" className="min-w-[120px] flex-1" min={0} max={player.duration || p.durationSeconds || 1} step={0.1} value={time} onChange={(e) => player.seek(Number(e.target.value))} aria-label="Timeline position" />
                {tempo !== 1 && <Badge tone="teal">{Math.round(tempo * 100)}% speed</Badge>}
                {loop && <Badge tone="accent">Loop {formatTime(loop.start)}–{formatTime(loop.end)} <button className="ml-1" onClick={() => setLoop(null)}>×</button></Badge>}
                <div className="ml-auto flex items-baseline gap-2">
                  <span className={cx("text-2xl font-bold", current && current.chordName !== "N" ? "text-accent" : "text-muted")}>
                    {current && current.chordName !== "N" ? transposeChord(current.chordName, chordShift) : "—"}
                  </span>
                  {next && <span className="text-sm text-muted">→ {transposeChord(next.chordName, chordShift)}</span>}
                </div>
              </div>
            </div>

            <Tabs tabs={tabs} value={tab} onChange={setTab} />
            <div>
              {tab === "studio" && <StudioTab />}
              {tab === "practice" && <PracticeTab />}
              {tab === "chords" && <ChordsTab />}
              {tab === "lyrics" && <LyricsTab />}
              {tab === "separation" && <SeparationTab />}
              {tab === "mastering" && <MasteringTab />}
              {tab === "voice" && <VoiceTab />}
              {tab === "files" && <FilesTab />}
            </div>
          </>
        )}
      </div>
    </StudioContext.Provider>
  );
}
