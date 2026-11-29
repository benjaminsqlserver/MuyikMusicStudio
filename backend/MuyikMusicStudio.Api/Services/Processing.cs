using System.Data;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;

namespace MuyikMusicStudio.Api.Services;

// ---------------------------------------------------------------- SignalR

[Authorize]
public class ProcessingHub : Hub
{
    public override async Task OnConnectedAsync()
    {
        await Groups.AddToGroupAsync(Context.ConnectionId, "user:" + Context.User!.UserId());
        await base.OnConnectedAsync();
    }
}

public record JobUpdate(Guid JobId, Guid ProjectId, string JobType, string Status, int Progress, string? Error);

public interface IJobNotifier { Task NotifyAsync(AudioProcessingJob job); }

public class JobNotifier(IHubContext<ProcessingHub> hub) : IJobNotifier
{
    public Task NotifyAsync(AudioProcessingJob job) =>
        hub.Clients.Group("user:" + job.UserId).SendAsync("jobUpdated",
            new JobUpdate(job.JobId, job.ProjectId, job.JobType.ToString(), job.Status.ToString(), job.Progress, job.ErrorMessage));
}

// ---------------------------------------------------------------- AI service contract

public class AiOutput
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("category")] public string Category { get; set; } = "Processed";
    [JsonPropertyName("stem_type")] public string? StemType { get; set; }
    [JsonPropertyName("mime_type")] public string MimeType { get; set; } = "audio/wav";
    [JsonPropertyName("extension")] public string Extension { get; set; } = "wav";
    [JsonPropertyName("duration_seconds")] public double? DurationSeconds { get; set; }
    [JsonPropertyName("sample_rate")] public int? SampleRate { get; set; }
    [JsonPropertyName("channels")] public int? Channels { get; set; }
    [JsonPropertyName("bit_depth")] public int? BitDepth { get; set; }
    [JsonPropertyName("bit_rate")] public int? BitRate { get; set; }
    [JsonPropertyName("description")] public string? Description { get; set; }
}

public class AiResponse
{
    [JsonPropertyName("result_id")] public string ResultId { get; set; } = "";
    [JsonPropertyName("engine")] public string Engine { get; set; } = "";
    [JsonPropertyName("result")] public JsonElement Result { get; set; }
    [JsonPropertyName("outputs")] public List<AiOutput> Outputs { get; set; } = new();
}

public class AiServiceException(string message, bool retryable) : Exception(message)
{
    public bool Retryable { get; } = retryable;
}

public record AiInput(string FileName, string MimeType, Stream Content);

public interface IAiServiceClient
{
    Task<AiResponse> ProcessAsync(string operation, IReadOnlyList<AiInput> inputs, string parametersJson, CancellationToken ct);
    Task<Stream> OpenResultAsync(string resultId, string name, CancellationToken ct);
    Task DeleteResultAsync(string resultId, CancellationToken ct);
    Task<JsonElement?> HealthAsync(CancellationToken ct);
}

public class AiServiceClient(HttpClient http) : IAiServiceClient
{
    public async Task<AiResponse> ProcessAsync(string operation, IReadOnlyList<AiInput> inputs, string parametersJson, CancellationToken ct)
    {
        using var form = new MultipartFormDataContent();
        foreach (var input in inputs)
        {
            var sc = new StreamContent(input.Content, 81920);
            sc.Headers.ContentType = new MediaTypeHeaderValue(string.IsNullOrEmpty(input.MimeType) ? "application/octet-stream" : input.MimeType);
            form.Add(sc, "files", input.FileName);
        }
        form.Add(new StringContent(parametersJson), "params");
        HttpResponseMessage resp;
        try
        {
            resp = await http.PostAsync($"v1/process/{operation}", form, ct);
        }
        catch (HttpRequestException ex)
        {
            throw new AiServiceException($"AI service unreachable: {ex.Message}", retryable: true);
        }
        using (resp)
        {
            var body = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
            {
                var detail = body;
                try { detail = JsonDocument.Parse(body).RootElement.GetProperty("detail").ToString(); } catch { }
                var code = (int)resp.StatusCode;
                throw new AiServiceException($"AI service error {code}: {detail}", retryable: code >= 500 && code != 501 && code != 503);
            }
            return JsonSerializer.Deserialize<AiResponse>(body) ?? throw new AiServiceException("Empty AI response", true);
        }
    }

