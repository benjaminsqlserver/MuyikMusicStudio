"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { PianoKeyboard } from "@/components/Instruments";
import { Badge, Button, Card, inputCls } from "@/components/ui";
import { chordMidi, KEYS_12, noteIndex, noteName, playChord, playNote, QUALITIES, SCALES } from "@/lib/music";

const KEYMAP: Record<string, number> = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ";": 16 };

/** Names the chord formed by the held notes (lowest note = bass, for slash chords / inversions). */
function identifyChord(notes: number[]): string | null {
  if (notes.length < 3) return null;
  const sorted = [...notes].sort((a, b) => a - b);
  const pcs = new Set(sorted.map((n) => n % 12));
  const bass = sorted[0] % 12;
  let best: { name: string; score: number } | null = null;
  for (let root = 0; root < 12; root++) {
    for (const [q, def] of Object.entries(QUALITIES)) {
      const tones = new Set(def.intervals.map((i) => (root + i) % 12));
      const fifth = (root + 7) % 12;
      const missing = [...tones].filter((t) => !pcs.has(t) && t !== fifth).length;
      const extra = [...pcs].filter((p) => !tones.has(p)).length;
      if (missing || extra) continue;
      const score = tones.size - (pcs.has(fifth) || !tones.has(fifth) ? 0 : 0.5) + (bass === root ? 1 : 0);
      const name = noteName(root) + q + (bass !== root ? "/" + noteName(bass) : "");
      if (!best || score > best.score) best = { name, score };
    }
  }
  return best?.name ?? null;
}

export default function PianoPage() {
  return <AppShell><Piano /></AppShell>;
}

