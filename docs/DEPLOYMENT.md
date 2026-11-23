# Deployment

## Components
| Component | Runs as | Default port | Public? |
|---|---|---|---|
| Frontend (Next.js) | `npm run build && npm start`, or any Node host | 3000 | yes (HTTPS) |
| API (ASP.NET Core) | `dotnet publish -c Release` → IIS / Windows service / Linux systemd / container | 5080 | yes (HTTPS) |
| AI service (FastAPI) | `uvicorn app.main:app --workers 1` behind a process manager, GPU host recommended | 8001 | **no** — private network only |
| SQL Server 2019+ | dedicated host / VM | 1433 | no |

## API configuration (environment variables override `appsettings.json`; use `__` for nesting)
| Key | Purpose |
|---|---|
| `ConnectionStrings__Default` | e.g. `Server=sql01;Database=MuyikMusicStudio;User Id=muyik_app;Password=…;Encrypt=True` (keep `Encrypt=True`; use a trusted certificate and remove `TrustServerCertificate`) |
| `Jwt__Key` | ≥ 32 random characters (required — app refuses to start without it) |
| `Jwt__Issuer`, `Jwt__Audience`, `Jwt__ExpiryMinutes` | token settings |
| `AiService__BaseUrl`, `AiService__ApiKey`, `AiService__TimeoutMinutes` | AI service location and shared secret |
| `Processing__WorkerCount`, `Processing__Enabled` | background workers per API instance (set `Enabled=false` on web-only nodes if you run dedicated worker nodes) |
| `Uploads__ChunkSizeBytes`, `Uploads__MaxFileSizeMb` | upload chunk size (≤ 60 MB) and global cap |
| `Cors__Origins__0` | frontend origin, e.g. `https://studio.example.com` |
| `App__FrontendUrl` | used in password-reset emails |
| `Smtp__Host/Port/User/Password/From/EnableSsl` | password-reset email delivery |
| `Payments__Provider`, `Payments__AutoApprove` | keep `AutoApprove=false` in production; integrate a gateway (see below) |
| `Backup__Directory` | folder on the SQL Server host for admin-triggered backups |
| `Admin__Email`, `Admin__Password` | seeds the first admin on first start (remove afterwards) |
| `Database__MigrateOnStartup` | `true` applies EF migrations at start; set `false` and run `database/00-schema-from-migrations.sql` or `dotnet ef database update` from CI if preferred |

## AI service configuration
`AI_SERVICE_KEY` (must match `AiService__ApiKey`), `WHISPER_MODEL` (`small` default; `medium`/`large-v3` for best accuracy on GPU),
`WHISPER_DEVICE` (`cuda`/`cpu`), `WHISPER_COMPUTE` (`float16` on GPU, `int8` on CPU), `DEMUCS_MODEL` (`htdemucs`),
`MAX_CONCURRENT_JOBS`, `RESULT_TTL_MINUTES`, `AI_WORK_DIR` (fast local temp disk), `MAX_UPLOAD_MB`, `FFMPEG_PATH`,
`ALLOW_DSP_FALLBACK` (`0` in production so a missing Demucs install fails loudly instead of degrading).
Install CUDA builds of PyTorch on GPU hosts. FFmpeg must include `librubberband` for best time/pitch quality (Gyan "full" build on Windows, `ffmpeg` package on most Linux distros).

## Frontend configuration
`NEXT_PUBLIC_API_URL=https://api.example.com` at build time.

## Production checklist
- [ ] HTTPS everywhere (reverse proxy / IIS bindings); HSTS is on outside Development.
- [ ] Unique `Jwt__Key` and `AiService__ApiKey` from a secret store (Key Vault, environment, Docker secrets).
- [ ] AI service reachable only from API hosts (firewall / private subnet).
- [ ] SQL login with least privilege; `Encrypt=True` with a valid certificate; TDE enabled for encryption at rest (`database/03-backup.sql`).
- [ ] Backups scheduled (full weekly, diff nightly, log every 15 min) and a restore test performed.
- [ ] Data/log files pre-sized on separate volumes (`database/01-create-database.sql`); consider FILESTREAM (`02-enable-filestream.sql`).
- [ ] SMTP configured; `Admin__Password` removed after first start; `Payments__AutoApprove=false`.
- [ ] Reverse proxy body limit ≥ `Uploads__ChunkSizeBytes` and request timeouts long enough for streaming downloads.
- [ ] Monitor `/health`, `/api/admin/health`, SQL log usage and disk capacity.

## Scaling
* The API is stateless (JWT) — run several instances behind a load balancer. For SignalR across instances add a backplane
  (`Microsoft.AspNetCore.SignalR.StackExchangeRedis`) or Azure SignalR Service.
* Job claiming uses `READPAST/UPDLOCK`, so any number of worker instances can share the SQL queue safely.
* Scale the AI service horizontally (several hosts behind an internal load balancer); each instance limits its own concurrency.
* SQL Server is the throughput bottleneck for audio: fast storage (NVMe), separate log volume, adequate memory, and
  read-committed snapshot isolation (enabled by the create script) keep streaming and uploads from blocking each other.

## Payments
`AccountController.ChangePlan` records a `Payments` row (`Pending`) and a `PendingPayment` subscription. To go live, create a
checkout session with your provider (Stripe, Paystack, Flutterwave …) there, and on the provider's webhook mark the payment
`Succeeded` and activate the subscription — exactly what `POST /api/admin/payments/{id}/approve` does manually today.
