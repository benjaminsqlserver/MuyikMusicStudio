"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { Badge, Button, Card, Empty, ErrorText, Field, inputCls, Spinner } from "@/components/ui";
import { api, formatBytes, formatTime, ProjectSummary, Usage } from "@/lib/api";
import { uploadAudio } from "@/lib/upload";

const ACCEPT = ".mp3,.wav,.flac,.ogg,.opus,.m4a,.aac,.aiff,.aif,.webm";

export default function Dashboard() {
  return <AppShell><DashboardInner /></AppShell>;
}

function DashboardInner() {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    api<ProjectSummary[]>("/api/projects").then(setProjects).catch((e) => setError(e.message));
    api<Usage>("/api/account/usage").then(setUsage).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
    setError(null);
  };

  const create = async () => {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      const p = await api<{ projectId: string }>("/api/projects", { method: "POST", json: { title: title || file.name, artist: artist || null } });
      await uploadAudio(p.projectId, file, file.name, setProgress);
      router.push(`/projects/${p.projectId}`);
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
      load();
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this project and all of its audio permanently?")) return;
    try { await api(`/api/projects/${id}`, { method: "DELETE" }); load(); } catch (e) { setError((e as Error).message); }
  };

  const u = usage?.usage;
  const plan = usage?.plan;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Your projects</h1>
          <p className="text-sm text-muted">Upload a song to separate stems, detect chords and start practising.</p>
        </div>
      </div>

      {plan && u && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Meter label="Uploads this month" value={u.uploadsThisMonth} max={plan.maxUploadsPerMonth} />
          <Meter label="Projects" value={u.projects} max={plan.maxProjects} />
          <Meter label="Storage (SQL Server)" value={u.storageBytes} max={plan.maxStorageMb * 1024 * 1024} format={formatBytes} />
          <Meter label="Processing minutes" value={Math.round(u.processingSecondsThisMonth / 60)} max={plan.maxProcessingMinutesPerMonth} />
        </div>
      )}

      <Card title="New project">
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}
          onClick={() => input.current?.click()}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition ${drag ? "border-accent bg-accent/5" : "border-line hover:border-muted"}`}
        >
          <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
          {file ? (
            <p><b>{file.name}</b> <span className="text-muted">· {formatBytes(file.size)}</span></p>
          ) : (
            <p className="text-muted">Drop an audio file here or click to browse<br /><span className="text-xs">MP3, WAV, FLAC, OGG, M4A, AAC, AIFF · up to {plan?.maxFileSizeMb ?? "…"} MB on your plan</span></p>
          )}
        </div>
        {file && (
          <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <Field label="Title"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field label="Artist (optional)"><input className={inputCls} value={artist} onChange={(e) => setArtist(e.target.value)} /></Field>
            <Button variant="primary" onClick={create} loading={progress !== null}>Upload & analyse</Button>
          </div>
        )}
        {progress !== null && (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent transition-all" style={{ width: `${progress * 100}%` }} /></div>
            <p className="mt-1 text-xs text-muted">Uploading to secure storage… {Math.round(progress * 100)}%</p>
          </div>
        )}
        <div className="mt-3"><ErrorText error={error} /></div>
      </Card>

      {projects === null ? <div className="py-10 text-center text-muted"><Spinner /></div> : projects.length === 0 ? (
        <Empty>No projects yet — upload your first song above.</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <div key={p.projectId} className="group rounded-xl border border-line bg-surface p-4 transition hover:border-muted">
              <Link href={`/projects/${p.projectId}`} className="block">
                <h3 className="truncate font-semibold">{p.title}</h3>
                <p className="truncate text-sm text-muted">{p.artist || "Unknown artist"}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {p.keyName && <Badge tone="accent">{p.keyName}</Badge>}
                  {p.bpm && <Badge tone="teal">{Math.round(p.bpm)} BPM</Badge>}
                  {p.timeSignature && <Badge>{p.timeSignature}</Badge>}
                  {p.stemCount > 0 && <Badge tone="violet">{p.stemCount} stems</Badge>}
                </div>
              </Link>
              <div className="mt-3 flex items-center justify-between text-xs text-muted">
                <span>{formatTime(p.durationSeconds)} · {formatBytes(p.storageBytes)}</span>
                <button onClick={() => remove(p.projectId)} className="opacity-0 transition group-hover:opacity-100 hover:text-rose">Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Meter({ label, value, max, format = (n: number) => String(n) }: { label: string; value: number; max: number; format?: (n: number) => string }) {
  const pct = Math.min(100, (value / Math.max(1, max)) * 100);
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="flex justify-between text-xs text-muted"><span>{label}</span><span>{format(value)} / {format(max)}</span></div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full ${pct > 90 ? "bg-rose" : "bg-teal"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
