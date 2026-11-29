# API reference

Base URL: `http://localhost:5080` (dev). Live OpenAPI document: `/openapi/v1.json`; interactive UI: `/swagger`.
All endpoints except `auth/register|login|forgot-password|reset-password`, `account/plans` and `/health` require
`Authorization: Bearer <jwt>`. Errors are returned as `{ "error": "message" }` with an appropriate status code.

## Auth — `/api/auth`
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/register` | `{email, password, displayName?}` | Returns `{token, user}`. Password ≥ 8 chars with letters + digits. Starts on FREE. |
| POST | `/login` | `{email, password}` | `{token, user}`; rate-limited. |
| POST | `/forgot-password` | `{email}` | Always 200. Emails a 1-hour link (dev without SMTP: returns `devResetToken`). |
| POST | `/reset-password` | `{token, newPassword}` | One-time token. |
| POST | `/change-password` | `{currentPassword, newPassword}` | |
| GET | `/me` | | User, role, plan capabilities, voice-consent date. |

## Account — `/api/account`
`GET/PUT /profile`, `GET/PUT /settings`, `POST /voice-consent`, `GET /usage`, `GET /plans` (anonymous),
`GET /subscription`, `POST /subscription {planCode}`, `POST /subscription/cancel`.

## Projects — `/api/projects`
| Method | Path | Notes |
|---|---|---|
| GET | `/` | List with key/BPM/stem count/storage. |
| POST | `/` | `{title, artist?, description?}` (plan project limit). |
| GET | `/{id}` | `{project, files[], stems[], key, jobs[]}` |
| PUT / DELETE | `/{id}` | Delete removes every audio file of the project (transactional). |
| GET | `/{id}/jobs` | |
| POST | `/{id}/jobs` | `{jobType, audioFileId, parameters}` — see job types below. |
| POST | `/{id}/jobs/batch` | `{jobType, audioFileIds[], parameters}` (Studio). |
| GET | `/{id}/chords?audioFileId=` | `{key, chords[], progression{uniqueChords, mainProgression, romanNumerals, …}}` |
| GET | `/{id}/notes?audioFileId=` | `{engine, createdAt, notes{keys[], bass[], beats[]}, bassAudioFileId?, keysAudioFileId?}` with notes `{start, end, midi, velocity}`; 204 until a `TranscribeNotes` job completes. |
| GET | `/{id}/notes/export?audioFileId=` | Excel workbook (.xlsx): Time, Bass notes, Piano/Keyboard notes. One row per strike. |
| POST | `/{id}/chord-sheet` | `{source: "audio"|"played", audioFileId?, chords?: [{start, end, name}], minSeconds?}` → Word chord sheet (.docx): chords above the transcribed lyrics (bar-by-bar chart without timed lyrics). `audio` uses the stored chord chart of `audioFileId` (default: the original); `played` prints the given chords (as named by the Chord Tutor, max 20000). `minSeconds` folds shorter (passing) chords into the one before. |
| GET/POST | `/{id}/loops` | `{name, startSeconds, endSeconds, tempoPercent}` |
| DELETE | `/{id}/loops/{loopId}` | |
| GET/POST | `/{id}/practice-sessions` | `{durationSeconds, tempoPercent, transposeSemitones, notes}` |
| GET/PUT | `/{id}/lyrics` | PUT `{text, segmentsJson?, language?}` |
| GET | `/{id}/lyrics/export?format=txt\|docx\|pdf` | File download. |
| GET/POST | `/{id}/mastering` | POST `{audioFileId, preset, settings{targetLufs, lowGain, midGain, highGain, compression, stereoWidth, noiseReduction}, exportFormat, quality}` |
| GET | `/{id}/versions` | Version history of the original. |
| GET | `/{id}/song-versions` | The song in other keys: `{original{audioFileId, keyName, hasNotes}, versions[{songVersionId, audioFileId, semitones, keyName, createdAt, hasNotes}], jobs[]}` (jobs = versions still being made or failed). Pass a version's `audioFileId` to `chords`, `notes` and `notes/export`. |
| POST | `/{id}/song-versions` | `{semitones}` (−11..11, not 0). Queues a `TransposeSong` job on the original: the recording and the separated bass/keyboard are pitch-shifted (Rubber Band, same tempo, formants kept), then the key, chord chart and played notes are moved by the same interval and saved against the new audio. 409 with `audioFileId` if that key already exists. |
| DELETE | `/{id}/song-versions/{audioFileId}` | Deletes one key version with its parts' audio and analysis; the original is untouched. |

### Job types and parameters
| jobType | parameters | Plan |
|---|---|---|
| `Analyze` | `advancedChords: bool`, `isolateInstruments: bool` (high accuracy: removes vocals + drums first, takes minutes on CPU) | all (quick pass is automatic on upload) |
| `TranscribeNotes` | `advancedChords: bool`. Keyboard and bass notes plus the two players' audio; also refreshes key and chords. `partsOnly: bool` only (re)creates the audio. Minutes on CPU | all |
| `TransposeSong` | Created by `POST /{id}/song-versions`, not by `/jobs`. `semitones`, `targetKey`, `parts[]` + `extraAudioFileIds[]` (the bass/keyboard audio), `format`, `quality` | all |
| `Separate` | `stems: 2\|4\|6`, `format` | stems ≤ plan level |
| `Transcribe` | `language: "auto"\|"en"\|…` | PRO+ |
| `Transform` | `semitones: -12..12`, `tempoPercent: 25..300`, `format` | all |
| `VocalPitch` / `VocalCleanup {reverb, deReverb}` / `VocalAlign {extraAudioFileIds:[referenceId]}` | | STUDIO |
| `Harmony` | `tonic, mode, voices: ["third_above","fifth_above","third_below","sixth_below","octave_above"]` | STUDIO + voice consent |
| `Mixdown` | `extraAudioFileIds[], tracks:[{gain, pan, mute}], format, quality` | all |

## Uploads — `/api/uploads` (chunked, stored directly in SQL Server)
1. `POST /` `{projectId, fileName, sizeBytes, category?: "Original"|"Recording"}` → `{audioFileId, chunkSize}`
2. `PUT /{audioFileId}/chunks?offset=N` body = raw bytes (≤ chunkSize) → `{received}`; `409 {expectedOffset}` lets clients resume.
3. `POST /{audioFileId}/complete` → validates size + signature, computes SHA-256, creates version 1, queues `Analyze`.
4. `DELETE /{audioFileId}` aborts an unfinished upload.

Supported: mp3, wav, flac, ogg, opus, m4a, aac, aiff/aif, webm.

## Audio — `/api/audio`
`GET /{id}` metadata · `GET /{id}/stream` (inline, `Range` supported → 206/416) · `GET /{id}/download` (attachment, range supported) ·
`GET /{id}/versions` · `DELETE /{id}` (non-original files only).
Stream/download also accept `?access_token=<jwt>` so `<audio src>` can be used.

## Jobs — `/api/jobs`
`GET /{id}`, `POST /{id}/retry` (failed/cancelled), `POST /{id}/cancel` (queued).

## Admin — `/api/admin` (role Admin)
`GET /plans`, `PUT /plans/{id}`, `GET /users?q=`, `PUT /users/{id} {role?, isActive?, planCode?}`, `GET /payments`,
`POST /payments/{id}/approve`, `GET /jobs?status=`, `GET /audit-logs?take=`, `GET /storage`, `POST /backup {directory?}`, `GET /health`.

## Real-time — SignalR hub `/hubs/processing`
Connect with `accessTokenFactory` (or `?access_token=`). Event `jobUpdated`:
`{ jobId, projectId, jobType, status: Queued|Running|Completed|Failed|Cancelled, progress, error }`.

## AI service (internal) — `http://localhost:8001`
Header `X-Service-Key`. `POST /v1/process/{analyze|separate|transcribe|transform|master|vocal-pitch|vocal-cleanup|vocal-align|harmony|mixdown}`
(multipart `files`, `params` JSON) → `{result_id, engine, result, outputs[]}` · `GET /v1/results/{id}/{name}` · `DELETE /v1/results/{id}` · `GET /health`.
FastAPI docs at `/docs`. Never expose this service publicly.
