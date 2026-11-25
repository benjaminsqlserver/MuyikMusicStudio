import { Chord, ChordsResponse } from "./api";
import { noteIndex, noteName, parseChord, QUALITIES } from "./music";

/** One chord change in the song, in playing order. */
export interface TutorStep { index: number; start: number; end: number; chord: string; confidence: number }

export type NoteRole = "root" | "chord" | "bass";
export interface StageNote { midi: number; label: string; degree: string; role: NoteRole }

const DEGREES: Record<number, { label: string; letters: number }> = {
  0: { label: "R", letters: 0 }, 1: { label: "♭9", letters: 1 }, 2: { label: "2", letters: 1 }, 3: { label: "♭3", letters: 2 },
  4: { label: "3", letters: 2 }, 5: { label: "4", letters: 3 }, 6: { label: "♭5", letters: 4 }, 7: { label: "5", letters: 4 },
  8: { label: "♯5", letters: 4 }, 9: { label: "6", letters: 5 }, 10: { label: "♭7", letters: 6 }, 11: { label: "7", letters: 6 },
  13: { label: "♭9", letters: 1 }, 14: { label: "9", letters: 1 }, 15: { label: "♯9", letters: 1 }, 17: { label: "11", letters: 3 },
  21: { label: "13", letters: 5 },
};
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

/** Chord degree above the root, e.g. 3 -> ♭3. The diminished 7th chord's top note is written ♭♭7. */
function degreeOf(interval: number, quality: string) {
  if (quality === "dim7" && interval === 9) return { label: "♭♭7", letters: 6 };
  return DEGREES[interval] ?? DEGREES[interval % 12];
}

/** Spells a chord tone by its degree, so D7 has F♯ (not G♭) even in a flat key. Falls back to a simple name for double accidentals. */
export function spellTone(root: string, interval: number, quality = ""): string {
  const pc = (noteIndex(root) + interval) % 12;
  const letter = (LETTERS.indexOf(root[0]) + degreeOf(interval, quality).letters) % 7;
  let diff = (pc - LETTER_PC[letter] + 12) % 12;
  if (diff > 6) diff -= 12;
  if (Math.abs(diff) > 1) return noteName(pc, root.includes("b") || diff < 0);
  return LETTERS[letter] + (diff === 1 ? "#" : diff === -1 ? "b" : "");
}