function Piano() {
  const [held, setHeld] = useState<number[]>([]);
  const [octave, setOctave] = useState(4);
  const [showNames, setShowNames] = useState(true);
  const [root, setRoot] = useState("C");
  const [quality, setQuality] = useState("");
  const [inversion, setInversion] = useState(0);
  const [scaleRoot, setScaleRoot] = useState("C");
  const [scale, setScale] = useState<string>("");
  const [midiStatus, setMidiStatus] = useState("Not connected");
  const [chordDisplay, setChordDisplay] = useState<number[]>([]);
  const heldRef = useRef(new Set<number>());

  const press = useCallback((m: number, vel = 0.6) => {
    if (heldRef.current.has(m)) return;
    heldRef.current.add(m);
    playNote(m, 1.6, vel);
    setHeld([...heldRef.current]);
  }, []);
  const release = useCallback((m: number) => { heldRef.current.delete(m); setHeld([...heldRef.current]); }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || (e.target as HTMLElement).closest("input,select,textarea")) return;
      if (e.key === "z") setOctave((o) => Math.max(1, o - 1));
      if (e.key === "x") setOctave((o) => Math.min(7, o + 1));
      const k = KEYMAP[e.key.toLowerCase()];
      if (k !== undefined) press(12 * (octave + 1) + k);
    };
    const up = (e: KeyboardEvent) => { const k = KEYMAP[e.key.toLowerCase()]; if (k !== undefined) release(12 * (octave + 1) + k); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    const onPointerUp = () => { heldRef.current.clear(); setHeld([]); };
    window.addEventListener("pointerup", onPointerUp);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("pointerup", onPointerUp); };
  }, [octave, press, release]);

  const connectMidi = async () => {
    if (!("requestMIDIAccess" in navigator)) { setMidiStatus("Web MIDI is not supported in this browser"); return; }
    try {
      const access = await navigator.requestMIDIAccess();
      const bind = () => {
        let n = 0;
        access.inputs.forEach((input) => {
          n++;
          input.onmidimessage = (msg) => {
            const [status, note, vel] = msg.data ?? [];
            const cmd = status & 0xf0;
            if (cmd === 0x90 && vel > 0) press(note, vel / 127);
            else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) release(note);
          };
        });
        setMidiStatus(n ? `${n} MIDI input${n > 1 ? "s" : ""} connected` : "No MIDI devices found");
      };
      bind();
      access.onstatechange = bind;
    } catch (e) { setMidiStatus(`MIDI access denied: ${(e as Error).message}`); }
  };

  const chordName = root + quality;
  const playSelected = () => { const n = chordMidi(chordName, inversion, 4); setChordDisplay(n); playChord(n, 0.02); };
  const scaleNotes = scale ? SCALES[scale].map((i) => noteIndex(scaleRoot) + i) : [];
  const detected = identifyChord(held);
  const highlighted = held.length ? held : chordDisplay;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Virtual piano</h1>
          <p className="text-sm text-muted">Click, use your computer keyboard (A–; with W/E/T/Y/U/O/P for black keys, Z/X = octave) or a MIDI keyboard.</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Button size="sm" onClick={connectMidi}>Connect MIDI</Button>
          <span className="text-muted">{midiStatus}</span>
        </div>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted">Detected chord:</span>
          <span className="text-3xl font-bold text-accent">{detected ?? (held.length ? held.map((m) => noteName(m)).join(" ") : "—")}</span>
          <span className="ml-auto flex items-center gap-2 text-sm">
            <Badge>Octave {octave}</Badge>
            <label className="flex items-center gap-1"><input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} /> Note names</label>
          </span>
        </div>
        <div className="scrollbar-thin overflow-x-auto">
          <div className="min-w-[760px]">
            <PianoKeyboard start={36} end={96} highlighted={highlighted} secondary={scaleNotes} showNames={showNames} height={190} onPress={(m) => press(m)} onRelease={release} />
          </div>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Chord player">
          <div className="grid grid-cols-3 gap-2">
            <select className={inputCls} value={root} onChange={(e) => setRoot(e.target.value)}>{KEYS_12.map((k) => <option key={k}>{k}</option>)}</select>
            <select className={inputCls} value={quality} onChange={(e) => { setQuality(e.target.value); setInversion(0); }}>
              {Object.entries(QUALITIES).map(([q, d]) => <option key={q} value={q}>{q || "maj"} · {d.name}</option>)}
            </select>
            <select className={inputCls} value={inversion} onChange={(e) => setInversion(Number(e.target.value))}>
              {(QUALITIES[quality]?.intervals ?? [0, 4, 7]).map((_, i) => <option key={i} value={i}>{i === 0 ? "Root position" : `Inversion ${i}`}</option>)}
            </select>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={playSelected}>▶ Play {chordName}</Button>
            <Button onClick={() => { const n = chordMidi(chordName, inversion, 4); setChordDisplay(n); playChord(n, 0.12); }}>Arpeggio</Button>
            <span className="text-sm text-muted">{chordMidi(chordName, inversion, 4).map((m) => noteName(m, root.includes("b"))).join(" – ")}</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {["", "m"].map((q) => KEYS_12.map((k) => (
              <button key={k + q} onClick={() => { const n = chordMidi(k + q, 0, 4); setChordDisplay(n); playChord(n, 0.02); }} className="rounded border border-line px-2 py-0.5 text-xs hover:border-accent">{k}{q}</button>
            )))}
          </div>
        </Card>
        <Card title="Scale display">
          <div className="grid grid-cols-2 gap-2">
            <select className={inputCls} value={scaleRoot} onChange={(e) => setScaleRoot(e.target.value)}>{KEYS_12.map((k) => <option key={k}>{k}</option>)}</select>
            <select className={inputCls} value={scale} onChange={(e) => setScale(e.target.value)}>
              <option value="">No scale</option>
              {Object.keys(SCALES).map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          {scale && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm">{scaleNotes.map((n) => noteName(n, scaleRoot.includes("b") || scaleRoot === "F")).join(" ")}</span>
              <Button size="sm" onClick={() => [...scaleNotes, scaleNotes[0] + 12].forEach((n, i) => playNote(60 + n - (noteIndex(scaleRoot) > 6 ? 12 : 0), 0.5, 0.5, i * 0.25))}>▶ Play scale</Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
