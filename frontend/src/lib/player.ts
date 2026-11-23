import { audioContext } from "./music";

export interface TrackState { id: string; name: string; volume: number; pan: number; muted: boolean; solo: boolean }

interface Track extends TrackState {
  el: HTMLAudioElement;
  gain: GainNode;
  panner: StereoPannerNode;
}

/**
 * Synchronised multitrack player.
 * Each track is an <audio> element streaming from the backend with HTTP range requests (so seeking works without
 * downloading whole files), routed through Web Audio gain + stereo panner nodes for per-track volume/pan/mute/solo.
 * `preservesPitch` keeps the musical pitch constant when the tempo (playbackRate) changes.
 */
export class MultitrackPlayer {
  private tracks = new Map<string, Track>();
  private master: GainNode;
  private raf = 0;
  private rate = 1;
  loop: { start: number; end: number } | null = null;
  playing = false;
  onTime?: (t: number) => void;
  onState?: () => void;

  constructor() {
    const ac = audioContext();
    this.master = ac.createGain();
    this.master.connect(ac.destination);
  }

  addTrack(id: string, name: string, url: string, initial?: Partial<TrackState>) {
    if (this.tracks.has(id)) return this.tracks.get(id)!.el;
    const ac = audioContext();
    const el = new Audio();
    el.crossOrigin = "anonymous";
    el.preload = "auto";
    el.src = url;
    el.preservesPitch = true;
    el.playbackRate = this.rate;
    const src = ac.createMediaElementSource(el);
    const gain = ac.createGain();
    const panner = ac.createStereoPanner();
    src.connect(gain).connect(panner).connect(this.master);
    const t: Track = { id, name, el, gain, panner, volume: 1, pan: 0, muted: false, solo: false, ...initial };
    this.tracks.set(id, t);
    el.addEventListener("loadedmetadata", () => this.onState?.());
    el.addEventListener("ended", () => { if (this.primary()?.el === el) { this.playing = false; this.onState?.(); } });
    if (this.playing) { el.currentTime = this.currentTime; el.play().catch(() => {}); }
    this.applyMix();
    return el;
  }

  removeTrack(id: string) {
    const t = this.tracks.get(id);
    if (!t) return;
    t.el.pause();
    t.el.removeAttribute("src");
    t.el.load();
    t.gain.disconnect();
    this.tracks.delete(id);
    this.applyMix();
  }

  element(id: string) { return this.tracks.get(id)?.el; }
  states(): TrackState[] { return [...this.tracks.values()].map(({ id, name, volume, pan, muted, solo }) => ({ id, name, volume, pan, muted, solo })); }
  private primary() { return this.tracks.values().next().value as Track | undefined; }

  get duration() { return Math.max(0, ...[...this.tracks.values()].map((t) => (isFinite(t.el.duration) ? t.el.duration : 0))); }
  get currentTime() { return this.primary()?.el.currentTime ?? 0; }
  get tempo() { return this.rate; }

  update(id: string, patch: Partial<TrackState>) {
    const t = this.tracks.get(id);
    if (!t) return;
    Object.assign(t, patch);
    this.applyMix();
  }

  private applyMix() {
    const anySolo = [...this.tracks.values()].some((t) => t.solo);
    const ac = audioContext();
    for (const t of this.tracks.values()) {
      const audible = !t.muted && (!anySolo || t.solo);
      t.gain.gain.setTargetAtTime(audible ? t.volume : 0, ac.currentTime, 0.015);
      t.panner.pan.setTargetAtTime(t.pan, ac.currentTime, 0.015);
    }
    this.onState?.();
  }

  setMasterVolume(v: number) { this.master.gain.value = v; }

  setTempo(rate: number) {
    this.rate = rate;
    for (const t of this.tracks.values()) { t.el.preservesPitch = true; t.el.playbackRate = rate; }
    this.onState?.();
  }

  async play() {
    audioContext();
    const time = this.currentTime;
    for (const t of this.tracks.values()) t.el.currentTime = time;
    await Promise.all([...this.tracks.values()].map((t) => t.el.play().catch(() => {})));
    this.playing = true;
    this.tick();
    this.onState?.();
  }

  pause() {
    for (const t of this.tracks.values()) t.el.pause();
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.onState?.();
  }

  stop() {
    this.pause();
    this.seek(this.loop?.start ?? 0);
  }

  seek(t: number) {
    const time = Math.max(0, Math.min(t, this.duration || t));
    for (const tr of this.tracks.values()) tr.el.currentTime = time;
    this.onTime?.(time);
  }

  skip(delta: number) { this.seek(this.currentTime + delta); }

  private tick = () => {
    const p = this.primary();
    if (!p) return;
    const now = p.el.currentTime;
    if (this.loop && now >= this.loop.end) {
      this.seek(this.loop.start);
    } else {
      // keep the other tracks locked to the primary track
      for (const t of this.tracks.values()) {
        if (t !== p && Math.abs(t.el.currentTime - now) > 0.06) t.el.currentTime = now;
      }
      this.onTime?.(now);
    }
    if (this.playing) this.raf = requestAnimationFrame(this.tick);
  };

  dispose() {
    this.pause();
    for (const id of [...this.tracks.keys()]) this.removeTrack(id);
    this.master.disconnect();
  }
}
