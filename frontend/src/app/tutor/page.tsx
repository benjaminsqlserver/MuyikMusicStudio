"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Button, Card, Empty, ErrorText, Field, inputCls, Spinner } from "@/components/ui";
import { api, formatBytes, formatTime, ProjectSummary } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { interval } from "@/lib/transpose";
import { pretty } from "@/lib/tutor";
import { uploadAudio } from "@/lib/upload";

export default function TutorHome() {
  return <AppShell><Inner /></AppShell>;
}

function Inner() {
  const router = useRouter();
  const { me } = useAuth();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [accurate, setAccurate] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => { api<ProjectSummary[]>("/api/projects").then(setProjects).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.mp3$/i.test(f.name)) { setError("Please choose an MP3 file."); return; }
    setError(null);
    setFile(f);
    setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
  };

  const start = async () => {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      const p = await api<{ projectId: string }>("/api/projects", { method: "POST", json: { title: (title || file.name).slice(0, 200) } });
      const up = await uploadAudio(p.projectId, file, file.name, setProgress);
      if (accurate) {
        // The upload already queued a quick analysis; this pass finds the played notes and replaces the quick key and chart.
        await api(`/api/projects/${p.projectId}/jobs`, {
          method: "POST", json: { jobType: "TranscribeNotes", audioFileId: up.file.audioFileId, parameters: { advancedChords: me?.plan.advancedChords ?? false } },
        }).catch(() => { /* e.g. plan minutes used up: the quick chart is still available */ });
      }
      router.push(accurate ? `/tutor/${p.projectId}/played` : `/tutor/${p.projectId}`);
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
      load();
    }
  };

  const ready = projects?.filter((p) => p.originalAudioFileId) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Chord Tutor</h1>
        <p className="text-sm text-muted">Upload an MP3, see the chords the bass and keyboard players really play, then play along or teach it chord by chord on a big, video-ready piano.</p>
      </div>

      <Card title="Teach a new song">
        <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }} onClick={() => input.current?.click()}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition ${drag ? "border-accent bg-accent/5" : "border-line hover:border-muted"}`}>
          <input ref={input} type="file" accept=".mp3,audio/mpeg" hidden onChange={(e) => pick(e.target.files?.[0])} />
          {file ? <p><b>{file.name}</b> <span className="text-muted">· {formatBytes(file.size)}</span></p>
            : <p className="text-muted">Drop an MP3 here or click to browse{me && <><br /><span className="text-xs">Up to {me.plan.maxFileSizeMb} MB on your plan</span></>}</p>}
        </div>
        {file && (
          <div className="mt-4 space-y-3">
            <Field label="Song title"><input className={inputCls} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={accurate} onChange={(e) => setAccurate(e.target.checked)} />
              <span><b>Detect the played notes</b> <span className="text-muted">— separates the instruments, writes down what the bass and keyboard players play, and names the chords from those notes. Takes several minutes; without it you only get a quick chart.</span></span>
            </label>
            <Button variant="primary" onClick={start} loading={progress !== null}>Upload & detect chords</Button>
          </div>
        )}
        {progress !== null && (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent transition-all" style={{ width: `${progress * 100}%` }} /></div>
            <p className="mt-1 text-xs text-muted">Uploading… {Math.round(progress * 100)}%</p>
          </div>
        )}
        <div className="mt-3"><ErrorText error={error} /></div>
      </Card>

      <h2 className="text-lg font-semibold">Your songs</h2>
      {projects === null ? <div className="py-10 text-center text-muted"><Spinner /></div> : ready.length === 0 ? <Empty>No songs yet — upload your first MP3 above.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ready.map((p) => (
            <div key={p.projectId} className="rounded-xl border border-line bg-surface p-4">
              <h3 className="truncate font-semibold">{p.title}</h3>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {p.keyName ? <Badge tone="accent">{pretty(p.keyName)}</Badge> : <Badge>Not analysed yet</Badge>}
                {p.bpm && <Badge tone="teal">{Math.round(p.bpm)} BPM</Badge>}
                <span className="ml-auto text-xs text-muted">{formatTime(p.durationSeconds)}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center text-sm font-semibold">
                <Link href={`/tutor/${p.projectId}/played`} className="col-span-2 rounded-lg border border-accent/50 bg-accent/15 px-2 py-1.5 text-accent hover:border-accent">Played chords</Link>
                <Link href={`/tutor/${p.projectId}`} className="rounded-lg border border-line bg-surface-2 px-2 py-1.5 hover:border-accent">Audio chords</Link>
                <Link href={`/tutor/${p.projectId}/notes`} className="rounded-lg border border-line bg-surface-2 px-2 py-1.5 hover:border-accent">Actual notes</Link>
              </div>
              {!!p.versions?.length && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" data-testid="other-keys">
                  <span className="text-muted">Other keys:</span>
                  {p.versions.map((v) => (
                    <Link key={v.audioFileId} href={`/tutor/${p.projectId}/played?v=${v.audioFileId}`} title={`${interval(v.semitones)} semitones`}
                      className="rounded-md border border-line px-2 py-0.5 font-semibold hover:border-accent">{v.keyName ? pretty(v.keyName) : interval(v.semitones)}</Link>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
