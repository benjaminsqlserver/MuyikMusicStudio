"use client";
import { NoteRole, pretty, STAGE_HIGH, STAGE_LOW, StageNote } from "@/lib/tutor";
import { noteName } from "@/lib/music";

const BLACK = new Set([1, 3, 6, 8, 10]);
const W = 100;          // white-key width in SVG units
const H = 470;          // white-key height
const BH = 285;
const BW = 64;
const COLORS: Record<NoteRole, string> = { root: "#f2b33d", chord: "#2fd3b5", bass: "#f0657a" };

/**
 * Three-octave keyboard drawn as one scalable SVG so that the lit keys, note names and degrees stay readable after
 * video compression and on a phone-sized YouTube player.
 */
export default function StagePiano({ notes, onPress }: { notes: StageNote[]; onPress?: (midi: number) => void }) {
  const lit = new Map(notes.map((n) => [n.midi, n]));
  const whites: number[] = [];
  for (let m = STAGE_LOW; m <= STAGE_HIGH; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const blacks = Array.from({ length: STAGE_HIGH - STAGE_LOW + 1 }, (_, k) => STAGE_LOW + k).filter((m) => BLACK.has(m % 12));
  const label = notes.length ? `Piano showing ${notes.map((n) => pretty(n.label)).join(", ")}` : "Piano";
  return (
    <svg viewBox={`0 0 ${whites.length * W} ${H}`} preserveAspectRatio="none" className="block h-full w-full select-none" role="img" aria-label={label}>
      {whites.map((m, i) => {
        const n = lit.get(m);
        return (
          <g key={m} onPointerDown={() => onPress?.(m)} className="cursor-pointer" data-midi={m} data-lit={n ? n.role : undefined}>
            <rect x={i * W + 1.5} y={-12} width={W - 3} height={H + 10} rx={12} fill={n ? COLORS[n.role] : "#f6f3ec"} stroke="#0a0c12" strokeWidth={3} />
            {n ? (
              <>
                <text x={i * W + W / 2} y={H - 92} textAnchor="middle" fontSize={64} fontWeight={800} fill="#10131b">{pretty(n.label)}</text>
                <text x={i * W + W / 2} y={H - 38} textAnchor="middle" fontSize={40} fontWeight={700} fill="#10131b">{n.degree}</text>
              </>
            ) : (
              <text x={i * W + W / 2} y={H - 38} textAnchor="middle" fontSize={32} fontWeight={600} fill="#8a8778">
                {noteName(m)}{m % 12 === 0 ? Math.floor(m / 12) - 1 : ""}
              </text>
            )}
          </g>
        );
      })}
      {blacks.map((m) => {
        const n = lit.get(m);
        const x = whites.findIndex((w) => w > m) * W - BW / 2;
        return (
          <g key={m} onPointerDown={() => onPress?.(m)} className="cursor-pointer" data-midi={m} data-lit={n ? n.role : undefined}>
            <rect x={x} y={-12} width={BW} height={BH + 12} rx={9} fill={n ? COLORS[n.role] : "#15171c"} stroke="#0a0c12" strokeWidth={4} />
            {n && (
              <>
                <text x={x + BW / 2} y={BH - 78} textAnchor="middle" fontSize={44} fontWeight={800} fill="#10131b">{pretty(n.label)}</text>
                <text x={x + BW / 2} y={BH - 30} textAnchor="middle" fontSize={32} fontWeight={700} fill="#10131b">{n.degree}</text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
