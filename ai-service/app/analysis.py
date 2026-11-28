"""Music intelligence: BPM, time signature, key and chord recognition.

Tempo and metre are estimated here; key and chords come from `chords.py`.
"""
from __future__ import annotations

import librosa
import numpy as np

from . import chords
from .chords import NOTES_SHARP, detect_key  # noqa: F401 - part of this module's public surface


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


def analyze(y_mono: np.ndarray, sr: int, advanced_chords: bool = True, harmonic: np.ndarray | None = None,
            bass: np.ndarray | None = None) -> dict:
    """`harmonic` / `bass` are optional isolated stems (no vocals or drums); tempo always comes from the full mix."""
    onset_env = librosa.onset.onset_strength(y=y_mono, sr=sr)
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, units="frames")
    bpm = float(np.atleast_1d(tempo)[0]) if np.size(tempo) else 0.0
    while 0 < bpm < 60:
        bpm *= 2
    while bpm > 200:
        bpm /= 2
    beat_times = librosa.frames_to_time(beat_frames, sr=sr)
    time_signature = estimate_time_signature(onset_env, beat_frames, bpm)
    chord_list, key = chords.recognise(harmonic if harmonic is not None else y_mono, sr, beat_times, time_signature,
                                       advanced_chords, bass)
    return {
        "bpm": round(bpm, 1),
        "beats": [round(float(t), 3) for t in beat_times],
        "time_signature": time_signature,
        "key": key,
        "chords": chord_list,
    }
