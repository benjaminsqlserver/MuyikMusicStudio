# Architecture

```
 Browser (Next.js / React)                 ASP.NET Core API                         Python FastAPI AI service
 ─────────────────────────                 ───────────────────────────              ─────────────────────────
 Upload (4 MB chunks) ── PUT /chunks ───▶  UploadsController ──.WRITE──▶ SQL Server
 <audio> + WaveSurfer ── Range GET ─────▶  AudioController ◀─SUBSTRING── AudioFiles.AudioData
 Web Audio mixer (gain/pan per track)
 SignalR client ◀────── jobUpdated ─────  ProcessingHub
                                          JobService ─▶ AudioProcessingJobs (queue table)
                                          ProcessingWorker (N loops, READPAST/UPDLOCK claim)
                                            │ stream input from SQL ──multipart──▶ /v1/process/{op}  (temp dir, deleted)
                                            │ ◀── JSON result + output list
                                            │ stream outputs ◀── GET /v1/results/{id}/{name}
                                            │ write each output into a NEW AudioFiles row (VARBINARY(MAX))
                                            └ DELETE /v1/results/{id}; persist chords/key/lyrics/mastering; notify
```

## Audio storage in SQL Server (non-negotiable requirement)

* `dbo.AudioFiles` holds metadata **and** the audio bytes (`AudioData VARBINARY(MAX)`) in the same row.
  EF Core maps the bytes through table splitting (`AudioFileContent`) so ordinary queries never load binary data.
* All binary I/O goes through `SqlAudioStorage` (ADO.NET):
  * **Chunked upload** – `UPDATE AudioFiles SET AudioData.WRITE(@chunk, NULL, NULL) … WHERE FileSizeBytes = @offset`.
    The offset predicate makes retries idempotent and supports resume. Max memory per request = one chunk (default 4 MB).
  * **Streaming write** of processed audio – a `Stream`-valued `SqlParameter` streams the HTTP response from the AI
    service directly into the column; nothing touches the API server's disk.
  * **Streaming read / range requests** – `SELECT SUBSTRING(AudioData, @start, @len)` with
    `CommandBehavior.SequentialAccess` + `GetStream()` copied to the response body.
  * Integrity – `HASHBYTES('SHA2_256', AudioData)` stored in `Sha256` (also used as the HTTP ETag).
* **Versions** – `AudioFileVersions` (VersionNumber, VersionDescription, `StoredAudioFileId` → the row holding the bytes).
  The original upload is v1; every stem/master/transform/mixdown/recording output is a new row and a new version.
  Originals cannot be deleted individually (only with their project).
* **FILESTREAM** – optional; `database/02-enable-filestream.sql` converts the column in place. No code changes are needed
  because only T-SQL access is used. Recommended once average files exceed ~1 MB and the edition/OS supports it.
* **No permanent file-system storage** – the API never writes audio to disk. The AI service writes per-request temp
  folders, deletes inputs when the request ends, deletes outputs when the API calls `DELETE /v1/results/{id}`, and a janitor
  purges anything older than `RESULT_TTL_MINUTES`.
* **Deletion** – processed files can be deleted; project deletion clears `AudioData` then removes all rows in one transaction.
  (Deleted LOB pages are reused by SQL Server; use TDE + encrypted backups for at-rest protection.)

## Processing workflow

1. Browser uploads in chunks → API validates extension, plan limits, size, then file signature on completion.
2. Upload completion creates an `Analyze` job automatically (duration, sample rate, BPM, time signature, key, chords).
3. `ProcessingWorker` claims jobs with `UPDATE TOP(1) … WITH (ROWLOCK, READPAST, UPDLOCK)` ordered by `Priority DESC, CreatedAt`
   (Studio plan = priority). Several workers / API instances can run concurrently.
4. Input audio is streamed from SQL Server to the AI service (multipart), the AI service runs the operation,
   the API streams each output back into SQL Server and persists results (`DetectedChords`, `MusicalKeys`,
   `LyricsTranscriptions`, `AudioStems`, `MasteringProjects`, `ProcessingUsage`).
5. Failures: AI 5xx/network errors retry with exponential back-off (`MaxAttempts` = 3); 4xx/501/503 fail immediately.
   Jobs left `Running` by a crash are re-queued at start-up. Users can retry or cancel from the UI.
6. SignalR (`/hubs/processing`, group `user:{id}`) pushes `jobUpdated` events; the UI refreshes data on completion.

## AI operations (ai-service)

| Operation | Engine | Output |
|---|---|---|
| `analyze` | librosa beat tracking; NNLS chroma + bass chroma per beat, triad Viterbi with key / song-vocabulary / strong-beat priors, 6/7/9/slash decoration per segment, key from Krumhansl-Kessler profiles refined by the decoded chords (`app/chords.py`). `isolateInstruments` runs Demucs first and analyses the accompaniment + bass stems | JSON |
| `transcribe-notes` | Demucs `htdemucs_6s`, then Basic Pitch (Spotify, Apache-2.0, `app/models/basic_pitch.onnx`) via ONNX Runtime: keyboard = piano + other stems, polyphonic; bass = bass stem read an octave up, monophonic. Also returns the accurate key/chords (`app/notes.py`). The web client names chords from these notes (`frontend/src/lib/playedChords.ts`) | JSON (`NoteTranscriptions`) + bass and keyboard MP3 |
| `separate` | Demucs `htdemucs` / `htdemucs_6s` (falls back to REPET-SIM + HPSS DSP only if PyTorch/Demucs is absent; engine name is recorded) | 2/4/6 stems |
| `transcribe` | faster-whisper with VAD and word timestamps | JSON |
| `transform` | Rubber Band (FFmpeg) with formant preservation; librosa phase vocoder fallback | audio |
| `master` | FFmpeg chain: HPF → afftdn → 4-band EQ → compressor → stereo width → loudnorm → limiter, then a measured gain-correction pass | audio |
| `vocal-pitch` | librosa pYIN | JSON |
| `vocal-cleanup` | FFmpeg HPF, afftdn, de-esser, compressor, loudness (+ optional reverb) | audio |
| `vocal-align` | onset-envelope cross-correlation | audio |
| `harmony` | pYIN note segmentation + per-note diatonic pitch shifting (user-consented own voice only) | audio |
| `mixdown` | numpy mixer with constant-power panning | audio |

## Security model

JWT bearer auth (HMAC-SHA256), BCrypt password hashing, role-based authorisation (`User`, `Admin`), per-user ownership
checks on every project/audio/job query, rate-limited auth endpoints, parameterised SQL everywhere (EF Core / SqlParameter),
file signature validation, upload size limits per plan and globally, audit log for security-relevant actions, shared-secret
(`X-Service-Key`) between API and AI service, query-string tokens accepted only for audio stream/download and the SignalR hub.

## Mobile readiness

The REST + SignalR API is client-agnostic; Android/iOS apps can reuse every endpoint (chunked upload, range streaming,
job notifications). The web UI is responsive down to phone widths.
