"use client";
import { chordMidi, guitarVoicings, GuitarVoicing, noteName, parseChord, playChord, QUALITIES } from "@/lib/music";
import { cx } from "./ui";

const BLACK = new Set([1, 3, 6, 8, 10]);

export function PianoKeyboard({ start = 48, end = 84, highlighted = [], secondary = [], onPress, onRelease, showNames = true, height = 160, flats = false }: {
  start?: number; end?: number; highlighted?: number[]; secondary?: number[]; onPress?: (m: number) => void; onRelease?: (m: number) => void;
  showNames?: boolean; height?: number; flats?: boolean;
}) {
  const whites: number[] = [];
  for (let m = start; m <= end; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const w = 100 / whites.length;
  const hl = new Set(highlighted);
  const sec = new Set(secondary.map((m) => m % 12));
  const keyProps = (m: number) => ({
    onPointerDown: (e: React.PointerEvent) => { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); onPress?.(m); },
    onPointerUp: () => onRelease?.(m),
    onPointerEnter: (e: React.PointerEvent) => { if (e.buttons === 1) onPress?.(m); },
  });
  return (
    <div className="relative w-full select-none touch-none" style={{ height }}>
      {whites.map((m, i) => (
        <button key={m} aria-label={noteName(m, flats)} {...keyProps(m)}
          className={cx("absolute top-0 h-full rounded-b-md border border-black/40 transition-colors",
            hl.has(m) ? "bg-accent" : sec.has(m % 12) ? "bg-teal/40" : "bg-[#f4f1ea] hover:bg-white")}
          style={{ left: `${i * w}%`, width: `${w}%` }}>
          {showNames && <span className="absolute bottom-1 left-0 right-0 text-center text-[10px] font-medium text-black/60">{noteName(m, flats)}{m % 12 === 0 ? Math.floor(m / 12) - 1 : ""}</span>}
        </button>
      ))}
      {Array.from({ length: end - start + 1 }, (_, k) => start + k).filter((m) => BLACK.has(m % 12)).map((m) => {
        const idx = whites.findIndex((x) => x > m);
        return (
          <button key={m} aria-label={noteName(m, flats)} {...keyProps(m)}
            className={cx("absolute top-0 z-10 rounded-b-md border border-black transition-colors",
              hl.has(m) ? "bg-accent" : sec.has(m % 12) ? "bg-teal" : "bg-[#15171c] hover:bg-[#2a2d36]")}
            style={{ left: `${idx * w - w * 0.3}%`, width: `${w * 0.6}%`, height: "62%" }}>
            {showNames && hl.has(m) && <span className="absolute bottom-1 left-0 right-0 text-center text-[9px] text-black">{noteName(m, flats)}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function GuitarDiagram({ voicing, name, size = 1 }: { voicing: GuitarVoicing; name?: string; size?: number }) {
  const W = 110 * size, H = 130 * size, padX = 18 * size, padTop = 26 * size, frets = 5;
  const sx = (W - 2 * padX) / 5, fy = (H - padTop - 10 * size) / frets;
  return (
    <svg width={W} height={H} className="text-ink" role="img" aria-label={`${name ?? ""} guitar diagram`}>
      {voicing.baseFret > 1 && <text x={2} y={padTop + fy * 0.7} fontSize={10 * size} fill="var(--muted)">{voicing.baseFret}fr</text>}
      {voicing.baseFret === 1 && <rect x={padX} y={padTop - 3 * size} width={W - 2 * padX} height={3 * size} fill="currentColor" />}
      {Array.from({ length: frets + 1 }, (_, i) => <line key={`f${i}`} x1={padX} x2={W - padX} y1={padTop + i * fy} y2={padTop + i * fy} stroke="var(--border)" strokeWidth={1.2} />)}
      {Array.from({ length: 6 }, (_, s) => <line key={`s${s}`} x1={padX + s * sx} x2={padX + s * sx} y1={padTop} y2={padTop + frets * fy} stroke="var(--muted)" strokeWidth={1} />)}
      {voicing.frets.map((f, s) => {
        const x = padX + s * sx;
        if (f === null) return <text key={s} x={x} y={padTop - 8 * size} fontSize={10 * size} textAnchor="middle" fill="var(--muted)">×</text>;
        if (f === 0) return <circle key={s} cx={x} cy={padTop - 11 * size} r={3.5 * size} fill="none" stroke="var(--muted)" />;
        const rel = f - voicing.baseFret + 1;
        return <circle key={s} cx={x} cy={padTop + (rel - 0.5) * fy} r={6 * size} fill="var(--accent)" />;
      })}
    </svg>
  );
}

/** Piano + guitar diagrams with alternative voicings / inversions for one chord. */
export function ChordCard({ chord, instrument = "both", compact = false }: { chord: string; instrument?: "piano" | "guitar" | "both"; compact?: boolean }) {
  const p = parseChord(chord);
  if (!p) return <div className="text-muted">No chord</div>;
  const q = QUALITIES[p.quality];
  const notes = chordMidi(chord, 0, 4);
  const lo = Math.min(...notes), hi = Math.max(...notes);
  const start = Math.floor((lo - 2) / 12) * 12;
  const end = Math.max(start + 23, Math.ceil((hi + 1) / 12) * 12 - 1);
  const flats = p.root.includes("b");
  const voicings = instrument !== "piano" ? guitarVoicings(chord, compact ? 1 : 3) : [];
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <span className="text-2xl font-bold">{chord}</span>
          <span className="ml-2 text-sm text-muted">{q?.name ?? "Chord"}</span>
        </div>
        <button onClick={() => playChord(notes, 0.03)} className="rounded-md border border-line px-2 py-1 text-xs hover:border-muted">▶ Play</button>
      </div>
      {instrument !== "guitar" && (
        <div>
          <PianoKeyboard start={start} end={end} highlighted={notes} height={compact ? 70 : 100} showNames flats={flats} onPress={(m) => playChord([m])} />
          {!compact && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {Array.from({ length: (q?.intervals.length ?? 3) }, (_, inv) => (
                <button key={inv} onClick={() => playChord(chordMidi(chord, inv), 0.03)} className="rounded border border-line px-2 py-0.5 text-muted hover:text-ink">
                  {inv === 0 ? "Root position" : `Inversion ${inv}`}: {chordMidi(chord, inv).map((m) => noteName(m, flats)).join(" ")}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {voicings.length > 0 && (
        <div className="flex flex-wrap gap-2">{voicings.map((v, i) => <GuitarDiagram key={i} voicing={v} name={chord} size={compact ? 0.8 : 1} />)}</div>
      )}
    </div>
  );
}
