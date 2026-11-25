/**
 * Chords worked out from the notes the bass and keyboard players were heard to play.
 *
 * Rule: the lowest note being played is the root, and the chord is named from the intervals above it. When those notes
 * are better known as an inversion or slash chord, that name is offered as `alias` (E-G-C is Em♯5, also called C/E).
 *
 * Only type imports, so that `npm test` can run this file directly in Node.
 */
import type { SongNotes } from "./api";
import type { NoteStep, SoundingNote } from "./notes";

const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const DEGREES = ["R", "♭9", "9", "♭3", "3", "4", "♭5", "5", "♯5", "6", "♭7", "7"];
const pretty = (n: string) => n.replace("b", "♭").replace("#", "♯");

export interface PlayedChord {
  /** Plain spelling of the lowest note, e.g. "Bb". */
  root: string;
  rootMidi: number;
  /** What follows the root, e.g. "m7". */
  quality: string;
  name: string;
  /** Common slash-chord name of the same notes, when the chord is an inversion or slash chord. */
  alias: string | null;
  /** The chord's notes from the root up. */
  tones: { label: string; degree: string }[];
}
export interface ChordStep extends NoteStep { chord: PlayedChord | null }

const noteName = (pc: number, flats: boolean) => (flats ? FLATS : SHARPS)[((pc % 12) + 12) % 12];

// ------------------------------------------------------------------------------------------------- naming

/** Names a set of intervals above the root (0 = root). Every possible set has a name. */
export function qualityOf(intervals: Iterable<number>): string {
  const s = new Set(intervals);
  s.delete(0);
  if (!s.size) return "(single note)";
  const take = (iv: number) => s.delete(iv);
  if (s.size === 1 && take(7)) return "5";

  const major = take(4), minor = !major && take(3);
  const perfect = take(7);
  // Without a perfect 5th, the note next to it is the altered 5th; with one, it is an extension.
  const flat5 = !perfect && (major || minor) && take(6), sharp5 = !perfect && !flat5 && (major || minor) && take(8);
  const flat7 = take(10), maj7 = take(11);
  const seventh = flat7 || maj7;
  const sus4 = !major && !minor && take(5), sus2 = !major && !minor && !sus4 && take(2);
  if (minor && flat5 && !seventh && take(9)) return "dim7" + tail([], s);

  let size = flat7 ? "7" : maj7 ? "maj7" : "";
  const adds: string[] = [];
  if (seventh && !flat5 && !sharp5 && !sus2) {
    if (s.has(2)) {
      take(2);
      size = size.replace("7", "9");
      if (minor && take(5)) size = size.replace("9", "11");
      if (!sus4 && take(9)) size = size.replace(/9|11/, "13");
    } else if (!sus4 && (major || minor) && s.has(9)) { take(9); size = size.replace("7", "13"); }
  } else if (!seventh && !flat5 && !sharp5 && (major || minor) && take(9)) size = take(2) ? "6/9" : "6";
  if (flat7 && maj7) adds.push("maj7");

  const core = minor ? (flat5 ? (flat7 ? "m7♭5" : maj7 ? "dim(maj7)" : "dim") : "m" + (size.startsWith("maj") ? `(${size})` : size))
    : sus4 ? size + "sus4" : sus2 ? size + "sus2"
    : major && sharp5 && !seventh ? "aug" : size;
  const altered = (flat5 && !minor ? "♭5" : "") + (sharp5 && (minor || seventh) ? "♯5" : "");
  const omit = !major && !minor && !sus4 && !sus2 ? ["no3"] : [];
  return core + altered + tail([...adds, ...omit], s);
}

/** Remaining notes as added tones, e.g. add9, or (♭9,♯11) when altered. */
function tail(extra: string[], rest: Set<number>): string {
  const names: Record<number, string> = { 1: "♭9", 2: "9", 3: "♯9", 5: "11", 6: "♯11", 8: "♭13", 9: "13", 10: "♭7", 11: "maj7" };
  const left = [...rest].sort((a, b) => a - b);
  if (left.length === 1 && !extra.length && (left[0] === 2 || left[0] === 5)) return "add" + names[left[0]];
  const all = [...left.map((iv) => names[iv]), ...extra];
  return all.length ? `(${all.join(",")})` : "";
}

/** Names that stand on their own; anything else is worth a second, slash-chord name. */
const FAMILIAR = new Set(["(single note)", "5", "", "m", "dim", "aug", "sus2", "sus4", "6", "m6", "6/9", "m6/9", "7", "maj7", "m7", "m(maj7)", "m7♭5", "dim7",
  "7sus4", "9", "maj9", "m9", "add9", "madd9", "11", "m11", "13", "m13", "maj13", "7(♭9)", "7(♯9)", "7♯5", "7♭5", "(no3)", "m7add11"]);
