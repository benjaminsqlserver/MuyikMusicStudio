"""Music intelligence: BPM, time signature, key and chord recognition.

Chord recognition uses beat-synchronous CQT chroma (treble + bass), template matching against an extended
chord vocabulary (triads, sevenths, 9/11/13, suspended, altered) and Viterbi smoothing, then labels slash
chords / inversions from the bass chroma. Key detection uses Krumhansl-Kessler profiles.
"""
from __future__ import annotations

import numpy as np
import librosa

NOTES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
NOTES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
FLAT_MAJOR_TONICS = {5, 10, 3, 8, 1, 6}     # F Bb Eb Ab Db Gb
FLAT_MINOR_TONICS = {2, 7, 0, 5, 10, 3}     # d g c f bb eb

# Krumhansl-Kessler key profiles
KK_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KK_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

# quality -> (intervals, weights). Core tones weigh more than extensions.
BASIC_QUALITIES: dict[str, list[tuple[int, float]]] = {
    "": [(0, 1.0), (4, 0.9), (7, 0.8)],
    "m": [(0, 1.0), (3, 0.9), (7, 0.8)],
    "dim": [(0, 1.0), (3, 0.9), (6, 0.9)],
    "aug": [(0, 1.0), (4, 0.9), (8, 0.9)],
    "sus2": [(0, 1.0), (2, 0.85), (7, 0.8)],
    "sus4": [(0, 1.0), (5, 0.85), (7, 0.8)],
    "7": [(0, 1.0), (4, 0.9), (7, 0.7), (10, 0.8)],
    "maj7": [(0, 1.0), (4, 0.9), (7, 0.7), (11, 0.8)],
    "m7": [(0, 1.0), (3, 0.9), (7, 0.7), (10, 0.8)],
}
ADVANCED_QUALITIES: dict[str, list[tuple[int, float]]] = {
    "6": [(0, 1.0), (4, 0.9), (7, 0.7), (9, 0.75)],
    "m6": [(0, 1.0), (3, 0.9), (7, 0.7), (9, 0.75)],
    "m7b5": [(0, 1.0), (3, 0.9), (6, 0.85), (10, 0.8)],
    "dim7": [(0, 1.0), (3, 0.9), (6, 0.85), (9, 0.85)],
    "7sus4": [(0, 1.0), (5, 0.85), (7, 0.7), (10, 0.8)],
    "add9": [(0, 1.0), (2, 0.7), (4, 0.9), (7, 0.7)],
    "maj9": [(0, 1.0), (2, 0.65), (4, 0.85), (7, 0.6), (11, 0.75)],
    "m9": [(0, 1.0), (2, 0.65), (3, 0.85), (7, 0.6), (10, 0.75)],
    "9": [(0, 1.0), (2, 0.65), (4, 0.85), (7, 0.6), (10, 0.75)],
    "11": [(0, 1.0), (2, 0.55), (5, 0.7), (7, 0.6), (10, 0.75)],
    "m11": [(0, 1.0), (2, 0.5), (3, 0.8), (5, 0.65), (7, 0.6), (10, 0.75)],
    "13": [(0, 1.0), (2, 0.5), (4, 0.85), (7, 0.55), (9, 0.65), (10, 0.75)],
    "maj13": [(0, 1.0), (2, 0.5), (4, 0.85), (7, 0.55), (9, 0.65), (11, 0.75)],
    "7b9": [(0, 1.0), (1, 0.65), (4, 0.85), (7, 0.6), (10, 0.75)],
    "7#9": [(0, 1.0), (3, 0.6), (4, 0.85), (7, 0.6), (10, 0.75)],
    "7#5": [(0, 1.0), (4, 0.85), (8, 0.8), (10, 0.75)],
    "7b5": [(0, 1.0), (4, 0.85), (6, 0.8), (10, 0.75)],
}


def _templates(advanced: bool):
    qualities = dict(BASIC_QUALITIES)
    if advanced:
        qualities.update(ADVANCED_QUALITIES)
    labels, mats, sizes = [], [], []
    for q, tones in qualities.items():
        base = np.zeros(12)
        for iv, w in tones:
            base[iv] = w
        base /= np.linalg.norm(base)
        for root in range(12):
            labels.append((root, q))
            mats.append(np.roll(base, root))
            sizes.append(len(tones))
    return labels, np.array(mats), np.array(sizes)


