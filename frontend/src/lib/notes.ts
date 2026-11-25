import { PlayedNote, SongNotes } from "./api";
import { noteIndex, noteName, parseChord } from "./music";

export type Player = "keys" | "bass";
export type PlayerFilter = "both" | Player;
export type Granularity = "strike" | "beat";
export interface SoundingNote { midi: number; player: Player; struck: boolean }
/** One teaching step: what is struck at this moment, plus what is still ringing. */
export interface NoteStep { index: number; start: number; end: number; notes: SoundingNote[] }

type Tagged = PlayedNote & { player: Player };

export function tagged(song: SongNotes | undefined, filter: PlayerFilter): Tagged[] {
  if (!song) return [];
  const out: Tagged[] = [];
  if (filter !== "bass") for (const n of song.keys) out.push({ ...n, player: "keys" });
  if (filter !== "keys") for (const n of song.bass) out.push({ ...n, player: "bass" });
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** Notes within this many seconds of each other are one strike: nobody presses a whole chord at exactly the same instant. */
const TOGETHER = 0.07;

function dedupe(notes: SoundingNote[]) {
  const m = new Map<string, SoundingNote>();
  for (const n of notes) {
    const k = n.player + n.midi;
    const old = m.get(k);
    if (!old || (n.struck && !old.struck)) m.set(k, n);
  }
  return [...m.values()].sort((a, b) => a.midi - b.midi || (a.player === "bass" ? -1 : 1));
}

export function buildSteps(song: SongNotes | undefined, filter: PlayerFilter, by: Granularity): NoteStep[] {
  const all = tagged(song, filter);
  if (!song || !all.length) return [];
  const steps: NoteStep[] = [];

  if (by === "beat" && song.beats.length > 2) {
    const last = Math.max(...all.map((n) => n.end));
    const bounds = song.beats[0] > 0.2 ? [0, ...song.beats] : [...song.beats];
    if (last > bounds[bounds.length - 1]) bounds.push(last);
    for (let i = 0; i + 1 < bounds.length; i++) {
      const a = bounds[i], b = bounds[i + 1];
      // A strike a hair before the beat belongs to the beat it anticipates.
      const struck = all.filter((n) => n.start >= a - TOGETHER && n.start < b - TOGETHER);
      const held = all.filter((n) => n.start < a - TOGETHER && Math.min(n.end, b) - a > 0.4 * (b - a));
      const notes = dedupe([...struck.map((n) => ({ midi: n.midi, player: n.player, struck: true })), ...held.map((n) => ({ midi: n.midi, player: n.player, struck: false }))]);
      if (notes.length) steps.push({ index: steps.length, start: a, end: b, notes });
    }
    return steps;
  }

  let i = 0;
  let ringing: Tagged[] = [];
  while (i < all.length) {
    let j = i;
    while (j + 1 < all.length && all[j + 1].start - all[i].start <= TOGETHER) j++;
    const group = all.slice(i, j + 1);
    const start = all[i].start;
    ringing = ringing.filter((n) => n.end > start + 0.1);
    const struckKeys = new Set(group.map((n) => n.player + n.midi));
    const notes = dedupe([
      ...group.map((n) => ({ midi: n.midi, player: n.player, struck: true })),
      ...ringing.filter((n) => !struckKeys.has(n.player + n.midi)).map((n) => ({ midi: n.midi, player: n.player, struck: false })),
    ]);
    const end = j + 1 < all.length ? all[j + 1].start : Math.max(...group.map((n) => n.end));
    steps.push({ index: steps.length, start, end: Math.max(end, start + 0.1), notes });
    ringing.push(...group);
    i = j + 1;
  }
  return steps;
}

/** Notes sounding at time t during playback. Very short notes stay lit long enough to be seen. */
export function soundingAt(all: Tagged[], t: number): SoundingNote[] {
  const out: SoundingNote[] = [];
  // `all` is sorted by start; nothing lasts longer than 30 s, so only a window has to be scanned.
  let lo = 0, hi = all.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid].start < t - 30) lo = mid + 1; else hi = mid; }
  for (; lo < all.length && all[lo].start <= t; lo++) {
    const n = all[lo];
    if (t < Math.max(n.end, n.start + 0.15)) out.push({ midi: n.midi, player: n.player, struck: t - n.start < 0.25 });
  }
  return dedupe(out);
}

/** Whole octaves (C to B) that contain every note of the song, at least four of them. */
export function keyboardRange(song: SongNotes | undefined): [number, number] {
  const midis = song ? [...song.keys, ...song.bass].map((n) => n.midi) : [];
  if (!midis.length) return [36, 83];
  let lo = 12 * Math.floor(Math.min(...midis) / 12), hi = 12 * Math.floor(Math.max(...midis) / 12) + 11;
  while (hi - lo < 47) { if (hi < 95) hi += 12; else lo -= 12; }
  return [lo, hi];
}

export function fullName(midi: number, flats: boolean) {
  return noteName(midi, flats) + (Math.floor(midi / 12) - 1);
}

const DEGREE = ["R", "♭9", "9", "♭3", "3", "4", "♭5", "5", "♯5", "6", "♭7", "7"];
/** What the note is within the current chord, e.g. the 3rd; empty when no chord is known. */
export function degreeIn(midi: number, chord: string | undefined) {
  const p = chord ? parseChord(chord) : null;
  return p ? DEGREE[(((midi - noteIndex(p.root)) % 12) + 12) % 12] : "";
}

/** Last step that has started at time t; -1 before the first. */
export function noteStepAt(steps: NoteStep[], t: number) {
  let lo = 0, hi = steps.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid].start <= t + 1e-3) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}