const ALIAS_RANK = [["", "m"], ["7", "maj7", "m7", "m7♭5", "dim", "dim7"], ["add9", "9", "maj9", "m9"]];

function aliasOf(lowest: number, pcs: number[]): string | null {
  const upper = pcs.filter((p) => p !== lowest);
  let best: { rank: number; root: number; quality: string } | null = null;
  for (const [set, penalty] of [[pcs, 0], [upper, 1]] as const) {
    if (set.length < 3) continue;
    for (const root of upper) {
      const quality = qualityOf(set.map((p) => (p - root + 12) % 12));
      const complete = set.some((p) => (p - root + 12) % 12 === 7) || quality.includes("dim") || quality.includes("♭5");
      const tier = ALIAS_RANK.findIndex((r) => r.includes(quality));
      if (tier < 0 || !complete) continue;
      const rank = tier * 2 + penalty;
      if (!best || rank < best.rank) best = { rank, root, quality };
    }
  }
  return best && JSON.stringify([best.root, best.quality]);
}

export function nameChord(notes: { midi: number }[], flats: boolean): PlayedChord | null {
  if (!notes.length) return null;
  const rootMidi = Math.min(...notes.map((n) => n.midi));
  const rootPc = rootMidi % 12;
  const pcs = [...new Set(notes.map((n) => n.midi % 12))];
  const intervals = pcs.map((p) => (p - rootPc + 12) % 12).sort((a, b) => a - b);
  const root = noteName(rootPc, flats);
  const quality = qualityOf(intervals);
  let alias: string | null = null;
  // A 6th chord without its 5th is the first inversion of a triad: E♭-G-C is E♭6, also called Cm/E♭.
  const inverted = intervals.length === 3 && (quality === "6" || quality === "m6");
  const found = FAMILIAR.has(quality) && !inverted ? null : aliasOf(rootPc, pcs);
  if (found) {
    const [r, q] = JSON.parse(found) as [number, string];
    alias = `${pretty(noteName(r, flats))}${q}/${pretty(root)}`;
  }
  return {
    root, rootMidi, quality, alias, name: pretty(root) + (quality.startsWith("(single") ? " " : "") + quality,
    tones: intervals.map((iv) => ({ label: pretty(noteName(rootPc + iv, flats)), degree: DEGREES[iv] })),
  };
}

/** Adds the chord to steps that already say which notes are sounding. */
export function withChords(steps: NoteStep[], flats: boolean): ChordStep[] {
  return steps.map((s) => ({ ...s, chord: nameChord(s.notes, flats) }));
}

// ------------------------------------------------------------------------------------------------- chord changes

interface Sound { start: number; end: number; midi: number; player: "keys" | "bass"; velocity: number }
const SAMPLES = 6;
const SWITCH = 0.6;
/** Three-note shapes above the lowest note, inversions included. They only decide where one chord ends and the next begins. */
const SHAPES = [[0, 4, 7], [0, 3, 7], [0, 5, 7], [0, 3, 6], [0, 4, 8], [0, 3, 8], [0, 4, 9], [0, 5, 9], [0, 5, 8], [0, 2, 7]];

function unit(v: number[]) {
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const c = v.map((x) => x - mean);
  const n = Math.hypot(...c);
  return n < 1e-9 ? v.map(() => 0) : c.map((x) => x / n);
}

/** Half-beat grid covering the whole song. */
function grid(song: SongNotes, end: number): number[] {
  const b = song.beats;
  if (b.length < 4) return Array.from({ length: Math.ceil(end / 0.25) + 1 }, (_, i) => i * 0.25);
  const gaps = b.slice(1).map((t, i) => t - b[i]).sort((x, y) => x - y);
  const step = gaps[gaps.length >> 1];
  const beats = [...b];
  while (beats[0] - step > 0) beats.unshift(beats[0] - step);
  while (beats[beats.length - 1] < end) beats.push(beats[beats.length - 1] + step);
  const out = beats[0] > 0.1 ? [0] : [];
  beats.forEach((t, i) => { out.push(t); if (i + 1 < beats.length) out.push((t + beats[i + 1]) / 2); });
  return out;
}

/**
 * One step per chord change. A chord holds while the lowest note and the harmony above it stay the same; a brief passing
 * bass note under an unchanged harmony does not start a new chord, a bass note that stays does.
 */