    public async Task<Stream> OpenResultAsync(string resultId, string name, CancellationToken ct)
    {
        var resp = await http.GetAsync($"v1/results/{Uri.EscapeDataString(resultId)}/{Uri.EscapeDataString(name)}",
            HttpCompletionOption.ResponseHeadersRead, ct);
        resp.EnsureSuccessStatusCode();
        return await resp.Content.ReadAsStreamAsync(ct);
    }

    public async Task DeleteResultAsync(string resultId, CancellationToken ct)
    {
        try { await http.DeleteAsync($"v1/results/{Uri.EscapeDataString(resultId)}", ct); } catch { /* Python side also purges stale results */ }
    }

    public async Task<JsonElement?> HealthAsync(CancellationToken ct)
    {
        try
        {
            var s = await http.GetStringAsync("health", ct);
            return JsonDocument.Parse(s).RootElement.Clone();
        }
        catch { return null; }
    }
}

// ---------------------------------------------------------------- Job creation

public class JobService(AppDbContext db, PlanService plans, IJobNotifier notifier)
{
    public async Task<AudioProcessingJob> CreateAsync(Guid userId, Guid projectId, Guid inputAudioFileId, JobType type,
        Dictionary<string, object?>? parameters = null, Action<AudioProcessingJob>? attach = null)
    {
        parameters ??= new();
        var input = await db.AudioFiles.AsNoTracking()
            .FirstOrDefaultAsync(a => a.AudioFileId == inputAudioFileId && a.ProjectId == projectId && a.UserId == userId)
            ?? throw new ApiException(404, "Audio file not found.");
        if (input.ProcessingStatus != ProcessingStatus.Completed)
            throw new ApiException(409, "Audio file is not ready yet.");

        var stems = type == JobType.Separate && parameters.TryGetValue("stems", out var s) && s != null ? Convert.ToInt32(s.ToString()) : 0;
        var quality = parameters.TryGetValue("quality", out var q) ? q?.ToString() : null;
        var plan = await plans.EnsureCanProcessAsync(userId, type, stems, quality);

        if (type == JobType.Harmony || type == JobType.VocalCleanup || type == JobType.VocalAlign || type == JobType.VocalPitch)
        {
            var user = await db.Users.FindAsync(userId);
            if (type == JobType.Harmony && user?.VoiceConsentAt == null)
                throw new ApiException(403, "Confirm voice-processing authorisation in Voice Studio before generating harmonies.");
        }

        // Every extra input must also belong to this user/project.
        if (parameters.TryGetValue("extraAudioFileIds", out var extra) && extra is JsonElement je && je.ValueKind == JsonValueKind.Array)
        {
            var ids = je.EnumerateArray().Select(x => Guid.Parse(x.GetString()!)).ToList();
            var owned = await db.AudioFiles.CountAsync(a => ids.Contains(a.AudioFileId) && a.UserId == userId && a.ProjectId == projectId);
            if (owned != ids.Count) throw new ApiException(404, "One or more audio files were not found.");
        }

        var job = new AudioProcessingJob
        {
            UserId = userId, ProjectId = projectId, InputAudioFileId = inputAudioFileId, JobType = type,
            ParametersJson = JsonSerializer.Serialize(parameters),
            Priority = plan.PriorityProcessing ? 10 : 0,
        };
        db.AudioProcessingJobs.Add(job);
        // Rows that belong to the job are saved with it, before any worker can pick it up.
        attach?.Invoke(job);
        await db.SaveChangesAsync();
        await notifier.NotifyAsync(job);
        return job;
    }
}

// ---------------------------------------------------------------- Background worker

public class ProcessingOptions
{
    public bool Enabled { get; set; } = true;
    public int WorkerCount { get; set; } = 2;
    public int PollIntervalMs { get; set; } = 1500;
}

