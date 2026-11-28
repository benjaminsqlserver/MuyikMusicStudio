"""AI / DSP processing operations. Each function receives input paths, params and an output directory and returns
(result_dict, outputs[list of describe_output dicts], engine_name)."""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import librosa
import numpy as np
import scipy.signal as sps

from . import analysis, notes
from .audio_io import (AudioError, EncodeSpec, FFMPEG, decode, describe_output, encode, ffmpeg_has_filter, probe, run,
                       transcode)

log = logging.getLogger("muyik.ai")
SR = 44100


class EngineUnavailable(Exception):
    """A required model/engine is not installed (maps to HTTP 503)."""


def _spec(params: dict) -> EncodeSpec:
    fmt = str(params.get("format", "wav")).lower()
    if fmt not in ("wav", "mp3", "flac"):
        fmt = "wav"
    q = str(params.get("quality", "standard")).lower()
    if q not in ("standard", "high", "studio"):
        q = "standard"
    return EncodeSpec(fmt, q)


# --------------------------------------------------------------------------- analysis

def op_analyze(inputs: list[Path], params: dict, out: Path):
    meta = probe(inputs[0])
    y = decode(inputs[0], sr=22050, mono=True)[0]
    max_seconds = int(os.environ.get("ANALYSIS_MAX_SECONDS", "900"))
    n = 22050 * max_seconds
    harmonic = bass = None
    engine = "nnls-chroma+viterbi"
    if params.get("isolateInstruments"):
        # High accuracy: singing and drums blur the harmony, so listen to the accompaniment only.
        if not _demucs_available():
            raise EngineUnavailable("High-accuracy chord detection needs Demucs (pip install demucs).")
        stems, sep = _separate_demucs(decode(inputs[0], sr=SR)[:, : SR * max_seconds], 4)
        to_mono = lambda x: librosa.resample(x.mean(0), orig_sr=SR, target_sr=22050)  # noqa: E731
        harmonic, bass = to_mono(stems["other"]), to_mono(stems["bass"])
        # Solo piano / a cappella recordings can leave these stems almost empty; then the full mix is the better source.
        if np.sqrt(np.mean(harmonic ** 2)) < 0.05 * np.sqrt(np.mean(y ** 2)):
            harmonic = bass = None
        else:
            engine += "+" + sep
            m = min(len(harmonic), len(bass), len(y[:n]))
            harmonic, bass = harmonic[:m], bass[:m]
    result = analysis.analyze(y[:n], 22050, advanced_chords=bool(params.get("advancedChords", True)), harmonic=harmonic, bass=bass)
    result.update({k: meta[k] for k in ("duration_seconds", "sample_rate", "channels", "bit_depth", "bit_rate")})
    result["high_accuracy"] = harmonic is not None
    return result, [], engine


# --------------------------------------------------------------------------- keyboard + bass notes

