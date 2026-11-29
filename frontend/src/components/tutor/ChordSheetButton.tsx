"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Spinner } from "@/components/ui";
import { api, downloadPost, Job, LyricSegment, Lyrics } from "@/lib/api";
import { useJobUpdates } from "@/lib/realtime";

export interface SheetChord { start: number; end: number; name: string }

/**
 * "Chord sheet (Word)": prints the chords above the transcribed lyrics as a Word document.
 * `source = "audio"` prints the stored chord chart; `"played"` prints `chords()`, the names this page shows.
 */
export default function ChordSheetButton({ projectId, audioFileId, originalAudioFileId, source, chords, beatSeconds }: {
  projectId: string;
  /** The audio shown: the original or a key version. */
  audioFileId?: string;
  /** Lyrics are transcribed from the original recording. */
  originalAudioFileId?: string;
  source: "audio" | "played";
  chords?: () => SheetChord[];
  beatSeconds?: number;
}) {
  const [open, setOpen] = useState(false);
  const [lyrics, setLyrics] = useState<Lyrics | null | undefined>(undefined);
  const [skipPassing, setSkipPassing] = useState(source === "played");
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const loadLyrics = useCallback(async () => {
    try { setLyrics((await api<Lyrics | undefined>(`/api/projects/${projectId}/lyrics`)) ?? null); } catch { setLyrics(null); }
  }, [projectId]);
  useEffect(() => { if (open && lyrics === undefined) loadLyrics(); }, [open, lyrics, loadLyrics]);
  useJobUpdates((u) => {
    if (u.jobId !== transcribing || (u.status !== "Completed" && u.status !== "Failed")) return;
    setTranscribing(null);
    if (u.status === "Failed") setError(`Lyrics transcription failed: ${u.error ?? "unknown error"}`);
    loadLyrics();
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  const timed = (() => {
    try { return lyrics ? (JSON.parse(lyrics.segmentsJson || "[]") as LyricSegment[]).length > 0 : false; } catch { return false; }
  })();

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = source === "played" ? chords?.() ?? [] : undefined;
      if (source === "played" && !list?.length) throw new Error("No played chords to print yet.");
      await downloadPost(`/api/projects/${projectId}/chord-sheet`, {
        source, audioFileId, chords: list, minSeconds: skipPassing && beatSeconds ? beatSeconds : 0,
      }, "chord sheet.docx");
      setOpen(false);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const transcribe = async () => {
    if (!originalAudioFileId) return;
    setError(null);
    try {
      const job = await api<Job>(`/api/projects/${projectId}/jobs`, { method: "POST", json: { jobType: "Transcribe", audioFileId: originalAudioFileId, parameters: { language: "auto" } } });
      setTranscribing(job.jobId);
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div ref={panel} className="relative">
      <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title="Print the chords above the lyrics">Chord sheet (Word)</Button>
      {open && (
        <div role="dialog" aria-label="Chord sheet"
          className="absolute right-0 top-full z-50 mt-2 w-[min(92vw,24rem)] space-y-3 rounded-xl border border-line bg-surface p-4 text-left text-sm shadow-2xl">
          <div>
            <h2 className="font-semibold">Print a chord sheet</h2>
            <p className="mt-1 text-xs text-muted">
              A Word document with the {source === "played" ? "played chords (as named on this page)" : "audio chords"} in this key,
              each one above the word sung when it starts, plus intro, instrumental and outro rows.
            </p>
          </div>
          <div className="text-xs" data-testid="sheet-lyrics">
            {lyrics === undefined ? <span className="text-muted"><Spinner small /> Checking the lyrics…</span>
              : timed ? <span className="text-teal">The chords will be printed above the transcribed lyrics.</span>
              : <div className="space-y-2">
                <p className="text-muted">{lyrics ? "The lyrics have lost their timings (they were edited line by line)" : "No lyrics have been transcribed for this song yet"}, so the sheet will be a bar-by-bar chord chart.</p>
                {transcribing ? <p className="text-muted"><Spinner small /> Transcribing the lyrics… this takes a few minutes.</p>
                  : originalAudioFileId && <Button size="sm" onClick={transcribe}>Transcribe the lyrics</Button>}
              </div>}
          </div>
          {beatSeconds && (
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={skipPassing} onChange={(e) => setSkipPassing(e.target.checked)} />
              <span>Leave out passing chords <span className="text-muted">(shorter than one beat), for an easier sheet</span></span>
            </label>
          )}
          {error && <p className="text-xs text-rose">{error}</p>}
          <Button variant="primary" size="sm" onClick={download} loading={busy} disabled={!!transcribing}>Download .docx</Button>
        </div>
      )}
    </div>
  );
}
