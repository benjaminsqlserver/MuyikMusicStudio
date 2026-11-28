import io
import json

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.analysis import detect_key, NOTES_SHARP
from app.main import app, SERVICE_KEY

SR = 22050
HEADERS = {"X-Service-Key": SERVICE_KEY}
client = TestClient(app)

NOTE_HZ = lambda midi: 440.0 * 2 ** ((midi - 69) / 12)  # noqa: E731


def tone(midis, seconds, sr=SR):
    t = np.arange(int(seconds * sr)) / sr
    y = sum(np.sin(2 * np.pi * NOTE_HZ(m) * t) + 0.3 * np.sin(4 * np.pi * NOTE_HZ(m) * t) for m in midis)
    env = np.minimum(1, np.minimum(t / 0.02, (seconds - t) / 0.05))
    return (y * env / len(midis) * 0.5).astype(np.float32)


def progression_wav():
    """C - G - Am - F at 120 BPM (one bar of 2 s each), with a kick on every beat, repeated twice."""
    chords = [[48, 60, 64, 67], [43, 59, 62, 67], [45, 60, 64, 69], [41, 60, 65, 69]] * 2
    y = np.concatenate([tone(c, 2.0) for c in chords])
    t = np.arange(int(0.05 * SR)) / SR
    kick = (np.sin(2 * np.pi * 60 * t) * np.exp(-t * 60)).astype(np.float32)
    for beat in range(int(len(y) / SR / 0.5)):
        i = int(beat * 0.5 * SR)
        y[i:i + len(kick)] += kick * (0.9 if beat % 4 == 0 else 0.5)
    buf = io.BytesIO()
    sf.write(buf, np.stack([y, y], axis=1), SR, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def post(op, files, params=None):
    return client.post(f"/v1/process/{op}", headers=HEADERS,
                       files=[("files", (f"in{i}.wav", data, "audio/wav")) for i, data in enumerate(files)],
                       data={"params": json.dumps(params or {})})


def fetch_and_cleanup(body):
    for o in body["outputs"]:
        r = client.get(f"/v1/results/{body['result_id']}/{o['name']}", headers=HEADERS)
        assert r.status_code == 200 and len(r.content) > 1000
    assert client.delete(f"/v1/results/{body['result_id']}", headers=HEADERS).status_code == 200


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert "analyze" in r.json()["operations"]


def test_requires_service_key():
    r = client.post("/v1/process/analyze", files=[("files", ("a.wav", progression_wav(), "audio/wav"))])
    assert r.status_code == 401


def test_key_profiles():
    # A pure C major scale distribution must resolve to C major.
    chroma = np.zeros(12)
    for pc, w in zip([0, 2, 4, 5, 7, 9, 11], [6, 3, 4, 4, 5, 3, 2]):
        chroma[pc] = w
    key = detect_key(chroma)
    assert key["name"] == "C major"


def test_analyze_detects_tempo_key_and_chords():
    r = post("analyze", [progression_wav()], {"advancedChords": False})
    assert r.status_code == 200, r.text
    res = r.json()["result"]
    assert 110 <= res["bpm"] <= 130
    assert res["key"]["name"] in ("C major", "A minor")
    names = {c["name"].split("/")[0] for c in res["chords"]}
    assert {"C", "G", "Am", "F"} <= names, names
    assert res["duration_seconds"] == pytest.approx(16, abs=0.2)
    assert res["time_signature"] in ("4/4", "3/4", "6/8")


def test_transform_and_master_and_mixdown():
    wav = progression_wav()
    r = post("transform", [wav], {"semitones": 2, "tempoPercent": 80})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["outputs"][0]["duration_seconds"] == pytest.approx(20, abs=0.5)
    fetch_and_cleanup(body)

    r = post("master", [wav], {"preset": "contemporary-gospel", "format": "mp3", "quality": "high"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["outputs"][0]["extension"] == "mp3"
    assert body["result"]["integrated_lufs"] == pytest.approx(-12, abs=2.5)
    fetch_and_cleanup(body)

    r = post("mixdown", [wav, wav], {"tracks": [{"gain": 1, "pan": -1}, {"gain": 0.5, "pan": 1}]})
    assert r.status_code == 200, r.text
    fetch_and_cleanup(r.json())


def test_vocal_pitch_detects_a4():
    y = tone([69], 2.0)
    buf = io.BytesIO()
    sf.write(buf, y, SR, format="WAV")
    r = post("vocal-pitch", [buf.getvalue()])
    assert r.status_code == 200, r.text
    res = r.json()["result"]
    assert any(n["note"] == "A4" for n in res["notes"])
    assert res["in_tune_percent"] > 90


def test_invalid_audio_is_rejected():
    r = client.post("/v1/process/analyze", headers=HEADERS, files=[("files", ("x.wav", b"not audio at all", "audio/wav"))])
    assert r.status_code == 422


NOTE = {n: i for i, n in enumerate(NOTES_SHARP)} | {"Bb": 10, "Eb": 3, "Ab": 8}
TONES = {"": (0, 4, 7), "m": (0, 3, 7)}


def synth_song(progression, spb=0.75, beats=4):
    """Chord stabs + bass + drums + a lead line that keeps playing non-chord notes of Bb major."""
    rng = np.random.default_rng(7)
    out = []
    for root, quality, bass in progression:
        r = NOTE[root]
        bar = np.zeros(int(beats * spb * SR))
        half = tone([60 + (r + iv) % 12 for iv in TONES[quality]], 2 * spb) * 1.6 + tone([36 + NOTE[bass]], 2 * spb)
        bar[:2 * len(half)] += np.tile(half, 2)[:len(bar)]
        for k in range(beats * 2):
            lead = tone([67 + int(rng.choice([0, 2, 3, 5, 7, 8, 10]))], spb / 2) * 0.5
            i = int(k * spb / 2 * SR)
            bar[i:i + len(lead)] += lead[:len(bar) - i]
        for k in range(beats):
            hit = rng.normal(size=1500) * np.exp(-np.arange(1500) / 200) * (0.6 if k == 0 else 0.35)
            i = int(k * spb * SR)
            bar[i:i + len(hit)] += hit
        out.append(bar)
    y = np.concatenate(out)
    buf = io.BytesIO()
    sf.write(buf, (y / np.abs(y).max() * 0.8).astype(np.float32), SR, format="WAV")
    return buf.getvalue()


def test_chords_are_stable_and_follow_the_song():
    """A tutor steps chord by chord, so passing melody notes must not create extra chords."""
    prog = [("Bb", "", "Bb"), ("Eb", "", "Eb"), ("C", "m", "C"), ("F", "", "F"),
            ("Bb", "", "D"), ("G", "m", "G"), ("Eb", "", "Eb"), ("F", "", "F")] * 2
    res = post("analyze", [synth_song(prog)], {"advancedChords": False}).json()["result"]
    assert res["key"]["name"] == "Bb major"
    chords = [c for c in res["chords"] if c["name"] != "N"]
    assert len(prog) - 3 <= len(chords) <= len(prog) + 6, [c["name"] for c in chords]
    hits = 0
    for i, (root, quality, _) in enumerate(prog):
        c = next(c for c in res["chords"] if c["start"] <= i * 3 + 1.5 < c["end"])
        is_minor = c["quality"].startswith("m") and not c["quality"].startswith("maj")
        hits += c["root"] == root and is_minor == (quality == "m")
    assert hits >= len(prog) - 2, [(c["name"], c["start"]) for c in chords]
    # contiguous and ordered, so stepping never skips or overlaps
    assert all(a["end"] == pytest.approx(b["start"], abs=0.002) for a, b in zip(res["chords"], res["chords"][1:]))


def test_inversion_is_labelled_as_slash_chord():
    prog = [("Bb", "", "Bb"), ("Eb", "", "Eb"), ("Bb", "", "D"), ("F", "", "F")] * 3
    chords = post("analyze", [synth_song(prog)], {"advancedChords": False}).json()["result"]["chords"]
    assert any(c["name"] == "Bb/D" for c in chords), [c["name"] for c in chords]


def test_silence_has_no_chords():
    buf = io.BytesIO()
    sf.write(buf, np.zeros(SR * 5, dtype=np.float32), SR, format="WAV")
    r = post("analyze", [buf.getvalue()])
    assert r.status_code == 200, r.text
    assert {c["name"] for c in r.json()["result"]["chords"]} == {"N"}


@pytest.mark.parametrize("seconds", [0.3, 1.5])
def test_very_short_audio_does_not_crash(seconds):
    buf = io.BytesIO()
    sf.write(buf, tone([60, 64, 67], seconds), SR, format="WAV")
    r = post("analyze", [buf.getvalue()])
    assert r.status_code == 200, r.text


def test_unknown_operation():
    assert post("nope", [b"x"]).status_code == 404


def test_result_path_traversal_blocked():
    assert client.get("/v1/results/" + "a" * 32 + "/..%2Fmain.py", headers=HEADERS).status_code in (400, 404)
    assert client.get("/v1/results/notahexid/x.wav", headers=HEADERS).status_code == 400


def test_transpose_song_moves_song_and_parts_to_the_new_key():
    """C - G - Am - F up 2 semitones must analyse as D - A - Bm - G, at the same length, with one output per part."""
    wav = progression_wav()
    bass = io.BytesIO()
    sf.write(bass, tone([36], 4.0), SR, format="WAV")
    r = post("transpose-song", [wav, bass.getvalue()], {"semitones": 2, "parts": ["Bass"], "targetKey": "D major", "format": "mp3"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert [o["category"] for o in body["outputs"]] == ["Transformed", "Bass"]
    assert all(o["extension"] == "mp3" for o in body["outputs"])
    assert body["outputs"][0]["duration_seconds"] == pytest.approx(16, abs=0.3)
    assert "D major" in body["outputs"][0]["description"]
    song = client.get(f"/v1/results/{body['result_id']}/{body['outputs'][0]['name']}", headers=HEADERS).content
    fetch_and_cleanup(body)

    res = client.post("/v1/process/analyze", headers=HEADERS, files=[("files", ("song.mp3", song, "audio/mpeg"))],
                      data={"params": json.dumps({"advancedChords": False})}).json()["result"]
    assert res["key"]["name"] in ("D major", "B minor")
    names = {c["name"].split("/")[0] for c in res["chords"]}
    assert {"D", "A", "Bm", "G"} <= names, names


def test_transpose_song_rejects_bad_requests():
    wav = progression_wav()
    assert post("transpose-song", [wav], {"semitones": 0}).status_code == 422
    assert post("transpose-song", [wav], {"semitones": 12}).status_code == 422
    assert post("transpose-song", [wav, wav], {"semitones": 2}).status_code == 422  # extra input without its part category