def op_transcribe_notes(inputs: list[Path], params: dict, out: Path):
    """Writes down what the keyboard and bass players perform, and returns those two parts as audio.

    `partsOnly` skips the note detection: it supplies the audio for a song whose notes are already known.
    """
    if not _demucs_available():
        raise EngineUnavailable("Note detection needs Demucs to separate the instruments (pip install demucs).")
    parts_only = bool(params.get("partsOnly"))
    if not parts_only and not notes.model_available():
        raise EngineUnavailable("Note detection needs onnxruntime and app/models/basic_pitch.onnx.")
    max_seconds = int(os.environ.get("ANALYSIS_MAX_SECONDS", "900"))
    audio = decode(inputs[0], sr=SR)[:, : SR * max_seconds]
    stems, sep = _separate_demucs(audio, 6)
    to_mono = lambda x: librosa.resample(x.mean(0), orig_sr=SR, target_sr=notes.SR)  # noqa: E731
    # Pads, organs and synths land in "other", acoustic / electric piano in "piano": together they are the keyboard part.
    keys_audio = stems["piano"] + stems["other"]
    outputs = []
    for name, data, category in (("bass", stems["bass"], "Bass"), ("keyboard", keys_audio, "Keys")):
        path = encode(data, SR, out / name, EncodeSpec("mp3", "high"))
        outputs.append(describe_output(path, path.name, category, name, f"Part: {name} ({sep})"))
    if parts_only:
        return {}, outputs, sep
    keys, bass = notes.transcribe(to_mono(keys_audio), to_mono(stems["bass"]))
    # The instruments are already separated, so the accurate chart costs only seconds and matches the notes shown with it.
    bass_y = to_mono(stems["bass"])
    harmonic = to_mono(keys_audio + stems["guitar"])
    usable = bool(np.sqrt(np.mean(harmonic ** 2)) > 1e-3)
    info = analysis.analyze(to_mono(audio), notes.SR, advanced_chords=bool(params.get("advancedChords", True)),
                            harmonic=harmonic if usable else None, bass=bass_y if usable else None)
    result = {"keys": [n.as_dict() for n in keys], "bass": [n.as_dict() for n in bass], "beats": info.pop("beats"), "analysis": info}
    return result, outputs, f"{sep}+basic-pitch"


# --------------------------------------------------------------------------- stem separation

STEM_CATEGORIES = {"vocals": "Vocals", "drums": "Drums", "bass": "Bass", "guitar": "Guitar", "piano": "Piano",
                   "other": "Other", "instrumental": "Instrumental"}


def _demucs_available() -> bool:
    try:
        import demucs.pretrained  # noqa: F401
        import torch  # noqa: F401
        return True
    except Exception:
        return False


def _separate_demucs(audio: np.ndarray, stems: int) -> tuple[dict[str, np.ndarray], str]:
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    model_name = "htdemucs_6s" if stems >= 6 else os.environ.get("DEMUCS_MODEL", "htdemucs")
    model = get_model(model_name)
    model.eval()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    wav = torch.from_numpy(audio).float()
    if model.samplerate != SR:
        raise AudioError("Unexpected demucs sample rate")
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    with torch.no_grad():
        sources = apply_model(model, ((wav - mean) / std)[None], device=device, shifts=1, split=True, overlap=0.25,
                              progress=False)[0]
    sources = sources * std + mean
    result = {name: sources[i].cpu().numpy() for i, name in enumerate(model.sources)}
    return result, f"demucs:{model_name}"


def _separate_dsp(audio: np.ndarray) -> tuple[dict[str, np.ndarray], str]:
    """Fallback separation: REPET-SIM vocal mask + HPSS (used when Demucs/PyTorch is not installed)."""
    out: dict[str, list[np.ndarray]] = {"vocals": [], "drums": [], "bass": [], "other": []}
    for ch in audio:
        S_full, phase = librosa.magphase(librosa.stft(ch, n_fft=2048, hop_length=512))
        S_filter = librosa.decompose.nn_filter(S_full, aggregate=np.median, metric="cosine",
                                               width=int(librosa.time_to_frames(2, sr=SR, hop_length=512)))
        S_filter = np.minimum(S_full, S_filter)
        mask_v = librosa.util.softmask(S_full - S_filter, 10 * S_filter, power=2)
        mask_i = librosa.util.softmask(S_filter, 2 * (S_full - S_filter), power=2)
        vocals = librosa.istft(mask_v * S_full * phase, hop_length=512, length=len(ch))
        inst_spec = mask_i * S_full * phase
        harm, perc = librosa.decompose.hpss(inst_spec, margin=2.0)
        drums = librosa.istft(perc, hop_length=512, length=len(ch))
        harmonic = librosa.istft(harm, hop_length=512, length=len(ch))
        sos = sps.butter(6, 180, "lowpass", fs=SR, output="sos")
        bass = sps.sosfiltfilt(sos, harmonic)
        out["vocals"].append(vocals)
        out["drums"].append(drums)
        out["bass"].append(bass)
        out["other"].append(harmonic - bass)
    return {k: np.stack(v) for k, v in out.items()}, "dsp:repet-sim+hpss"


