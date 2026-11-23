"use client";
import { useEffect, useState } from "react";
import { api, audioUrl, formatBytes, formatTime } from "@/lib/api";
import { Badge, Button, Card, ErrorText } from "../ui";
import { trackLabel, useStudio } from "./context";

interface Version { audioVersionId: string; versionNumber: number; versionDescription: string; storedAudioFileId: string; fileSizeBytes: number; createdAt: string }

const STATUS_TONE: Record<string, "teal" | "rose" | "violet" | "accent" | "muted"> = { Completed: "teal", Failed: "rose", Running: "violet", Queued: "accent", Cancelled: "muted" };

export default function FilesTab() {
  const s = useStudio();
  const { detail } = s;
  const [versions, setVersions] = useState<Version[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api<Version[]>(`/api/projects/${detail.project.projectId}/versions`).then(setVersions).catch(() => {}); }, [detail]);

  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await s.reload(); } catch (e) { setError((e as Error).message); } };

  return (
    <div className="space-y-4">
      <ErrorText error={error} />
      <Card title={`Audio files (${detail.files.length}) · stored in SQL Server`}>
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-xs uppercase text-muted">
              <tr><th className="py-2">Name</th><th>Category</th><th>Duration</th><th>Format</th><th>Size</th><th>Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {detail.files.map((f) => (
                <tr key={f.audioFileId}>
                  <td className="max-w-[260px] truncate py-2" title={f.fileName}>{trackLabel(f)}</td>
                  <td><Badge>{f.audioCategory}</Badge></td>
                  <td className="tabular-nums">{formatTime(f.durationSeconds)}</td>
                  <td className="text-xs text-muted">{f.fileExtension.toUpperCase()}{f.sampleRate ? ` · ${(f.sampleRate / 1000).toFixed(1)}kHz` : ""}{f.bitDepth ? ` · ${f.bitDepth}-bit` : ""}{f.bitRate && !f.bitDepth ? ` · ${Math.round(f.bitRate / 1000)}kbps` : ""}{f.numberOfChannels ? ` · ${f.numberOfChannels === 1 ? "mono" : "stereo"}` : ""}</td>
                  <td className="tabular-nums">{formatBytes(f.fileSizeBytes)}</td>
                  <td><Badge tone={f.processingStatus === "Completed" ? "teal" : f.processingStatus === "Failed" ? "rose" : "accent"}>{f.processingStatus}</Badge></td>
                  <td className="space-x-2 whitespace-nowrap text-right">
                    {f.processingStatus === "Completed" && <a className="text-accent" href={audioUrl(f.audioFileId, "download")}>Download</a>}
                    {f.audioCategory !== "Original" && (
                      <button className="text-muted hover:text-rose" onClick={() => confirm(`Delete ${f.fileName}?`) && act(() => api(`/api/audio/${f.audioFileId}`, { method: "DELETE" }))}>Delete</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Version history of the original">
        <ol className="space-y-1 text-sm">
          {versions.map((v) => (
            <li key={v.audioVersionId} className="flex items-center gap-2">
              <Badge tone="accent">v{v.versionNumber}</Badge>
              <span className="flex-1 truncate">{v.versionDescription}</span>
              <span className="text-xs text-muted">{formatBytes(v.fileSizeBytes)} · {new Date(v.createdAt).toLocaleString()}</span>
            </li>
          ))}
        </ol>
      </Card>

      <Card title="Processing jobs">
        <ul className="divide-y divide-line text-sm">
          {detail.jobs.map((j) => (
            <li key={j.jobId} className="flex flex-wrap items-center gap-2 py-2">
              <span className="w-28 font-medium">{j.jobType}</span>
              <Badge tone={STATUS_TONE[j.status] ?? "muted"}>{j.status}{j.status === "Running" ? ` ${j.progress}%` : ""}</Badge>
              <span className="flex-1 truncate text-xs text-muted">{s.fileName(j.inputAudioFileId)}</span>
              {j.createdAt && <span className="text-xs text-muted">{new Date(j.createdAt).toLocaleString()}</span>}
              {j.status === "Failed" && <Button size="sm" onClick={() => act(() => api(`/api/jobs/${j.jobId}/retry`, { method: "POST" }))}>Retry</Button>}
              {j.status === "Queued" && <Button size="sm" variant="ghost" onClick={() => act(() => api(`/api/jobs/${j.jobId}/cancel`, { method: "POST" }))}>Cancel</Button>}
              {j.errorMessage && <p className="w-full text-xs text-rose">{j.errorMessage}</p>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
