using System.Buffers;
using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Api.Controllers;

public record InitUploadRequest(Guid ProjectId, [Required, MaxLength(260)] string FileName, [Range(1, long.MaxValue)] long SizeBytes, string? Category);

public static class AudioFormats
{
    public static readonly Dictionary<string, string> Mime = new(StringComparer.OrdinalIgnoreCase)
    {
        ["mp3"] = "audio/mpeg", ["wav"] = "audio/wav", ["flac"] = "audio/flac", ["ogg"] = "audio/ogg", ["opus"] = "audio/ogg",
        ["m4a"] = "audio/mp4", ["aac"] = "audio/aac", ["aiff"] = "audio/aiff", ["aif"] = "audio/aiff", ["webm"] = "audio/webm",
    };

    /// <summary>Validates the file signature (magic bytes) so renamed non-audio files are rejected.</summary>
    public static bool SignatureMatches(string ext, byte[] h)
    {
        bool At(int offset, string ascii) => h.Length >= offset + ascii.Length && ascii.Select((c, i) => h[offset + i] == (byte)c).All(x => x);
        return ext.ToLowerInvariant() switch
        {
            "wav" => At(0, "RIFF") && At(8, "WAVE") || At(0, "RF64"),
            "mp3" => At(0, "ID3") || (h.Length > 1 && h[0] == 0xFF && (h[1] & 0xE0) == 0xE0),
            "flac" => At(0, "fLaC"),
            "ogg" or "opus" => At(0, "OggS"),
            "m4a" => At(4, "ftyp"),
            "aac" => At(4, "ftyp") || (h.Length > 1 && h[0] == 0xFF && (h[1] & 0xF6) == 0xF0) || At(0, "ID3"),
            "aiff" or "aif" => At(0, "FORM") && (At(8, "AIFF") || At(8, "AIFC")),
            "webm" => h.Length > 3 && h[0] == 0x1A && h[1] == 0x45 && h[2] == 0xDF && h[3] == 0xA3,
            _ => false,
        };
    }
}

/// <summary>Chunked uploads straight into SQL Server (AudioData.WRITE appends); nothing is written to server folders.</summary>
[ApiController]
[Authorize]
[Route("api/uploads")]
public class UploadsController(AppDbContext db, IAudioStorage storage, PlanService plans, JobService jobs, AuditService audit, IConfiguration config) : ControllerBase
{
    private int ChunkSize => config.GetValue("Uploads:ChunkSizeBytes", 4 * 1024 * 1024);

    [HttpPost]
    public async Task<IActionResult> Init(InitUploadRequest req)
    {
        var uid = User.UserId();
        var project = await db.MusicProjects.FirstOrDefaultAsync(p => p.ProjectId == req.ProjectId && p.UserId == uid)
            ?? throw new ApiException(404, "Project not found.");
        var ext = Path.GetExtension(req.FileName).TrimStart('.').ToLowerInvariant();
        if (!AudioFormats.Mime.TryGetValue(ext, out var mime))
            return BadRequest(new { error = $"Unsupported format '.{ext}'. Supported: {string.Join(", ", AudioFormats.Mime.Keys)}." });
        var globalMax = config.GetValue("Uploads:MaxFileSizeMb", 2048) * 1024L * 1024L;
        if (req.SizeBytes > globalMax) return StatusCode(413, new { error = "File exceeds the server upload limit." });

        var category = Enum.TryParse<AudioCategory>(req.Category ?? "Original", true, out var c) ? c : AudioCategory.Original;
        if (category is not (AudioCategory.Original or AudioCategory.Recording)) category = AudioCategory.Original;
        await plans.EnsureCanUploadAsync(uid, req.SizeBytes, countsAsUpload: category == AudioCategory.Original);

        var file = new AudioFile
        {
            UserId = uid, ProjectId = project.ProjectId, FileName = Path.GetFileName(req.FileName), FileExtension = ext, MimeType = mime,
            ExpectedSizeBytes = req.SizeBytes, AudioCategory = category, ProcessingStatus = ProcessingStatus.Uploading,
        };
        db.AudioFiles.Add(file);
        await db.SaveChangesAsync();
        await storage.InitializeEmptyAsync(file.AudioFileId, HttpContext.RequestAborted);
        return Ok(new { file.AudioFileId, chunkSize = ChunkSize });
    }

