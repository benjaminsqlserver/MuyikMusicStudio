"use client";
import { useCallback, useEffect, useState } from "react";
import { api, audioUrl, MasteringProject } from "@/lib/api";
import { Badge, Button, Card, cx, ErrorText, inputCls, Slider, UpgradeNote } from "../ui";
import { trackLabel, useStudio } from "./context";

const PRESETS = [
  { id: "gospel-worship", name: "Gospel Worship", lufs: -14, desc: "Warm, smooth and spacious for congregational worship." },
  { id: "contemporary-gospel", name: "Contemporary Gospel", lufs: -12, desc: "Punchy low end, bright vocals, modern loudness." },
  { id: "african-gospel-highlife", name: "African Gospel & Highlife", lufs: -12, desc: "Lively mids for guitars and percussion, wide stereo." },
  { id: "jazz", name: "Jazz", lufs: -16, desc: "Natural dynamics, gentle glue, open top end." },
  { id: "pop", name: "Pop", lufs: -10, desc: "Loud, polished and bright for streaming." },
  { id: "acoustic", name: "Acoustic", lufs: -14, desc: "Clear presence and controlled low end." },
  { id: "classical", name: "Classical", lufs: -18, desc: "Transparent, maximum dynamic range." },
];

export default function MasteringTab() {
  const s = useStudio();
  const { detail, me, setMixIds } = s;
  const [preset, setPreset] = useState(PRESETS[0].id);
  const [input, setInput] = useState(s.original?.audioFileId ?? "");
  const [settings, setSettings] = useState({ targetLufs: -14, lowGain: 0, midGain: 0, highGain: 0, compression: 1, stereoWidth: 1.15, noiseReduction: true });
  const [format, setFormat] = useState("wav");
  const [quality, setQuality] = useState("standard");
  const [masters, setMasters] = useState<MasteringProject[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api<MasteringProject[]>(`/api/projects/${detail.project.projectId}/mastering`).then(setMasters).catch(() => {}); }, [detail.project.projectId]);
  useEffect(load, [load, detail.jobs]);

  if (!me.plan.mastering) return <UpgradeNote feature="AI mastering (Studio plan)" />;

  const choose = (id: string) => {
    setPreset(id);
    setSettings((x) => ({ ...x, targetLufs: PRESETS.find((p) => p.id === id)!.lufs }));
  };
  const run = async () => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${detail.project.projectId}/mastering`, { method: "POST", json: { audioFileId: input, preset, settings, exportFormat: format, quality } });
      load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const qualities = ["standard", "high", "studio"];
  const maxQ = qualities.indexOf(me.plan.maxExportQuality);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <Card title="Genre preset">
          <div className="grid gap-2 sm:grid-cols-2">
            {PRESETS.map((p) => (
              <button key={p.id} onClick={() => choose(p.id)} className={cx("rounded-lg border p-3 text-left", preset === p.id ? "border-accent bg-accent/10" : "border-line hover:border-muted")}>
                <span className="font-semibold">{p.name}</span> <span className="text-xs text-muted">{p.lufs} LUFS</span>
                <span className="block text-xs text-muted">{p.desc}</span>
              </button>
            ))}
          </div>
        </Card>
        <Card title="Mastered versions">
          {masters.length === 0 ? <p className="text-sm text-muted">No masters yet.</p> : (
            <ul className="divide-y divide-line text-sm">
              {masters.map((m) => (
                <li key={m.masteringProjectId} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="flex-1">{PRESETS.find((p) => p.id === m.preset)?.name ?? m.preset} <span className="text-muted">· {m.exportFormat.toUpperCase()}</span></span>
                  <Badge tone={m.status === "Completed" ? "teal" : m.status === "Failed" ? "rose" : "violet"}>{m.status}</Badge>
                  {m.integratedLufs != null && <Badge>{m.integratedLufs.toFixed(1)} LUFS · {m.truePeakDb?.toFixed(1)} dBTP</Badge>}
                  {m.outputAudioFileId && (
                    <>
                      <Button size="sm" onClick={() => setMixIds([m.outputAudioFileId!])}>B · Mastered</Button>
                      <Button size="sm" variant="ghost" onClick={() => setMixIds([m.inputAudioFileId])}>A · Original</Button>
                      <a className="text-accent" href={audioUrl(m.outputAudioFileId, "download")}>Download</a>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">Use A/B to compare at the same position with the transport above.</p>
        </Card>
      </div>

      <Card title="Mastering chain">
        <div className="space-y-3">
          <label className="block text-xs text-muted">Source
            <select className={inputCls} value={input} onChange={(e) => setInput(e.target.value)}>
              {detail.files.filter((f) => f.processingStatus === "Completed" && f.audioCategory !== "Mastered").map((f) => <option key={f.audioFileId} value={f.audioFileId}>{trackLabel(f)}</option>)}
            </select>
          </label>
          <Slider label="Target loudness" value={settings.targetLufs} min={-23} max={-8} step={0.5} format={(v) => `${v} LUFS`} onChange={(v) => setSettings({ ...settings, targetLufs: v })} />
          <Slider label="Low EQ" value={settings.lowGain} min={-6} max={6} step={0.5} format={(v) => `${v > 0 ? "+" : ""}${v} dB`} onChange={(v) => setSettings({ ...settings, lowGain: v })} />
          <Slider label="Mid EQ" value={settings.midGain} min={-6} max={6} step={0.5} format={(v) => `${v > 0 ? "+" : ""}${v} dB`} onChange={(v) => setSettings({ ...settings, midGain: v })} />
          <Slider label="High EQ" value={settings.highGain} min={-6} max={6} step={0.5} format={(v) => `${v > 0 ? "+" : ""}${v} dB`} onChange={(v) => setSettings({ ...settings, highGain: v })} />
          <Slider label="Compression" value={settings.compression} min={0} max={2} step={0.1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setSettings({ ...settings, compression: v })} />
          <Slider label="Stereo width" value={settings.stereoWidth} min={0.8} max={1.6} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setSettings({ ...settings, stereoWidth: v })} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.noiseReduction} onChange={(e) => setSettings({ ...settings, noiseReduction: e.target.checked })} /> Noise reduction</label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-muted">Format
              <select className={inputCls} value={format} onChange={(e) => setFormat(e.target.value)}><option value="wav">WAV</option><option value="flac">FLAC</option><option value="mp3">MP3</option></select>
            </label>
            <label className="text-xs text-muted">Quality
              <select className={inputCls} value={quality} onChange={(e) => setQuality(e.target.value)}>
                {qualities.map((q, i) => <option key={q} value={q} disabled={i > maxQ}>{q}{i > maxQ ? " (upgrade)" : ""}</option>)}
              </select>
            </label>
          </div>
          <p className="text-xs text-muted">Peak management: true-peak limited to −1 dBTP.</p>
          <Button variant="primary" className="w-full" onClick={run} loading={busy}>Master track</Button>
          <ErrorText error={error} />
        </div>
      </Card>
    </div>
  );
}
