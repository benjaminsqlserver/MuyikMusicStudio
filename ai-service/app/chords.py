"""Tutor-grade chord and key recognition.

The goal is a chord chart a human teacher can step through: one entry per musical chord change, rather than one per
half-beat flicker. Stages:

1. NNLS chroma   - tuned, whitened CQT explained as a non-negative mix of harmonic tones, so overtones of a low note
                   (e.g. the E and G hidden inside a C bass note) are not mistaken for played notes.
2. Triad decode  - beat-synchronous treble + bass evidence, key / song-vocabulary priors and a Viterbi pass that
                   prefers to change chord on strong beats.
3. Decoration    - 6ths, 7ths, 9ths, suspensions and slash basses are judged on the average of the whole segment,
                   so a passing melody note does not rename the chord.
"""
from __future__ import annotations

from dataclasses import dataclass

import librosa
import numpy as np
from scipy.optimize import nnls

HOP = 512
SEMITONE_LO = 24            # C1
N_SEMITONES = 84            # C1..B7
BINS_PER_SEMITONE = 3

NOTES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
NOTES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
FLAT_MAJOR_TONICS = {5, 10, 3, 8, 1, 6}     # F Bb Eb Ab Db Gb
FLAT_MINOR_TONICS = {2, 7, 0, 5, 10, 3}     # d g c f bb eb

# Krumhansl-Kessler key profiles
KK_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KK_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
MAJOR_SCALE = (0, 2, 4, 5, 7, 9, 11)
MINOR_SCALE = (0, 2, 3, 5, 7, 8, 10)

TRIADS = {"": (0, 4, 7), "m": (0, 3, 7), "dim": (0, 3, 6), "aug": (0, 4, 8), "sus4": (0, 5, 7)}
TRIAD_PRIOR = {"": 0.0, "m": 0.0, "dim": -0.07, "aug": -0.10, "sus4": -0.05}

# quality -> chord tones, for slash-bass validation
QUALITY_TONES = {
    "": (0, 4, 7), "m": (0, 3, 7), "dim": (0, 3, 6), "aug": (0, 4, 8), "sus4": (0, 5, 7), "sus2": (0, 2, 7),
    "6": (0, 4, 7, 9), "m6": (0, 3, 7, 9), "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "m7": (0, 3, 7, 10),
    "m7b5": (0, 3, 6, 10), "dim7": (0, 3, 6, 9), "7sus4": (0, 5, 7, 10), "add9": (0, 2, 4, 7),
    "9": (0, 2, 4, 7, 10), "maj9": (0, 2, 4, 7, 11), "m9": (0, 2, 3, 7, 10),
}


@dataclass
class SegmentFeatures:
    bounds: np.ndarray      # (n+1,) seconds
    treble: np.ndarray      # (n, 12)
    bass: np.ndarray        # (n, 12)
    rms: np.ndarray         # (n,)


def note_name(pc: int, use_flats: bool) -> str:
    return (NOTES_FLAT if use_flats else NOTES_SHARP)[pc % 12]


def _tone_dictionary() -> np.ndarray:
    """Each column is one note: harmonics at 1f..8f with geometrically decaying amplitude."""
    d = np.zeros((N_SEMITONES, N_SEMITONES))
    for n in range(N_SEMITONES):
        for h in range(1, 9):
            pos = n + 12 * np.log2(h)
            lo = int(np.floor(pos))
            frac = pos - lo
            for b, w in ((lo, 1 - frac), (lo + 1, frac)):
                if b < N_SEMITONES:
                    d[b, n] += w * 0.7 ** (h - 1)
    return d / np.linalg.norm(d, axis=0, keepdims=True)


_DICT = _tone_dictionary()


def _semitone_spectrum(y: np.ndarray, sr: int) -> np.ndarray:
    tuning = librosa.estimate_tuning(y=y[: sr * 180], sr=sr, bins_per_octave=36)
    n_bins = N_SEMITONES * BINS_PER_SEMITONE
    cqt = np.abs(librosa.cqt(y, sr=sr, hop_length=HOP, fmin=librosa.midi_to_hz(SEMITONE_LO), n_bins=n_bins,
                             bins_per_octave=12 * BINS_PER_SEMITONE, tuning=tuning))
    # Every semitone = its centre bin plus a share of the two neighbours (bin 0 is the centre of C1).
    padded = np.pad(cqt, ((1, 1), (0, 0)))
    centre, lower, upper = padded[1::3][:N_SEMITONES], padded[0::3][:N_SEMITONES], padded[2::3][:N_SEMITONES]
    return centre + 0.5 * (lower + upper)


