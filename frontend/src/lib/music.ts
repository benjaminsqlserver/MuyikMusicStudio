export const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export const KEYS_12 = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** Chord qualities: symbol -> intervals (semitones above root) */
export const QUALITIES: Record<string, { name: string; intervals: number[] }> = {
  "": { name: "Major", intervals: [0, 4, 7] },
  m: { name: "Minor", intervals: [0, 3, 7] },
  dim: { name: "Diminished", intervals: [0, 3, 6] },
  aug: { name: "Augmented", intervals: [0, 4, 8] },
  sus2: { name: "Suspended 2nd", intervals: [0, 2, 7] },
  sus4: { name: "Suspended 4th", intervals: [0, 5, 7] },
  "6": { name: "Major 6th", intervals: [0, 4, 7, 9] },
  m6: { name: "Minor 6th", intervals: [0, 3, 7, 9] },
  "7": { name: "Dominant 7th", intervals: [0, 4, 7, 10] },
  maj7: { name: "Major 7th", intervals: [0, 4, 7, 11] },
  m7: { name: "Minor 7th", intervals: [0, 3, 7, 10] },
  m7b5: { name: "Half-diminished", intervals: [0, 3, 6, 10] },
  dim7: { name: "Diminished 7th", intervals: [0, 3, 6, 9] },
  "7sus4": { name: "7th suspended 4th", intervals: [0, 5, 7, 10] },
  add9: { name: "Added 9th", intervals: [0, 4, 7, 14] },
  "9": { name: "Dominant 9th", intervals: [0, 4, 7, 10, 14] },
  maj9: { name: "Major 9th", intervals: [0, 4, 7, 11, 14] },
  m9: { name: "Minor 9th", intervals: [0, 3, 7, 10, 14] },
  "11": { name: "Dominant 11th", intervals: [0, 7, 10, 14, 17] },
  m11: { name: "Minor 11th", intervals: [0, 3, 7, 10, 14, 17] },
  "13": { name: "Dominant 13th", intervals: [0, 4, 10, 14, 21] },
  maj13: { name: "Major 13th", intervals: [0, 4, 11, 14, 21] },
  "7b9": { name: "Altered: 7♭9", intervals: [0, 4, 7, 10, 13] },
  "7#9": { name: "Altered: 7♯9", intervals: [0, 4, 7, 10, 15] },
  "7#5": { name: "Altered: 7♯5", intervals: [0, 4, 8, 10] },
  "7b5": { name: "Altered: 7♭5", intervals: [0, 4, 6, 10] },
};

export function noteIndex(n: string): number {
  let i = SHARPS.indexOf(n);
  if (i < 0) i = FLATS.indexOf(n);
  return i;
}
export function noteName(pc: number, flats = false) {
  return (flats ? FLATS : SHARPS)[((pc % 12) + 12) % 12];
}

export function parseChord(chord: string) {
  if (!chord || chord === "N") return null;
  const [main, bass] = chord.split("/");
  const rootLen = main.length > 1 && (main[1] === "#" || main[1] === "b") ? 2 : 1;
  const root = main.slice(0, rootLen);
  const quality = main.slice(rootLen);
  if (noteIndex(root) < 0) return null;
  return { root, quality, bass: bass || undefined };
}

export function transposeChord(chord: string, semitones: number, flats = false) {
  const p = parseChord(chord);
  if (!p || semitones === 0) return chord;
  const shift = (n: string) => noteName(noteIndex(n) + semitones, flats);
  return shift(p.root) + p.quality + (p.bass ? "/" + shift(p.bass) : "");
}

/** MIDI notes for a close-position piano voicing (root position or inversion). */
export function chordMidi(chord: string, inversion = 0, baseOctave = 4): number[] {
  const p = parseChord(chord);
  if (!p) return [];
  const q = QUALITIES[p.quality] ?? QUALITIES[""];
  const root = 12 * (baseOctave + 1) + noteIndex(p.root);
  let notes = q.intervals.map((i) => root + i);
  for (let k = 0; k < inversion % q.intervals.length; k++) {
    const first = notes.shift()!;
    notes.push(first + 12);
  }
  if (p.bass) notes = [12 * baseOctave + noteIndex(p.bass), ...notes];
  return notes;
}

export const SCALES: Record<string, number[]> = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  "Natural minor": [0, 2, 3, 5, 7, 8, 10],
  "Harmonic minor": [0, 2, 3, 5, 7, 8, 11],
  "Melodic minor": [0, 2, 3, 5, 7, 9, 11],
  "Major pentatonic": [0, 2, 4, 7, 9],
  "Minor pentatonic": [0, 3, 5, 7, 10],
  Blues: [0, 3, 5, 6, 7, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
  Mixolydian: [0, 2, 4, 5, 7, 9, 10],
};

// ------------------------------------------------------------------ guitar voicings

const STANDARD_TUNING = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4

export interface GuitarVoicing { frets: (number | null)[]; baseFret: number }

