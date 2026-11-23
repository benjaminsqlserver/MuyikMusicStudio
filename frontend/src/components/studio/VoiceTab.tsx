"use client";
import { useMemo, useRef, useState } from "react";
import { api, audioUrl, AudioFile, formatTime, Job } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Metronome } from "@/lib/music";
import { uploadAudio } from "@/lib/upload";
import { Badge, Button, Card, cx, Empty, ErrorText, inputCls, UpgradeNote } from "../ui";
import { trackLabel, useStudio } from "./context";

interface PitchResult {
  notes: { start: number; end: number; note: string; midi: number; cents: number }[];
  pitch_track: [number, number | null][];
  mean_abs_cents: number | null; in_tune_percent: number | null; voiced_percent: number;
  range: { low: string; high: string } | null;
}

export default function VoiceTab() {
  const s = useStudio();
  const { refresh } = useAuth();
  const { detail, me, player } = s;
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [withBacking, setWithBacking] = useState(true);
  const [preview, setPreview] = useState<Blob | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const importInput = useRef<HTMLInputElement>(null);

  if (!me.plan.voiceStudio) return <UpgradeNote feature="Voice Studio (Studio plan)" />;

  const recordings = detail.files.filter((f) => f.audioCategory === "Recording" && f.processingStatus === "Completed");
  const sel = recordings.find((r) => r.audioFileId === selected) ?? recordings[0];

  const start = async () => {
    setError(null); setPreview(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); setPreview(new Blob(chunks.current, { type: "audio/webm" })); };
      if (withBacking) {
        const m = new Metronome();
        m.bpm = Math.round((detail.project.bpm ?? 100) * s.tempo);
        m.beatsPerBar = detail.project.timeSignature === "3/4" ? 3 : 4;
        await m.countIn(1);
        player.play();
      }
      rec.start(1000);
      recorder.current = rec;
      setRecording(true);
    } catch (e) { setError(`Microphone unavailable: ${(e as Error).message}`); }
  };
  const stop = () => { recorder.current?.stop(); setRecording(false); if (withBacking) player.pause(); };

  const save = async (blob: Blob, name: string) => {
    setUploadPct(0); setError(null);
    try { const r = await uploadAudio(detail.project.projectId, blob, name, setUploadPct, "Recording"); setPreview(null); await s.reload(); setSelected(r.file.audioFileId); }
    catch (e) { setError((e as Error).message); } finally { setUploadPct(null); }
  };

  const grantConsent = async () => {
    try { await api("/api/account/voice-consent", { method: "POST" }); await refresh(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <div className="space-y-4">
        <Card title="Record or import vocals">
          <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={withBacking} onChange={(e) => setWithBacking(e.target.checked)} /> Play the mixer while recording (1-bar count-in)</label>
          {recording ? (
            <Button variant="danger" className="w-full" onClick={stop}><span className="h-2 w-2 animate-pulse rounded-full bg-rose" /> Stop recording · {formatTime(player.currentTime)}</Button>
          ) : (
            <Button variant="primary" className="w-full" onClick={start}>● Record</Button>
          )}
          <p className="mt-2 text-xs text-muted">Use headphones so the backing track is not captured by the microphone.</p>
          {preview && (
            <div className="mt-3 space-y-2">
              <audio controls src={URL.createObjectURL(preview)} className="w-full" />
              <div className="flex gap-2">
                <Button variant="primary" onClick={() => save(preview, `Vocal take ${new Date().toLocaleString().replace(/[/:]/g, "-")}.webm`)}>Save take</Button>
                <Button variant="ghost" onClick={() => setPreview(null)}>Discard</Button>
              </div>
            </div>
          )}
          <div className="mt-4 border-t border-line pt-3">
            <input ref={importInput} type="file" hidden accept=".wav,.mp3,.flac,.m4a,.ogg,.webm,.aac,.aiff" onChange={(e) => { const f = e.target.files?.[0]; if (f) save(f, f.name); }} />
            <Button className="w-full" onClick={() => importInput.current?.click()}>Import a vocal file</Button>
          </div>
          {uploadPct !== null && <p className="mt-2 text-xs text-muted">Saving… {Math.round(uploadPct * 100)}%</p>}
          <ErrorText error={error} />
        </Card>

        <Card title="Takes">
          {recordings.length === 0 ? <Empty>No vocal takes yet.</Empty> : (
            <ul className="space-y-1 text-sm">
              {recordings.map((r) => (
                <li key={r.audioFileId}>
                  <button onClick={() => setSelected(r.audioFileId)} className={cx("w-full truncate rounded-md px-2 py-1.5 text-left", sel?.audioFileId === r.audioFileId ? "bg-surface-2 text-ink" : "text-muted hover:text-ink")}>
                    {r.fileName} <span className="text-xs">· {formatTime(r.durationSeconds)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {!me.voiceConsentAt && (
          <Card title="Voice authorisation">
            <p className="mb-2 text-sm text-muted">Harmony generation transforms a real voice. Confirm you have the right to process it.</p>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              I confirm the vocals I process are my own, or I have the singer&apos;s permission to transform and generate audio from their voice.</label>
            <Button className="mt-3" disabled={!consent} onClick={grantConsent}>Confirm authorisation</Button>
          </Card>
        )}
      </div>

      {sel ? <TakeTools take={sel} /> : <Card><Empty>Record or import a take to analyse pitch, clean up, align and build harmonies.</Empty></Card>}
    </div>
  );
}

function TakeTools({ take }: { take: AudioFile }) {
  const s = useStudio();
  const { detail, me } = s;
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState(s.original?.audioFileId ?? "");
  const [voices, setVoices] = useState<string[]>(["third_above"]);
  const [reverb, setReverb] = useState(false);
  const jobsFor = (type: string) => detail.jobs.filter((j) => j.jobType === type && j.inputAudioFileId === take.audioFileId);
  const busy = (type: string) => jobsFor(type).some((j) => j.status === "Queued" || j.status === "Running");
  const latestPitch = jobsFor("VocalPitch").find((j) => j.status === "Completed" && j.resultJson);
  const pitch = useMemo<PitchResult | null>(() => { try { return latestPitch ? JSON.parse(latestPitch.resultJson!).result : null; } catch { return null; } }, [latestPitch]);
  const outputs = detail.files.filter((f) => f.sourceAudioFileId === take.audioFileId);
  const run = async (type: string, params?: Record<string, unknown>) => {
    setError(null);
    try { await s.runJob(type, take.audioFileId, params); } catch (e) { setError((e as Error).message); }
  };
  const failed = (type: string) => jobsFor(type).find((j: Job) => j.status === "Failed")?.errorMessage;

  return (
    <div className="space-y-4">
      <Card title={take.fileName} actions={<><Button size="sm" onClick={() => s.setMixIds([...new Set([...s.mixIds, take.audioFileId])])}>Add to mixer</Button><a className="text-sm text-accent" href={audioUrl(take.audioFileId, "download")}>Download</a></>}>
        <audio controls src={audioUrl(take.audioFileId)} className="w-full" crossOrigin="anonymous" />
        <ErrorText error={error} />
      </Card>

      <Card title="Vocal pitch analysis" actions={<Button size="sm" onClick={() => run("VocalPitch")} loading={busy("VocalPitch")}>Analyse pitch</Button>}>
        {pitch ? (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              {pitch.in_tune_percent != null && <Badge tone={pitch.in_tune_percent > 75 ? "teal" : "accent"}>{pitch.in_tune_percent}% in tune (±25 cents)</Badge>}
              {pitch.mean_abs_cents != null && <Badge>avg deviation {pitch.mean_abs_cents} cents</Badge>}
              {pitch.range && <Badge tone="violet">Range {pitch.range.low} – {pitch.range.high}</Badge>}
              <Badge>{pitch.voiced_percent}% voiced</Badge>
            </div>
            <PitchGraph result={pitch} />
          </>
        ) : <p className="text-sm text-muted">Detects the notes you sang and how close each one is to perfect pitch.</p>}
        <ErrorText error={failed("VocalPitch")} />
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Clean-up & effects">
          <p className="mb-2 text-sm text-muted">Rumble filter, noise reduction, de-essing, compression and level.</p>
          <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={reverb} onChange={(e) => setReverb(e.target.checked)} /> Add vocal reverb</label>
          <Button onClick={() => run("VocalCleanup", { reverb })} loading={busy("VocalCleanup")}>Clean up vocal</Button>
          <ErrorText error={failed("VocalCleanup")} />
        </Card>
        <Card title="Timing alignment">
          <label className="mb-3 block text-xs text-muted">Align to
            <select className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)}>
              {detail.files.filter((f) => f.processingStatus === "Completed" && f.audioFileId !== take.audioFileId && f.audioCategory !== "Recording").map((f) => <option key={f.audioFileId} value={f.audioFileId}>{trackLabel(f)}</option>)}
            </select>
          </label>
          <Button onClick={() => run("VocalAlign", { extraAudioFileIds: [reference] })} loading={busy("VocalAlign")} disabled={!reference}>Align vocal</Button>
          <ErrorText error={failed("VocalAlign")} />
        </Card>
      </div>

      <Card title="Harmony & background vocal arrangement">
        {!me.voiceConsentAt ? <p className="text-sm text-muted">Confirm voice authorisation (left) to enable harmony generation.</p> : !detail.key ? <p className="text-sm text-muted">Waiting for key detection…</p> : (
          <>
            <p className="mb-2 text-sm text-muted">Builds diatonic harmonies in {detail.key.keyName} from your own take.</p>
            <div className="mb-3 flex flex-wrap gap-3 text-sm">
              {[["third_above", "3rd above"], ["fifth_above", "5th above"], ["third_below", "3rd below"], ["sixth_below", "6th below"], ["octave_above", "Octave"]].map(([v, l]) => (
                <label key={v} className="flex items-center gap-1.5"><input type="checkbox" checked={voices.includes(v)} onChange={(e) => setVoices(e.target.checked ? [...voices, v].slice(-3) : voices.filter((x) => x !== v))} /> {l}</label>
              ))}
            </div>
            <Button variant="primary" disabled={!voices.length} onClick={() => run("Harmony", { tonic: detail.key!.tonic, mode: detail.key!.mode, voices })} loading={busy("Harmony")}>Generate harmonies</Button>
          </>
        )}
        <ErrorText error={failed("Harmony")} />
      </Card>

      {outputs.length > 0 && (
        <Card title="Processed versions of this take">
          <ul className="divide-y divide-line text-sm">
            {outputs.map((o) => (
              <li key={o.audioFileId} className="flex items-center gap-2 py-2">
                <span className="flex-1 truncate">{trackLabel(o)}</span>
                <Button size="sm" onClick={() => s.setMixIds([...new Set([...s.mixIds, o.audioFileId])])}>Add to mixer</Button>
                <a className="text-accent" href={audioUrl(o.audioFileId, "download")}>Download</a>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function PitchGraph({ result }: { result: PitchResult }) {
  const pts = result.pitch_track.filter((p): p is [number, number] => p[1] != null);
  if (!pts.length) return <p className="text-sm text-muted">No sung notes detected.</p>;
  const midi = (hz: number) => 69 + 12 * Math.log2(hz / 440);
  const ms = pts.map((p) => midi(p[1]));
  const lo = Math.floor(Math.min(...ms)) - 1, hi = Math.ceil(Math.max(...ms)) + 1;
  const T = result.pitch_track[result.pitch_track.length - 1][0] || 1;
  const W = 800, H = 220;
  const x = (t: number) => (t / T) * W, y = (m: number) => H - ((m - lo) / (hi - lo)) * H;
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full rounded-lg bg-bg">
      {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((m) => (
        <g key={m}>
          <line x1={0} x2={W} y1={y(m)} y2={y(m)} stroke={m % 12 === 0 ? "#3a4357" : "#1d2333"} />
          {(hi - lo < 30 || m % 12 === 0) && <text x={2} y={y(m) - 2} fontSize={9} fill="#8b93a7">{names[m % 12]}{Math.floor(m / 12) - 1}</text>}
        </g>
      ))}
      {result.notes.map((n, i) => (
        <rect key={i} x={x(n.start)} width={Math.max(1, x(n.end) - x(n.start))} y={y(Math.round(n.midi)) - 3} height={6} rx={2}
          fill={Math.abs(n.cents) < 25 ? "rgba(47,211,181,0.35)" : "rgba(240,101,122,0.35)"} />
      ))}
      <polyline fill="none" stroke="#f2b33d" strokeWidth={1.5}
        points={pts.map((p) => `${x(p[0]).toFixed(1)},${y(midi(p[1])).toFixed(1)}`).join(" ")} />
    </svg>
  );
}
