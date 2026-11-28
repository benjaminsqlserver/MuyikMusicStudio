"""Note-level transcription of the keyboard and bass parts.

Polyphonic notes come from Basic Pitch (Spotify, Apache-2.0; see app/models/BASIC_PITCH_LICENSE), run directly with ONNX
Runtime. Its raw activations are decoded here: onsets start notes, frame activity sustains them, and a clean-up pass
removes overtones, fragments and bass-guitar bleed. The bass part is reduced to the single line a bassist plays.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import librosa
import numpy as np

SR = 22050
HOP = 256
WINDOW = 2 * SR - HOP               # 43844 samples -> 172 frames
OVERLAP_FRAMES = 30
MIDI_OFFSET = 21
MODEL_PATH = Path(__file__).parent / "models" / "basic_pitch.onnx"

BASS_RANGE = (23, 60)               # B0 (5-string) .. C4
KEYS_RANGE = (36, 100)              # C2 .. E7


@dataclass
class Note:
    start: float
    end: float
    midi: int
    velocity: float

    def as_dict(self) -> dict:
        return {"start": round(self.start, 3), "end": round(self.end, 3), "midi": self.midi, "velocity": round(self.velocity, 3)}


def model_available() -> bool:
    try:
        import onnxruntime  # noqa: F401
    except Exception:
        return False
    return MODEL_PATH.is_file()


@lru_cache(maxsize=1)
def _session():
    import onnxruntime as ort
    return ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])


def activations(y: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Returns (note frames, onsets, frame times); both matrices are (n_frames, 88)."""
    half = OVERLAP_FRAMES // 2
    hop = WINDOW - OVERLAP_FRAMES * HOP
    padded = np.concatenate([np.zeros(half * HOP, dtype=np.float32), y.astype(np.float32)])
    starts = range(0, len(padded), hop)
    notes, onsets, times = [], [], []
    sess = _session()
    batch: list[np.ndarray] = []
    for s in starts:
        w = padded[s:s + WINDOW]
        batch.append(np.pad(w, (0, WINDOW - len(w)))[:, None])
    for i in range(0, len(batch), 16):
        n, o = sess.run(["StatefulPartitionedCall:1", "StatefulPartitionedCall:2"], {"serving_default_input_2:0": np.stack(batch[i:i + 16])})
        notes.append(n[:, half:-half])
        onsets.append(o[:, half:-half])
    note = np.concatenate(notes)
    onset = np.concatenate(onsets)
    per = note.shape[1]
    # A window advances by slightly less than `per` frames, so each frame is stamped with its true time.
    times = np.concatenate([w * hop / SR + np.arange(per) * HOP / SR for w in range(len(note))])
    note, onset = note.reshape(-1, note.shape[2]), onset.reshape(-1, onset.shape[2])
    keep = times < len(y) / SR
    return note[keep], onset[keep], times[keep]


def decode(frames: np.ndarray, onsets: np.ndarray, times: np.ndarray, lo: int, hi: int, onset_thresh: float, frame_thresh: float,
           min_len: float, gap_frames: int = 8) -> list[Note]:
    """Onset-driven note decoding for one pitch at a time."""
    out: list[Note] = []
    n = len(times)
    if n < 4:
        return out
    diff = np.zeros_like(frames)
    diff[2:] = np.minimum(frames[2:] - frames[1:-1], frames[2:] - frames[:-2]).clip(min=0)
    for midi in range(max(lo, MIDI_OFFSET), min(hi, MIDI_OFFSET + 87) + 1):
        p = midi - MIDI_OFFSET
        f = frames[:, p]
        o = np.maximum(onsets[:, p], diff[:, p])
        # Padding lets the very first frame be an onset: some recordings start with a note already sounding.
        prev, nxt = np.concatenate([[0.0], o[:-1]]), np.concatenate([o[1:], [0.0]])
        peak = (o >= prev) & (o > nxt) & (o >= onset_thresh)
        starts = np.flatnonzero(peak)
        for j, s in enumerate(starts):
            stop = starts[j + 1] if j + 1 < len(starts) else n - 1
            e, low = s + 1, 0
            while e < stop and low < gap_frames:
                low = low + 1 if f[e] < frame_thresh else 0
                e += 1
            e -= low
            if e <= s:
                continue
            if times[e] - times[s] < min_len:
                continue
            out.append(Note(float(times[s]), float(times[e]), midi, float(np.mean(f[s:e]))))
    return sorted(out, key=lambda x: (x.start, x.midi))


def _overlap(a: Note, b: Note) -> float:
    return max(0.0, min(a.end, b.end) - max(a.start, b.start))


