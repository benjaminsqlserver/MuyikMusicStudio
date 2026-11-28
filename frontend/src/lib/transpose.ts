// Keys a song can be moved to. Dependency-free so that `npm test` can run it directly.

const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
// Same spelling as the API and the AI service: F Bb Eb Ab Db Gb major, D G C F Bb Eb minor are written with flats.
const FLAT_MAJOR = [5, 10, 3, 8, 1, 6];
const FLAT_MINOR = [2, 7, 0, 5, 10, 3];

export function pitchClass(note: string): number {
  const i = SHARPS.indexOf(note);
  return i >= 0 ? i : FLATS.indexOf(note);
}

/** "G major" moved by 2 semitones is "A major". Null for an unknown key. */
export function moveKey(keyName: string | undefined | null, semitones: number): string | null {
  const m = /^([A-G][#b]?) (major|minor)$/.exec(keyName ?? "");
  if (!m) return null;
  const pc = pitchClass(m[1]);
  if (pc < 0) return null;
  const to = (((pc + semitones) % 12) + 12) % 12;
  const flats = (m[2] === "minor" ? FLAT_MINOR : FLAT_MAJOR).includes(to);
  return `${(flats ? FLATS : SHARPS)[to]} ${m[2]}`;
}

/** "+2", "−3": how far a version is from the original. */
export function interval(semitones: number) {
  return semitones > 0 ? `+${semitones}` : `−${-semitones}`;
}

export interface KeyChoice { semitones: number; keyName: string | null }

/**
 * The 11 other keys, each reached the short way (at most 6 semitones up or 5 down), because pitch-shifting
 * sounds most natural over small intervals. Ordered from the lowest to the highest.
 */
export function keyChoices(keyName: string | undefined | null): KeyChoice[] {
  const out: KeyChoice[] = [];
  for (let s = -5; s <= 6; s++) if (s !== 0) out.push({ semitones: s, keyName: moveKey(keyName, s) });
  return out;
}