def _activity_segments(stem: np.ndarray, sr: int, threshold_db: float = -40) -> list[dict]:
    rms = librosa.feature.rms(y=stem.mean(0), frame_length=4096, hop_length=2048)[0]
    db = librosa.amplitude_to_db(rms, ref=np.max(rms) + 1e-9)
    active = db > threshold_db
    times = librosa.frames_to_time(np.arange(len(active)), sr=sr, hop_length=2048)
    segs, start = [], None
    for t, a in zip(times, active):
        if a and start is None:
            start = t
        elif not a and start is not None:
            if t - start > 0.5:
                segs.append({"start": round(float(start), 2), "end": round(float(t), 2)})
            start = None
    if start is not None:
        segs.append({"start": round(float(start), 2), "end": round(float(times[-1]), 2)})
    return segs


def op_separate(inputs: list[Path], params: dict, out: Path):
    stems = int(params.get("stems", 4))
    if stems not in (2, 4, 6):
        stems = 4
    audio = decode(inputs[0], sr=SR)
    if _demucs_available():
        sources, engine = _separate_demucs(audio, stems)
    else:
        if os.environ.get("ALLOW_DSP_FALLBACK", "1") != "1":
            raise EngineUnavailable("Demucs is not installed on the AI service.")
        sources, engine = _separate_dsp(audio)
        stems = min(stems, 4)

    if stems == 2:
        vocals = sources["vocals"]
        instrumental = sum(v for k, v in sources.items() if k != "vocals")
        sources = {"vocals": vocals, "instrumental": instrumental}

    spec = _spec(params)
    outputs = []
    for name, data in sources.items():
        path = encode(data, SR, out / name, spec)
        outputs.append(describe_output(path, path.name, STEM_CATEGORIES.get(name, "Other"), name,
                                       f"Stem: {name} ({engine})"))
    result = {"stems": list(sources.keys()), "vocal_activity": _activity_segments(sources["vocals"], SR)}
    return result, outputs, engine


# --------------------------------------------------------------------------- lyrics

_whisper_model = None


def _whisper():
    global _whisper_model
    if _whisper_model is None:
        try:
            from faster_whisper import WhisperModel
        except Exception as e:
            raise EngineUnavailable("Lyrics transcription engine (faster-whisper) is not installed on the AI service.") from e
        size = os.environ.get("WHISPER_MODEL", "small")
        _whisper_model = WhisperModel(size, device=os.environ.get("WHISPER_DEVICE", "cpu"),
                                      compute_type=os.environ.get("WHISPER_COMPUTE", "int8"))
    return _whisper_model


def op_transcribe(inputs: list[Path], params: dict, out: Path):
    model = _whisper()
    # Decode with FFmpeg ourselves (16 kHz mono float32) instead of relying on faster-whisper's PyAV decoder.
    audio16k = decode(inputs[0], sr=16000, mono=True)[0]
    language = params.get("language")
    if language in (None, "", "auto"):
        language = None
    segments, info = model.transcribe(audio16k, language=language, word_timestamps=True, vad_filter=True, beam_size=5)
    segs, lines = [], []
    for s in segments:
        words = [{"start": round(w.start, 2), "end": round(w.end, 2), "word": w.word.strip(), "probability": round(w.probability, 3)}
                 for w in (s.words or [])]
        text = s.text.strip()
        segs.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": text, "words": words})
        lines.append(text)
    result = {"language": info.language, "language_probability": round(info.language_probability, 3),
              "text": "\n".join(lines), "segments": segs,
              "vocal_activity": [{"start": s["start"], "end": s["end"]} for s in segs]}
    return result, [], f"faster-whisper:{os.environ.get('WHISPER_MODEL', 'small')}"


