"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, cx, Spinner } from "@/components/ui";
import { api, ApiError, Job, SongVersions } from "@/lib/api";
import { useJobUpdates } from "@/lib/realtime";
import { interval, keyChoices, moveKey } from "@/lib/transpose";
import { pretty } from "@/lib/tutor";

/** The `?v=` of the stage pages: which key version of the song is shown (none = the original upload). */
export function useVersionParam() {
  return useSearchParams().get("v");
}

/** Keeps the chosen key version when moving between the Chord Tutor pages. */
export function withVersion(href: string, version: string | null | undefined) {
  return version ? `${href}?v=${encodeURIComponent(version)}` : href;
}

const semitonesOf = (json: string) => { try { return Number(JSON.parse(json).semitones) || 0; } catch { return 0; } };

/**
 * Header control of the Chord Tutor pages: pick the key the song is shown in, or save it in another key.
 * A new key is a version of the same song: the audio (and the separated bass/keyboard) is pitch-shifted at the same
 * tempo, and the key, chord chart and played notes are moved by the same interval.
 */
export default function KeyVersions({ projectId, version }: { projectId: string; version: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [data, setData] = useState<SongVersions | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** The job this page started: when it finishes, the new version is opened. */
  const waiting = useRef<{ jobId: string; semitones: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const go = useCallback((audioFileId: string | null) => {
    setOpen(false);
    router.push(withVersion(pathname, audioFileId));
  }, [router, pathname]);

  const load = useCallback(async () => {
    try {
      const d = await api<SongVersions>(`/api/projects/${projectId}/song-versions`);
      setData(d);
      const w = waiting.current;
      if (w && !d.jobs.some((j) => j.jobId === w.jobId)) {
        waiting.current = null;
        const made = d.versions.find((v) => v.semitones === w.semitones);
        if (made) go(made.audioFileId);
      }
    } catch (e) { setError((e as Error).message); }
  }, [projectId, go]);
  useEffect(() => { load(); }, [load]);
  useJobUpdates((u) => { if (u.projectId === projectId && u.jobType === "TransposeSong" && u.status !== "Running") load(); });
  const making = data?.jobs.filter((j) => j.status === "Queued" || j.status === "Running") ?? [];
  // SignalR is the main signal; polling covers a dropped connection.
  useEffect(() => {
    if (!making.length) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [making.length, load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => { setConfirmDelete(false); }, [version, open]);

  const create = async (semitones: number) => {
    setError(null);
    setStarting(semitones);
    try {
      const job = await api<Job>(`/api/projects/${projectId}/song-versions`, { method: "POST", json: { semitones } });
      waiting.current = { jobId: job.jobId, semitones };
      await load();
    } catch (e) {
      const id = e instanceof ApiError ? (e.body as { audioFileId?: string } | undefined)?.audioFileId : undefined;
      if (id) go(id); else setError((e as Error).message);
    } finally { setStarting(null); }
  };

  const remove = async () => {
    if (!version) return;
    setDeleting(true);
    setError(null);
    try {
      await api(`/api/projects/${projectId}/song-versions/${version}`, { method: "DELETE" });
      go(null);
      await load();
    } catch (e) { setError((e as Error).message); } finally { setDeleting(false); setConfirmDelete(false); }
  };

  if (!data?.original) return null;
  const originalKey = data.original.keyName;
  const current = data.versions.find((v) => v.audioFileId === version);
  const keyOf = (semitones: number, name?: string | null) => pretty(name || moveKey(originalKey, semitones) || `${interval(semitones)} semitones`);
  const failed = data.jobs.filter((j) => j.status === "Failed").slice(0, 2);

  return (
    <div ref={panel} className="relative flex items-center gap-1.5">
      <label className="sr-only" htmlFor="song-version">Song version</label>
      <select id="song-version" data-testid="song-version" value={current ? current.audioFileId : ""} onChange={(e) => go(e.target.value || null)}
        className="max-w-[12rem] rounded-lg border border-line bg-bg px-2 py-1 text-xs text-ink" title="The key this song is shown and played in">
        <option value="">Original{originalKey ? ` · ${pretty(originalKey)}` : ""}</option>
        {data.versions.map((v) => <option key={v.audioFileId} value={v.audioFileId}>{keyOf(v.semitones, v.keyName)} ({interval(v.semitones)})</option>)}
      </select>
      <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog">
        {making.length ? <><Spinner small /> Changing key…</> : "Change key"}
      </Button>

      {open && (
        <div role="dialog" aria-label="Save this song in another key"
          className="absolute right-0 top-full z-50 mt-2 w-[min(92vw,26rem)] space-y-3 rounded-xl border border-line bg-surface p-4 text-left text-sm shadow-2xl">
          <div>
            <h2 className="font-semibold">Save this song in another key</h2>
            <p className="mt-1 text-xs text-muted">
              The recording is pitch-shifted at the same tempo and saved as a version of this song, together with the separated bass and keyboard.
              The key, chord chart and played chords move with it. The original is never changed.
            </p>
          </div>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="New key">
            {keyChoices(originalKey).map((k) => {
              const saved = data.versions.find((v) => v.semitones === k.semitones);
              const busy = making.some((j) => semitonesOf(j.parametersJson) === k.semitones) || starting === k.semitones;
              return (
                <button key={k.semitones} disabled={busy || starting !== null}
                  onClick={() => (saved ? go(saved.audioFileId) : create(k.semitones))}
                  title={saved ? "Saved — open this version" : `Make the song ${k.semitones > 0 ? "higher" : "lower"} by ${Math.abs(k.semitones)} semitone${Math.abs(k.semitones) > 1 ? "s" : ""}`}
                  className={cx("rounded-lg border px-1.5 py-1.5 text-center leading-tight disabled:opacity-60",
                    saved ? (saved.audioFileId === version ? "border-accent bg-accent text-accent-ink" : "border-accent/60 text-accent hover:border-accent") : "border-line hover:border-muted")}>
                  <b className="block text-sm">{k.keyName ? pretty(k.keyName.replace(" major", "").replace(" minor", "m")) : interval(k.semitones)}</b>
                  <span className={cx("text-[11px]", saved?.audioFileId === version ? "" : "text-muted")}>{busy ? "making…" : saved ? `${interval(k.semitones)} · saved` : interval(k.semitones)}</span>
                </button>
              );
            })}
          </div>
          {!originalKey && <p className="text-xs text-muted">The song&apos;s key has not been detected yet, so the keys are shown as semitones.</p>}
          {!data.original.hasNotes && <p className="text-xs text-muted">The played notes of this song have not been detected yet. A new key gets the quick chord chart; detect its played notes on the version&apos;s Played chords page.</p>}
          {making.map((j) => (
            <div key={j.jobId} className="flex items-center gap-2 text-xs" data-testid="version-progress">
              <Spinner small /> <span className="flex-1">Making {keyOf(semitonesOf(j.parametersJson))}… {j.status === "Queued" ? "waiting" : `${j.progress}%`}</span>
            </div>
          ))}
          {making.length > 0 && <p className="text-xs text-muted">Pitch-shifting a whole song takes a minute or two. It opens by itself when ready; you can carry on meanwhile.</p>}
          {failed.map((j) => <p key={j.jobId} className="text-xs text-rose">Making {keyOf(semitonesOf(j.parametersJson))} failed: {j.errorMessage ?? "unknown error"}</p>)}
          {error && <p className="text-xs text-rose">{error}</p>}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            {version && <Button size="sm" onClick={() => go(null)}>Back to the original</Button>}
            {current && (confirmDelete
              ? <><span className="text-xs text-muted">Delete {keyOf(current.semitones, current.keyName)}?</span>
                <Button size="sm" variant="danger" onClick={remove} loading={deleting}>Delete</Button>
                <Button size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button></>
              : <Button size="sm" onClick={() => setConfirmDelete(true)}>Delete this version</Button>)}
          </div>
        </div>
      )}
    </div>
  );
}
