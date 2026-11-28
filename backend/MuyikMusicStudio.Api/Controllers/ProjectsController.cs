using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Api.Controllers;

public record ProjectRequest([Required, MaxLength(200)] string Title, [MaxLength(200)] string? Artist, [MaxLength(2000)] string? Description);
public record CreateJobRequest([Required] string JobType, Guid AudioFileId, Dictionary<string, object?>? Parameters);
public record LoopRequest([Required, MaxLength(120)] string Name, [Range(0, 86400)] double StartSeconds, [Range(0, 86400)] double EndSeconds, [Range(25, 300)] double TempoPercent);
public record PracticeSessionRequest([Range(0, 86400)] int DurationSeconds, double TempoPercent, int TransposeSemitones, [MaxLength(2000)] string? Notes);
public record LyricsUpdateRequest([Required] string Text, string? SegmentsJson, [MaxLength(16)] string? Language);
public record MasteringRequest(Guid AudioFileId, [Required] string Preset, Dictionary<string, object?>? Settings, string ExportFormat = "wav", string Quality = "standard");

[ApiController]
[Authorize]
[Route("api/projects")]
public class ProjectsController(AppDbContext db, PlanService plans, JobService jobs, AuditService audit) : ControllerBase
{
    private async Task<MusicProject> OwnedAsync(Guid id) =>
        await db.MusicProjects.FirstOrDefaultAsync(p => p.ProjectId == id && p.UserId == User.UserId())
        ?? throw new ApiException(404, "Project not found.");

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var uid = User.UserId();
        var list = await db.MusicProjects.Where(p => p.UserId == uid).OrderByDescending(p => p.UpdatedAt)
            .Select(p => new
            {
                p.ProjectId, p.Title, p.Artist, p.Bpm, p.KeyName, p.TimeSignature, p.DurationSeconds, p.CreatedAt, p.UpdatedAt, p.OriginalAudioFileId,
                stemCount = db.AudioStems.Count(s => s.ProjectId == p.ProjectId),
                storageBytes = db.AudioFiles.Where(a => a.ProjectId == p.ProjectId).Sum(a => (long?)a.FileSizeBytes) ?? 0,
            }).ToListAsync();
        return Ok(list);
    }

    [HttpPost]
    public async Task<IActionResult> Create(ProjectRequest req)
    {
        await plans.EnsureCanCreateProjectAsync(User.UserId());
        var p = new MusicProject { UserId = User.UserId(), Title = req.Title.Trim(), Artist = req.Artist?.Trim(), Description = req.Description };
        db.MusicProjects.Add(p);
        await db.SaveChangesAsync();
        await audit.LogAsync(p.UserId, "project.create", "MusicProject", p.ProjectId.ToString());
        return Ok(p);
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var p = await OwnedAsync(id);
        var files = await db.AudioFiles.Where(a => a.ProjectId == id).OrderBy(a => a.CreatedAt).ToListAsync();
        var stems = await db.AudioStems.Where(s => s.ProjectId == id).OrderBy(s => s.CreatedAt).ToListAsync();
        var key = await db.MusicalKeys.Where(k => k.ProjectId == id && k.AudioFileId == p.OriginalAudioFileId).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync();
        var recentJobs = await db.AudioProcessingJobs.Where(j => j.ProjectId == id).OrderByDescending(j => j.CreatedAt).Take(30).ToListAsync();
        return Ok(new { project = p, files, stems, key, jobs = recentJobs });
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, ProjectRequest req)
    {
        var p = await OwnedAsync(id);
        p.Title = req.Title.Trim(); p.Artist = req.Artist?.Trim(); p.Description = req.Description; p.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Ok(p);
    }

    /// <summary>Deletes a project and all its audio. Audio binary data is cleared first, then rows are removed in one transaction.</summary>
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id)
    {
        var p = await OwnedAsync(id);
        if (await db.AudioProcessingJobs.AnyAsync(j => j.ProjectId == id && j.Status == JobStatus.Running))
            return Conflict(new { error = "Wait for running jobs to finish before deleting this project." });
        var fileIds = await db.AudioFiles.Where(a => a.ProjectId == id).Select(a => a.AudioFileId).ToListAsync();
        await db.InTransactionAsync(async () => {
        if (db.Database.IsRelational())
            await db.AudioFileContents.Where(c => fileIds.Contains(c.AudioFileId)).ExecuteUpdateAsync(s => s.SetProperty(c => c.AudioData, (byte[]?)null));
        await db.AudioFileVersions.Where(v => fileIds.Contains(v.AudioFileId) || fileIds.Contains(v.StoredAudioFileId)).ExecuteDeleteAsync();
        await db.AudioStems.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.DetectedChords.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.MusicalKeys.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.LyricsTranscriptions.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.NoteTranscriptions.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.MasteringProjects.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.AudioProcessingJobs.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.SavedLoops.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        await db.PracticeSessions.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
        p.OriginalAudioFileId = null;
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM dbo.AudioFiles WHERE ProjectId = {id}");
        await db.MusicProjects.Where(x => x.ProjectId == id).ExecuteDeleteAsync();
        });
        await audit.LogAsync(User.UserId(), "project.delete", "MusicProject", id.ToString(), $"files={fileIds.Count}");
        return NoContent();
    }

    // ------------------------------------------------------------- jobs

    [HttpGet("{id:guid}/jobs")]
    public async Task<IActionResult> Jobs(Guid id)
    {
        await OwnedAsync(id);
        return Ok(await db.AudioProcessingJobs.Where(j => j.ProjectId == id).OrderByDescending(j => j.CreatedAt).Take(100).ToListAsync());
    }

    [HttpPost("{id:guid}/jobs")]
    public async Task<IActionResult> CreateJob(Guid id, CreateJobRequest req)
    {
        await OwnedAsync(id);
        if (!Enum.TryParse<JobType>(req.JobType, true, out var type)) return BadRequest(new { error = "Unknown job type." });
        if (type == JobType.Master) return BadRequest(new { error = "Use the mastering endpoint." });
        var job = await jobs.CreateAsync(User.UserId(), id, req.AudioFileId, type, req.Parameters);
        await audit.LogAsync(User.UserId(), "job.create", "AudioProcessingJob", job.JobId.ToString(), type.ToString());
        return Ok(job);
    }

    /// <summary>Batch processing (Studio plan): run one job type over several audio files.</summary>
    [HttpPost("{id:guid}/jobs/batch")]
    public async Task<IActionResult> Batch(Guid id, [FromBody] BatchJobRequest req)
    {
        await OwnedAsync(id);
        var plan = await plans.GetPlanAsync(User.UserId());
        if (!plan.BatchProcessing) return StatusCode(403, new { error = $"Batch processing is not included in the {plan.Name} plan." });
        if (!Enum.TryParse<JobType>(req.JobType, true, out var type) || type == JobType.Master) return BadRequest(new { error = "Invalid job type." });
        var created = new List<AudioProcessingJob>();
        foreach (var fid in req.AudioFileIds.Distinct().Take(50))
            created.Add(await jobs.CreateAsync(User.UserId(), id, fid, type, req.Parameters));
        return Ok(created);
    }

    // ------------------------------------------------------------- music intelligence

    [HttpGet("{id:guid}/chords")]
    public async Task<IActionResult> Chords(Guid id, Guid? audioFileId)
    {
        var p = await OwnedAsync(id);
        var fid = audioFileId ?? p.OriginalAudioFileId;
        var chords = await db.DetectedChords.Where(c => c.ProjectId == id && c.AudioFileId == fid).OrderBy(c => c.OrderIndex).ToListAsync();
        var key = await db.MusicalKeys.Where(k => k.ProjectId == id && k.AudioFileId == fid).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync();
        return Ok(new { key, chords, progression = ChordTheory.SummarizeProgression(chords, key) });
    }

    /// <summary>Keyboard and bass notes; 204 until a TranscribeNotes job has completed.</summary>
    [HttpGet("{id:guid}/notes")]
    public async Task<IActionResult> Notes(Guid id, Guid? audioFileId)
    {
        var p = await OwnedAsync(id);
        var fid = audioFileId ?? p.OriginalAudioFileId;
        var n = await db.NoteTranscriptions.Where(x => x.ProjectId == id && x.AudioFileId == fid).OrderByDescending(x => x.CreatedAt).FirstOrDefaultAsync();
        if (n == null) return NoContent();
        // The user may have deleted a part's audio since; only offer what can still be played.
        var playable = await db.AudioFiles.Where(a => (a.AudioFileId == n.BassAudioFileId || a.AudioFileId == n.KeysAudioFileId) && a.ProcessingStatus == ProcessingStatus.Completed)
            .Select(a => a.AudioFileId).ToListAsync();
        Guid? Playable(Guid? x) => x is Guid g && playable.Contains(g) ? g : null;
        return Ok(new
        {
            n.NoteTranscriptionId, n.AudioFileId, n.Engine, n.CreatedAt, notes = JsonSerializer.Deserialize<JsonElement>(n.NotesJson),
            bassAudioFileId = Playable(n.BassAudioFileId), keysAudioFileId = Playable(n.KeysAudioFileId),
        });
    }

    /// <summary>The detected notes as an Excel workbook: Time | Bass notes | Piano/Keyboard notes.</summary>
    [HttpGet("{id:guid}/notes/export")]
    public async Task<IActionResult> ExportNotes(Guid id, Guid? audioFileId)
    {
        var p = await OwnedAsync(id);
        var fid = audioFileId ?? p.OriginalAudioFileId;
        var n = await db.NoteTranscriptions.Where(x => x.ProjectId == id && x.AudioFileId == fid).OrderByDescending(x => x.CreatedAt).FirstOrDefaultAsync();
        if (n == null) return NotFound(new { error = "The notes of this song have not been detected yet." });
        var key = await db.MusicalKeys.Where(k => k.ProjectId == id && k.AudioFileId == fid).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync();
        return File(NotesExporter.Xlsx(n.NotesJson, NotesExporter.UsesFlats(key)), NotesExporter.Mime, $"{SafeName(p.Title)} - notes.xlsx");
    }

    // ------------------------------------------------------------- practice

    [HttpGet("{id:guid}/loops")]
    public async Task<IActionResult> Loops(Guid id)
    {
        await OwnedAsync(id);
        return Ok(await db.SavedLoops.Where(l => l.ProjectId == id && l.UserId == User.UserId()).OrderBy(l => l.StartSeconds).ToListAsync());
    }

    [HttpPost("{id:guid}/loops")]
    public async Task<IActionResult> AddLoop(Guid id, LoopRequest req)
    {
        await OwnedAsync(id);
        if (req.EndSeconds <= req.StartSeconds) return BadRequest(new { error = "Loop end must be after loop start." });
        var loop = new SavedLoop { ProjectId = id, UserId = User.UserId(), Name = req.Name.Trim(), StartSeconds = req.StartSeconds, EndSeconds = req.EndSeconds, TempoPercent = req.TempoPercent };
        db.SavedLoops.Add(loop);
        await db.SaveChangesAsync();
        return Ok(loop);
    }

    [HttpDelete("{id:guid}/loops/{loopId:guid}")]
    public async Task<IActionResult> DeleteLoop(Guid id, Guid loopId)
    {
        await OwnedAsync(id);
        await db.SavedLoops.Where(l => l.SavedLoopId == loopId && l.ProjectId == id && l.UserId == User.UserId()).ExecuteDeleteAsync();
        return NoContent();
    }

    [HttpGet("{id:guid}/practice-sessions")]
    public async Task<IActionResult> Sessions(Guid id)
    {
        await OwnedAsync(id);
        return Ok(await db.PracticeSessions.Where(s => s.ProjectId == id && s.UserId == User.UserId()).OrderByDescending(s => s.StartedAt).Take(50).ToListAsync());
    }

    [HttpPost("{id:guid}/practice-sessions")]
    public async Task<IActionResult> AddSession(Guid id, PracticeSessionRequest req)
    {
        await OwnedAsync(id);
        var s = new PracticeSession
        {
            ProjectId = id, UserId = User.UserId(), DurationSeconds = req.DurationSeconds, TempoPercent = req.TempoPercent,
            TransposeSemitones = req.TransposeSemitones, Notes = req.Notes, StartedAt = DateTime.UtcNow.AddSeconds(-req.DurationSeconds),
        };
        db.PracticeSessions.Add(s);
        await db.SaveChangesAsync();
        return Ok(s);
    }

    // ------------------------------------------------------------- lyrics

    [HttpGet("{id:guid}/lyrics")]
    public async Task<IActionResult> Lyrics(Guid id)
    {
        await OwnedAsync(id);
        return Ok(await db.LyricsTranscriptions.Where(l => l.ProjectId == id).OrderByDescending(l => l.UpdatedAt).FirstOrDefaultAsync());
    }

    [HttpPut("{id:guid}/lyrics")]
    public async Task<IActionResult> UpdateLyrics(Guid id, LyricsUpdateRequest req)
    {
        var p = await OwnedAsync(id);
        var l = await db.LyricsTranscriptions.Where(x => x.ProjectId == id).OrderByDescending(x => x.UpdatedAt).FirstOrDefaultAsync();
        if (l == null)
        {
            if (p.OriginalAudioFileId == null) return BadRequest(new { error = "Upload audio first." });
            l = new LyricsTranscription { ProjectId = id, AudioFileId = p.OriginalAudioFileId.Value, Engine = "manual" };
            db.LyricsTranscriptions.Add(l);
        }
        if (req.SegmentsJson != null)
        {
            try { JsonDocument.Parse(req.SegmentsJson); } catch { return BadRequest(new { error = "SegmentsJson is not valid JSON." }); }
            l.SegmentsJson = req.SegmentsJson;
        }
        l.Text = req.Text; l.Language = req.Language ?? l.Language; l.IsEdited = true; l.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Ok(l);
    }

    [HttpGet("{id:guid}/lyrics/export")]
    public async Task<IActionResult> ExportLyrics(Guid id, [FromQuery] string format = "txt")
    {
        var p = await OwnedAsync(id);
        var l = await db.LyricsTranscriptions.Where(x => x.ProjectId == id).OrderByDescending(x => x.UpdatedAt).FirstOrDefaultAsync();
        if (l == null) return NotFound(new { error = "No lyrics yet." });
        var (data, mime, ext) = LyricsExporter.Export(format, p.Title, l.Text);
        return File(data, mime, $"{SafeName(p.Title)} - lyrics.{ext}");
    }

    // ------------------------------------------------------------- mastering

    [HttpGet("{id:guid}/mastering")]
    public async Task<IActionResult> Mastering(Guid id)
    {
        await OwnedAsync(id);
        return Ok(await db.MasteringProjects.Where(m => m.ProjectId == id).OrderByDescending(m => m.CreatedAt).ToListAsync());
    }

    [HttpPost("{id:guid}/mastering")]
    public async Task<IActionResult> Master(Guid id, MasteringRequest req)
    {
        await OwnedAsync(id);
        if (!MasteringPresets.All.Contains(req.Preset)) return BadRequest(new { error = "Unknown preset." });
        if (!new[] { "wav", "mp3", "flac" }.Contains(req.ExportFormat)) return BadRequest(new { error = "Export format must be wav, mp3 or flac." });
        var parameters = new Dictionary<string, object?>
        {
            ["preset"] = req.Preset, ["format"] = req.ExportFormat, ["quality"] = req.Quality, ["settings"] = req.Settings ?? new(),
        };
        var job = await jobs.CreateAsync(User.UserId(), id, req.AudioFileId, JobType.Master, parameters);
        var mp = new MasteringProject
        {
            UserId = User.UserId(), ProjectId = id, InputAudioFileId = req.AudioFileId, JobId = job.JobId, Preset = req.Preset,
            ExportFormat = req.ExportFormat, SettingsJson = JsonSerializer.Serialize(parameters),
        };
        db.MasteringProjects.Add(mp);
        await db.SaveChangesAsync();
        return Ok(new { masteringProject = mp, job });
    }

    // ------------------------------------------------------------- versions

    [HttpGet("{id:guid}/versions")]
    public async Task<IActionResult> Versions(Guid id)
    {
        var p = await OwnedAsync(id);
        if (p.OriginalAudioFileId == null) return Ok(Array.Empty<object>());
        return Ok(await db.AudioFileVersions.Where(v => v.AudioFileId == p.OriginalAudioFileId).OrderBy(v => v.VersionNumber).ToListAsync());
    }

    internal static string SafeName(string s) => string.Concat(s.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
}

public record BatchJobRequest([Required] string JobType, [Required] List<Guid> AudioFileIds, Dictionary<string, object?>? Parameters);

public static class MasteringPresets
{
    public static readonly string[] All = ["gospel-worship", "contemporary-gospel", "african-gospel-highlife", "jazz", "pop", "acoustic", "classical"];
}