# --------------------------------------------------------------------------- pitch / tempo

def op_transform(inputs: list[Path], params: dict, out: Path):
    semitones = float(params.get("semitones", 0))
    tempo = float(params.get("tempoPercent", 100)) / 100.0
    if not (-12 <= semitones <= 12) or not (0.25 <= tempo <= 3.0):
        raise AudioError("semitones must be within Â±12 and tempoPercent within 25..300")
    spec = _spec(params)
    name = f"transposed {semitones:+g}st tempo {tempo * 100:g}pct"
    if ffmpeg_has_filter("rubberband"):
        path = transcode(inputs[0], out / "transformed", spec,
                         f"rubberband=pitch={2 ** (semitones / 12):.6f}:tempo={tempo:.6f}:formant=preserved")
        engine = "rubberband"
    else:
        audio = decode(inputs[0], sr=SR)
        chans = []
        for ch in audio:
            x = librosa.effects.time_stretch(ch, rate=tempo) if tempo != 1 else ch
            x = librosa.effects.pitch_shift(x, sr=SR, n_steps=semitones) if semitones else x
            chans.append(x)
        path = encode(np.stack(chans), SR, out / "transformed", spec)
        engine = "librosa-phase-vocoder"
    return {"semitones": semitones, "tempo_percent": tempo * 100}, [
        describe_output(path, path.name, "Transformed", None, name)], engine


def _pitch_shift(src: Path, dest: Path, semitones: float, spec: EncodeSpec) -> tuple[Path, str]:
    """Changes the pitch only (same tempo, formants preserved). Rubber Band when FFmpeg has it, else librosa."""
    if ffmpeg_has_filter("rubberband"):
        return transcode(src, dest, spec, f"rubberband=pitch={2 ** (semitones / 12):.6f}:formant=preserved:pitchq=quality"), "rubberband"
    audio = decode(src, sr=SR)
    return encode(np.stack([librosa.effects.pitch_shift(ch, sr=SR, n_steps=semitones) for ch in audio]), SR, dest, spec), "librosa-phase-vocoder"


def op_transpose_song(inputs: list[Path], params: dict, out: Path):
    """Moves a whole song to another key: the full recording first, then any isolated players' audio
    (params.parts = the category of each extra input, e.g. ["Bass", "Keys"]) by the same interval,
    so that "hear only the bass / keyboard" still works in the new key."""
    semitones = int(params.get("semitones", 0))
    if not (-11 <= semitones <= 11) or semitones == 0:
        raise AudioError("semitones must be a whole number from -11 to 11, other than 0")
    parts = [str(p) for p in params.get("parts", [])]
    if len(parts) != len(inputs) - 1:
        raise AudioError("give one part category for every extra input")
    spec = _spec(params)
    key = str(params.get("targetKey", "")).strip()[:40]
    label = f"in {key} ({semitones:+d} semitones)" if key else f"{semitones:+d} semitones"
    outputs, engine = [], ""
    for i, src in enumerate(inputs):
        category = "Transformed" if i == 0 else parts[i - 1]
        name = "song" if i == 0 else f"{category.lower()}-{i}"
        path, engine = _pitch_shift(src, out / name, semitones, spec)
        what = "Song" if i == 0 else f"{category} part"
        outputs.append(describe_output(path, path.name, category, None, f"{what} {label}"))
    return {"semitones": semitones, "target_key": key or None}, outputs, engine


# --------------------------------------------------------------------------- mastering

