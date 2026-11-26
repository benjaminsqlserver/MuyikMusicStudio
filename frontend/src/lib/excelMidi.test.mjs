// Run with `npm test`. Builds small .xlsx files in memory (as Excel and LibreOffice write them) and checks the MIDI output byte by byte.
import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { parseNote, parseNotesWorkbook, parseTimeText, rowsToSong, songToMidi } from "./excelMidi.ts";

/** Minimal zip writer (deflated entries) – enough to produce an .xlsx. */
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), raw = enc.encode(text), data = deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(head, n, data);
    central.push(dir, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
function workbook(sheetData, { shared = [], sheetFile = "sheet1.xml" } = {}) {
  return zip({
    "xl/workbook.xml": `<workbook ${NS}><sheets><sheet name="Notes" sheetId="1" r:id="rId7"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId7" Type="worksheet" Target="worksheets/${sheetFile}"/></Relationships>`,
    "xl/styles.xml": `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="mm:ss.00"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/sharedStrings.xml": `<sst ${NS}>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
    [`xl/worksheets/${sheetFile}`]: `<worksheet ${NS}><sheetData>${sheetData}</sheetData></worksheet>`,
  });
}
const str = (ref, s) => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`;

test("note names, accidentals and octaves", () => {
  assert.equal(parseNote("C4"), 60);
  assert.equal(parseNote("A#1"), 34);
  assert.equal(parseNote("Bb1"), 34);
  assert.equal(parseNote("E♭3"), 51);
  assert.equal(parseNote("Cb4"), 59);
  assert.equal(parseNote("c-1"), 0);
  assert.equal(parseNote("G", 2), 43);
  assert.equal(parseNote("H2"), null);
  assert.equal(parseNote("A9"), null);
});

test("typed times", () => {
  assert.equal(parseTimeText("75.5"), 75.5);
  assert.equal(parseTimeText("75,5 s"), 75.5);
  assert.equal(parseTimeText("1:15.5"), 75.5);
  assert.equal(parseTimeText("01:01:15"), 3675);
  assert.equal(parseTimeText("soon"), null);
});

test("reads the workbook the Played chords page exports (Excel times, inline strings)", async () => {
  const xlsx = workbook(
    `<row r="1">${str("A1", "Time")}${str("B1", "Bass notes")}${str("C1", "Piano/Keyboard notes")}</row>` +
    `<row r="2"><c r="A2" s="2"><v>${0.5 / 86400}</v></c>${str("B2", "A#1")}</row>` +
    `<row r="3"><c r="A3" s="2"><v>${1 / 86400}</v></c>${str("C3", "G3, G4, E5")}</row>` +
    `<row r="4"><c r="A4" s="2"><v>${2 / 86400}</v></c>${str("B4", "C2")}${str("C4", "C4, E4, X9")}</row>`);
  const sheet = await parseNotesWorkbook(xlsx);
  assert.deepEqual(sheet.rows.map((r) => [r.time, r.bass, r.piano]), [[0.5, [34], []], [1, [], [55, 67, 76]], [2, [36], [60, 64]]]);
  assert.equal(sheet.warnings.length, 1);
  assert.match(sheet.warnings[0], /Row 4.*X9/);
});

test("finds the columns by heading, with shared strings, seconds and another sheet name (LibreOffice style)", async () => {
  const xlsx = workbook(
    `<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="s"><v>2</v></c></row>` +
    `<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>3.25</v></c><c r="C3" t="s"><v>4</v></c></row>` +
    `<row r="4"><c r="A4" t="s"><v>5</v></c><c r="B4"><v>1.5</v></c></row>` +
    `<row r="5"><c r="B5" t="s"><v>6</v></c><c r="C5" t="s"><v>5</v></c></row>`,
    { shared: ["Piano/Keyboard notes", "Time", "Bass notes", "Bb3 D4 F4", "Eb2", "F3", "later"], sheetFile: "sheet7.xml" });
  const sheet = await parseNotesWorkbook(xlsx);
  assert.deepEqual(sheet.columns, { time: "Time", bass: "Bass notes", piano: "Piano/Keyboard notes" });
  assert.deepEqual(sheet.rows.map((r) => [r.row, r.time, r.bass, r.piano]), [[4, 1.5, [], [53]], [3, 3.25, [39], [58, 62, 65]]]);
  assert.match(sheet.warnings[0], /Row 5: the time "later"/);
});

test("notes ring until their instrument plays again, capped, and the last one gets a short tail", () => {
  const song = rowsToSong([
    { row: 2, time: 0, bass: [36], piano: [60, 64] },
    { row: 3, time: 1, bass: [], piano: [62] },
    { row: 4, time: 9, bass: [38], piano: [] },
  ]);
  const of = (part) => song.notes.filter((n) => n.part === part).map((n) => [n.midi, n.start, n.end]);
  assert.deepEqual(of("piano"), [[60, 0, 1], [64, 0, 1], [62, 1, 2.5]]);
  assert.deepEqual(of("bass"), [[36, 0, 2.5], [38, 9, 10.5]]);
  assert.equal(song.duration, 10.5);
});

/** Tiny Standard MIDI File reader for the checks below. */
function readMidi(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (o, n) => String.fromCharCode(...bytes.subarray(o, o + n));
  assert.equal(text(0, 4), "MThd");
  const header = { format: v.getUint16(8), tracks: v.getUint16(10), ppq: v.getUint16(12) };
  const tracks = [];
  let p = 14;
  while (p < bytes.length) {
    assert.equal(text(p, 4), "MTrk");
    const end = p + 8 + v.getUint32(p + 4);
    const events = [];
    let q = p + 8, tick = 0;
    const vlq = () => { let n = 0, b; do { b = bytes[q++]; n = (n << 7) | (b & 0x7f); } while (b & 0x80); return n; };
    while (q < end) {
      tick += vlq();
      const status = bytes[q++];
      if (status === 0xff) { const type = bytes[q++], len = vlq(); events.push({ tick, meta: type, data: [...bytes.subarray(q, q + len)] }); q += len; }
      else if ((status & 0xf0) === 0xc0) events.push({ tick, program: bytes[q++], channel: status & 15 });
      else { events.push({ tick, kind: status & 0xf0, channel: status & 15, a: bytes[q], b: bytes[q + 1] }); q += 2; }
    }
    tracks.push(events);
    p = end;
  }
  return { header, tracks };
}

test("MIDI file: piano and bass guitar tracks with exact timing", () => {
  const song = rowsToSong([{ row: 2, time: 0.5, bass: [34], piano: [] }, { row: 3, time: 1.25, bass: [], piano: [60, 67] }, { row: 4, time: 1.75, bass: [], piano: [60] }]);
  const { header, tracks } = readMidi(songToMidi(song, 120, "Song"));
  assert.deepEqual(header, { format: 1, tracks: 3, ppq: 480 });
  assert.deepEqual(tracks[0].find((e) => e.meta === 0x51).data, [0x07, 0xa1, 0x20]); // 500000 µs per beat = 120 BPM
  const [piano, bass] = [tracks[1], tracks[2]];
  assert.deepEqual(piano.find((e) => "program" in e), { tick: 0, program: 0, channel: 0 });
  assert.deepEqual(bass.find((e) => "program" in e), { tick: 0, program: 33, channel: 1 });
  const notes = (t) => t.filter((e) => e.kind === 0x90 || e.kind === 0x80).map((e) => [e.tick, e.kind === 0x90 ? "on" : "off", e.a]);
  // 120 BPM, 480 ticks per beat -> 960 ticks per second. C4 is struck again at 1.75 s: its note-off comes first.
  assert.deepEqual(notes(piano), [[1200, "on", 60], [1200, "on", 67], [1680, "off", 60], [1680, "off", 67], [1680, "on", 60], [3120, "off", 60]]);
  assert.deepEqual(notes(bass), [[480, "on", 34], [1920, "off", 34]]);
  assert.ok(piano.every((e) => !("channel" in e) || e.channel === 0) && bass.every((e) => !("channel" in e) || e.channel === 1));
  assert.deepEqual(tracks.map((t) => t.at(-1).meta), [0x2f, 0x2f, 0x2f]);
});

test("the tempo only changes the grid, not when notes sound", () => {
  const song = rowsToSong([{ row: 2, time: 2, bass: [40], piano: [] }]);
  const tick = (bpm) => readMidi(songToMidi(song, bpm)).tracks[2].find((e) => e.kind === 0x90).tick;
  assert.equal(tick(60), 960);
  assert.equal(tick(90), 1440);
});