/** Searches the fretboard for playable voicings (max 4-fret span, root in the bass, all core tones present). */
export function guitarVoicings(chord: string, max = 4): GuitarVoicing[] {
  const p = parseChord(chord);
  if (!p) return [];
  const q = QUALITIES[p.quality] ?? QUALITIES[""];
  const pcs = new Set(q.intervals.map((i) => (noteIndex(p.root) + i) % 12));
  const bassPc = noteIndex(p.bass ?? p.root);
  // Required tones: root, bass, the third (or sus tone), altered fifths and the 6th/7th.
  // A perfect fifth and upper extensions (9, 11, 13) may be omitted, as guitarists normally do.
  const rootPc = noteIndex(p.root);
  const required = new Set<number>([rootPc, bassPc]);
  for (const i of q.intervals) if (i > 0 && i < 12 && i !== 7) required.add((rootPc + i) % 12);
  if (required.size > 4) for (const i of q.intervals) if (i === 9 || i === 2) required.delete((rootPc + i) % 12);
  const results: { v: GuitarVoicing; score: number }[] = [];
  for (let start = 0; start <= 10; start++) {
    const options = STANDARD_TUNING.map((open) => {
      const o: (number | null)[] = [null];
      for (let f = start === 0 ? 0 : start; f <= start + 3; f++) if (pcs.has((open + f) % 12)) o.push(f);
      if (start > 0 && pcs.has(open % 12)) o.push(0);
      return o;
    });
    const rec = (s: number, acc: (number | null)[]) => {
      if (s === 6) {
        const played = acc.map((f, i) => (f == null ? null : STANDARD_TUNING[i] + f)).filter((x): x is number => x != null);
        if (played.length < 3) return;
        const lowestString = acc.findIndex((f) => f != null);
        // muted strings only allowed below the bass note (no gaps)
        if (acc.slice(lowestString).some((f) => f == null) && played.length < 4) return;
        if (acc.slice(lowestString).filter((f) => f == null).length > 1) return;
        if (played[0] % 12 !== bassPc) return;
        const present = new Set(played.map((n) => n % 12));
        for (const r of required) if (!present.has(r)) return;
        const fretted = acc.filter((f): f is number => f != null && f > 0);
        const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
        if (span > 3) return;
        const score = played.length * 2 - span - (fretted.length > 4 ? 3 : 0) - start * 0.3;
        const base = fretted.length ? Math.min(...fretted) : 1;
        results.push({ v: { frets: [...acc], baseFret: base <= 2 ? 1 : base }, score });
        return;
      }
      for (const f of options[s]) rec(s + 1, [...acc, f]);
    };
    rec(0, []);
  }
  const seen = new Set<string>();
  return results
    .sort((a, b) => b.score - a.score)
    .filter((r) => { const k = r.v.frets.join(","); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max)
    .map((r) => r.v);
}

// ------------------------------------------------------------------ sound

let ctx: AudioContext | null = null;
export function audioContext() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

/** Simple additive piano-like synth voice. */
export function playNote(midi: number, duration = 1.2, velocity = 0.6, when = 0) {
  const ac = audioContext();
  const t = ac.currentTime + when;
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const out = ac.createGain();
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(velocity * 0.35, t + 0.005);
  out.gain.exponentialRampToValueAtTime(velocity * 0.12, t + 0.3);
  out.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(Math.min(12000, f * 8), t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2), t + duration);
  filter.connect(out).connect(ac.destination);
  [[1, 1], [2, 0.4], [3, 0.18], [4, 0.08]].forEach(([h, a]) => {
    const o = ac.createOscillator();
    o.type = h === 1 ? "triangle" : "sine";
    o.frequency.value = f * h;
    const g = ac.createGain();
    g.gain.value = a;
    o.connect(g).connect(filter);
    o.start(t);
    o.stop(t + duration + 0.05);
  });
}

export function playChord(notes: number[], arpeggio = 0) {
  notes.forEach((n, i) => playNote(n, 1.8, 0.5, i * arpeggio));
}

/** Look-ahead scheduled metronome with accents, count-in and a beat callback for visual indicators. */
export class Metronome {
  bpm = 120;
  beatsPerBar = 4;
  volume = 0.8;
  private nextTime = 0;
  private beat = 0;
  private timer: number | null = null;
  onBeat?: (beat: number) => void;

  get running() { return this.timer !== null; }

  private click(time: number, accent: boolean) {
    const ac = audioContext();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = accent ? 1600 : 1000;
    g.gain.setValueAtTime(this.volume * (accent ? 1 : 0.6), time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    o.connect(g).connect(ac.destination);
    o.start(time);
    o.stop(time + 0.06);
  }

  start() {
    if (this.timer !== null) return;
    const ac = audioContext();
    this.nextTime = ac.currentTime + 0.05;
    this.beat = 0;
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  private schedule() {
    const ac = audioContext();
    while (this.nextTime < ac.currentTime + 0.1) {
      const b = this.beat;
      this.click(this.nextTime, b === 0);
      const delay = Math.max(0, (this.nextTime - ac.currentTime) * 1000);
      setTimeout(() => this.onBeat?.(b), delay);
      this.nextTime += 60 / this.bpm;
      this.beat = (this.beat + 1) % this.beatsPerBar;
    }
  }

  stop() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.onBeat?.(-1);
  }

  /** Plays `bars` bars of clicks and resolves when they are done. */
  countIn(bars: number): Promise<void> {
    if (bars <= 0) return Promise.resolve();
    const ac = audioContext();
    const start = ac.currentTime + 0.05;
    const total = bars * this.beatsPerBar;
    const spb = 60 / this.bpm;
    for (let i = 0; i < total; i++) {
      this.click(start + i * spb, i % this.beatsPerBar === 0);
      setTimeout(() => this.onBeat?.(i % this.beatsPerBar), (0.05 + i * spb) * 1000);
    }
    return new Promise((r) => setTimeout(() => { this.onBeat?.(-1); r(); }, (0.05 + total * spb) * 1000));
  }
}
