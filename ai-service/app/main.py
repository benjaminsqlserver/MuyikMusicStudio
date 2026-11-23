"""Muyik Music Studio - AI processing microservice (FastAPI).

Contract (called only by the ASP.NET Core backend, authenticated with the X-Service-Key header):
  POST   /v1/process/{operation}       multipart: files (1..n), params (JSON string)
                                       -> {result_id, engine, result, outputs:[...]}
  GET    /v1/results/{id}/{name}       stream a produced audio file
  DELETE /v1/results/{id}              delete produced files once the backend has stored them in SQL Server
  GET    /health

Audio is never stored permanently here: inputs live in a per-request temp directory that is deleted when the
request ends, and outputs are deleted after the backend fetches them (or after RESULT_TTL_MINUTES).
"""
from __future__ import annotations

import json
import logging
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse

from .audio_io import AudioError, ffmpeg_has_filter
from .processors import OPERATIONS, EngineUnavailable, _demucs_available

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("muyik.ai")

SERVICE_KEY = os.environ.get("AI_SERVICE_KEY", "dev-ai-service-key")
WORK_ROOT = Path(os.environ.get("AI_WORK_DIR", Path(tempfile.gettempdir()) / "muyik-ai"))
RESULTS_ROOT = WORK_ROOT / "results"
RESULT_TTL = int(os.environ.get("RESULT_TTL_MINUTES", "30")) * 60
MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_MB", "2048")) * 1024 * 1024
MAX_CONCURRENT = threading.Semaphore(int(os.environ.get("MAX_CONCURRENT_JOBS", "2")))
SAFE = re.compile(r"^[A-Za-z0-9._ -]+$")

RESULTS_ROOT.mkdir(parents=True, exist_ok=True)
if SERVICE_KEY == "dev-ai-service-key":
    log.warning("AI_SERVICE_KEY not set - using the development key. Set it in production.")

app = FastAPI(title="Muyik Music Studio AI Service", version="1.0.0")


def require_key(x_service_key: str = Header(default="")):
    if not secrets.compare_digest(x_service_key, SERVICE_KEY):
        raise HTTPException(status_code=401, detail="Invalid service key")


def _janitor():
    """Deletes result folders that were never collected and stale work folders."""
    while True:
        cutoff = time.time() - RESULT_TTL
        for d in list(RESULTS_ROOT.glob("*")) + list(WORK_ROOT.glob("job-*")):
            try:
                if d.stat().st_mtime < cutoff:
                    shutil.rmtree(d, ignore_errors=True)
            except FileNotFoundError:
                pass
        time.sleep(60)


threading.Thread(target=_janitor, daemon=True).start()


@app.get("/health")
def health():
    whisper = True
    try:
        import faster_whisper  # noqa: F401
    except Exception:
        whisper = False
    return {
        "status": "ok",
        "engines": {
            "separation": "demucs" if _demucs_available() else "dsp-fallback",
            "transcription": f"faster-whisper:{os.environ.get('WHISPER_MODEL', 'small')}" if whisper else "unavailable",
            "time_pitch": "rubberband" if ffmpeg_has_filter("rubberband") else "librosa",
            "analysis": "librosa",
            "mastering": "ffmpeg",
        },
        "operations": sorted(OPERATIONS),
    }


@app.post("/v1/process/{operation}", dependencies=[Depends(require_key)])
def process(operation: str, files: list[UploadFile] = File(...), params: str = Form("{}")):
    if operation not in OPERATIONS:
        raise HTTPException(status_code=404, detail=f"Unknown operation '{operation}'")
    try:
        parsed = json.loads(params or "{}")
        if not isinstance(parsed, dict):
            raise ValueError
    except ValueError:
        raise HTTPException(status_code=400, detail="params must be a JSON object")

    work = WORK_ROOT / f"job-{uuid.uuid4().hex}"
    work.mkdir(parents=True)
    result_id = uuid.uuid4().hex
    out_dir = RESULTS_ROOT / result_id
    out_dir.mkdir(parents=True)
    try:
        inputs = []
        for i, f in enumerate(files):
            ext = Path(f.filename or "").suffix.lower()[:8] or ".bin"
            dest = work / f"input{i}{ext}"
            size = 0
            with dest.open("wb") as fh:
                while chunk := f.file.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_UPLOAD_BYTES:
                        raise HTTPException(status_code=413, detail="Input too large")
                    fh.write(chunk)
            inputs.append(dest)

        started = time.time()
        with MAX_CONCURRENT:
            result, outputs, engine = OPERATIONS[operation](inputs, parsed, out_dir)
        log.info("%s done in %.1fs (%s, %d outputs)", operation, time.time() - started, engine, len(outputs))
        if not outputs:
            shutil.rmtree(out_dir, ignore_errors=True)
        return {"result_id": result_id, "engine": engine, "result": result, "outputs": outputs}
    except HTTPException:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise
    except AudioError as e:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise HTTPException(status_code=422, detail=str(e))
    except EngineUnavailable as e:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise HTTPException(status_code=503, detail=str(e))
    except Exception as e:  # pragma: no cover - unexpected failures are retried by the backend
        shutil.rmtree(out_dir, ignore_errors=True)
        log.exception("%s failed", operation)
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")
    finally:
        shutil.rmtree(work, ignore_errors=True)  # temporary inputs are always cleaned up


def _result_dir(result_id: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{32}", result_id):
        raise HTTPException(status_code=400, detail="Invalid result id")
    return RESULTS_ROOT / result_id


@app.get("/v1/results/{result_id}/{name}", dependencies=[Depends(require_key)])
def get_result(result_id: str, name: str):
    if not SAFE.match(name) or ".." in name:
        raise HTTPException(status_code=400, detail="Invalid name")
    path = _result_dir(result_id) / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Result not found")
    return FileResponse(path, filename=name)


@app.delete("/v1/results/{result_id}", dependencies=[Depends(require_key)])
def delete_result(result_id: str):
    shutil.rmtree(_result_dir(result_id), ignore_errors=True)
    return {"deleted": True}
