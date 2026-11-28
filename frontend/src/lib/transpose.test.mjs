// Run with `npm test` (Node 22.18+ reads the TypeScript file directly).
import assert from "node:assert/strict";
import test from "node:test";
import { interval, keyChoices, moveKey } from "./transpose.ts";

test("keys are moved and spelled like the API spells them", () => {
  for (const [from, by, to] of [
    ["G major", 2, "A major"], ["G major", -2, "F major"], ["C major", 1, "Db major"], ["C major", 6, "Gb major"],
    ["E minor", -1, "Eb minor"], ["E minor", 2, "F# minor"], ["A minor", -11, "Bb minor"], ["Bb major", 2, "C major"], ["F# minor", 12, "F# minor"],
  ]) assert.equal(moveKey(from, by), to);
  assert.equal(moveKey(undefined, 2), null);
  assert.equal(moveKey("H major", 2), null);
});

test("the eleven other keys are offered the short way round", () => {
  const choices = keyChoices("G major");
  assert.equal(choices.length, 11);
  assert.deepEqual(choices.map((c) => c.semitones), [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6]);
  assert.equal(choices.find((c) => c.semitones === -5).keyName, "D major");
  assert.equal(new Set(choices.map((c) => c.keyName)).size, 11);
  assert.ok(keyChoices(null).every((c) => c.keyName === null));
});

test("intervals read as signed numbers", () => {
  assert.equal(interval(2), "+2");
  assert.equal(interval(-3), "−3");
});