MASTER_PRESETS = {
    "gospel-worship":          dict(lufs=-14, eq=[(90, 0.7, 1.5), (300, 1.0, -1.5), (3000, 1.0, 1.0), (12000, 0.7, 1.5)], ratio=2.5, threshold=-18, width=1.15),
    "contemporary-gospel":     dict(lufs=-12, eq=[(60, 0.8, 2.5), (250, 1.0, -2.0), (2500, 1.0, 1.5), (10000, 0.7, 2.0)], ratio=3.0, threshold=-20, width=1.2),
    "african-gospel-highlife": dict(lufs=-12, eq=[(80, 0.8, 2.0), (400, 1.0, -1.5), (2200, 1.2, 2.0), (9000, 0.8, 1.5)], ratio=3.0, threshold=-19, width=1.25),
    "jazz":                    dict(lufs=-16, eq=[(100, 0.7, 0.5), (500, 1.0, -0.5), (5000, 1.0, 0.5), (12000, 0.7, 1.0)], ratio=1.8, threshold=-16, width=1.05),
    "pop":                     dict(lufs=-10, eq=[(55, 0.8, 2.5), (300, 1.0, -2.0), (3500, 1.0, 1.5), (14000, 0.7, 3.0)], ratio=3.5, threshold=-22, width=1.2),
    "acoustic":                dict(lufs=-14, eq=[(80, 0.7, -1.0), (250, 1.0, -1.0), (4000, 1.0, 2.0), (12000, 0.7, 1.5)], ratio=2.0, threshold=-18, width=1.1),
    "classical":               dict(lufs=-18, eq=[(60, 0.7, 0.0), (500, 1.0, 0.0), (5000, 1.0, 0.5), (12000, 0.7, 0.5)], ratio=1.3, threshold=-14, width=1.0),
}


def mastering_filter(preset: str, settings: dict) -> tuple[str, dict]:
    if preset not in MASTER_PRESETS:
        raise AudioError(f"Unknown preset {preset}")
    p = dict(MASTER_PRESETS[preset])
    lufs = float(settings.get("targetLufs", p["lufs"]))
    width = float(settings.get("stereoWidth", p["width"]))
    comp = float(settings.get("compression", 1.0))      # 0..2 scales ratio/threshold
    low = float(settings.get("lowGain", 0)); mid = float(settings.get("midGain", 0)); high = float(settings.get("highGain", 0))
    noise = bool(settings.get("noiseReduction", True))
    eq = list(p["eq"])
    eq[0] = (eq[0][0], eq[0][1], eq[0][2] + low)
    eq[1] = (eq[1][0], eq[1][1], eq[1][2] + mid / 2)
    eq[2] = (eq[2][0], eq[2][1], eq[2][2] + mid / 2)
    eq[3] = (eq[3][0], eq[3][1], eq[3][2] + high)
    ratio = max(1.0, 1 + (p["ratio"] - 1) * comp)
    threshold_db = p["threshold"] + (1 - comp) * 6
    chain = ["highpass=f=25:poles=2"]
    if noise:
        chain.append("afftdn=nr=10:nf=-50:tn=1")
    chain += [f"equalizer=f={f}:t=q:w={q}:g={g:.2f}" for f, q, g in eq]
    chain.append(f"acompressor=threshold={10 ** (threshold_db / 20):.5f}:ratio={ratio:.2f}:attack=15:release=180:knee=4:makeup=1")
    chain.append(f"extrastereo=m={width:.3f}:c=false")
    chain.append(f"loudnorm=I={lufs:.1f}:TP=-1.0:LRA=11")
    chain.append("alimiter=limit=0.891:attack=3:release=50:level=false")
    chain.append("aresample=44100")
    return ",".join(chain), {"target_lufs": lufs, "ratio": ratio, "stereo_width": width, "noise_reduction": noise}


def measure_loudness(path: Path) -> dict:
    import subprocess
    proc = subprocess.run([FFMPEG, "-hide_banner", "-i", str(path), "-af", "loudnorm=print_format=json", "-f", "null", "-"],
                          capture_output=True, timeout=1800)
    text = proc.stderr.decode(errors="ignore")
    try:
        js = json.loads(text[text.rindex("{"): text.rindex("}") + 1])
        return {"integrated_lufs": float(js["input_i"]), "true_peak_db": float(js["input_tp"]), "lra": float(js["input_lra"])}
    except Exception:
        return {}


