// Plays a converted song in the browser: real piano and bass-guitar samples (FluidR3 General MIDI soundfont, MIT licence),
// falling back to built-in synthesised voices for any note whose sample cannot be loaded (e.g. offline).
import { audioContext } from "./music";
import type { Part, Song, SongNote } from "./excelMidi";

const SAMPLE_BASE = "https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/";
const SAMPLE_SET: Record<Part, string> = { piano: "acoustic_grand_piano-mp3", bass: "electric_bass_finger-mp3" };
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const LOOKAHEAD = 0.3;
const RELEASE: Record<Part, number> = { piano: 0.12, bass: 0.06 };

/** Decoded samples are shared by every player on the page. */
const sampleCache = new Map<string, Promise<AudioBuffer | null>>();

function loadSample(part: Part, midi: number): Promise<AudioBuffer | null> {
  const key = `${part}:${midi}`;
  let p = sampleCache.get(key);
  if (!p) {
    const name = FLAT_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
    p = fetch(`${SAMPLE_BASE}${SAMPLE_SET[part]}/${name}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => audioContext().decodeAudioData(b))
      .catch(() => null);
    sampleCache.set(key, p);
  }
  return p;
}

export type SoundSource = "samples" | "mixed" | "synth";

interface Voice { stop: (at: number) => void }

export class SongPlayer {
  private ac = audioContext();
  private master = this.ac.createGain();
  private parts: Record<Part, GainNode> = { piano: this.ac.createGain(), bass: this.ac.createGain() };
  private samples = new Map<string, AudioBuffer>();
  private voices = new Set<Voice>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = 0;
  private startedAt = 0;
  private offset = 0;
  private muted: Record<Part, boolean> = { piano: false, bass: false };
  private volume: Record<Part, number> = { piano: 0.8, bass: 0.9 };
  onEnd?: () => void;

  constructor(private song: Song) {
    this.parts.piano.connect(this.master);
    this.parts.bass.connect(this.master);
    this.master.connect(this.ac.destination);
    this.applyGains();
  }

  get playing() { return this.timer !== null; }
  get duration() { return this.song.duration; }
  get position() { return this.playing ? Math.min(this.song.duration, this.ac.currentTime - this.startedAt) : this.offset; }

  /** Loads the sample of every note the song uses. Resolves with what will be heard. */
  async load(onProgress?: (done: number, total: number) => void): Promise<SoundSource> {
    const wanted = [...new Set(this.song.notes.map((n) => `${n.part}:${n.midi}`))];
    let done = 0, ok = 0;
    const queue = [...wanted];
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let key; (key = queue.shift()); ) {
        const [part, midi] = key.split(":");
        const buf = await loadSample(part as Part, Number(midi));
        if (buf) { this.samples.set(key, buf); ok++; }
        onProgress?.(++done, wanted.length);
      }
    }));
    return ok === wanted.length ? "samples" : ok === 0 ? "synth" : "mixed";
  }

  play(from = this.offset) {
    this.stopVoices();
    if (this.timer) clearInterval(this.timer);
    if (this.ac.state === "suspended") void this.ac.resume();
    this.offset = Math.max(0, Math.min(from, this.song.duration));
    this.startedAt = this.ac.currentTime + 0.05 - this.offset;
    this.next = this.song.notes.findIndex((n) => n.start >= this.offset - 1e-6);
    if (this.next < 0) this.next = this.song.notes.length;
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }

  pause() {
    if (!this.timer) return;
    this.offset = this.position;
    clearInterval(this.timer);
    this.timer = null;
    this.stopVoices();
  }

  seek(t: number) {
    if (this.playing) this.play(t);
    else this.offset = Math.max(0, Math.min(t, this.song.duration));
  }

  setMuted(part: Part, muted: boolean) { this.muted[part] = muted; this.applyGains(); }
  setVolume(part: Part, v: number) { this.volume[part] = v; this.applyGains(); }

  dispose() {
    this.pause();
    this.master.disconnect();
  }

  private applyGains() {
    for (const p of ["piano", "bass"] as Part[]) this.parts[p].gain.setTargetAtTime(this.muted[p] ? 0 : this.volume[p], this.ac.currentTime, 0.02);
  }

  private tick() {
    const now = this.ac.currentTime;
    const notes = this.song.notes;
    while (this.next < notes.length && this.startedAt + notes[this.next].start < now + LOOKAHEAD) {
      const n = notes[this.next++];
      const at = this.startedAt + n.start;
      if (at >= now - 0.02) this.voice(n, Math.max(at, now));
    }
    if (this.next >= notes.length && now - this.startedAt >= this.song.duration) {
      this.pause();
      this.offset = 0;
      this.onEnd?.();
    }
  }

  private voice(n: SongNote, at: number) {
    const length = n.end - n.start;
    const vel = n.velocity / 127;
    const env = this.ac.createGain();
    env.connect(this.parts[n.part]);
    const sample = this.samples.get(`${n.part}:${n.midi}`);
    const sources: AudioScheduledSourceNode[] = [];
    if (sample) {
      const src = this.ac.createBufferSource();
      src.buffer = sample;
      src.connect(env);
      env.gain.setValueAtTime(vel, at);
      sources.push(src);
    } else if (n.part === "bass") {
      sources.push(...synthBass(this.ac, n.midi, vel, at, length, env));
    } else {
      sources.push(...synthPiano(this.ac, n.midi, vel, at, length, env));
    }
    const release = RELEASE[n.part];
    const end = at + length;
    env.gain.setTargetAtTime(0, end, release / 3);
    for (const s of sources) { s.start(at); s.stop(end + release * 2); }
    const v: Voice = {
      stop: (t) => {
        env.gain.cancelScheduledValues(t);
        env.gain.setTargetAtTime(0, t, 0.015);
        for (const s of sources) try { s.stop(t + 0.08); } catch { /* already stopped */ }
      },
    };
    this.voices.add(v);
    sources[0].onended = () => { this.voices.delete(v); env.disconnect(); };
  }

  private stopVoices() {
    const t = this.ac.currentTime;
    for (const v of this.voices) v.stop(t);
    this.voices.clear();
  }
}

const freq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Fallback bass guitar: a plucked sawtooth + sine through a closing low-pass filter. */
function synthBass(ac: AudioContext, midi: number, vel: number, at: number, length: number, out: GainNode) {
  const f = freq(midi);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vel * 0.9, at + 0.006);
  g.gain.exponentialRampToValueAtTime(vel * 0.35, at + 0.25);
  g.gain.exponentialRampToValueAtTime(vel * 0.15, at + Math.max(0.3, length));
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 2;
  lp.frequency.setValueAtTime(Math.min(4000, f * 10), at);
  lp.frequency.exponentialRampToValueAtTime(Math.max(180, f * 2.5), at + 0.35);
  lp.connect(g).connect(out);
  const saw = ac.createOscillator(); saw.type = "sawtooth"; saw.frequency.value = f;
  const sine = ac.createOscillator(); sine.type = "sine"; sine.frequency.value = f;
  const sineGain = ac.createGain(); sineGain.gain.value = 0.8;
  saw.connect(lp);
  sine.connect(sineGain).connect(g);
  return [saw, sine];
}

/** Fallback piano: decaying harmonics, brighter at the start. */
function synthPiano(ac: AudioContext, midi: number, vel: number, at: number, length: number, out: GainNode) {
  const f = freq(midi);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vel * 0.4, at + 0.004);
  g.gain.exponentialRampToValueAtTime(vel * 0.14, at + 0.35);
  g.gain.exponentialRampToValueAtTime(vel * 0.05, at + Math.max(0.4, length));
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(Math.min(12000, f * 8), at);
  lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 2), at + Math.max(0.4, length));
  lp.connect(g).connect(out);
  return ([[1, 1], [2, 0.45], [3, 0.2], [4, 0.1], [5, 0.05]] as const).map(([h, a]) => {
    const o = ac.createOscillator();
    o.type = h === 1 ? "triangle" : "sine";
    o.frequency.value = f * h;
    const og = ac.createGain();
    og.gain.value = a;
    o.connect(og).connect(lp);
    return o;
  });
}
