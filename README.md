# Muyik Music Studio

AI-powered music separation, analysis and practice platform for musicians, singers, worship teams, arrangers and producers.

| Layer | Technology | Folder |
|---|---|---|
| Web frontend | Next.js 15 (React 19, TypeScript, Tailwind CSS 4), WaveSurfer.js, Web Audio API, Web MIDI, SignalR client | `frontend/` |
| Main backend | ASP.NET Core 10 Web API (C#), EF Core 10, SignalR, JWT auth, background processing workers | `backend/MuyikMusicStudio.Api` |
| AI microservice | Python 3 + FastAPI, Demucs (PyTorch), faster-whisper, librosa, FFmpeg / Rubber Band | `ai-service/` |
| Database & audio storage | Microsoft SQL Server 2019+ — **every audio file is stored in `AudioFiles.AudioData` (VARBINARY(MAX), optional FILESTREAM)** | `database/`, EF migrations |

## Features

- **Audio upload** — chunked, resumable uploads streamed straight into SQL Server (`UPDATE … AudioData.WRITE`), magic-byte validation, plan-based size limits.
- **AI stem separation** — Demucs `htdemucs` (2/4 stems) and `htdemucs_6s` (6 stems: vocals, drums, bass, guitar, piano, other). Every stem becomes its own `AudioFiles` row + `AudioStems` + `AudioFileVersions` record. Originals are never overwritten.
- **Multitrack studio** — synchronised playback of any number of tracks with per-track mute / solo / volume / pan, waveform lanes, timeline ruler, zoom, chord lane, lyric lane, Simple Practice Mode and Advanced Production Mode, multitrack mixdown export.
- **Streaming** — HTTP range requests served from SQL Server (`SUBSTRING` + `SequentialAccess`) so seeking works without downloading whole files.
- **Practice studio** — pitch-preserving tempo (50–150 %), transposition to any of the 12 keys (instant chord transposition + high-quality Rubber Band render), A/B loops, saved sections, metronome with any time signature, count-in, visual beats, practice log.
- **Music intelligence** — BPM, time signature, key (with alternatives & confidence), chord recognition (triads, sus, 6ths, 7ths, 9ths, diminished/half-diminished, slash chords/inversions) with confidence scores, Viterbi smoothing, optional high-accuracy mode that removes vocals and drums first, progression & Roman-numeral analysis, piano + guitar diagrams with alternative voicings, chord dictionary.
- **Chord Tutor** (`/tutor`) — upload an MP3 and get its key and chords on a full-window, video-ready three-octave piano with the current chord name in large type. *Play along* follows the song; *Tutor mode* steps through the chords one at a time (buttons, ←/→, Home/End) with note-by-note reveal, "hear in song" and a plain-language explanation. Space = play/sound chord, T = switch mode, F = full screen.
- **Actual notes** (`/tutor/{id}/notes`) — the notes the keyboard player (teal) and bass player (pink) really play, together on one keyboard. Solid = struck now, pale = still ringing. Same Play along / Tutor modes as the Chord Tutor, stepping by every strike or every beat, for both players or one of them.
- **Played chords** (`/tutor/{id}/played`) — the Chord Tutor based on the notes the bass and keyboard players really play. The lowest note played is the root; inversions also show their slash name (Em♯5, also called C/E). Step by chord, beat or strike; hear the full song or only the bass and / or keyboard (M toggles); download the notes as Excel (Time, Bass notes, Piano/Keyboard notes).
- **Song in another key** (*Change key* on every Chord Tutor page) — transpose the song to any of the 11 other keys (at most 6 semitones up or 5 down) and save it as a version of the same song. The recording and the separated bass and keyboard are pitch-shifted at the same tempo (Rubber Band, formants preserved); the key, the audio chord chart and the played notes and chords are moved by the same interval, so Played chords, Audio chords, Actual notes, "hear only the bass / keyboard" and the Excel download all work in the new key straight away. Switch versions from the header (the URL keeps `?v=`), find them under *Other keys* on the Chord Tutor page, delete a version without touching the original.
- **Chord sheet (Word)** (Audio chords and Played chords pages) — print the chords above the transcribed lyrics as a .docx: every chord in a fixed-width row directly over the word sung when it starts, the chord still sounding repeated at the start of each line, Intro / Instrumental / Outro rows for the music without singing, long lines wrapped with their chords, and the list of chords used. Played chords print exactly as named on the page (slash names included when switched on); "Leave out passing chords" folds chords shorter than a beat into the one before. Prints in the key shown (key versions use the song's lyrics). Without timed lyrics the sheet is a bar-by-bar chart, and the panel offers to transcribe the lyrics.
- **Lyrics** — Whisper transcription with word timestamps, multi-language, synchronised display with word highlighting, manual editing, TXT/DOCX/PDF export.
- **Mastering** — 7 genre presets (Gospel Worship, Contemporary Gospel, African Gospel & Highlife, Jazz, Pop, Acoustic, Classical), loudness targeting (two-pass, measured), EQ, compression, stereo width, noise reduction, true-peak limiting, WAV/FLAC/MP3 at plan-limited quality, A/B comparison.
- **Voice Studio** — record over the track (count-in), import vocals, pitch analysis (pYIN), clean-up (de-noise, de-ess, compression, optional reverb), timing alignment to a reference, diatonic harmony generation from the user's own consented voice.
- **Excel to MIDI** (`/midi`) — upload an Excel sheet with the columns Time, Bass notes and Piano/Keyboard notes (e.g. the one *Played chords* downloads) and turn it into a MIDI file: bass notes on bass guitar (GM program 34, Electric Bass finger), piano/keyboard notes on piano (GM program 1, Acoustic Grand Piano). Plays in the browser with real FluidR3 GM samples (built-in synth when offline), scrolling piano roll, seek, per-instrument volume and mute (Space, B, P), preview of the notes read and of skipped cells, and a downloadable `.mid` (format 1, exact timing, choosable BPM grid). Times can be Excel times, seconds or text like `1:15.5`; notes are names such as `C3, E4, Bb4`. Runs entirely in the browser, no extra dependencies.
- **Virtual piano** — playable keyboard (mouse, computer keys, Web MIDI), chord & inversion playback, scale display, live chord recognition.
- **Accounts & plans** — registration, JWT auth, password reset, profiles, preferences, FREE / PRO / STUDIO plans with admin-configurable limits, usage tracking, payments ledger.
- **Administration** — plan editor, users (roles, plan, disable), payment approval, processing queue, audit log, storage & transaction-log monitoring, one-click verified backups.
- **Real-time** — SignalR pushes job progress/completion to the browser.

## Quick start (development, Windows)

Prerequisites: SQL Server 2019+ (any edition incl. Developer/Express), .NET SDK 10, Node 20+, Python 3.11+, FFmpeg on `PATH`.

```powershell
# 1. AI service  (http://localhost:8001)
cd ai-service
py -3 -m venv .venv
.\.venv\Scripts\python -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python -m pip install -r requirements.txt
$env:AI_SERVICE_KEY="dev-ai-service-key"; $env:WHISPER_MODEL="base"
.\.venv\Scripts\python -m uvicorn app.main:app --port 8001

# 2. API  (http://localhost:5080, Swagger UI at /swagger) - creates/migrates the DB and seeds plans + admin
cd backend\MuyikMusicStudio.Api
dotnet run --launch-profile http

# 3. Frontend  (http://localhost:3000)
cd frontend
npm install
npm run dev
```

Development admin login (from `appsettings.Development.json`): `admin@muyik.local` / `Admin12345!` — change it.
The connection string defaults to the local default instance with Windows authentication (`Server=.`).

First model use downloads Demucs (~80 MB) and Whisper weights into the user cache.

## Tests

```powershell
cd backend; dotnet test                      # 59 unit + integration tests against a real SQL Server test DB
cd ai-service; .\.venv\Scripts\python -m pytest -q   # 23 tests: analysis + note accuracy, DSP ops, auth, safety
cd frontend; npm test; npm run build                   # type-check + lint + production build
```

The backend integration tests create and drop `MuyikMusicStudio_Tests` on the local server (override with `MUYIK_TEST_SQL`). They exercise real chunked uploads into VARBINARY(MAX), range streaming, the background worker, plan gating, retries, lyrics export, project deletion and admin endpoints; only the Python service is faked.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — layers, SQL Server audio storage design, processing workflow
- [docs/API.md](docs/API.md) — REST + SignalR reference (live OpenAPI at `/openapi/v1.json`, UI at `/swagger`)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — production configuration, hosting, scaling, security checklist
- [docs/ADMINISTRATION.md](docs/ADMINISTRATION.md) — admin console, plans, backups/restore, storage growth, troubleshooting
- `database/` — create-database, FILESTREAM migration, backup, restore, maintenance scripts, full schema script