def op_master(inputs: list[Path], params: dict, out: Path):
    preset = params.get("preset", "pop")
    graph, applied = mastering_filter(preset, params.get("settings") or {})
    before = measure_loudness(inputs[0])
    # Pass 1: full chain to a 24-bit intermediate. Pass 2: measured gain correction so the final master lands
    # on the target loudness despite the limiter, with true-peak limiting kept at -1 dBTP.
    stage = transcode(inputs[0], out / "_stage", EncodeSpec("wav", "studio"), graph)
    measured = measure_loudness(stage)
    correction = applied["target_lufs"] - measured.get("integrated_lufs", applied["target_lufs"])
    correction = max(-6.0, min(6.0, correction))
    ceiling = 0.84 if _spec(params).fmt == "mp3" else 0.891  # lossy encoders overshoot; leave headroom
    final_graph = f"volume={correction:.2f}dB,alimiter=limit={ceiling}:attack=2:release=40:level=false"
    path = transcode(stage, out / f"mastered-{preset}", _spec(params), final_graph)
    stage.unlink(missing_ok=True)
    after = measure_loudness(path)
    result = {"preset": preset, "applied": applied, "before": before, **after}
    return result, [describe_output(path, path.name, "Mastered", None, f"Mastered ({preset})")], "ffmpeg-mastering-chain"


# --------------------------------------------------------------------------- voice studio

def op_vocal_pitch(inputs: list[Path], params: dict, out: Path):
    sr = 22050
    y = decode(inputs[0], sr=sr, mono=True)[0][: sr * 600]
    f0, voiced, _ = librosa.pyin(y, fmin=librosa.note_to_hz("C2"), fmax=librosa.note_to_hz("C6"), sr=sr, frame_length=2048)
    times = librosa.times_like(f0, sr=sr)
    midi = librosa.hz_to_midi(f0)
    cents = (midi - np.round(midi)) * 100
    v = voiced & ~np.isnan(midi)
    notes, start = [], None
    for i in range(len(midi)):
        cur = int(round(midi[i])) if v[i] else None
        prev = int(round(midi[i - 1])) if i > 0 and v[i - 1] else None
        if cur is not None and (start is None or cur != prev):
            if start is not None:
                notes.append((start, i))
            start = i
        elif cur is None and start is not None:
            notes.append((start, i)); start = None
    if start is not None:
        notes.append((start, len(midi)))
    note_list = []
    for a, b in notes:
        if times[b - 1] - times[a] < 0.08:
            continue
        m = float(np.nanmedian(midi[a:b]))
        note_list.append({"start": round(float(times[a]), 3), "end": round(float(times[b - 1]), 3),
                          "note": librosa.midi_to_note(int(round(m))), "midi": round(m, 2),
                          "cents": round(float(np.nanmean(cents[a:b])), 1)})
    step = max(1, int(0.05 / (times[1] - times[0]))) if len(times) > 1 else 1
    track = [[round(float(t), 3), round(float(hz), 2) if ok and not np.isnan(hz) else None]
             for t, hz, ok in zip(times[::step], f0[::step], voiced[::step])]
    vc = cents[v]
    result = {
        "notes": note_list, "pitch_track": track,
        "mean_abs_cents": round(float(np.mean(np.abs(vc))), 1) if vc.size else None,
        "in_tune_percent": round(float(np.mean(np.abs(vc) < 25) * 100), 1) if vc.size else None,
        "range": {"low": librosa.midi_to_note(int(np.nanmin(midi[v]))), "high": librosa.midi_to_note(int(np.nanmax(midi[v])))} if v.any() else None,
        "voiced_percent": round(float(v.mean() * 100), 1),
    }
    return result, [], "librosa-pyin"