/// <summary>
/// Claims queued jobs from SQL Server (READPAST/UPDLOCK so multiple workers or API instances can run safely),
/// streams the input audio from SQL Server to the Python AI service, then streams every produced audio file
/// back into SQL Server and persists analysis results. Retries with exponential back-off.
/// </summary>
public class ProcessingWorker(IServiceScopeFactory scopes, IConfiguration config, ILogger<ProcessingWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var opts = config.GetSection("Processing").Get<ProcessingOptions>() ?? new();
        if (!opts.Enabled) return;
        await RecoverStuckJobsAsync(stoppingToken);
        var workers = Enumerable.Range(0, Math.Max(1, opts.WorkerCount)).Select(i => RunLoopAsync(i, opts, stoppingToken));
        await Task.WhenAll(workers);
    }

    private async Task RecoverStuckJobsAsync(CancellationToken ct)
    {
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var n = await db.AudioProcessingJobs.Where(j => j.Status == JobStatus.Running)
                .ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, JobStatus.Queued), ct);
            if (n > 0) log.LogWarning("Re-queued {Count} jobs interrupted by a restart.", n);
        }
        catch (Exception ex) { log.LogError(ex, "Job recovery failed"); }
    }

    private async Task RunLoopAsync(int worker, ProcessingOptions opts, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var jobId = await ClaimNextAsync(ct);
                if (jobId == null) { await Task.Delay(opts.PollIntervalMs, ct); continue; }
                using var scope = scopes.CreateScope();
                await scope.ServiceProvider.GetRequiredService<JobProcessor>().RunAsync(jobId.Value, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
            catch (Exception ex)
            {
                log.LogError(ex, "Worker {Worker} loop error", worker);
                await Task.Delay(5000, ct);
            }
        }
    }

    private async Task<Guid?> ClaimNextAsync(CancellationToken ct)
    {
        await using var c = new SqlConnection(config.GetConnectionString("Default"));
        await c.OpenAsync(ct);
        await using var cmd = new SqlCommand(@"
WITH nextJob AS (
    SELECT TOP (1) * FROM dbo.AudioProcessingJobs WITH (ROWLOCK, READPAST, UPDLOCK)
    WHERE Status = 'Queued' AND NextAttemptAt <= SYSUTCDATETIME()
    ORDER BY Priority DESC, CreatedAt)
UPDATE nextJob SET Status = 'Running', Attempts = Attempts + 1, StartedAt = SYSUTCDATETIME(), Progress = 5
OUTPUT inserted.JobId;", c);
        var r = await cmd.ExecuteScalarAsync(ct);
        return r is Guid g ? g : null;
    }
}

public class JobProcessor(AppDbContext db, IAudioStorage storage, IAiServiceClient ai, IJobNotifier notifier, ILogger<JobProcessor> log)
{
    private static readonly Dictionary<JobType, string> Operations = new()
    {
        [JobType.Analyze] = "analyze", [JobType.Separate] = "separate", [JobType.Transcribe] = "transcribe",
        [JobType.Transform] = "transform", [JobType.Master] = "master", [JobType.VocalPitch] = "vocal-pitch",
        [JobType.VocalCleanup] = "vocal-cleanup", [JobType.VocalAlign] = "vocal-align", [JobType.Harmony] = "harmony",
        [JobType.Mixdown] = "mixdown", [JobType.TranscribeNotes] = "transcribe-notes", [JobType.TransposeSong] = "transpose-song",
    };