def drop_overtones(notes: list[Note], ratio: float = 0.62) -> list[Note]:
    """Removes weak notes that start together with, and sit on a harmonic of, a clearly stronger lower note."""
    keep: list[Note] = []
    for n in notes:
        ghost = any(
            m.midi < n.midi and (n.midi - m.midi) in (12, 19, 24, 28, 31, 34, 36) and abs(m.start - n.start) < 0.07
            and n.velocity < ratio * m.velocity for m in notes_near(notes, n))
        if not ghost:
            keep.append(n)
    return keep


def notes_near(notes: list[Note], n: Note, window: float = 0.1) -> list[Note]:
    """Notes starting within `window` seconds of `n` (binary search on the sorted list)."""
    lo, hi = 0, len(notes)
    while lo < hi:
        mid = (lo + hi) // 2
        if notes[mid].start < n.start - window:
            lo = mid + 1
        else:
            hi = mid
    out = []
    while lo < len(notes) and notes[lo].start <= n.start + window:
        out.append(notes[lo])
        lo += 1
    return out


def merge_restrikes(notes: list[Note], onsets: np.ndarray, times: np.ndarray, strong: float = 0.6, gap: float = 0.12) -> list[Note]:
    """Rejoins a held pad or organ note that was cut up by small level changes; a clear onset keeps a real repeat."""
    out: list[Note] = []
    last: dict[int, Note] = {}
    for n in notes:
        p = last.get(n.midi)
        if p is not None and n.start - p.end < gap:
            i = int(np.searchsorted(times, n.start))
            if onsets[max(0, i - 1):i + 2, n.midi - MIDI_OFFSET].max(initial=0.0) < strong:
                p.end, p.velocity = max(p.end, n.end), max(p.velocity, n.velocity)
                continue
        n = Note(n.start, n.end, n.midi, n.velocity)
        last[n.midi] = n
        out.append(n)
    return out


def transcribe_keys(y: np.ndarray, onset_thresh: float = 0.5, frame_thresh: float = 0.26, min_len: float = 0.09) -> list[Note]:
    f, o, t = activations(y)
    return merge_restrikes(drop_overtones(decode(f, o, t, *KEYS_RANGE, onset_thresh, frame_thresh, min_len)), o, t)


def transcribe_bass(y: np.ndarray, onset_thresh: float = 0.42, frame_thresh: float = 0.26, min_len: float = 0.09) -> list[Note]:
    """Reads the bass one octave up (double speed): the model hears far more of the lowest strings there."""
    f, o, t = activations(librosa.resample(y, orig_sr=SR, target_sr=SR // 2))
    cand = decode(f, o, t, BASS_RANGE[0] + 12, BASS_RANGE[1] + 12, onset_thresh, frame_thresh, min_len / 2)
    cand = [Note(n.start * 2, n.end * 2, n.midi - 12, n.velocity) for n in cand]
    return monophonic(drop_overtones(cand, ratio=1.1))


def transcribe(keys_y: np.ndarray, bass_y: np.ndarray) -> tuple[list[Note], list[Note]]:
    """Returns (keyboard notes, bass notes) from 22.05 kHz mono stems; a silent stem yields no notes."""
    def audible(y: np.ndarray) -> bool:
        return bool(len(y)) and float(np.sqrt(np.mean(y ** 2))) > 1e-3
    bass = transcribe_bass(bass_y) if audible(bass_y) else []
    keys = transcribe_keys(keys_y) if audible(keys_y) else []
    return remove_bass_bleed(keys, bass), bass


def monophonic(notes: list[Note]) -> list[Note]:
    """Keeps one line: of notes struck together the strongest wins, and each note ends when the next begins."""
    line: list[Note] = []
    for n in sorted(notes, key=lambda x: x.start):
        if line and n.start - line[-1].start < 0.08:
            if n.velocity > line[-1].velocity:
                line[-1] = n
            continue
        if line and n.start < line[-1].end:
            # A much weaker note inside a ringing one is string noise or an overtone, not a new bass note.
            if n.velocity < 0.6 * line[-1].velocity:
                continue
            line[-1].end = n.start
        line.append(Note(n.start, n.end, n.midi, n.velocity))
    return [n for n in line if n.end - n.start >= 0.06]


def remove_bass_bleed(keys: list[Note], bass: list[Note]) -> list[Note]:
    """Drops low keyboard notes that merely shadow the bass guitar at the same pitch."""
    out = []
    for k in keys:
        if k.midi <= 55:
            shadow = any(b.midi == k.midi and _overlap(k, b) > 0.5 * (k.end - k.start) and k.velocity < b.velocity for b in bass
                         if b.start < k.end and b.end > k.start)
            if shadow:
                continue
        out.append(k)
    return out