export function chordSteps(song: SongNotes | undefined, flats: boolean): ChordStep[] {
  if (!song) return [];
  const all: Sound[] = [...song.bass.map((n) => ({ ...n, player: "bass" as const })), ...song.keys.map((n) => ({ ...n, player: "keys" as const }))]
    .sort((a, b) => a.start - b.start);
  if (!all.length) return [];
  const songEnd = Math.max(...all.map((n) => n.end));
  const bounds = grid(song, songEnd);
  const slots = bounds.length - 1;

  // What sounds in each slot, and which pitch class is the lowest for how much of it.
  const present = Array.from({ length: slots }, () => new Array<number>(12).fill(0));
  const lowest = Array.from({ length: slots }, () => new Array<number>(12).fill(0));
  let from = 0;
  for (let k = 0; k < slots; k++) {
    for (let i = 0; i < SAMPLES; i++) {
      const t = bounds[k] + ((i + 0.5) / SAMPLES) * (bounds[k + 1] - bounds[k]);
      while (from < all.length && all[from].start < t - 30) from++;
      const on = new Map<number, number>();
      let low = 999;
      for (let j = from; j < all.length && all[j].start <= t; j++) {
        if (all[j].end <= t) continue;
        on.set(all[j].midi % 12, Math.max(on.get(all[j].midi % 12) ?? 0, all[j].velocity));
        low = Math.min(low, all[j].midi);
      }
      for (const [pc, v] of on) present[k][pc] += (0.4 + 0.6 * v) / SAMPLES;
      if (low < 999) lowest[k][low % 12] += 1 / SAMPLES;
    }
  }

  // Viterbi over (lowest pitch class, shape) plus "nothing played".
  const states = SHAPES.flatMap((shape) => Array.from({ length: 12 }, (_, root) => {
    const v = new Array<number>(12).fill(0);
    for (const iv of shape) v[(root + iv) % 12] = 1;
    return { root, template: unit(v) };
  }));
  const N = states.length;
  let acc = new Float64Array(N + 1);
  const back: Int32Array[] = [];
  for (let k = 0; k < slots; k++) {
    const p = unit(present[k]);
    const sounding = lowest[k].reduce((a, b) => a + b, 0);
    let top = 0;
    for (let s = 1; s <= N; s++) if (acc[s] > acc[top]) top = s;
    const next = new Float64Array(N + 1), ptr = new Int32Array(N + 1);
    for (let s = 0; s <= N; s++) {
      const stay = acc[s], jump = acc[top] - (k ? SWITCH : 0);
      ptr[s] = jump > stay ? top : s;
      // A slot is half a beat, so it counts half: a whole beat of clear evidence is enough for a chord of its own.
      let e = s === N ? 0.3 * (1 - sounding) : lowest[k][states[s].root];
      if (s < N) for (let i = 0; i < 12; i++) e += 0.7 * p[i] * states[s].template[i];
      next[s] = Math.max(stay, jump) + 0.5 * e;
    }
    back.push(ptr);
    acc = next;
  }
  const path = new Int32Array(slots);
  let cur = 0;
  for (let s = 1; s <= N; s++) if (acc[s] > acc[cur]) cur = s;
  for (let k = slots - 1; k >= 0; k--) { path[k] = cur; cur = back[k][cur]; }

  // Each run becomes a step, starting exactly where its notes are struck.
  const starts = all.map((n) => n.start);
  const snap = (t: number) => {
    let lo = 0, hi = starts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] < t - 0.12) lo = mid + 1; else hi = mid; }
    let best = t, gap = 0.12;
    for (; lo < starts.length && starts[lo] <= t + 0.12; lo++) if (Math.abs(starts[lo] - t) < gap) { gap = Math.abs(starts[lo] - t); best = starts[lo]; }
    return best;
  };
  const runs: { start: number; end: number }[] = [];
  for (let k = 0; k < slots; k++) {
    if (path[k] === N) continue;
    const fresh = k === 0 || path[k - 1] !== path[k];
    if (fresh) runs.push({ start: k ? snap(bounds[k]) : bounds[0], end: bounds[k + 1] });
    else runs[runs.length - 1].end = bounds[k + 1];
  }
  runs.forEach((r, i) => { if (i + 1 < runs.length && runs[i + 1].start < r.end + 0.15) r.end = runs[i + 1].start; r.end = Math.min(r.end, songEnd); });

  const out: ChordStep[] = [];
  for (const r of runs) {
    // A run can open with a moment of silence (the intro, or after a break).
    const first = all.find((n) => n.end > r.start + 0.03);
    if (first && first.start > r.start && first.start < r.end) r.start = first.start;
    const notes = chordNotes(all, r.start, r.end);
    const chord = nameChord(notes, flats);
    if (!chord) continue;
    const prev = out[out.length - 1];
    if (prev && prev.chord!.name === chord.name && r.start - prev.end < 1.5) {
      prev.end = r.end;
      const merged = new Map([...prev.notes, ...notes].map((n) => [n.player + n.midi, n]));
      prev.notes = [...merged.values()].sort((a, b) => a.midi - b.midi);
    } else out.push({ index: out.length, start: r.start, end: r.end, notes, chord });
  }
  return out;
}

