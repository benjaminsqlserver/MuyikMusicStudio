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


def test_unknown_operation():
    assert post("nope", [b"x"]).status_code == 404


def test_result_path_traversal_blocked():
    assert client.get("/v1/results/" + "a" * 32 + "/..%2Fmain.py", headers=HEADERS).status_code in (400, 404)
    assert client.get("/v1/results/notahexid/x.wav", headers=HEADERS).status_code == 400