def op_vocal_cleanup(inputs: list[Path], params: dict, out: Path):
    chain = "highpass=f=80,afftdn=nr=14:nf=-45:tn=1,deesser=i=0.4,acompressor=threshold=0.1:ratio=3:attack=8:release=120:makeup=2,loudnorm=I=-16:TP=-1.5"
    if params.get("deReverb"):
        chain = "agate=threshold=0.02:ratio=2:release=120," + chain
    if params.get("reverb"):
        chain += ",aecho=0.8:0.6:45|75|110:0.22|0.16|0.1"
    path = transcode(inputs[0], out / "vocal-clean", _spec(params), chain)
    return {"chain": chain}, [describe_output(path, path.name, "Processed", None, "Vocal cleanup")], "ffmpeg-vocal-chain"


def op_vocal_align(inputs: list[Path], params: dict, out: Path):
    if len(inputs) < 2:
        raise AudioError("Vocal alignment needs the vocal and a reference track.")
    sr = 22050
    voc = decode(inputs[0], sr=sr, mono=True)[0]
    ref = decode(inputs[1], sr=sr, mono=True)[0]
    hop = 256
    o_v = librosa.onset.onset_strength(y=voc, sr=sr, hop_length=hop)
    o_r = librosa.onset.onset_strength(y=ref, sr=sr, hop_length=hop)
    n = min(len(o_v), len(o_r), int(120 * sr / hop))
    corr = sps.correlate(o_r[:n] - o_r[:n].mean(), o_v[:n] - o_v[:n].mean(), mode="full")
    max_lag = int(float(params.get("maxShiftSeconds", 2.0)) * sr / hop)
    center = n - 1
    window = corr[center - max_lag: center + max_lag + 1]
    lag = int(np.argmax(window)) - max_lag
    offset = lag * hop / sr
    full = decode(inputs[0], sr=SR)
    shift = int(round(offset * SR))
    aligned = np.pad(full, ((0, 0), (shift, 0)))[:, : full.shape[1]] if shift >= 0 else np.pad(full[:, -shift:], ((0, 0), (0, -shift)))
    path = encode(aligned, SR, out / "vocal-aligned", _spec(params))
    return {"offset_seconds": round(offset, 4)}, [describe_output(path, path.name, "Processed", None, f"Aligned vocal ({offset * 1000:+.0f} ms)")], "onset-xcorr"


SCALES = {"major": [0, 2, 4, 5, 7, 9, 11], "minor": [0, 2, 3, 5, 7, 8, 10]}
INTERVALS = {"third_above": 2, "fifth_above": 4, "third_below": -2, "sixth_below": -3, "octave_above": 7}


def _diatonic_shift(midi_note: int, tonic: int, mode: str, steps: int) -> int:
    scale = SCALES.get(mode, SCALES["major"])
    pcs = [(tonic + s) % 12 for s in scale]
    pc = midi_note % 12
    # snap to nearest scale degree
    idx = min(range(7), key=lambda i: min((pc - pcs[i]) % 12, (pcs[i] - pc) % 12))
    target_idx = idx + steps
    octave, deg = divmod(target_idx, 7)
    base = midi_note - ((pc - pcs[idx]) % 12 if (pc - pcs[idx]) % 12 <= 6 else -((pcs[idx] - pc) % 12))
    target = base + ((pcs[deg] - pcs[idx]) % 12) + 12 * octave
    if steps < 0 and target >= base:
        target -= 12
    return target - midi_note