/** The notes that make up the chord between two times: those that last, without passing notes. The lowest one is the root. */
function chordNotes(all: Sound[], start: number, end: number): SoundingNote[] {
  const inside = all.filter((n) => n.start < end - 0.03 && n.end > start + 0.03);
  if (!inside.length) return [];
  const low = new Array<number>(12).fill(0);
  const n = Math.max(12, Math.ceil((end - start) / 0.06));
  for (let i = 0; i < n; i++) {
    const t = start + ((i + 0.5) / n) * (end - start);
    let m = 999;
    for (const x of inside) if (x.start <= t && x.end > t) m = Math.min(m, x.midi);
    if (m < 999) low[m % 12]++;
  }
  const root = low.indexOf(Math.max(...low));

  const weight = new Map<string, { midi: number; player: "keys" | "bass"; w: number }>();
  const pc = new Array<number>(12).fill(0);
  for (const x of inside) {
    const w = (Math.min(x.end, end) - Math.max(x.start, start)) * (0.4 + 0.6 * x.velocity);
    const k = x.player + x.midi;
    const e = weight.get(k) ?? { midi: x.midi, player: x.player, w: 0 };
    e.w += w;
    weight.set(k, e);
    pc[x.midi % 12] += w;
  }
  const at = (iv: number) => pc[(root + iv) % 12];
  const peak = Math.max(...pc.filter((_, i) => i !== root), 1e-9);
  const keep = new Set([0]);
  for (let iv = 1; iv < 12; iv++) if (at(iv) > 0.3 * peak && at(iv) > 0.12 * (end - start)) keep.add(iv);
  // A clearly weaker neighbour of a chord tone is a slide or a passing note, not a second 3rd, 5th or 7th.
  for (const [a, b] of [[3, 4], [10, 11], [6, 7], [8, 7]]) if (keep.has(a) && keep.has(b)) keep.delete(at(a) < 0.8 * at(b) ? a : at(b) < 0.8 * at(a) ? b : -1);
  const kept = [...weight.values()].filter((x) => keep.has((x.midi - root + 120) % 12));
  const strongest = Math.max(...kept.map((x) => x.w));
  const solid = kept.filter((x) => x.w > 0.15 * strongest);
  // Every kept tone stays visible, even when it is spread thinly over several octaves.
  for (const iv of keep) if (!solid.some((x) => (x.midi - root + 120) % 12 === iv)) {
    const c = kept.filter((x) => (x.midi - root + 120) % 12 === iv).sort((a, b) => b.w - a.w)[0];
    if (c) solid.push(c);
  }
  const bottom = Math.min(...kept.filter((x) => x.midi % 12 === root && x.w > 0.15 * strongest).map((x) => x.midi),
    ...solid.filter((x) => x.midi % 12 === root).map((x) => x.midi));
  return solid.filter((x) => x.midi >= bottom).sort((a, b) => a.midi - b.midi || (a.player === "bass" ? -1 : 1))
    .map((x) => ({ midi: x.midi, player: x.player, struck: true }));
}

// ------------------------------------------------------------------------------------------------- teaching helpers

const NUMERALS = ["I", "♭II", "II", "♭III", "III", "IV", "♯IV", "V", "♭VI", "VI", "♭VII", "VII"];
/** Position of the chord's root in the key, e.g. vi. */
export function romanOf(chord: PlayedChord, tonic: string): string {
  const i = (n: string) => Math.max(SHARPS.indexOf(n), FLATS.indexOf(n));
  if (i(tonic) < 0) return "";
  const r = NUMERALS[(i(chord.root) - i(tonic) + 12) % 12];
  return /^(m(?!aj)|dim)/.test(chord.quality) ? r.toLowerCase() : r;
}

/** Distinct chords by total time, with how often each is played. */
export function playedVocabulary(steps: ChordStep[]) {
  const m = new Map<string, { name: string; alias: string | null; count: number; seconds: number }>();
  for (const s of steps) {
    if (!s.chord) continue;
    const e = m.get(s.chord.name) ?? { name: s.chord.name, alias: s.chord.alias, count: 0, seconds: 0 };
    e.count++;
    e.seconds += s.end - s.start;
    m.set(s.chord.name, e);
  }
  return [...m.values()].sort((a, b) => b.seconds - a.seconds);
}
