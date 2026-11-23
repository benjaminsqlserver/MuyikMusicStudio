"""Audio decoding/encoding helpers built on FFmpeg + soundfile.

Everything here works on temporary files inside a per-request working directory that the caller deletes.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import soundfile as sf

FFMPEG = os.environ.get("FFMPEG_PATH") or shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = os.environ.get("FFPROBE_PATH") or shutil.which("ffprobe") or "ffprobe"


class AudioError(Exception):
    """Raised for invalid / undecodable audio (maps to HTTP 422)."""


def run(cmd: list[str], timeout: int = 3600) -> subprocess.CompletedProcess:
    proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
    if proc.returncode != 0:
        raise AudioError(f"{Path(cmd[0]).name} failed: {proc.stderr.decode(errors='ignore')[-800:]}")
    return proc


@lru_cache(maxsize=1)
def ffmpeg_has_filter(name: str) -> bool:
    try:
        out = subprocess.run([FFMPEG, "-hide_banner", "-filters"], capture_output=True, timeout=30).stdout.decode(errors="ignore")
        return any(line.split()[1:2] == [name] for line in out.splitlines() if len(line.split()) > 1)
    except Exception:
        return False


def probe(path: Path) -> dict:
    """Return duration, sample rate, channels, bit depth and bit rate using ffprobe."""
    proc = run([FFPROBE, "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)], timeout=120)
    info = json.loads(proc.stdout or b"{}")
    streams = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    if not streams:
        raise AudioError("No audio stream found in file.")
    s = streams[0]
    fmt = info.get("format", {})
    bit_depth = s.get("bits_per_raw_sample") or s.get("bits_per_sample") or None
    try:
        bit_depth = int(bit_depth) or None
    except (TypeError, ValueError):
        bit_depth = None
    def _int(v):
        try:
            return int(float(v))
        except (TypeError, ValueError):
            return None
    return {
        "duration_seconds": float(fmt.get("duration") or s.get("duration") or 0) or None,
        "sample_rate": _int(s.get("sample_rate")),
        "channels": _int(s.get("channels")),
        "bit_depth": bit_depth,
        "bit_rate": _int(s.get("bit_rate") or fmt.get("bit_rate")),
        "codec": s.get("codec_name"),
    }


def decode(path: Path, sr: int = 44100, mono: bool = False) -> np.ndarray:
    """Decode any FFmpeg-supported file to float32. Returns shape (channels, samples)."""
    channels = 1 if mono else 2
    proc = run([FFMPEG, "-v", "error", "-i", str(path), "-vn", "-f", "f32le", "-acodec", "pcm_f32le",
                "-ac", str(channels), "-ar", str(sr), "-"])
    data = np.frombuffer(proc.stdout, dtype=np.float32)
    if data.size == 0:
        raise AudioError("Audio decoded to zero samples.")
    return data.reshape(-1, channels).T.copy()


@dataclass
class EncodeSpec:
    fmt: str = "wav"          # wav | mp3 | flac
    quality: str = "standard"  # standard | high | studio

    @property
    def extension(self) -> str:
        return self.fmt

    @property
    def mime(self) -> str:
        return {"wav": "audio/wav", "mp3": "audio/mpeg", "flac": "audio/flac"}[self.fmt]

    @property
    def bit_depth(self) -> int | None:
        if self.fmt == "mp3":
            return None
        return 24 if self.quality == "studio" else 16


def encode(audio: np.ndarray, sr: int, out_path: Path, spec: EncodeSpec | None = None) -> Path:
    """Write (channels, samples) float audio to wav/flac/mp3."""
    spec = spec or EncodeSpec()
    audio = np.clip(np.nan_to_num(audio), -1.0, 1.0)
    data = audio.T if audio.ndim == 2 else audio
    out_path = out_path.with_suffix("." + spec.extension)
    if spec.fmt in ("wav", "flac"):
        subtype = "PCM_24" if spec.bit_depth == 24 else "PCM_16"
        sf.write(out_path, data, sr, subtype=subtype, format=spec.fmt.upper())
    elif spec.fmt == "mp3":
        tmp = out_path.with_suffix(".tmp.wav")
        sf.write(tmp, data, sr, subtype="PCM_16")
        bitrate = {"standard": "192k", "high": "320k", "studio": "320k"}[spec.quality]
        run([FFMPEG, "-v", "error", "-y", "-i", str(tmp), "-codec:a", "libmp3lame", "-b:a", bitrate, str(out_path)])
        tmp.unlink(missing_ok=True)
    else:
        raise AudioError(f"Unsupported output format {spec.fmt}")
    return out_path


def transcode(in_path: Path, out_path: Path, spec: EncodeSpec, filters: str | None = None) -> Path:
    """Run an FFmpeg filter graph and encode in one step."""
    out_path = out_path.with_suffix("." + spec.extension)
    cmd = [FFMPEG, "-v", "error", "-y", "-i", str(in_path)]
    if filters:
        cmd += ["-af", filters]
    if spec.fmt == "mp3":
        cmd += ["-codec:a", "libmp3lame", "-b:a", "320k" if spec.quality != "standard" else "192k"]
    elif spec.fmt == "flac":
        cmd += ["-codec:a", "flac", "-sample_fmt", "s32" if spec.bit_depth == 24 else "s16"]
    else:
        cmd += ["-codec:a", "pcm_s24le" if spec.bit_depth == 24 else "pcm_s16le"]
    cmd.append(str(out_path))
    run(cmd)
    return out_path


def describe_output(path: Path, name: str, category: str, stem_type: str | None = None, description: str | None = None) -> dict:
    meta = probe(path)
    ext = path.suffix.lstrip(".")
    return {
        "name": name,
        "category": category,
        "stem_type": stem_type,
        "mime_type": {"wav": "audio/wav", "mp3": "audio/mpeg", "flac": "audio/flac"}.get(ext, "application/octet-stream"),
        "extension": ext,
        "duration_seconds": meta["duration_seconds"],
        "sample_rate": meta["sample_rate"],
        "channels": meta["channels"],
        "bit_depth": meta["bit_depth"],
        "bit_rate": meta["bit_rate"],
        "description": description,
    }