def note_name(pc: int, use_flats: bool) -> str:
    return (NOTES_FLAT if use_flats else NOTES_SHARP)[pc % 12]


def detect_key(chroma_mean: np.ndarray) -> dict:
    scores = []
    for tonic in range(12):
        for mode, prof in (("major", KK_MAJOR), ("minor", KK_MINOR)):
            r = np.corrcoef(chroma_mean, np.roll(prof, tonic))[0, 1]
            scores.append((float(np.nan_to_num(r)), tonic, mode))
    scores.sort(reverse=True)

    def fmt(s):
        r, tonic, mode = s
        flats = tonic in (FLAT_MAJOR_TONICS if mode == "major" else FLAT_MINOR_TONICS)
        t = note_name(tonic, flats)
        return {"name": f"{t} {mode}", "tonic": t, "mode": mode, "confidence": round(max(0.0, r), 3)}

    best = fmt(scores[0])
    best["alternatives"] = [fmt(s) for s in scores[1:4]]
    return best


def estimate_time_signature(onset_env: np.ndarray, beat_frames: np.ndarray, bpm: float) -> str:
    if len(beat_frames) < 16:
        return "4/4"
    strengths = onset_env[np.clip(beat_frames, 0, len(onset_env) - 1)]
    strengths = (strengths - strengths.mean()) / (strengths.std() + 1e-9)

    def meter_score(m: int) -> float:
        # Average accent contrast between the strongest phase and the other beats for grouping m.
        best = -np.inf
        for phase in range(m):
            down = strengths[phase::m]
            other = np.delete(strengths, np.arange(phase, len(strengths), m))
            if len(down) > 2 and len(other) > 2:
                best = max(best, down.mean() - other.mean())
        return best

    s3, s4 = meter_score(3), meter_score(4)
    if s3 > s4 * 1.3 and s3 > 0.35:
        return "6/8" if bpm >= 150 else "3/4"
    return "4/4"


def _viterbi(scores: np.ndarray, switch_penalty: float) -> np.ndarray:
    n, k = scores.shape
    acc = scores[0].copy()
    back = np.zeros((n, k), dtype=np.int32)
    for t in range(1, n):
        best_prev = int(np.argmax(acc))
        stay = acc
        switch = acc[best_prev] - switch_penalty
        choose_switch = switch > stay
        back[t] = np.where(choose_switch, best_prev, np.arange(k))
        acc = np.where(choose_switch, switch, stay) + scores[t]
    path = np.zeros(n, dtype=np.int32)
    path[-1] = int(np.argmax(acc))
    for t in range(n - 1, 0, -1):
        path[t - 1] = back[t, path[t]]
    return path