    [HttpPut("{id:guid}/chunks")]
    [RequestSizeLimit(64 * 1024 * 1024)]
    public async Task<IActionResult> Chunk(Guid id, [FromQuery] long offset)
    {
        var file = await db.AudioFiles.AsNoTracking().FirstOrDefaultAsync(a => a.AudioFileId == id && a.UserId == User.UserId());
        if (file == null) return NotFound(new { error = "Upload not found." });
        if (file.ProcessingStatus != ProcessingStatus.Uploading) return Conflict(new { error = "Upload already completed." });
        if (offset != file.FileSizeBytes) return Conflict(new { error = "Unexpected offset.", expectedOffset = file.FileSizeBytes });

        var buffer = ArrayPool<byte>.Shared.Rent(ChunkSize + 1);
        try
        {
            var total = 0;
            int read;
            while ((read = await Request.Body.ReadAsync(buffer.AsMemory(total, ChunkSize + 1 - total), HttpContext.RequestAborted)) > 0)
            {
                total += read;
                if (total > ChunkSize)
                    return StatusCode(413, new { error = $"Chunks must be at most {ChunkSize} bytes." });
            }
            if (total == 0) return BadRequest(new { error = "Empty chunk." });
            if (offset + total > file.ExpectedSizeBytes) return BadRequest(new { error = "Chunk exceeds declared file size." });
            var newSize = await storage.AppendChunkAsync(id, offset, buffer, total, HttpContext.RequestAborted);
            if (newSize == null)
            {
                var current = await db.AudioFiles.AsNoTracking().Where(a => a.AudioFileId == id).Select(a => a.FileSizeBytes).FirstAsync();
                return Conflict(new { error = "Offset mismatch.", expectedOffset = current });
            }
            return Ok(new { received = newSize });
        }
        finally { ArrayPool<byte>.Shared.Return(buffer); }
    }

    [HttpPost("{id:guid}/complete")]
    public async Task<IActionResult> Complete(Guid id)
    {
        var uid = User.UserId();
        var file = await db.AudioFiles.FirstOrDefaultAsync(a => a.AudioFileId == id && a.UserId == uid);
        if (file == null) return NotFound(new { error = "Upload not found." });
        if (file.ProcessingStatus != ProcessingStatus.Uploading) return Ok(file);
        if (file.FileSizeBytes != file.ExpectedSizeBytes)
            return BadRequest(new { error = $"Upload incomplete: received {file.FileSizeBytes} of {file.ExpectedSizeBytes} bytes." });

        var header = await storage.ReadHeaderAsync(id, 16, HttpContext.RequestAborted);
        if (!AudioFormats.SignatureMatches(file.FileExtension, header))
        {
            file.ProcessingStatus = ProcessingStatus.Failed;
            await db.SaveChangesAsync();
            await storage.ClearAsync(id, HttpContext.RequestAborted);
            await audit.LogAsync(uid, "upload.rejected", "AudioFile", id.ToString(), "signature mismatch");
            return BadRequest(new { error = "The file content does not match its audio format." });
        }

        file.Sha256 = await storage.ComputeSha256Async(id, HttpContext.RequestAborted);
        file.ProcessingStatus = ProcessingStatus.Completed;
        file.UpdatedAt = DateTime.UtcNow;
        var project = await db.MusicProjects.FirstAsync(p => p.ProjectId == file.ProjectId);
        if (file.AudioCategory == AudioCategory.Original && project.OriginalAudioFileId == null)
            project.OriginalAudioFileId = file.AudioFileId;
        db.AudioFileVersions.Add(new AudioFileVersion
        {
            AudioFileId = file.AudioFileId, VersionNumber = 1, StoredAudioFileId = file.AudioFileId,
            FileSizeBytes = file.FileSizeBytes, VersionDescription = file.AudioCategory == AudioCategory.Recording ? "Recorded vocal" : "Original upload",
        });
        project.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await audit.LogAsync(uid, "upload.complete", "AudioFile", id.ToString(), $"{file.FileName} {file.FileSizeBytes} bytes");

        // Automatic audio analysis (metadata, BPM, key, time signature, chords).
        AudioProcessingJob? job = null;
        try { job = await jobs.CreateAsync(uid, file.ProjectId, file.AudioFileId, JobType.Analyze, new() { ["advancedChords"] = (await plans.GetPlanAsync(uid)).AdvancedChords }); }
        catch (ApiException) { /* quota exhausted: file is stored, analysis can be run later */ }
        return Ok(new { file, analysisJobId = job?.JobId });
    }

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Abort(Guid id)
    {
        var file = await db.AudioFiles.FirstOrDefaultAsync(a => a.AudioFileId == id && a.UserId == User.UserId() && a.ProcessingStatus == ProcessingStatus.Uploading);
        if (file == null) return NotFound();
        db.AudioFiles.Remove(file);
        await db.SaveChangesAsync();
        return NoContent();
    }
}