def op_harmony(inputs: list[Path], params: dict, out: Path):
    """Diatonic harmony from the user's own (consented) vocal: per-note pitch shifting within the song key."""
    tonic_name = str(params.get("tonic", "C"))
    tonic = analysis.NOTES_SHARP.index(tonic_name) if tonic_name in analysis.NOTES_SHARP else analysis.NOTES_FLAT.index(tonic_name)
    mode = str(params.get("mode", "major"))
    voices = [v for v in params.get("voices", ["third_above", "fifth_above"]) if v in INTERVALS][:3] or ["third_above"]
    audio = decode(inputs[0], sr=SR)
    mono = audio.mean(0)
    sr_a = 22050
    y_a = librosa.resample(mono, orig_sr=SR, target_sr=sr_a)
    f0, voiced, _ = librosa.pyin(y_a, fmin=65, fmax=1050, sr=sr_a, frame_length=2048)
    hop_s = 512 / sr_a
    midi = np.where(voiced, np.round(librosa.hz_to_midi(np.nan_to_num(f0, nan=1.0))), np.nan)
    spec = _spec(params)
    outputs, mix = [], np.zeros_like(audio)
    fade = int(0.015 * SR)
    for voice in voices:
        steps = INTERVALS[voice]
        shifted = np.zeros_like(audio)
        i = 0
        while i < len(midi):
            if np.isnan(midi[i]):
                i += 1
                continue
            j = i
            while j < len(midi) and midi[j] == midi[i]:
                j += 1
            a, b = int(i * hop_s * SR), min(audio.shape[1], int(j * hop_s * SR) + fade)
            if b - a > fade * 2:
                n = _diatonic_shift(int(midi[i]), tonic, mode, steps)
                seg = np.stack([librosa.effects.pitch_shift(ch[a:b], sr=SR, n_steps=n) for ch in audio])
                env = np.ones(b - a); env[:fade] = np.linspace(0, 1, fade); env[-fade:] = np.linspace(1, 0, fade)
                shifted[:, a:b] += seg * env
            i = j
        shifted *= 0.8
        mix += shifted
        path = encode(shifted, SR, out / f"harmony-{voice}", spec)
        outputs.append(describe_output(path, path.name, "Generated", None, f"Harmony: {voice.replace('_', ' ')}"))
    stack = encode(audio + mix * 0.7, SR, out / "harmony-stack", spec)
    outputs.append(describe_output(stack, stack.name, "Generated", None, "Lead + harmony stack"))
    return {"voices": voices, "key": f"{tonic_name} {mode}"}, outputs, "pyin+diatonic-pitch-shift"


# --------------------------------------------------------------------------- multitrack export

def op_mixdown(inputs: list[Path], params: dict, out: Path):
    tracks = params.get("tracks") or [{} for _ in inputs]
    mix = None
    for path, t in zip(inputs, tracks):
        if t.get("mute"):
            continue
        a = decode(path, sr=SR)
        gain = float(t.get("gain", 1.0))
        pan = float(np.clip(t.get("pan", 0.0), -1, 1))
        left = np.cos((pan + 1) * np.pi / 4) * np.sqrt(2)
        right = np.sin((pan + 1) * np.pi / 4) * np.sqrt(2)
        a = a * gain * np.array([[left], [right]])
        if mix is None:
            mix = a
        else:
            n = max(mix.shape[1], a.shape[1])
            mix = np.pad(mix, ((0, 0), (0, n - mix.shape[1]))) + np.pad(a, ((0, 0), (0, n - a.shape[1])))
    if mix is None:
        raise AudioError("All tracks are muted.")
    peak = np.max(np.abs(mix))
    if peak > 0.98:
        mix *= 0.98 / peak
    path = encode(mix, SR, out / "multitrack-mix", _spec(params))
    return {"tracks": len(inputs)}, [describe_output(path, path.name, "Mixdown", None, "Multitrack mixdown")], "numpy-mixer"


OPERATIONS = {
    "analyze": op_analyze, "separate": op_separate, "transcribe": op_transcribe, "transform": op_transform,
    "master": op_master, "vocal-pitch": op_vocal_pitch, "vocal-cleanup": op_vocal_cleanup,
    "vocal-align": op_vocal_align, "harmony": op_harmony, "mixdown": op_mixdown, "transcribe-notes": op_transcribe_notes,
    "transpose-song": op_transpose_song,
}
