"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, audioUrl, ChordsResponse, Job, NotesResponse, ProjectDetail } from "@/lib/api";
import { MultitrackPlayer } from "@/lib/player";
import { useJobUpdates } from "@/lib/realtime";

/** Song data, audio playback and "play just this part" shared by the chord stage and the notes stage. */
export function useStageSong(id: string, withNotes = false) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [chords, setChords] = useState<ChordsResponse | null>(null);
  const [notes, setNotes] = useState<NotesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [player, setPlayer] = useState<MultitrackPlayer | null>(null);
  const [, force] = useState(0);
  const stopAt = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const [d, c, n] = await Promise.all([
        api<ProjectDetail>(`/api/projects/${id}`),
        api<ChordsResponse>(`/api/projects/${id}/chords`),
        withNotes ? api<NotesResponse | undefined>(`/api/projects/${id}/notes`) : Promise.resolve(undefined),
      ]);
      setDetail(d);
      setChords(c);
      setNotes((old) => (n && old?.noteTranscriptionId === n.noteTranscriptionId ? old : n ?? null));
    } catch (e) { setError((e as Error).message); }
  }, [id, withNotes]);
  useEffect(() => { reload(); }, [reload]);
  useJobUpdates((u) => { if (u.projectId === id && (u.jobType === "Analyze" || u.jobType === "TranscribeNotes")) reload(); });

  const activeJob = (type: string) => detail?.jobs.find((j) => j.jobType === type && (j.status === "Queued" || j.status === "Running"));
  const busy = !!(activeJob("Analyze") || activeJob("TranscribeNotes"));
  // SignalR is the main signal; polling covers a dropped connection.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [busy, reload]);

  const original = detail?.files.find((f) => f.audioFileId === detail.project.originalAudioFileId);
  const audioId = original?.processingStatus === "Completed" ? original.audioFileId : undefined;

  useEffect(() => {
    if (!audioId) return;
    const p = new MultitrackPlayer();
    p.onTime = (t) => {
      setTime(t);
      if (stopAt.current !== null && t >= stopAt.current) { stopAt.current = null; p.pause(); }
    };
    p.onState = () => force((n) => n + 1);
    p.addTrack(audioId, "Song", audioUrl(audioId));
    setPlayer(p);
    return () => { p.onTime = undefined; p.onState = undefined; p.dispose(); setPlayer(null); };
  }, [audioId]);

  const togglePlay = useCallback(() => {
    if (!player) return;
    stopAt.current = null;
    if (player.playing) player.pause(); else player.play();
  }, [player]);
  const seek = useCallback((t: number) => { stopAt.current = null; player?.seek(t); }, [player]);
  const pauseAt = useCallback((t: number) => { stopAt.current = null; player?.pause(); player?.seek(t); }, [player]);
  /** Plays one part of the recording, then stops. */
  const playPart = useCallback((start: number, end: number) => {
    if (!player) return;
    player.seek(start);
    stopAt.current = end;
    player.play();
  }, [player]);

  const startJob = useCallback(async (jobType: string, parameters: Record<string, unknown>) => {
    if (!audioId) return;
    setNotice(null);
    try {
      await api<Job>(`/api/projects/${id}/jobs`, { method: "POST", json: { jobType, audioFileId: audioId, parameters } });
      await reload();
    } catch (e) { setNotice((e as Error).message); }
  }, [audioId, id, reload]);

  return { detail, chords, notes, error, notice, time, player, audioId, activeJob, togglePlay, seek, pauseAt, playPart, startJob };
}
