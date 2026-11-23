# Administrator guide

Sign in with an account whose role is `Admin` (the first one is seeded from `Admin__Email` / `Admin__Password`)
and open **Administration** in the sidebar.

## Health & storage
* **Services** – AI service status and active engines (Demucs vs DSP fallback, Whisper model, Rubber Band), queue depth,
  failures in the last 24 h.
* **Audio in SQL Server** – bytes and file counts per category (originals, stems, masters, recordings …).
* **Database files & transaction log** – size and used space of the data/log files and log usage percent.
  A log that keeps growing means log backups are missing (`log_reuse_wait_desc = LOG_BACKUP`).
* **Run full backup** – `BACKUP DATABASE … WITH COPY_ONLY, CHECKSUM[, COMPRESSION]` to `Backup:Directory`, then
  `RESTORE VERIFYONLY`. The SQL Server service account needs write access to that folder. This is an ad-hoc safety copy;
  schedule the regular backup chain with SQL Agent using `database/03-backup.sql`.

## Plans & limits
Edit price, uploads/month, projects, storage MB, max file MB, processing minutes/month, stem level (2/4/6), max export
quality and feature flags (advanced chords, lyrics, mastering, Voice Studio, batch, priority, full practice studio).
Changes apply immediately to every user on the plan. Deactivated plans disappear from the public plan list.

Processing minutes are counted from the input duration of each completed job (`ProcessingUsage`).

## Users
Search by email, change plan (creates a new active subscription), promote/demote admins, disable accounts
(disabled users cannot sign in). You cannot remove your own admin role or disable yourself.

## Payments
With `Payments:Provider = manual`, paid upgrades remain **Pending** until approved here; approval activates the plan for one month.

## Processing queue
Filter jobs by status and read error messages. Users can retry their own failed jobs; jobs interrupted by a restart are
re-queued automatically. Common errors:
| Error | Fix |
|---|---|
| `AI service unreachable` | Start the AI service; check `AiService:BaseUrl` and firewall. Jobs retry automatically (3 attempts). |
| `401 Invalid service key` | `AI_SERVICE_KEY` and `AiService:ApiKey` differ. |
| `503 … not installed` | Install Demucs / faster-whisper in the AI service venv. |
| `422 …` | The audio could not be decoded (corrupt or unsupported file). |

## Audit log
Records registrations, logins (and failures), password resets/changes, uploads (and rejected uploads), downloads,
deletions, job creation, plan/subscription changes, voice-consent grants, admin changes and backups, with user and IP.

## Backup & restore
* Scripts: `database/03-backup.sql` (full/diff/log + verify), `database/04-restore.sql` (point-in-time), `05-maintenance.sql`.
* Because every audio file is in the database, backups are large: use striped backups to multiple files/disks, `MAXTRANSFERSIZE`
  / `BUFFERCOUNT` tuning, differential backups, and test restore duration against your recovery-time objective.
* Restoring brings back metadata **and** audio consistently — there is no separate file store to keep in sync.
* With TDE, back up the certificate and private key; without them encrypted backups cannot be restored.

## Storage growth planning
* Typical sizes: 4-min song MP3 ≈ 8 MB; each WAV stem ≈ 40 MB; a 4-stem separation ≈ 160 MB; a 6-stem ≈ 240 MB.
  Plan limits (`MaxStorageMb`) are the main growth control; encourage users to delete unneeded processed files.
* Watch `05-maintenance.sql` queries weekly; pre-grow data files in large increments; keep ≥ 30 % free disk.
* After large deletions run `ALTER INDEX ALL ON dbo.AudioFiles REORGANIZE WITH (LOB_COMPACTION = ON)`.
* Abandoned chunked uploads (status `Uploading` > 24 h) can be deleted with the query in `05-maintenance.sql`.

## Secure deletion
Deleting a file or project first sets `AudioData = NULL`, then removes the rows in a transaction. Freed pages are reused by
SQL Server; physical remnants on disk are protected by TDE. Old backups still contain deleted audio until they expire — align
backup retention with your privacy policy.