def extract_features(y: np.ndarray, sr: int, bounds: np.ndarray, bass_y: np.ndarray | None = None) -> SegmentFeatures:
    """`y` is the harmonic material; `bass_y` is an optional isolated bass stem."""
    spec = _semitone_spectrum(y, sr)
    bass_spec = _semitone_spectrum(bass_y, sr) if bass_y is not None and np.any(bass_y) else None
    rms = librosa.feature.rms(y=y if bass_y is None else y + bass_y, hop_length=HOP)[0]
    frames = np.clip(librosa.time_to_frames(bounds, sr=sr, hop_length=HOP), 0, spec.shape[1])

    pitches = np.arange(N_SEMITONES) + SEMITONE_LO
    # Bass: E1..~E3. Treble: from ~A2 up to C6; very high notes are mostly melody and overtones.
    bass_w = np.interp(pitches, [26, 31, 45, 54], [0.3, 1, 1, 0])
    treble_w = np.interp(pitches, [43, 52, 76, 91], [0, 1, 1, 0])

    n = len(bounds) - 1
    treble, bass, seg_rms = np.zeros((n, 12)), np.zeros((n, 12)), np.zeros(n)
    for i, (a, b) in enumerate(zip(frames[:-1], frames[1:])):
        b = min(max(b, a + 1), spec.shape[1])
        a = min(a, b - 1)
        seg_rms[i] = float(np.mean(rms[a:b])) if a < len(rms) else 0.0
        act = _note_activations(np.mean(spec[:, a:b], axis=1))
        low = act if bass_spec is None else _note_activations(np.mean(bass_spec[:, a:b], axis=1))
        for p in range(N_SEMITONES):
            treble[i, (p + SEMITONE_LO) % 12] += act[p] * treble_w[p]
            bass[i, (p + SEMITONE_LO) % 12] += low[p] * bass_w[p]
    return SegmentFeatures(bounds, treble, bass, seg_rms)


