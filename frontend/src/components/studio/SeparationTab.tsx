"use client";
import { useMemo, useState } from "react";
import { audioUrl, formatTime } from "@/lib/api";
import { Badge, Button, Card, cx, Empty, ErrorText } from "../ui";
import { CATEGORY_COLORS, useStudio } from "./context";

const LEVELS = [
  { stems: 2, label: "2 stems", desc: "Vocals + instrumental" },
  { stems: 4, label: "4 stems", desc: "Vocals, drums, bass, other" },
  { stems: 6, label: "6 stems", desc: "Adds guitar and piano" },
];

export default function SeparationTab() {
  const s = useStudio();
  const { detail, me, player, mixIds, setMixIds } = s;
  const [stems, setStems] = useState(Math.min(4, me.plan.stemSeparationLevel));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [compareSaved, setCompareSaved] = useState<string[] | null>(null);
  const running = detail.jobs.find((j) => j.jobType === "Separate" && (j.status === "Queued" || j.status === "Running"));
  const original = s.original!;
  const myStems = detail.stems.filter((x) => x.sourceAudioFileId === original.audioFileId);

  const lastSeparation = detail.jobs.find((j) => j.jobType === "Separate" && j.status === "Completed" && j.resultJson);
  const vocalActivity = useMemo(() => {
    try { return (JSON.parse(lastSeparation?.resultJson ?? "{}").result?.vocal_activity ?? []) as { start: number; end: number }[]; } catch { return []; }
  }, [lastSeparation]);
  const engine = useMemo(() => { try { return JSON.parse(lastSeparation?.resultJson ?? "{}").engine as string | undefined; } catch { return undefined; } }, [lastSeparation]);

  const run = async () => {
    setBusy(true); setError(null);
    try { await s.runJob("Separate", original.audioFileId, { stems, format: "wav" }); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const ids = (types: string[]) => myStems.filter((x) => types.includes(x.stemType)).map((x) => x.audioFileId);
  const allStemIds = myStems.map((x) => x.audioFileId);
  const vocals = ids(["vocals"]);
  const backing = myStems.filter((x) => x.stemType !== "vocals").map((x) => x.audioFileId);
  const isolate = (fileIds: string[]) => { setCompareSaved(null); setMixIds(fileIds); };
  const comparing = compareSaved !== null;
  const toggleCompare = () => {
    if (comparing) { setMixIds(compareSaved!); setCompareSaved(null); }
    else { setCompareSaved(mixIds); setMixIds([original.audioFileId]); }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <div className="space-y-4">
        <Card title="Stems" actions={engine && <Badge tone="violet">{engine}</Badge>}>
          {myStems.length === 0 ? <Empty>{running ? `Separating… ${running.progress}%` : "Run AI separation to create individual stems."}</Empty> : (
            <ul className="divide-y divide-line">
              {myStems.map((st) => {
                const inMix = mixIds.includes(st.audioFileId);
                return (
                  <li key={st.stemId} className="flex items-center gap-3 py-2">
                    <span className="h-3 w-3 rounded-full" style={{ background: CATEGORY_COLORS[s.file(st.audioFileId)?.audioCategory ?? "Other"] }} />
                    <span className="flex-1 font-medium capitalize">{st.stemType}</span>
                    <Button size="sm" variant={inMix ? "secondary" : "ghost"} onClick={() => setMixIds(inMix ? mixIds.filter((x) => x !== st.audioFileId) : [...mixIds, st.audioFileId])}>{inMix ? "In mixer" : "Add to mixer"}</Button>
                    <Button size="sm" onClick={() => isolate([st.audioFileId])}>Isolate</Button>
                    <a className="text-sm text-accent" href={audioUrl(st.audioFileId, "download")}>Download</a>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {myStems.length > 0 && (
          <Card title="Vocal & instrument isolation">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => isolate(vocals)} disabled={!vocals.length}>🎤 Vocals only</Button>
              <Button onClick={() => isolate(backing)} disabled={!backing.length}>🎹 Remove vocals (backing track)</Button>
              {["drums", "bass", "piano", "guitar", "other"].filter((t) => ids([t]).length).map((t) => (
                <Button key={t} onClick={() => isolate(ids([t]))} className="capitalize">{t} only</Button>
              ))}
              <Button onClick={() => isolate(allStemIds)}>All stems</Button>
            </div>
            <div className="mt-4 flex items-center gap-3 rounded-lg bg-surface-2/60 p-3">
              <span className="text-sm">Compare</span>
              <div className="inline-flex rounded-lg border border-line p-0.5 text-sm">
                <button onClick={() => comparing || toggleCompare()} className={cx("rounded-md px-3 py-1", comparing ? "bg-accent text-accent-ink" : "text-muted")}>A · Original</button>
                <button onClick={() => comparing && toggleCompare()} className={cx("rounded-md px-3 py-1", !comparing ? "bg-teal text-black" : "text-muted")}>B · Processed</button>
              </div>
              <span className="text-xs text-muted">Switches instantly at the same playback position ({formatTime(player.currentTime)}).</span>
            </div>
            {vocalActivity.length > 0 && (
              <div className="mt-4">
                <p className="mb-1 text-xs text-muted">Detected vocal activity</p>
                <div className="relative h-4 rounded bg-surface-2">
                  {vocalActivity.map((v, i) => {
                    const d = player.duration || detail.project.durationSeconds || 1;
                    return <button key={i} onClick={() => player.seek(v.start)} className="absolute top-0 h-full rounded bg-rose/60" style={{ left: `${(v.start / d) * 100}%`, width: `${((v.end - v.start) / d) * 100}%` }} title={`${formatTime(v.start)}–${formatTime(v.end)}`} />;
                  })}
                </div>
              </div>
            )}
          </Card>
        )}
      </div>

      <Card title="AI stem separation">
        <div className="space-y-2">
          {LEVELS.map((l) => {
            const locked = l.stems > me.plan.stemSeparationLevel;
            return (
              <button key={l.stems} disabled={locked} onClick={() => setStems(l.stems)}
                className={cx("w-full rounded-lg border p-3 text-left", stems === l.stems ? "border-accent bg-accent/10" : "border-line", locked && "opacity-50")}>
                <span className="font-semibold">{l.label}</span> {locked && <Badge tone="accent">Upgrade</Badge>}
                <span className="block text-xs text-muted">{l.desc}</span>
              </button>
            );
          })}
        </div>
        <Button variant="primary" className="mt-4 w-full" onClick={run} loading={busy || !!running}>{running ? `Separating ${running.progress}%` : "Separate stems"}</Button>
        <p className="mt-2 text-xs text-muted">Each stem is stored as its own audio file. Your original upload is never modified.</p>
        <ErrorText error={error} />
      </Card>
    </div>
  );
}
