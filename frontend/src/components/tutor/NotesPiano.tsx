"use client";
import { noteName } from "@/lib/music";
import { degreeIn, fullName, Player, SoundingNote } from "@/lib/notes";
import { pretty } from "@/lib/tutor";

const BLACK = new Set([1, 3, 6, 8, 10]);
const W = 100, BW = 66;
export const PLAYER_COLORS: Record<Player, string> = { keys: "#2fd3b5", bass: "#f0657a" };
const HELD: Record<Player, string> = { keys: "#a9e6da", bass: "#f5b3bf" };

/** One keyboard showing both players. Struck notes are solid, ringing notes pale; a key both players use is split in two. */
export default function NotesPiano({ notes, range, chord, flats, onPress }: {
  notes: SoundingNote[]; range: [number, number]; chord?: string; flats: boolean; onPress?: (midi: number) => void;
}) {
  const [lo, hi] = range;
  const lit = new Map<number, SoundingNote[]>();
  for (const n of notes) lit.set(n.midi, [...(lit.get(n.midi) ?? []), n]);
  const all = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
  const whites = all.filter((m) => !BLACK.has(m % 12));
  // Same proportions as the area the keyboard fills, so that key labels are never stretched or squashed.
  const H = Math.round((whites.length * W) / 4.45), BH = Math.round(H * 0.6);
  const fill = (n: SoundingNote) => (n.struck ? PLAYER_COLORS[n.player] : HELD[n.player]);
  const ordered = [...whites, ...all.filter((m) => BLACK.has(m % 12))];   // black keys are painted on top

  return (
    <svg viewBox={`0 0 ${whites.length * W} ${H}`} preserveAspectRatio="none" className="block h-full w-full select-none" role="img"
      aria-label={notes.length ? `Piano showing ${notes.map((n) => `${n.player === "bass" ? "bass" : "keyboard"} ${pretty(fullName(n.midi, flats))}`).join(", ")}` : "Piano"}>
      {ordered.map((m) => {
        const black = BLACK.has(m % 12);
        const x = black ? whites.findIndex((w) => w > m) * W - BW / 2 : whites.indexOf(m) * W + 1.5;
        const w = black ? BW : W - 3, h = black ? BH : H - 2;
        const on = lit.get(m) ?? [];
        const bottom = black ? BH : H;
        return (
          <g key={m} data-midi={m} data-lit={on.length ? on.map((n) => `${n.player}:${n.struck ? "struck" : "held"}`).join("+") : undefined}
            onPointerDown={() => onPress?.(m)} className="cursor-pointer">
            <rect x={x} y={-12} width={w} height={h + 12} rx={10} fill={on.length ? fill(on[0]) : black ? "#15171c" : "#f6f3ec"} stroke="#0a0c12" strokeWidth={black ? 4 : 3} />
            {on.length > 1 && <rect x={x + w / 2} y={2} width={w / 2 - 2} height={h - 8} rx={6} fill={fill(on[1])} />}
            {on.length > 0 ? (
              <>
                <text x={x + w / 2} y={bottom - 96} textAnchor="middle" fontSize={black ? 50 : 72} fontWeight={800} fill="#10131b">{pretty(noteName(m, flats))}</text>
                <text x={x + w / 2} y={bottom - 36} textAnchor="middle" fontSize={black ? 42 : 52} fontWeight={700} fill="#10131b">{degreeIn(m, chord)}</text>
              </>
            ) : !black && (
              <text x={x + w / 2} y={bottom - 36} textAnchor="middle" fontSize={40} fontWeight={600} fill="#8a8778">{noteName(m)}{m % 12 === 0 ? Math.floor(m / 12) - 1 : ""}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
