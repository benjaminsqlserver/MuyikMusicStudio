"use client";
import { useState } from "react";
import AppShell from "@/components/AppShell";
import { ChordCard } from "@/components/Instruments";
import { Card, cx } from "@/components/ui";
import { KEYS_12, QUALITIES } from "@/lib/music";

const GROUPS: { title: string; qualities: string[] }[] = [
  { title: "Triads", qualities: ["", "m", "dim", "aug", "sus2", "sus4"] },
  { title: "Sixths & sevenths", qualities: ["6", "m6", "7", "maj7", "m7", "m7b5", "dim7", "7sus4"] },
  { title: "Extended (gospel & jazz)", qualities: ["add9", "9", "maj9", "m9", "11", "m11", "13", "maj13"] },
  { title: "Altered", qualities: ["7b9", "7#9", "7#5", "7b5"] },
];

export default function ChordDictionary() {
  return <AppShell><Dictionary /></AppShell>;
}

function Dictionary() {
  const [root, setRoot] = useState("C");
  const [quality, setQuality] = useState("maj7");
  const [bass, setBass] = useState("");
  const chord = root + quality + (bass && bass !== root ? "/" + bass : "");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Chord dictionary</h1>
        <p className="text-sm text-muted">{Object.keys(QUALITIES).length} chord types in all 12 keys, with piano voicings, inversions, slash chords and guitar shapes.</p>
      </div>
      <Card>
        <div className="flex flex-wrap gap-1">
          {KEYS_12.map((k) => (
            <button key={k} onClick={() => setRoot(k)} className={cx("w-12 rounded-md border py-1.5 text-sm", root === k ? "border-accent bg-accent/20" : "border-line hover:border-muted")}>{k}</button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          {GROUPS.map((g) => (
            <div key={g.title}>
              <p className="mb-1 text-xs uppercase tracking-wide text-muted">{g.title}</p>
              <div className="flex flex-wrap gap-1">
                {g.qualities.map((q) => (
                  <button key={q} onClick={() => setQuality(q)} title={QUALITIES[q].name}
                    className={cx("rounded-md border px-2 py-1 text-sm", quality === q ? "border-accent text-accent" : "border-line hover:border-muted")}>{root}{q}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2 text-sm">
          <span className="text-muted">Slash bass:</span>
          <select className="rounded-md border border-line bg-bg px-2 py-1" value={bass} onChange={(e) => setBass(e.target.value)}>
            <option value="">none</option>
            {KEYS_12.map((k) => <option key={k}>{k}</option>)}
          </select>
        </div>
      </Card>
      <Card><ChordCard chord={chord} /></Card>
    </div>
  );
}
