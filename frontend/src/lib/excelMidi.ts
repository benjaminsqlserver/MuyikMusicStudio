// Excel (Time | Bass notes | Piano/Keyboard notes) -> song -> Standard MIDI File.
// No third-party dependencies: the .xlsx zip is read with the built-in DecompressionStream.

export type Part = "bass" | "piano";
export interface SongNote { start: number; end: number; midi: number; part: Part; velocity: number }
export interface SheetRow { row: number; time: number; bass: number[]; piano: number[] }
export interface ParsedSheet { rows: SheetRow[]; warnings: string[]; columns: { time: string; bass: string; piano: string } }
export interface Song { notes: SongNote[]; duration: number }

/** General MIDI programs (0-based): Acoustic Grand Piano and Electric Bass (finger). */
export const PROGRAMS: Record<Part, number> = { piano: 0, bass: 33 };
export const CHANNELS: Record<Part, number> = { piano: 0, bass: 1 };
const DEFAULT_OCTAVE: Record<Part, number> = { bass: 2, piano: 4 };
/** A note rings until the same instrument plays again, but never longer than this. */
const MAX_LENGTH: Record<Part, number> = { bass: 2.5, piano: 4 };
const LAST_LENGTH = 1.5;

// ------------------------------------------------------------------ zip

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads every file of a zip archive (stored or deflated entries) using the central directory. */
export async function unzip(buffer: ArrayBuffer | Uint8Array): Promise<Map<string, Uint8Array>> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This is not an Excel (.xlsx) file.");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();
  const utf8 = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("The Excel file is damaged.");
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true), extraLen = view.getUint16(p + 30, true), commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    if (method === 0) files.set(name, raw);
    else if (method === 8) files.set(name, await inflate(raw));
  }
  return files;
}

// ------------------------------------------------------------------ xlsx

const decodeXml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]);
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
/** All the text of a string item (plain <t> or rich-text runs), ignoring phonetic hints. */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");

/** Built-in Excel number formats that show dates or times. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const isDateFormat = (code: string) => /[hms]|[dy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));

type Cell = { text: string } | { number: number; time: boolean };

function columnIndex(ref: string) {
  let c = 0;
  for (const ch of ref.replace(/\d+$/, "").toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  return c - 1;
}

/** The first worksheet as rows of cells (index = column). */
async function readFirstSheet(file: ArrayBuffer | Uint8Array): Promise<Cell[][]> {
  const files = await unzip(file);
  const text = (path: string) => { const f = files.get(path); return f ? new TextDecoder().decode(f) : null; };

  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error("This is not an Excel (.xlsx) file.");
  const firstSheet = workbook.match(/<sheet\s[^>]*>/)?.[0];
  const relId = firstSheet && (attr(firstSheet, "r:id") ?? firstSheet.match(/\s\w+:id="([^"]*)"/)?.[1]);
  let sheetPath = "xl/worksheets/sheet1.xml";
  const rels = text("xl/_rels/workbook.xml.rels");
  if (relId && rels) {
    const target = [...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => attr(r, "Id") === relId);
    const t = target && attr(target, "Target");
    if (t) sheetPath = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
  }
  const sheet = text(sheetPath);
  if (!sheet) throw new Error("The Excel file has no worksheet.");

  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const styles = text("xl/styles.xml") ?? "";
  const customFormats = new Map([...styles.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [Number(attr(m[0], "numFmtId")), decodeXml(attr(m[0], "formatCode") ?? "")]));
  const cellXfs = styles.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
  const styleIsTime = [...cellXfs.matchAll(/<xf\s[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], "numFmtId") ?? 0);
    return DATE_FORMATS.has(id) || (customFormats.has(id) && isDateFormat(customFormats.get(id)!));
  });

  const rows: Cell[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[0], "r") ?? rows.length + 1) - 1;
    const cells: Cell[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const open = "<c" + cm[1] + ">";
      const ref = attr(open, "r");
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      const type = attr(open, "t") ?? "n";
      const body = cm[2] ?? "";
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      if (type === "inlineStr") cells[col] = { text: textOf(body) };
      else if (type === "s") cells[col] = { text: v !== undefined ? shared[Number(v)] ?? "" : "" };
      else if (type === "str" || type === "e") cells[col] = { text: v !== undefined ? decodeXml(v) : "" };
      else if (type === "b") cells[col] = { text: v === "1" ? "TRUE" : "FALSE" };
      else if (v !== undefined && v.trim() !== "") cells[col] = { number: Number(v), time: styleIsTime[Number(attr(open, "s") ?? 0)] ?? false };
    }
    rows[r] = cells;
  }
  return rows;
}

