"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, audioUrl, ChordsResponse, Job, NotesResponse, ProjectDetail } from "@/lib/api";
import { MultitrackPlayer } from "@/lib/player";
import { useJobUpdates } from "@/lib/realtime";

/** What is heard: the whole recording, or only the bass and / or keyboard player. */
export type Mix = "full" | "both" | "bass" | "keys";

/** Song data, audio playback and "play just this part" shared by the chord stage and the notes stage.
 * `version` is the audio file of a saved key version of the song; without it the original upload is used. */
export function useStageSong(id: string, withNotes = false, withParts = false, version?: string | null) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [chords, setChords] = useState<ChordsResponse | null>(null);
  const [notes, setNotes] = useState<NotesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [player, setPlayer] = useState<MultitrackPlayer | null>(null);
  const [mix, setMix] = useState<Mix>("full");
  const [, force] = useState(0);
  const stopAt = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const of = version ? `?audioFileId=${encodeURIComponent(version)}` : "";
      const [d, c, n] = await Promise.all([
        api<ProjectDetail>(`/api/projects/${id}`),
        api<ChordsResponse>(`/api/projects/${id}/chords${of}`),
        withNotes ? api<NotesResponse | undefined>(`/api/projects/${id}/notes${of}`) : Promise.resolve(undefined),
      ]);
      setDetail(d);
      setChords(c);
      setNotes((old) => (n && old?.noteTranscriptionId === n.noteTranscriptionId && old.keysAudioFileId === n.keysAudioFileId && old.bassAudioFileId === n.bassAudioFileId ? old : n ?? null));
    } catch (e) { setError((e as Error).message); }
  }, [id, withNotes, version]);
  useEffect(() => { reload(); }, [reload]);
  useJobUpdates((u) => { if (u.projectId === id && (u.jobType === "Analyze" || u.jobType === "TranscribeNotes")) reload(); });

  const fileId = version ?? detail?.project.originalAudioFileId;
  // Only the jobs run on the audio shown: a version and the original are analysed separately.
  const jobs = detail?.jobs.filter((j) => j.inputAudioFileId === fileId) ?? [];
  const activeJob = (type: string) => jobs.find((j) => j.jobType === type && (j.status === "Queued" || j.status === "Running"));
  const busy = !!(activeJob("Analyze") || activeJob("TranscribeNotes"));
  // SignalR is the main signal; polling covers a dropped connection.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [busy, reload]);

  const file = detail?.files.find((f) => f.audioFileId === fileId);
  const audioId = file?.processingStatus === "Completed" ? file.audioFileId : undefined;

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

  // The isolated players run in step with the recording, so switching what is heard never interrupts the music.
  const bassId = withParts ? notes?.bassAudioFileId : undefined, keysId = withParts ? notes?.keysAudioFileId : undefined;
  const hasParts = !!(bassId && keysId);
  useEffect(() => {
    if (!player || !bassId || !keysId) return;
    player.addTrack(bassId, "Bass", audioUrl(bassId), { muted: true });
    player.addTrack(keysId, "Keyboard", audioUrl(keysId), { muted: true });
    return () => { player.removeTrack(bassId); player.removeTrack(keysId); };
  }, [player, bassId, keysId]);
  useEffect(() => {
    if (!player || !audioId || !bassId || !keysId) return;
    player.update(audioId, { muted: mix !== "full" });
    player.update(bassId, { muted: mix !== "both" && mix !== "bass" });
    player.update(keysId, { muted: mix !== "both" && mix !== "keys" });
  }, [player, audioId, bassId, keysId, mix]);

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

  return { detail, jobs, chords, notes, error, notice, time, player, audioId, activeJob, hasParts, mix, setMix, togglePlay, seek, pauseAt, playPart, startJob };
}
