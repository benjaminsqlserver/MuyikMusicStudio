"""Note transcription of the keyboard and bass parts."""
import io
import json

import numpy as np
import pytest
import soundfile as sf

from app import notes as N
from app import processors
from app.notes import Note

SR = N.SR
pytestmark = pytest.mark.skipif(not N.model_available(), reason="note model not installed")


def tone(midi, seconds, partials=8, decay=1.3):
    t = np.arange(int(seconds * SR)) / SR
    f = 440 * 2 ** ((midi - 69) / 12)
    y = sum(0.6 ** k * np.sin(2 * np.pi * f * (k + 1) * t + k) * np.exp(-t * decay * (1 + 0.25 * k)) for k in range(partials) if f * (k + 1) < SR / 2)
    return y * np.minimum(1, np.minimum(t / 0.005, (seconds - t) / 0.04).clip(0))


def render(events, total):
    y = np.zeros(int(total * SR))
    for start, midi, seconds in events:
        x, i = tone(midi, seconds), int(start * SR)
        y[i:i + len(x)] += x[:len(y) - i]
    return (y / np.abs(y).max() * 0.6).astype(np.float32)


CHORDS = [(60, 64, 67), (53, 57, 60), (55, 59, 62), (57, 60, 64), (50, 53, 57, 60)]
KEY_EVENTS = [(0.5 + i, m, 0.9) for i, c in enumerate(CHORDS * 2) for m in c]
BASS_EVENTS = [(0.5 + i * 0.5, m, 0.45) for i, m in enumerate([36, 29, 31, 33, 38, 40, 36, 43, 28, 35] * 2)]


def f_measure(found, truth):
    left, hits = list(found), 0
    for start, midi, _ in truth:
        m = next((n for n in left if n.midi == midi and abs(n.start - start) < 0.07), None)
        if m:
            left.remove(m)
            hits += 1
    return 2 * hits / max(1, len(found) + len(truth))


def test_keyboard_chords_are_written_note_for_note():
    assert f_measure(N.transcribe_keys(render(KEY_EVENTS, 11.5)), KEY_EVENTS) > 0.93


def test_bass_line_is_monophonic_and_correct():
    line = N.transcribe_bass(render(BASS_EVENTS, 11))
    assert f_measure(line, BASS_EVENTS) > 0.85
    assert all(a.end <= b.start + 1e-6 for a, b in zip(line, line[1:]))


def test_timing_does_not_drift_over_a_long_song():
    """Frames are stitched from overlapping windows; a small error per window would add up."""
    events = [(1.0 + i * 5, 60 + i % 12, 0.8) for i in range(24)]
    found = N.transcribe_keys(render(events, 122))
    for start, midi, _ in events:
        assert any(n.midi == midi and abs(n.start - start) < 0.06 for n in found), (start, midi)


def test_held_note_is_one_note_but_real_repeats_stay():
    t = np.arange(4 * SR) / SR
    wobble = (1 + 0.25 * np.sin(2 * np.pi * 3 * t)) * sum(0.6 ** k * np.sin(2 * np.pi * 261.63 * (k + 1) * t) for k in range(5))
    held = [n for n in N.transcribe_keys((wobble * 0.2).astype(np.float32)) if n.midi == 60]
    assert 1 <= len(held) <= 2
    repeats = [n for n in N.transcribe_keys(render([(0.5 + i * 0.5, 60, 0.45) for i in range(6)], 4)) if n.midi == 60]
    assert len(repeats) == 6


def test_bass_bleed_is_removed_from_keyboard_but_other_notes_stay():
    bass = [Note(0, 1, 40, 0.8)]
    keys = [Note(0, 1, 40, 0.4), Note(0, 1, 64, 0.5), Note(0, 1, 43, 0.4), Note(2, 3, 40, 0.4)]
    assert [(n.start, n.midi) for n in N.remove_bass_bleed(keys, bass)] == [(0, 64), (0, 43), (2, 40)]


def test_silence_and_empty_input_have_no_notes():
    assert N.transcribe(np.zeros(SR * 3, dtype=np.float32), np.zeros(SR * 3, dtype=np.float32)) == ([], [])
    assert N.transcribe(np.zeros(0, dtype=np.float32), np.zeros(0, dtype=np.float32)) == ([], [])


def test_operation_uses_the_right_stems(monkeypatch, tmp_path):
    from tests.test_service import client, HEADERS
    up = lambda y: np.repeat(np.interp(np.arange(len(y) * 2) / 2, np.arange(len(y)), y)[None], 2, axis=0)  # noqa: E731
    # Two seconds per chord with the bass on its root, so the chart found along the way can be checked too.
    roots = [36, 41, 43, 45, 38]
    key_events = [(0.5 + 2 * i, m, 1.9) for i, c in enumerate(CHORDS * 2) for m in c]
    bass_events = [(0.5 + i, roots[(i // 2) % 5], 0.95) for i in range(20)]
    keys, bass = up(render(key_events, 21.5)), up(render(bass_events, 21.5))
    silent = np.zeros_like(keys)
    asked = []

    def fake(audio, stems):
        asked.append(stems)
        return {"piano": keys, "other": silent, "bass": bass, "vocals": silent, "drums": silent, "guitar": silent}, "demucs:fake"

    monkeypatch.setattr(processors, "_separate_demucs", fake)
    monkeypatch.setattr(processors, "_demucs_available", lambda: True)
    buf = io.BytesIO()
    sf.write(buf, (keys + bass).T * 0.5, 44100, format="WAV")
    r = client.post("/v1/process/transcribe-notes", headers=HEADERS, files=[("files", ("a.wav", buf.getvalue(), "audio/wav"))], data={"params": json.dumps({})})
    assert r.status_code == 200, r.text
    res = r.json()["result"]
    assert asked == [6]
    as_notes = lambda rows: [Note(n["start"], n["end"], n["midi"], n["velocity"]) for n in rows]  # noqa: E731
    assert f_measure(as_notes(res["keys"]), key_events) > 0.85
    assert f_measure(as_notes(res["bass"]), bass_events) > 0.8
    assert isinstance(res["beats"], list)
    assert res["analysis"]["key"]["name"] == "C major"
    assert {"C", "F", "G"} <= {c["root"] for c in res["analysis"]["chords"]}

    # The two parts come back as audio, each holding its own instrument and lined up with the original.
    def fetch(body, category):
        name = next(o["name"] for o in body["outputs"] if o["category"] == category)
        path = tmp_path / name
        path.write_bytes(client.get(f"/v1/results/{body['result_id']}/{name}", headers=HEADERS).content)
        return processors.decode(path, sr=44100)

    assert sorted(o["category"] for o in r.json()["outputs"]) == ["Bass", "Keys"]
    for category, truth in (("Bass", bass), ("Keys", keys)):
        got = fetch(r.json(), category)
        n = min(got.shape[1], truth.shape[1])
        assert abs(got.shape[1] - truth.shape[1]) < 4410
        assert np.corrcoef(got[0, :n], truth[0, :n])[0, 1] > 0.98

    monkeypatch.setattr(processors.notes, "transcribe", lambda *a: pytest.fail("partsOnly must not detect notes again"))
    r = client.post("/v1/process/transcribe-notes", headers=HEADERS, files=[("files", ("a.wav", buf.getvalue(), "audio/wav"))],
                    data={"params": json.dumps({"partsOnly": True})})
    assert r.status_code == 200, r.text
    assert r.json()["result"] == {}
    assert sorted(o["category"] for o in r.json()["outputs"]) == ["Bass", "Keys"]