// ------------------------------------------------------------------ cell values

/** Seconds from a typed time: 75, 75.5s, 1:15.5 (m:ss), 0:01:15.5 (h:mm:ss). */
export function parseTimeText(s: string): number | null {
  const t = s.trim().replace(",", ".").replace(/\s*(s|sec|secs|seconds)$/i, "");
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const m = t.match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI number of a note name such as C4, F#2, Bb1, E♭3 or Cb4 (no octave -> defaultOctave). Middle C = C4 = 60. */
export function parseNote(token: string, defaultOctave = 4): number | null {
  const m = token.trim().match(/^([A-Ga-g])([#♯b♭x]*)(-?\d+)?$/);
  if (!m) return null;
  let pc = LETTERS[m[1].toUpperCase()];
  for (const a of m[2]) pc += a === "#" || a === "♯" ? 1 : a === "x" ? 2 : -1;
  const midi = (Number(m[3] ?? defaultOctave) + 1) * 12 + pc;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** Notes of one cell: separated by commas, semicolons, spaces, slashes, dashes or line breaks. */
function parseNotes(text: string, part: Part, where: string, warnings: string[]): number[] {
  const out: number[] = [];
  for (const token of text.split(/[\s,;/|+]+|\s-\s/).filter(Boolean)) {
    const midi = parseNote(token, DEFAULT_OCTAVE[part]);
    if (midi === null) warnings.push(`${where}: "${token}" is not a note name — skipped.`);
    else if (!out.includes(midi)) out.push(midi);
  }
  return out.sort((a, b) => a - b);
}

// ------------------------------------------------------------------ sheet -> rows

const cellText = (c: Cell | undefined) => (c ? ("text" in c ? c.text : String(c.number)) : "").trim();

/** Reads the Time, Bass notes and Piano/Keyboard notes columns (found by their headings, else columns A, B and C). */
export async function parseNotesWorkbook(file: ArrayBuffer | Uint8Array): Promise<ParsedSheet> {
  const sheet = await readFirstSheet(file);
  const warnings: string[] = [];
  const headerRow = sheet.findIndex((r) => r?.some((c) => /\btime\b/i.test(cellText(c))));
  const header = headerRow >= 0 ? sheet[headerRow].map(cellText) : [];
  const find = (re: RegExp, fallback: number) => { const i = header.findIndex((h) => re.test(h)); return i >= 0 ? i : fallback; };
  const col = { time: find(/\btime\b/i, 0), bass: find(/bass/i, 1), piano: find(/piano|keyboard|keys/i, 2) };
  if (headerRow < 0) warnings.push("No heading row with “Time” was found — reading columns A (Time), B (Bass notes) and C (Piano/Keyboard notes).");
  const name = (i: number) => String.fromCharCode(65 + i);

  const rows: SheetRow[] = [];
  for (let r = headerRow + 1; r < sheet.length; r++) {
    const cells = sheet[r];
    if (!cells) continue;
    const bassText = cellText(cells[col.bass]), pianoText = cellText(cells[col.piano]);
    const timeCell = cells[col.time];
    if (!timeCell && !bassText && !pianoText) continue;
    const where = `Row ${r + 1}`;
    let time: number | null = null;
    if (timeCell && "number" in timeCell) time = timeCell.time ? timeCell.number * 86400 : timeCell.number;
    else if (timeCell) time = parseTimeText(timeCell.text);
    if (time === null || !Number.isFinite(time) || time < 0) { warnings.push(`${where}: the time "${cellText(timeCell)}" is not understood — row skipped.`); continue; }
    const bass = parseNotes(bassText, "bass", `${where} (${name(col.bass)})`, warnings);
    const piano = parseNotes(pianoText, "piano", `${where} (${name(col.piano)})`, warnings);
    if (bass.length || piano.length) rows.push({ row: r + 1, time: Math.round(time * 1e6) / 1e6, bass, piano });
  }
  rows.sort((a, b) => a.time - b.time || a.row - b.row);
  return { rows, warnings, columns: { time: header[col.time] || "A", bass: header[col.bass] || "B", piano: header[col.piano] || "C" } };
}

/** Each note rings until its instrument plays again (capped), so the sheet only needs the moments notes are struck. */
export function rowsToSong(rows: SheetRow[]): Song {
  const notes: SongNote[] = [];
  for (const part of ["bass", "piano"] as Part[]) {
    const strikes = rows.filter((r) => r[part].length);
    strikes.forEach((r, i) => {
      const next = strikes[i + 1]?.time;
      const end = r.time + Math.max(0.08, Math.min(MAX_LENGTH[part], next !== undefined ? next - r.time : LAST_LENGTH));
      for (const midi of r[part]) notes.push({ start: r.time, end, midi, part, velocity: part === "bass" ? 100 : 88 });
    });
  }
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { notes, duration: notes.reduce((d, n) => Math.max(d, n.end), 0) };
}

// ------------------------------------------------------------------ MIDI file

const PPQ = 480;

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f);
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: number[]) => [...ascii(type), ...u32(data.length), ...data];

/** Standard MIDI File, format 1: a tempo track, then Piano (channel 1) and Bass guitar (channel 2). Times are kept exactly; `bpm` sets the beat grid DAWs show. */
export function songToMidi(song: Song, bpm = 120, title = "Notes"): Uint8Array {
  const tempo = Math.round(60_000_000 / bpm);
  const ticks = (s: number) => Math.round((s * bpm / 60) * PPQ);
  const meta = (type: number, data: number[]) => [0xff, type, ...vlq(data.length), ...data];
  const name = (s: string) => meta(0x03, ascii(s.slice(0, 120)));

  const tracks: number[][] = [[0, ...name(title), 0, ...meta(0x51, [(tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255]), 0, ...meta(0x58, [4, 2, 24, 8]), 0, ...meta(0x2f, [])]];
  for (const part of ["piano", "bass"] as Part[]) {
    const ch = CHANNELS[part];
    // Note-offs sort before note-ons at the same tick, so repeated notes are re-struck cleanly.
    const events = song.notes.filter((n) => n.part === part).flatMap((n) => [
      { tick: ticks(n.start), on: true, midi: n.midi, vel: n.velocity },
      { tick: Math.max(ticks(n.start) + 1, ticks(n.end)), on: false, midi: n.midi, vel: 0 },
    ]).sort((a, b) => a.tick - b.tick || Number(a.on) - Number(b.on) || a.midi - b.midi);
    const data = [0, ...name(part === "piano" ? "Piano" : "Bass guitar"), 0, 0xc0 | ch, PROGRAMS[part], 0, 0xb0 | ch, 7, 110];
    let last = 0;
    for (const e of events) {
      data.push(...vlq(e.tick - last), (e.on ? 0x90 : 0x80) | ch, e.midi, e.vel);
      last = e.tick;
    }
    data.push(0, ...meta(0x2f, []));
    tracks.push(data);
  }
  return new Uint8Array([...chunk("MThd", [0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255]), ...tracks.flatMap((t) => chunk("MTrk", t))]);
}

/** Note name for display, e.g. 61 -> "C#4" (or "Db4" with flats). */
export function midiName(midi: number, flats = false) {
  const names = flats ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return names[midi % 12] + (Math.floor(midi / 12) - 1);
}
