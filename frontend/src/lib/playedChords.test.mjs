// Run with `npm test` (Node 22.18+ reads the TypeScript file directly).
import assert from "node:assert/strict";
import test from "node:test";
import { chordSteps, nameChord, playedVocabulary, qualityOf, romanOf } from "./playedChords.ts";

const chord = (midis, flats = true) => nameChord(midis.map((midi) => ({ midi })), flats);

test("the lowest note is the root, whichever order the notes come in", () => {
  for (const [midis, name] of [
    [[67, 48, 64], "C"], [[48, 63, 67], "Cm"], [[57, 60, 64, 67], "Am7"], [[48, 52, 55, 58], "C7"], [[48, 52, 55, 59], "Cmaj7"],
    [[48, 51, 54, 57], "Cdim7"], [[48, 51, 54, 58], "Cm7♭5"], [[48, 52, 56], "Caug"], [[48, 53, 55], "Csus4"], [[48, 50, 55], "Csus2"],
    [[48, 52, 55, 57], "C6"], [[48, 52, 55, 62], "Cadd9"], [[46, 53, 57, 60, 62], "B♭maj9"], [[48, 52, 55, 58, 61], "C7(♭9)"],
    [[48, 51, 55, 58, 62, 65], "Cm11"], [[48, 55], "C5"], [[48], "C (single note)"], [[48, 60, 72], "C (single note)"],
  ]) assert.equal(chord(midis).name, name);
  assert.equal(chord([]), null);
});

test("inversions keep the lowest note as root and also give the slash name", () => {
  for (const [midis, name, alias] of [
    [[52, 60, 67], "Em♯5", "C/E"], [[55, 60, 64], "Gsus4(13)", "C/G"], [[51, 60, 67], "E♭6", "Cm/E♭"], [[45, 53, 60], "Am♯5", "F/A"],
    [[43, 53, 57, 60], "G9sus4", "F/G"], [[52, 55, 58, 60], "Edim(♭13)", "C7/E"], [[53, 55, 59, 62], "Fsus2(♯11,13)", "G/F"],
  ]) assert.deepEqual([chord(midis).name, chord(midis).alias], [name, alias]);
  assert.equal(chord([57, 60, 64, 67]).alias, null);
});

test("every possible set of notes has a distinct name", () => {
  const names = new Map();
  for (let bits = 0; bits < 2048; bits++) {
    const iv = [0, ...Array.from({ length: 11 }, (_, i) => i + 1).filter((i) => bits & (1 << (i - 1)))];
    const q = qualityOf(iv);
    assert.ok(!/undefined|NaN/.test(q), `${iv}: ${q}`);
    names.set(q, [...(names.get(q) ?? []), iv.join(" ")]);
  }
  // The 5th may be left out without changing the name, and 11ths / 13ths imply the notes below them.
  for (const [q, sets] of names) {
    if (/1[13]/.test(q)) continue;
    const strip = new Set(sets.map((s) => s.split(" ").filter((x) => x !== "7").join(" ")));
    assert.equal(strip.size, 1, `${q}: ${sets.join(" | ")}`);
  }
});

/** One chord per entry: [bass midi, keys midis, beats]. */
function song(entries, beat = 0.5) {
  const s = { keys: [], bass: [], beats: [] };
  let t = 1;
  for (const [bass, keys, beats] of entries) {
    const end = t + beats * beat;
    if (bass) s.bass.push({ start: t, end: end - 0.03, midi: bass, velocity: 0.8 });
    for (const midi of keys) s.keys.push({ start: t + 0.01, end: end - 0.02, midi, velocity: 0.6 });
    t = end;
  }
  for (let b = 1; b < t; b += beat) s.beats.push(b);
  return s;
}

test("chord changes follow the notes", () => {
  const steps = chordSteps(song([[36, [60, 64, 67], 4], [33, [60, 64, 67], 4], [41, [57, 60, 65], 4], [43, [59, 62, 67], 2], [47, [62, 67], 2], [36, [60, 64, 67], 4]]), false);
  assert.deepEqual(steps.map((s) => s.chord.name), ["C", "Am7", "F", "G", "Bm♯5", "C"]);
  assert.deepEqual(steps.map((s) => Math.round(s.start * 10) / 10), [1, 3, 5, 7, 8, 9]);
  for (const s of steps) assert.equal(s.chord.rootMidi, Math.min(...s.notes.map((n) => n.midi)));
  assert.equal(playedVocabulary(steps)[0].name, "C");
  assert.equal(romanOf(steps[1].chord, "C"), "vi");
});

test("the left hand supplies the root when the bass player rests", () => {
  assert.deepEqual(chordSteps(song([[null, [48, 60, 64, 67], 4], [null, [45, 60, 64], 4]]), false).map((s) => s.chord.name), ["C", "Am"]);
});

test("a brief passing bass note does not change the chord, a bass note that stays does", () => {
  const s = song([[36, [60, 64, 67], 8], [38, [60, 64, 67], 4]]);
  s.bass = [{ start: 1, end: 2.5, midi: 36, velocity: 0.8 }, { start: 2.5, end: 2.75, midi: 35, velocity: 0.8 }, { start: 2.75, end: 5, midi: 36, velocity: 0.8 }, s.bass[1]];
  assert.deepEqual(chordSteps(s, false).map((x) => x.chord.name), ["C", "D9sus4"]);
});

test("silence and songs without a beat grid are handled", () => {
  assert.deepEqual(chordSteps(undefined, false), []);
  assert.deepEqual(chordSteps({ keys: [], bass: [], beats: [1, 2] }, false), []);
  const s = song([[36, [60, 64, 67], 4], [null, [], 12], [36, [60, 64, 67], 4]]);
  const steps = chordSteps(s, false);
  assert.equal(steps.length, 2, "a long rest shows no chord");
  assert.ok(steps[0].end < 4.2 && steps[1].start > 8.5);
  assert.equal(chordSteps({ ...s, beats: [] }, false)[0].chord.name, "C");
});