def detect_chords(y: np.ndarray, sr: int, beat_times: np.ndarray, key: dict, advanced: bool) -> list[dict]:
    hop = 512
    y_harm = librosa.effects.harmonic(y, margin=3.0)
    chroma = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop, bins_per_octave=36, n_octaves=6, fmin=librosa.note_to_hz("C2"))
    bass_cqt = np.abs(librosa.cqt(y_harm, sr=sr, hop_length=hop, fmin=librosa.note_to_hz("C1"), n_bins=36, bins_per_octave=12))
    bass_chroma = librosa.feature.chroma_cqt(C=bass_cqt, bins_per_octave=12, n_chroma=12)
    rms = librosa.feature.rms(y=y, hop_length=hop)[0]
    duration = len(y) / sr

    # Segment on beats (subdivided into half-beats for fast passing chords when advanced).
    times = np.asarray(beat_times, dtype=float)
    if len(times) < 4:
        times = np.arange(0, duration, 0.5)
    if advanced and len(times) > 1:
        mids = (times[:-1] + times[1:]) / 2
        times = np.sort(np.concatenate([times, mids]))
    bounds = np.concatenate([[0.0], times[times > 0.05], [duration]])
    frames = librosa.time_to_frames(bounds, sr=sr, hop_length=hop)
    frames = np.clip(frames, 0, chroma.shape[1])

    seg_chroma, seg_bass, seg_rms = [], [], []
    for a, b in zip(frames[:-1], frames[1:]):
        b = max(b, a + 1)
        seg_chroma.append(np.median(chroma[:, a:b], axis=1))
        seg_bass.append(np.mean(bass_chroma[:, a:b], axis=1))
        seg_rms.append(float(np.mean(rms[a:b])) if a < len(rms) else 0.0)
    seg_chroma = np.array(seg_chroma)
    seg_bass = np.array(seg_bass)
    seg_rms = np.array(seg_rms)

    labels, templates, sizes = _templates(advanced)
    norm = seg_chroma / (np.linalg.norm(seg_chroma, axis=1, keepdims=True) + 1e-9)
    sim = norm @ templates.T                                   # cosine similarity
    sim -= 0.025 * (sizes - 3)[None, :]                         # complexity prior: extensions must earn their place
    altered = np.array([q.startswith("7b") or q.startswith("7#") for _, q in labels])
    sim -= 0.03 * altered[None, :]
    # Diatonic prior: chords whose root is in the detected key get a small boost.
    tonic_pc = NOTES_SHARP.index(key["tonic"]) if key["tonic"] in NOTES_SHARP else NOTES_FLAT.index(key["tonic"])
    scale = [0, 2, 4, 5, 7, 9, 11] if key["mode"] == "major" else [0, 2, 3, 5, 7, 8, 10]
    diatonic = np.array([((r - tonic_pc) % 12) in scale for r, _ in labels])
    sim += 0.035 * diatonic[None, :]

    path = _viterbi(sim, switch_penalty=0.1 if advanced else 0.08)
    silence = seg_rms < (np.percentile(seg_rms, 95) * 0.04 + 1e-6)
    use_flats = tonic_pc in (FLAT_MAJOR_TONICS if key["mode"] == "major" else FLAT_MINOR_TONICS)

    chords: list[dict] = []
    for i, idx in enumerate(path):
        start, end = float(bounds[i]), float(bounds[i + 1])
        if silence[i]:
            name, root_s, quality, bass_s, conf = "N", "", "", None, 0.0
        else:
            root, quality = labels[idx]
            root_s = note_name(root, use_flats)
            bass_pc = int(np.argmax(seg_bass[i]))
            bass_s = None
            chord_tones = {(root + iv) % 12 for iv, _ in {**BASIC_QUALITIES, **ADVANCED_QUALITIES}[quality]}
            bass_strength = seg_bass[i][bass_pc] / (seg_bass[i].sum() + 1e-9)
            if bass_pc != root and bass_strength > 0.2 and (bass_pc in chord_tones or bass_strength > 0.35):
                bass_s = note_name(bass_pc, use_flats)
            name = root_s + quality + (f"/{bass_s}" if bass_s else "")
            conf = float(np.clip((sim[i, idx] - 0.5) / 0.5, 0, 1))
        if chords and chords[-1]["name"] == name:
            prev = chords[-1]
            n = prev.pop("_n")
            prev["end"] = round(end, 3)
            prev["confidence"] = round((prev["confidence"] * n + conf) / (n + 1), 3)
            prev["_n"] = n + 1
        else:
            chords.append({"start": round(start, 3), "end": round(end, 3), "name": name, "root": root_s,
                           "quality": quality if name != "N" else "", "bass": bass_s, "confidence": round(conf, 3), "_n": 1})
    for c in chords:
        c.pop("_n", None)
    return chords


def analyze(y_mono: np.ndarray, sr: int, advanced_chords: bool = True) -> dict:
    onset_env = librosa.onset.onset_strength(y=y_mono, sr=sr)
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, units="frames")
    bpm = float(np.atleast_1d(tempo)[0]) if np.size(tempo) else 0.0
    while 0 < bpm < 60:
        bpm *= 2
    while bpm > 200:
        bpm /= 2
    beat_times = librosa.frames_to_time(beat_frames, sr=sr)
    chroma = librosa.feature.chroma_cqt(y=librosa.effects.harmonic(y_mono), sr=sr)
    key = detect_key(chroma.mean(axis=1))
    return {
        "bpm": round(bpm, 1),
        "beats": [round(float(t), 3) for t in beat_times],
        "time_signature": estimate_time_signature(onset_env, beat_frames, bpm),
        "key": key,
        "chords": detect_chords(y_mono, sr, beat_times, key, advanced_chords),
    }