[ApiController]
[Authorize]
[Route("api/audio")]
public class AudioController(AppDbContext db, IAudioStorage storage, AuditService audit) : ControllerBase
{
    private async Task<AudioFile> OwnedAsync(Guid id) =>
        await db.AudioFiles.AsNoTracking().FirstOrDefaultAsync(a => a.AudioFileId == id && a.UserId == User.UserId())
        ?? throw new ApiException(404, "Audio file not found.");

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id) => Ok(await OwnedAsync(id));

    /// <summary>Streams audio from SQL Server with HTTP range support (seeking in players).</summary>
    [HttpGet("{id:guid}/stream")]
    public Task Stream(Guid id) => SendAsync(id, inline: true);

    [HttpGet("{id:guid}/download")]
    public Task Download(Guid id) => SendAsync(id, inline: false);

    private async Task SendAsync(Guid id, bool inline)
    {
        var file = await OwnedAsync(id);
        if (file.ProcessingStatus != ProcessingStatus.Completed) throw new ApiException(409, "Audio is not ready.");
        var total = file.FileSizeBytes;
        long start = 0, end = total - 1;
        Response.Headers.AcceptRanges = "bytes";
        Response.Headers.ETag = $"\"{file.Sha256 ?? file.AudioFileId.ToString("N")}\"";
        Response.Headers.CacheControl = "private, max-age=3600";
        var cd = new ContentDispositionHeaderValue(inline ? "inline" : "attachment");
        cd.SetHttpFileName(file.FileName);
        Response.Headers.ContentDisposition = cd.ToString();
        Response.ContentType = file.MimeType;

        var range = Request.Headers.Range.ToString();
        if (!string.IsNullOrEmpty(range) && range.StartsWith("bytes="))
        {
            var spec = range[6..].Split(',')[0].Split('-');
            if (spec[0] == "" && long.TryParse(spec[1], out var suffix)) { start = Math.Max(0, total - suffix); }
            else
            {
                if (!long.TryParse(spec[0], out start)) start = 0;
                if (spec.Length > 1 && long.TryParse(spec[1], out var e)) end = Math.Min(e, total - 1);
            }
            if (start >= total || start > end)
            {
                Response.StatusCode = 416;
                Response.Headers.ContentRange = $"bytes */{total}";
                return;
            }
            Response.StatusCode = 206;
            Response.Headers.ContentRange = $"bytes {start}-{end}/{total}";
        }
        var length = end - start + 1;
        Response.ContentLength = length;
        if (HttpMethods.IsHead(Request.Method)) return;
        await using var s = await storage.OpenReadAsync(id, start, length, HttpContext.RequestAborted);
        await s.CopyToAsync(Response.Body, 81920, HttpContext.RequestAborted);
        if (!inline) await audit.LogAsync(User.UserId(), "audio.download", "AudioFile", id.ToString());
    }

    [HttpGet("{id:guid}/versions")]
    public async Task<IActionResult> Versions(Guid id)
    {
        var f = await OwnedAsync(id);
        var root = f.SourceAudioFileId ?? f.AudioFileId;
        return Ok(await db.AudioFileVersions.Where(v => v.AudioFileId == root).OrderBy(v => v.VersionNumber).ToListAsync());
    }

    /// <summary>Deletes a processed file. Original uploads are preserved; delete the project to remove them.</summary>
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id)
    {
        var f = await OwnedAsync(id);
        if (f.AudioCategory == AudioCategory.Original)
            return Conflict(new { error = "Original uploads are preserved. Delete the project to remove them." });
        if (await db.AudioProcessingJobs.AnyAsync(j => j.InputAudioFileId == id && (j.Status == JobStatus.Running || j.Status == JobStatus.Queued)))
            return Conflict(new { error = "This file is being processed." });
        await db.InTransactionAsync(async () => {
        if (db.Database.IsRelational()) await storage.ClearAsync(id, HttpContext.RequestAborted);
        await db.AudioStems.Where(s => s.AudioFileId == id).ExecuteDeleteAsync();
        await db.AudioFileVersions.Where(v => v.StoredAudioFileId == id || v.AudioFileId == id).ExecuteDeleteAsync();
        await db.DetectedChords.Where(c => c.AudioFileId == id).ExecuteDeleteAsync();
        await db.MusicalKeys.Where(c => c.AudioFileId == id).ExecuteDeleteAsync();
        await db.LyricsTranscriptions.Where(c => c.AudioFileId == id).ExecuteDeleteAsync();
        await db.NoteTranscriptions.Where(c => c.AudioFileId == id).ExecuteDeleteAsync();
        await db.MasteringProjects.Where(m => m.OutputAudioFileId == id || m.InputAudioFileId == id).ExecuteDeleteAsync();
        await db.AudioProcessingJobs.Where(j => j.InputAudioFileId == id).ExecuteDeleteAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM dbo.AudioFiles WHERE AudioFileId = {id}");
        });
        await audit.LogAsync(User.UserId(), "audio.delete", "AudioFile", id.ToString(), f.FileName);
        return NoContent();
    }
}