def _note_activations(column: np.ndarray) -> np.ndarray:
    peak = column.max()
    if peak <= 1e-9:
        return np.zeros(N_SEMITONES)
    # Local whitening (one octave either side) keeps quiet inner voices audible next to a loud bass.
    k = np.hanning(27)[1:-1]
    k /= k.sum()
    ext = np.pad(column, len(k) // 2, mode="reflect")
    mean = np.convolve(ext, k, mode="valid")
    std = np.sqrt(np.maximum(np.convolve(ext ** 2, k, mode="valid") - mean ** 2, 0)) + 0.02 * peak
    white = np.maximum(column - 0.6 * mean, 0) / std ** 0.6
    return nnls(_DICT, white / (white.max() + 1e-9))[0]


# ------------------------------------------------------------------------------------------------- key

def uses_flats(tonic_pc: int, mode: str) -> bool:
    return tonic_pc in (FLAT_MAJOR_TONICS if mode == "major" else FLAT_MINOR_TONICS)


def key_tonic_pc(key: dict) -> int:
    t = key["tonic"]
    return NOTES_SHARP.index(t) if t in NOTES_SHARP else NOTES_FLAT.index(t)


def _format_key(scores: list[tuple[float, int, str]]) -> dict:
    def fmt(s):
        r, tonic, mode = s
        t = note_name(tonic, uses_flats(tonic, mode))
        return {"name": f"{t} {mode}", "tonic": t, "mode": mode, "confidence": round(float(np.clip(r, 0, 1)), 3)}

    best = fmt(scores[0])
    best["alternatives"] = [fmt(s) for s in scores[1:4]]
    return best


def detect_key(chroma_mean: np.ndarray) -> dict:
    scores = []
    for tonic in range(12):
        for mode, prof in (("major", KK_MAJOR), ("minor", KK_MINOR)):
            r = np.corrcoef(chroma_mean, np.roll(prof, tonic))[0, 1]
            scores.append((float(np.nan_to_num(r)), tonic, mode))
    scores.sort(reverse=True)
    return _format_key(scores)


def refine_key(chroma_mean: np.ndarray, decoded: list[tuple[int, str, float]]) -> dict:
    """Combines the pitch-class profile with the decoded chords (root, triad, seconds).

    The chords settle what a profile alone confuses: relative major/minor and keys a fifth apart.
    """
    total = sum(d for *_, d in decoded) or 1.0
    scores = []
    for tonic in range(12):
        for mode, prof in (("major", KK_MAJOR), ("minor", KK_MINOR)):
            r = float(np.nan_to_num(np.corrcoef(chroma_mean, np.roll(prof, tonic))[0, 1]))
            fit = sum(d * _degree_fit((root - tonic) % 12, q, mode) for root, q, d in decoded) / total
            bonus = 0.0
            if decoded:
                last_root, last_q, _ = decoded[-1]
                if last_root == tonic and (last_q == "m") == (mode == "minor"):
                    bonus = 0.05    # songs usually come to rest on the tonic
            scores.append((0.55 * r + 0.45 * fit + bonus, tonic, mode))
    scores.sort(reverse=True)
    return _format_key(scores)


def _degree_fit(deg: int, q: str, mode: str) -> float:
    if mode == "major":
        expected = {0: "", 2: "m", 4: "m", 5: "", 7: "", 9: "m", 11: "dim"}
        weight = {0: 1.0, 7: 0.85, 5: 0.8}
    else:
        expected = {0: "m", 2: "dim", 3: "", 5: "m", 7: "", 8: "", 10: ""}
        weight = {0: 1.0, 7: 0.85, 5: 0.75}
    if deg not in expected:
        return 0.0
    if q == expected[deg] or q == "sus4" or (mode == "minor" and deg == 7 and q == "m"):
        return weight.get(deg, 0.6)
    return 0.15


# ------------------------------------------------------------------------------------------------- decoding

def _triad_states() -> tuple[list[tuple[int, str]], np.ndarray, np.ndarray]:
    states, tmpl, bass_tmpl = [], [], []
    for q, tones in TRIADS.items():
        base = np.zeros(12)
        base[list(tones)] = (1.0, 0.95, 0.85)
        base -= base.mean()
        base /= np.linalg.norm(base)
        b = np.zeros(12)
        b[tones[0]], b[tones[1]], b[tones[2]] = 1.0, (0.45 if q in ("", "m") else 0.1), 0.4
        for root in range(12):
            states.append((root, q))
            tmpl.append(np.roll(base, root))
            bass_tmpl.append(np.roll(b, root))
    return states, np.array(tmpl), np.array(bass_tmpl)


STATES, _TMPL, _BASS_TMPL = _triad_states()
_ROOTS = np.array([r for r, _ in STATES])


def _emissions(f: SegmentFeatures) -> np.ndarray:
    # Light temporal smoothing so a melody note on one beat does not dominate.
    k = np.array([0.1, 0.8, 0.1])
    treble = np.apply_along_axis(lambda c: np.convolve(np.pad(c, 1, mode="edge"), k, mode="valid"), 0, f.treble)
    treble = np.sqrt(treble)
    t = treble - treble.mean(axis=1, keepdims=True)
    t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-9
    b = f.bass / (f.bass.max(axis=1, keepdims=True) + 1e-9)
    prior = np.array([TRIAD_PRIOR[q] for _, q in STATES])
    return t @ _TMPL.T + 0.5 * (b @ _BASS_TMPL.T) + prior[None, :]


def _key_prior(key: dict) -> np.ndarray:
    tonic = key_tonic_pc(key)
    scale = set(MAJOR_SCALE if key["mode"] == "major" else MINOR_SCALE)
    out = np.zeros(len(STATES))
    for i, (root, q) in enumerate(STATES):
        outside = sum(((root + t - tonic) % 12) not in scale for t in TRIADS[q])
        # One chromatic tone is normal (secondary dominants, borrowed chords); two or three need strong evidence.
        out[i] = (0.0, -0.06, -0.16, -0.22)[outside]
        if key["mode"] == "minor" and (root - tonic) % 12 == 7 and q == "":
            out[i] = 0.0     # harmonic-minor V
    return out


def _viterbi(scores: np.ndarray, switch_cost: np.ndarray) -> np.ndarray:
    n, k = scores.shape
    acc, back = scores[0].copy(), np.zeros((n, k), dtype=np.int32)
    idx = np.arange(k)
    for t in range(1, n):
        prev = int(np.argmax(acc))
        jump = acc[prev] - switch_cost[t]
        switch = jump > acc
        back[t] = np.where(switch, prev, idx)
        acc = np.where(switch, jump, acc) + scores[t]
    path = np.zeros(n, dtype=np.int32)
    path[-1] = int(np.argmax(acc))
    for t in range(n - 1, 0, -1):
        path[t - 1] = back[t, path[t]]
    return path


def _strong_beat_phase(path: np.ndarray, beats_per_bar: int) -> int:
    """Which beat (mod bar) chord changes cluster on - i.e. the likely downbeat."""
    changes = np.flatnonzero(np.diff(path)) + 1
    if len(changes) < 4:
        return 0
    return int(np.argmax(np.bincount(changes % beats_per_bar, minlength=beats_per_bar)))


def decode(f: SegmentFeatures, beats_per_bar: int = 4) -> tuple[np.ndarray, np.ndarray, dict]:
    """Returns (path of state indices, emission matrix incl. priors, key)."""
    n = len(f.rms)
    base = _emissions(f)
    weight = f.rms / (f.rms.mean() + 1e-9)
    tn = f.treble / (f.treble.sum(axis=1, keepdims=True) + 1e-9)
    bn = f.bass / (f.bass.sum(axis=1, keepdims=True) + 1e-9)
    chroma_mean = ((tn + 0.4 * bn) * np.minimum(weight, 1.5)[:, None]).mean(axis=0)

    cost = np.full(n, 0.45)
    key = detect_key(chroma_mean)
    dur = np.diff(f.bounds)
    scores, path = base, np.zeros(n, dtype=np.int32)
    for _ in range(3):
        scores = base + _key_prior(key)
        path = _viterbi(scores, cost)
        # Song vocabulary: chords the song keeps returning to are more likely elsewhere too.
        usage = np.bincount(path, weights=dur, minlength=len(STATES)) / (dur.sum() + 1e-9)
        scores = scores + 0.035 * np.log10(np.maximum(usage, 1e-3) / 1e-3)
        phase = _strong_beat_phase(path, beats_per_bar)
        pos = (np.arange(n) - phase) % beats_per_bar
        half = beats_per_bar // 2 if beats_per_bar % 2 == 0 else -1
        cost = np.where(pos == 0, 0.34, np.where(pos == half, 0.42, 0.58))
        path = _viterbi(scores, cost)
        key = refine_key(chroma_mean, [(STATES[s][0], STATES[s][1], float(d)) for s, d in zip(path, dur)])
    return path, scores, key


# ------------------------------------------------------------------------------------------------- decoration

def _decorate(root: int, triad: str, treble: np.ndarray, advanced: bool, scale: set[int], tonic: int) -> str:
    """Adds 6/7/9/sus colours when the segment average supports them. Values are relative to the triad's level."""
    c = np.roll(treble, -root)
    level = float(np.mean([c[t] for t in TRIADS[triad]])) + 1e-9
    r = c / level

    def has(iv: int, strict: float) -> bool:
        in_key = (root + iv - tonic) % 12 in scale
        return bool(r[iv] > (strict if in_key else strict + 0.25))

    flat7, maj7 = has(10, 0.8), has(11, 0.75)
    if flat7 and maj7:
        flat7, maj7 = (True, False) if r[10] >= r[11] else (False, True)
    ninth, sixth = has(2, 1.1), has(9, 1.1)
    if triad == "":
        if maj7:
            return "maj9" if advanced and ninth else "maj7"
        if flat7:
            return "9" if advanced and ninth else "7"
        if advanced and sixth:
            return "6"
        if advanced and ninth:
            return "add9"
        return ""
    if triad == "m":
        if flat7:
            return "m9" if advanced and ninth else "m7"
        return "m6" if advanced and has(9, 1.1) else "m"
    if triad == "dim":
        if advanced and r[9] > 0.6:
            return "dim7"
        return "m7b5" if advanced and flat7 else "dim"
    if triad == "sus4":
        return "7sus4" if advanced and flat7 else "sus4"
    return triad


def _slash(root: int, quality: str, bass: np.ndarray) -> int | None:
    total = bass.sum()
    if total <= 1e-9:
        return None
    b = bass / total
    top = int(np.argmax(b))
    if top == root or b[top] < 0.35 or b[top] < 1.8 * b[root]:
        return None
    in_chord = (top - root) % 12 in QUALITY_TONES[quality]
    return top if in_chord or b[top] > 0.55 else None


def build_chords(f: SegmentFeatures, path: np.ndarray, scores: np.ndarray, key: dict, advanced: bool,
                 beats_per_bar: int = 4) -> list[dict]:
    tonic = key_tonic_pc(key)
    flats = uses_flats(tonic, key["mode"])
    scale = set(MAJOR_SCALE if key["mode"] == "major" else MINOR_SCALE)
    silent = f.rms < np.percentile(f.rms, 95) * 0.04 + 1e-6
    labels = np.where(silent, -1, path)

    chords: list[dict] = []
    i = 0
    while i < len(labels):
        j = i
        while j + 1 < len(labels) and labels[j + 1] == labels[i]:
            j += 1
        start, end = float(f.bounds[i]), float(f.bounds[j + 1])
        seg = slice(i, j + 1)
        if labels[i] < 0:
            chords.append({"start": start, "end": end, "name": "N", "root": "", "quality": "", "bass": None, "confidence": 0.0})
        else:
            root, triad = STATES[labels[i]]
            dur = np.diff(f.bounds)[seg] + 1e-9
            treble = np.average(f.treble[seg], axis=0, weights=dur)
            bass = np.average(f.bass[seg], axis=0, weights=dur)
            quality = _decorate(root, triad, treble, advanced, scale, tonic)
            slash = _slash(root, quality, bass)
            # Confidence: margin of the chosen triad over the best competitor with a different root.
            own = scores[seg, labels[i]].mean()
            rival = scores[seg][:, _ROOTS != root].mean(axis=0).max()
            conf = 1 / (1 + np.exp(-9 * (own - rival)))
            slash_name = note_name(slash, flats) if slash is not None else None
            chords.append({"start": start, "end": end, "name": note_name(root, flats) + quality + (f"/{slash_name}" if slash_name else ""),
                           "root": note_name(root, flats), "quality": quality, "bass": slash_name, "confidence": float(conf)})
        i = j + 1
    # Gaps of up to a bar are the previous chord ringing on; anything longer is a real "no chord" passage.
    return _tidy(chords, 1.05 * beats_per_bar * float(np.median(np.diff(f.bounds))))


def _tidy(chords: list[dict], min_silence: float) -> list[dict]:
    """Absorbs very short gaps into the preceding chord and merges identical neighbours."""
    out: list[dict] = []
    for c in chords:
        if out and c["name"] == "N" and c["end"] - c["start"] < min_silence:
            out[-1]["end"] = c["end"]
        elif out and out[-1]["name"] == c["name"]:
            p = out[-1]
            a, b = p["end"] - p["start"], c["end"] - c["start"]
            p["confidence"] = (p["confidence"] * a + c["confidence"] * b) / (a + b + 1e-9)
            p["end"] = c["end"]
        else:
            out.append(dict(c))
    for c in out:
        c["start"], c["end"], c["confidence"] = round(c["start"], 3), round(c["end"], 3), round(c["confidence"], 3)
    return out


def beat_bounds(beat_times: np.ndarray, duration: float) -> np.ndarray:
    times = np.asarray(beat_times, dtype=float)
    if len(times) < 4:
        times = np.arange(0.5, duration, 0.5)
    if len(times) == 0:
        return np.array([0.0, duration])
    # The beat tracker trims weak beats at both ends; extend the grid so intro and outro are segmented too.
    step = float(np.median(np.diff(times))) if len(times) > 1 else 0.5
    head = np.arange(times[0] - step, 0.1, -step)[::-1]
    tail = np.arange(times[-1] + step, duration - 0.1, step)
    times = np.concatenate([head, times, tail])
    times = times[(times > 0.1) & (times < duration - 0.05)]
    return np.concatenate([[0.0], times, [duration]])


def recognise(y: np.ndarray, sr: int, beat_times: np.ndarray, time_signature: str = "4/4", advanced: bool = True,
              bass_y: np.ndarray | None = None) -> tuple[list[dict], dict]:
    """Returns (chords, key)."""
    bounds = beat_bounds(beat_times, len(y) / sr)
    feats = extract_features(y, sr, bounds, bass_y)
    beats_per_bar = {"3/4": 3, "6/8": 6}.get(time_signature, 4)
    path, scores, key = decode(feats, beats_per_bar)
    return build_chords(feats, path, scores, key, advanced, beats_per_bar), key