/** Display form with real accidentals: Bbmaj7/D -> B♭maj7/D, Cm7b5 -> Cm7♭5. */
export function pretty(text: string) {
  return text.replace(/([A-G])b/g, "$1♭").replace(/([A-G])#/g, "$1♯").replace(/7b(\d)/g, "7♭$1").replace(/7#(\d)/g, "7♯$1");
}

export const STAGE_LOW = 48;   // C3
export const STAGE_HIGH = 83;  // B5

/** Notes to light up: bass in the octave C3-B3, the chord from C4 up, always inside the three stage octaves. */
export function stageNotes(chord: string, withBass = true): StageNote[] {
  const p = parseChord(chord);
  if (!p) return [];
  const q = QUALITIES[p.quality] ?? QUALITIES[""];
  const rootPc = noteIndex(p.root);
  const rootMidi = 60 + rootPc;
  const notes: StageNote[] = q.intervals.map((iv) => {
    let midi = rootMidi + iv;
    while (midi > STAGE_HIGH) midi -= 12;
    return { midi, label: spellTone(p.root, iv, p.quality), degree: degreeOf(iv, p.quality).label, role: iv === 0 ? "root" : "chord" };
  });
  if (withBass || p.bass) {
    const bassPc = p.bass ? noteIndex(p.bass) : rootPc;
    const tone = q.intervals.find((iv) => (rootPc + iv) % 12 === bassPc);
    notes.unshift({
      midi: STAGE_LOW + bassPc, role: "bass", degree: tone === undefined ? "bass" : degreeOf(tone, p.quality).label,
      label: tone === undefined ? p.bass! : spellTone(p.root, tone, p.quality),
    });
  }
  const seen = new Set<number>();
  return notes.filter((n) => !seen.has(n.midi) && seen.add(n.midi)).sort((a, b) => a.midi - b.midi);
}

export interface ChordInfo { fullName: string; notes: { label: string; degree: string }[]; roman: string | null; explanation: string }

type Triad = "major" | "minor" | "dim" | "other";
/** Scale degree (semitones above the tonic) -> the triad the key itself supplies, and what it does. */
const FUNCTIONS: Record<string, Record<number, { triad: Triad; text: string }>> = {
  major: {
    0: { triad: "major", text: "the home chord (tonic) - the song feels at rest here" },
    2: { triad: "minor", text: "the supertonic - it usually leads to the V chord" },
    4: { triad: "minor", text: "the mediant - a softer relative of the home chord" },
    5: { triad: "major", text: "the subdominant - it moves away from home and feels open" },
    7: { triad: "major", text: "the dominant - it creates tension that wants to return home" },
    9: { triad: "minor", text: "the relative minor - home's darker twin" },
    11: { triad: "dim", text: "the leading-tone chord - very tense, it pulls up to home" },
  },
  minor: {
    0: { triad: "minor", text: "the home chord (tonic) - the song feels at rest here" },
    2: { triad: "dim", text: "the supertonic - tense, it usually leads to the V chord" },
    3: { triad: "major", text: "the relative major - a bright resting place" },
    5: { triad: "minor", text: "the subdominant - it moves away from home" },
    7: { triad: "minor", text: "the minor dominant - a gentle pull towards home" },
    8: { triad: "major", text: "the submediant - warm and wide" },
    10: { triad: "major", text: "the subtonic - it often leads to the relative major" },
  },
};

function triadOf(quality: string): Triad {
  if (quality.startsWith("dim") || quality === "m7b5") return "dim";
  if (quality.startsWith("m") && !quality.startsWith("maj")) return "minor";
  return quality === "aug" || quality.includes("sus") ? "other" : "major";
}

/** Plain-language role of a chord in the key. Only claims a function when the chord's quality really has it. */
export function explainChord(root: string, quality: string, tonic: string, mode: string): string {
  const deg = (noteIndex(root) - noteIndex(tonic) + 12) % 12;
  const triad = triadOf(quality);
  const keyName = `${pretty(tonic)} ${mode}`;
  const here = FUNCTIONS[mode === "minor" ? "minor" : "major"];
  const own = here[deg];
  if (own && own.triad === triad) return `In ${keyName} this is ${own.text}.`;
  if (quality.includes("sus")) return `A suspended chord: the 3rd is replaced, so it wants to settle${own ? `. It is built on the same note as ${own.text.split(" - ")[0]} in ${keyName}` : ""}.`;
  if (quality === "aug") return "An augmented chord: the raised 5th makes it restless, so it wants to move on.";
  if (mode === "minor" && deg === 7 && triad === "major") return `In ${keyName} this is the dominant, with its 3rd raised for a stronger pull back home.`;
  const parallel = FUNCTIONS[mode === "minor" ? "major" : "minor"][deg];
  if (parallel && parallel.triad === triad) return `A borrowed chord: it comes from ${pretty(tonic)} ${mode === "minor" ? "major" : "minor"}, not ${keyName}, and changes the mood.`;
  // A major chord can act as the V of the chord a fourth above, when that chord belongs to the key.
  const target = here[(deg + 5) % 12];
  if (triad === "major" && target && target.triad !== "dim") return `Outside ${keyName}: usually a secondary dominant, leading to a chord built on ${pretty(spellTone(root, 5))}.`;
  return `A chromatic chord, outside ${keyName}. It adds colour or passes between two chords.`;
}

export function chordInfo(chord: string, data: ChordsResponse | null): ChordInfo | null {
  const p = parseChord(chord);
  if (!p) return null;
  const q = QUALITIES[p.quality] ?? QUALITIES[""];
  const notes = q.intervals.map((iv) => ({ label: spellTone(p.root, iv, p.quality), degree: degreeOf(iv, p.quality).label }));
  const fullName = pretty(p.root) + " " + q.name.toLowerCase() + (p.bass ? ` over ${pretty(p.bass)} in the bass` : "");
  const key = data?.key;
  const explanation = key ? explainChord(p.root, p.quality, key.tonic, key.mode) : "";
  return { fullName, notes, roman: data?.progression.romanNumerals?.[chord] ?? null, explanation };
}

export function toSteps(chords: Chord[]): TutorStep[] {
  return chords.filter((c) => c.chordName !== "N").map((c, index) => ({ index, start: c.startSeconds, end: c.endSeconds, chord: c.chordName, confidence: c.confidence }));
}

/** Last step that has started at time t (binary search); -1 before the first chord. */
export function stepIndexAt(steps: TutorStep[], t: number) {
  let lo = 0, hi = steps.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid].start <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** Distinct chords in order of first appearance, with how often each is played. */
export function chordVocabulary(steps: TutorStep[]) {
  const m = new Map<string, { chord: string; count: number; seconds: number; first: number }>();
  for (const s of steps) {
    const e = m.get(s.chord) ?? { chord: s.chord, count: 0, seconds: 0, first: s.index };
    e.count++; e.seconds += s.end - s.start;
    m.set(s.chord, e);
  }
  return [...m.values()].sort((a, b) => b.seconds - a.seconds);
}
