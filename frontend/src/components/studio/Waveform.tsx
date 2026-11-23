"use client";
import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import TimelinePlugin from "wavesurfer.js/dist/plugins/timeline.esm.js";

export interface WaveformProps {
  media: HTMLAudioElement;
  color?: string;
  height?: number;
  zoom?: number;
  timeline?: boolean;
  loop?: { start: number; end: number } | null;
  onLoopSelect?: (start: number, end: number) => void;
  onSeek?: (t: number) => void;
}

/** WaveSurfer waveform bound to an existing (range-streamed) media element owned by the MultitrackPlayer. */
export default function Waveform({ media, color = "#2fd3b5", height = 64, zoom = 0, timeline, loop, onLoopSelect, onSeek }: WaveformProps) {
  const container = useRef<HTMLDivElement>(null);
  const tl = useRef<HTMLDivElement>(null);
  const ws = useRef<WaveSurfer | null>(null);
  const regions = useRef<RegionsPlugin | null>(null);
  const cb = useRef({ onLoopSelect, onSeek });
  cb.current = { onLoopSelect, onSeek };

  useEffect(() => {
    if (!container.current) return;
    const reg = RegionsPlugin.create();
    const plugins: unknown[] = [reg];
    if (timeline && tl.current) plugins.push(TimelinePlugin.create({ container: tl.current, height: 16, style: { color: "#8b93a7", fontSize: "10px" } }));
    const w = WaveSurfer.create({
      container: container.current,
      media,
      url: media.currentSrc || media.src,
      height,
      waveColor: color + "99",
      progressColor: color,
      cursorColor: "#f2b33d",
      cursorWidth: 2,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      dragToSeek: true,
      plugins: plugins as never[],
    });
    if (onLoopSelect) {
      reg.enableDragSelection({ color: "rgba(242,179,61,0.18)" });
      const emit = (r: Region) => {
        reg.getRegions().forEach((o) => { if (o.id !== r.id) o.remove(); });
        cb.current.onLoopSelect?.(r.start, r.end);
      };
      reg.on("region-created", emit);
      reg.on("region-updated", emit);
    }
    w.on("interaction", (t) => cb.current.onSeek?.(t));
    ws.current = w;
    regions.current = reg;
    return () => { w.destroy(); ws.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, color, height, timeline]);

  useEffect(() => {
    const w = ws.current;
    if (!w) return;
    const apply = () => { try { w.zoom(zoom); } catch { /* not decoded yet */ } };
    if (w.getDuration() > 0) apply(); else w.once("ready", apply);
  }, [zoom]);

  useEffect(() => {
    const reg = regions.current;
    if (!reg) return;
    const existing = reg.getRegions();
    if (!loop) { existing.forEach((r) => r.remove()); return; }
    if (existing.length === 1 && Math.abs(existing[0].start - loop.start) < 0.01 && Math.abs(existing[0].end - loop.end) < 0.01) return;
    existing.forEach((r) => r.remove());
    const add = () => reg.addRegion({ start: loop.start, end: loop.end, color: "rgba(242,179,61,0.18)", drag: true, resize: true });
    if ((ws.current?.getDuration() ?? 0) > 0) add(); else ws.current?.once("ready", add);
  }, [loop]);

  return (
    <div className="w-full min-w-0">
      <div ref={container} className="w-full" />
      {timeline && <div ref={tl} />}
    </div>
  );
}