    public async Task RunAsync(Guid jobId, CancellationToken ct)
    {
        var job = await db.AudioProcessingJobs.FirstAsync(j => j.JobId == jobId, ct);
        await notifier.NotifyAsync(job);
        var opened = new List<Stream>();
        try
        {
            var input = await db.AudioFiles.FirstAsync(a => a.AudioFileId == job.InputAudioFileId, ct);
            var inputs = new List<AudioFile> { input };
            using (var pdoc = JsonDocument.Parse(job.ParametersJson))
            {
                if (pdoc.RootElement.TryGetProperty("extraAudioFileIds", out var extra) && extra.ValueKind == JsonValueKind.Array)
                {
                    foreach (var idEl in extra.EnumerateArray())
                    {
                        var id = Guid.Parse(idEl.GetString()!);
                        inputs.Add(await db.AudioFiles.FirstAsync(a => a.AudioFileId == id && a.UserId == job.UserId, ct));
                    }
                }
            }

            var aiInputs = new List<AiInput>();
            foreach (var f in inputs)
            {
                var s = await storage.OpenReadAsync(f.AudioFileId, 0, long.MaxValue / 2, ct);
                opened.Add(s);
                aiInputs.Add(new AiInput($"{f.AudioFileId}.{f.FileExtension}", f.MimeType, s));
            }

            await SetProgressAsync(job, 20);
            var response = await ai.ProcessAsync(Operations[job.JobType], aiInputs, job.ParametersJson, ct);
            foreach (var s in opened) await s.DisposeAsync();
            opened.Clear();
            await SetProgressAsync(job, 70);

            var created = await StoreOutputsAsync(job, input, response, ct);
            await PersistResultsAsync(job, input, response, created, ct);
            await ai.DeleteResultAsync(response.ResultId, ct);

            db.ProcessingUsage.Add(new ProcessingUsage
            {
                UserId = job.UserId, JobId = job.JobId, UsageType = job.JobType.ToString(), Period = PlanService.CurrentPeriod,
                AudioSeconds = input.DurationSeconds ?? 0, Bytes = input.FileSizeBytes,
            });
            job.Status = JobStatus.Completed;
            job.Progress = 100;
            job.CompletedAt = DateTime.UtcNow;
            job.ErrorMessage = null;
            job.ResultJson = JsonSerializer.Serialize(new
            {
                engine = response.Engine,
                // A song has thousands of notes; they live in NoteTranscriptions, not in every job listing.
                result = response.Result.ValueKind == JsonValueKind.Undefined || job.JobType == JobType.TranscribeNotes ? (object?)null : response.Result,
                outputs = created.Select(c => new { c.AudioFileId, c.FileName, category = c.AudioCategory.ToString() }),
            });
            await db.SaveChangesAsync(ct);
            await notifier.NotifyAsync(job);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            foreach (var s in opened) await s.DisposeAsync();
            var retryable = ex is not AiServiceException ase || ase.Retryable;
            log.LogWarning(ex, "Job {JobId} ({Type}) attempt {Attempt} failed", job.JobId, job.JobType, job.Attempts);
            db.ChangeTracker.Clear();
            job = await db.AudioProcessingJobs.FirstAsync(j => j.JobId == jobId, CancellationToken.None);
            job.ErrorMessage = ex.Message.Length > 1900 ? ex.Message[..1900] : ex.Message;
            if (retryable && job.Attempts < job.MaxAttempts)
            {
                job.Status = JobStatus.Queued;
                job.NextAttemptAt = DateTime.UtcNow.AddSeconds(Math.Pow(2, job.Attempts) * 10);
            }
            else
            {
                job.Status = JobStatus.Failed;
                job.CompletedAt = DateTime.UtcNow;
                if (job.JobType == JobType.Master)
                    await db.MasteringProjects.Where(m => m.JobId == job.JobId)
                        .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, "Failed"), CancellationToken.None);
            }
            await db.SaveChangesAsync(CancellationToken.None);
            await notifier.NotifyAsync(job);
        }
    }

    private async Task SetProgressAsync(AudioProcessingJob job, int progress)
    {
        job.Progress = progress;
        await db.SaveChangesAsync();
        await notifier.NotifyAsync(job);
    }

    private async Task<List<AudioFile>> StoreOutputsAsync(AudioProcessingJob job, AudioFile input, AiResponse response, CancellationToken ct)
    {
        var created = new List<AudioFile>();
        var rootId = input.SourceAudioFileId ?? input.AudioFileId;
        var nextVersion = (await db.AudioFileVersions.Where(v => v.AudioFileId == rootId).MaxAsync(v => (int?)v.VersionNumber, ct) ?? 1) + 1;
        var baseName = Path.GetFileNameWithoutExtension(input.FileName);

        foreach (var o in response.Outputs)
        {
            var category = Enum.TryParse<AudioCategory>(o.Category, true, out var cat) ? cat : AudioCategory.Processed;
            var file = new AudioFile
            {
                UserId = job.UserId, ProjectId = job.ProjectId, SourceAudioFileId = rootId,
                FileName = $"{baseName} - {Path.GetFileNameWithoutExtension(o.Name)}.{o.Extension}",
                FileExtension = o.Extension, MimeType = o.MimeType, AudioCategory = category,
                ProcessingStatus = ProcessingStatus.Processing,
                DurationSeconds = o.DurationSeconds, SampleRate = o.SampleRate, NumberOfChannels = o.Channels,
                BitDepth = o.BitDepth, BitRate = o.BitRate,
            };
            db.AudioFiles.Add(file);
            await db.SaveChangesAsync(ct);

            await using (var src = await ai.OpenResultAsync(response.ResultId, o.Name, ct))
                file.FileSizeBytes = await storage.WriteFromStreamAsync(file.AudioFileId, src, ct);
            file.ExpectedSizeBytes = file.FileSizeBytes;
            file.ProcessingStatus = ProcessingStatus.Completed;
            file.Sha256 = await storage.ComputeSha256Async(file.AudioFileId, ct);

            // Originals are never overwritten: every processed output is a new AudioFiles row + version record.
            db.AudioFileVersions.Add(new AudioFileVersion
            {
                AudioFileId = rootId, VersionNumber = nextVersion++, StoredAudioFileId = file.AudioFileId,
                FileSizeBytes = file.FileSizeBytes,
                VersionDescription = o.Description ?? $"{job.JobType}: {category} ({response.Engine})",
            });
            if (job.JobType == JobType.Separate)
                db.AudioStems.Add(new AudioStem
                {
                    ProjectId = job.ProjectId, SourceAudioFileId = input.AudioFileId, AudioFileId = file.AudioFileId,
                    StemType = o.StemType ?? category.ToString(), Engine = response.Engine, JobId = job.JobId,
                });
            await db.SaveChangesAsync(ct);
            created.Add(file);
        }
        return created;
    }

    /// <summary>Stores tempo, key and chords; replaces any earlier analysis of the same audio file.</summary>
    private async Task PersistAnalysisAsync(AudioProcessingJob job, AudioFile input, JsonElement r, CancellationToken ct)
    {
        var project = await db.MusicProjects.FirstAsync(p => p.ProjectId == job.ProjectId, ct);
        var bpm = GetDouble(r, "bpm");
        var ts = r.TryGetProperty("time_signature", out var tsEl) ? tsEl.GetString() : null;
        if (r.TryGetProperty("key", out var key) && key.ValueKind == JsonValueKind.Object)
        {
            await db.MusicalKeys.Where(k => k.AudioFileId == input.AudioFileId).ExecuteDeleteAsync(ct);
            var mk = new MusicalKey
            {
                ProjectId = job.ProjectId, AudioFileId = input.AudioFileId,
                KeyName = key.GetProperty("name").GetString() ?? "", Tonic = key.GetProperty("tonic").GetString() ?? "",
                Mode = key.GetProperty("mode").GetString() ?? "", Confidence = key.GetProperty("confidence").GetDouble(),
                Bpm = bpm, TimeSignature = ts,
                AlternativesJson = key.TryGetProperty("alternatives", out var alt) ? alt.GetRawText() : null,
            };
            db.MusicalKeys.Add(mk);
            if (input.AudioFileId == project.OriginalAudioFileId) project.KeyName = mk.KeyName;
        }
        if (r.TryGetProperty("chords", out var chords) && chords.ValueKind == JsonValueKind.Array)
        {
            await db.DetectedChords.Where(c => c.AudioFileId == input.AudioFileId).ExecuteDeleteAsync(ct);
            var i = 0;
            foreach (var c in chords.EnumerateArray())
                db.DetectedChords.Add(new DetectedChord
                {
                    ProjectId = job.ProjectId, AudioFileId = input.AudioFileId, OrderIndex = i++,
                    StartSeconds = c.GetProperty("start").GetDouble(), EndSeconds = c.GetProperty("end").GetDouble(),
                    ChordName = c.GetProperty("name").GetString() ?? "N", Root = c.GetProperty("root").GetString() ?? "",
                    Quality = c.GetProperty("quality").GetString() ?? "",
                    Bass = c.TryGetProperty("bass", out var b) && b.ValueKind == JsonValueKind.String ? b.GetString() : null,
                    Confidence = c.GetProperty("confidence").GetDouble(),
                });
        }
        if (input.AudioFileId == project.OriginalAudioFileId)
        {
            project.Bpm = bpm ?? project.Bpm;
            project.TimeSignature = ts ?? project.TimeSignature;
            project.DurationSeconds = input.DurationSeconds;
            project.UpdatedAt = DateTime.UtcNow;
        }
    }

    private async Task PersistResultsAsync(AudioProcessingJob job, AudioFile input, AiResponse response, List<AudioFile> created, CancellationToken ct)
    {
        var r = response.Result;
        switch (job.JobType)
        {
            case JobType.Analyze:
            {
                input.DurationSeconds = GetDouble(r, "duration_seconds") ?? input.DurationSeconds;
                input.SampleRate = (int?)GetDouble(r, "sample_rate") ?? input.SampleRate;
                input.NumberOfChannels = (int?)GetDouble(r, "channels") ?? input.NumberOfChannels;
                input.BitDepth = (int?)GetDouble(r, "bit_depth") ?? input.BitDepth;
                input.BitRate = (int?)GetDouble(r, "bit_rate") ?? input.BitRate;
                input.UpdatedAt = DateTime.UtcNow;

                await PersistAnalysisAsync(job, input, r, ct);
                break;
            }
            case JobType.Transcribe:
            {
                await db.LyricsTranscriptions.Where(l => l.ProjectId == job.ProjectId && !l.IsEdited).ExecuteDeleteAsync(ct);
                db.LyricsTranscriptions.Add(new LyricsTranscription
                {
                    ProjectId = job.ProjectId, AudioFileId = input.AudioFileId, Engine = response.Engine,
                    Language = r.TryGetProperty("language", out var lang) ? lang.GetString() ?? "" : "",
                    Text = r.TryGetProperty("text", out var t) ? t.GetString() ?? "" : "",
                    SegmentsJson = r.TryGetProperty("segments", out var seg) ? seg.GetRawText() : "[]",
                });
                break;
            }
            case JobType.TranscribeNotes:
            {
                var bassId = created.FirstOrDefault(c => c.AudioCategory == AudioCategory.Bass)?.AudioFileId;
                var keysId = created.FirstOrDefault(c => c.AudioCategory == AudioCategory.Keys)?.AudioFileId;
                if (!r.TryGetProperty("keys", out _))
                {
                    // "partsOnly": the notes are already known, only the players' audio was asked for.
                    await db.NoteTranscriptions.Where(n => n.AudioFileId == input.AudioFileId)
                        .ExecuteUpdateAsync(s => s.SetProperty(n => n.BassAudioFileId, bassId).SetProperty(n => n.KeysAudioFileId, keysId), ct);
                    break;
                }
                await db.NoteTranscriptions.Where(n => n.AudioFileId == input.AudioFileId).ExecuteDeleteAsync(ct);
                if (r.TryGetProperty("analysis", out var analysis) && analysis.ValueKind == JsonValueKind.Object)
                    await PersistAnalysisAsync(job, input, analysis, ct);
                var played = new Dictionary<string, JsonElement>();
                foreach (var part in new[] { "keys", "bass", "beats" })
                    if (r.TryGetProperty(part, out var el)) played[part] = el;
                db.NoteTranscriptions.Add(new NoteTranscription
                {
                    ProjectId = job.ProjectId, AudioFileId = input.AudioFileId, NotesJson = JsonSerializer.Serialize(played),
                    BassAudioFileId = bassId, KeysAudioFileId = keysId,
                    Engine = response.Engine.Length > 64 ? response.Engine[..64] : response.Engine,
                });
                break;
            }
            case JobType.TransposeSong:
            {
                await PersistSongVersionAsync(job, input, response, created, ct);
                break;
            }
            case JobType.Master:
            {
                var mp = await db.MasteringProjects.FirstOrDefaultAsync(m => m.JobId == job.JobId, ct);
                if (mp != null)
                {
                    mp.Status = "Completed";
                    mp.OutputAudioFileId = created.FirstOrDefault()?.AudioFileId;
                    mp.IntegratedLufs = GetDouble(r, "integrated_lufs");
                    mp.TruePeakDb = GetDouble(r, "true_peak_db");
                }
                break;
            }
        }
        await db.SaveChangesAsync(ct);
    }

    /// <summary>The transposed audio becomes a version of the same song: the original's key, chord chart and played notes
    /// are moved by the same interval and stored against the new audio, with the transposed bass/keyboard parts.</summary>
    private async Task PersistSongVersionAsync(AudioProcessingJob job, AudioFile input, AiResponse response, List<AudioFile> created, CancellationToken ct)
    {
        int semitones;
        using (var p = JsonDocument.Parse(job.ParametersJson)) semitones = p.RootElement.GetProperty("semitones").GetInt32();
        var song = created.FirstOrDefault(c => c.AudioCategory == AudioCategory.Transformed)
            ?? throw new AiServiceException("The AI service returned no transposed song.", retryable: false);
        var bass = created.FirstOrDefault(c => c.AudioCategory == AudioCategory.Bass);
        var keys = created.FirstOrDefault(c => c.AudioCategory == AudioCategory.Keys);

        var sourceKey = await db.MusicalKeys.Where(k => k.AudioFileId == input.AudioFileId).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync(ct);
        var key = SongTransposer.Key(sourceKey, semitones, song.AudioFileId);
        var flats = key != null && ChordTheory.NoteIndex(key.Tonic) is int t && SongTransposer.KeyUsesFlats(t, key.Mode);
        if (key != null) db.MusicalKeys.Add(key);

        var chords = await db.DetectedChords.AsNoTracking().Where(c => c.AudioFileId == input.AudioFileId).OrderBy(c => c.OrderIndex).ToListAsync(ct);
        db.DetectedChords.AddRange(chords.Select(c => SongTransposer.Chord(c, semitones, flats, song.AudioFileId)));

        var notes = await db.NoteTranscriptions.AsNoTracking().Where(n => n.AudioFileId == input.AudioFileId).OrderByDescending(n => n.CreatedAt).FirstOrDefaultAsync(ct);
        if (notes != null)
            db.NoteTranscriptions.Add(new NoteTranscription
            {
                ProjectId = job.ProjectId, AudioFileId = song.AudioFileId, NotesJson = SongTransposer.Notes(notes.NotesJson, semitones),
                BassAudioFileId = bass?.AudioFileId, KeysAudioFileId = keys?.AudioFileId,
                Engine = Clip($"{notes.Engine} {semitones:+0;-0}st", 64),
            });

        // "Song - in A major (+2).mp3" reads better in the file list than the AI service's output names.
        var baseName = Clip(Path.GetFileNameWithoutExtension(input.FileName), 180);
        var label = (key != null ? $"in {key.KeyName} " : "") + $"({semitones:+0;-0})";
        song.FileName = $"{baseName} - {label}.{song.FileExtension}";
        song.DurationSeconds ??= input.DurationSeconds;
        foreach (var part in new[] { bass, keys })
            if (part != null) part.FileName = $"{baseName} - {(part == bass ? "bass" : "keyboard")} {label}.{part.FileExtension}";

        db.SongVersions.Add(new SongVersion
        {
            ProjectId = job.ProjectId, SourceAudioFileId = input.AudioFileId, AudioFileId = song.AudioFileId,
            Semitones = semitones, KeyName = key?.KeyName ?? "", JobId = job.JobId,
        });
    }

    private static string Clip(string s, int max) => s.Length > max ? s[..max] : s;

    private static double? GetDouble(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
}
