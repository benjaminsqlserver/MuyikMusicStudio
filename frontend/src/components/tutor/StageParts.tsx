"use client";
import { PLAYER_COLORS } from "@/components/tutor/NotesPiano";
import { cx } from "@/components/ui";
import { degreeIn, fullName, Player, SoundingNote } from "@/lib/notes";
import { pretty } from "@/lib/tutor";

/** One player's notes in large type; the small degree numbers are counted from the root of `chord`. */
export function PlayerNotes({ player, title, notes, chord, flats, off }: { player: Player; title: string; notes: SoundingNote[]; chord?: string; flats: boolean; off: boolean }) {
  const mine = notes.filter((n) => n.player === player);
  return (
    <div className={cx("min-w-0 text-center", off && "opacity-25")} data-testid={`notes-${player}`}>
      <p className="font-semibold uppercase tracking-wide" style={{ color: PLAYER_COLORS[player], fontSize: "clamp(11px, 5cqh, 18px)" }}>{title}</p>
      <div className="mt-1 flex flex-wrap justify-center gap-x-[1.2cqw] gap-y-1 font-bold leading-tight" style={{ fontSize: `min(${mine.length > 6 ? 11 : 15}cqh, 3.4cqw)` }}>
        {mine.length ? mine.map((n) => (
          <span key={n.midi} className={n.struck ? "" : "text-muted"}>{pretty(fullName(n.midi, flats))}<sub className="ml-0.5 text-[0.5em] text-muted">{degreeIn(n.midi, chord)}</sub></span>
        )) : <span className="text-muted">—</span>}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ label, value, onChange, options, disabled, title }: {
  label: string; value: T; onChange: (v: T) => void; options: [T, string][]; disabled?: boolean; title?: string;
}) {
  return (
    <div className={cx("flex overflow-hidden rounded-lg border border-line", disabled && "opacity-50")} role="group" aria-label={label} title={title}>
      {options.map(([v, text]) => (
        <button key={v} onClick={() => onChange(v)} aria-pressed={value === v} disabled={disabled}
          className={cx("px-3 py-1.5 text-sm font-semibold", value === v ? "bg-accent text-accent-ink" : "text-muted hover:text-ink")}>{text}</button>
      ))}
    </div>
  );
}