[ApiController]
[Authorize]
[Route("api/jobs")]
public class JobsController(AppDbContext db, IJobNotifier notifier) : ControllerBase
{
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id) =>
        Ok(await db.AudioProcessingJobs.FirstOrDefaultAsync(j => j.JobId == id && j.UserId == User.UserId()) ?? throw new ApiException(404, "Job not found."));

    [HttpPost("{id:guid}/retry")]
    public async Task<IActionResult> Retry(Guid id)
    {
        var job = await db.AudioProcessingJobs.FirstOrDefaultAsync(j => j.JobId == id && j.UserId == User.UserId()) ?? throw new ApiException(404, "Job not found.");
        if (job.Status is not (JobStatus.Failed or JobStatus.Cancelled)) return Conflict(new { error = "Only failed or cancelled jobs can be retried." });
        job.Status = JobStatus.Queued; job.Attempts = 0; job.ErrorMessage = null; job.Progress = 0; job.NextAttemptAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await notifier.NotifyAsync(job);
        return Ok(job);
    }

    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id)
    {
        var n = await db.AudioProcessingJobs.Where(j => j.JobId == id && j.UserId == User.UserId() && j.Status == JobStatus.Queued)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, JobStatus.Cancelled));
        return n == 0 ? Conflict(new { error = "Only queued jobs can be cancelled." }) : Ok();
    }
}
