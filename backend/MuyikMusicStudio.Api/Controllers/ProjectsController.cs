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
                versions = db.SongVersions.Where(v => v.ProjectId == p.ProjectId).OrderBy(v => v.Semitones).Select(v => new { v.AudioFileId, v.Semitones, v.KeyName }).ToList(),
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
        await db.SongVersions.Where(s => s.ProjectId == id).ExecuteDeleteAsync();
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

    /// <summary>A printable chord sheet (Word): the chords above the transcribed lyrics, or a bar-by-bar chart without lyrics.
    /// <c>source = "audio"</c> uses the stored chord chart of the audio file; <c>"played"</c> takes the chords named from the
    /// played notes, which the Chord Tutor computes, in <c>chords</c>.</summary>
    [HttpPost("{id:guid}/chord-sheet")]
    public async Task<IActionResult> ChordSheetDocx(Guid id, ChordSheetRequest req)
    {
        var p = await OwnedAsync(id);
        var fid = req.AudioFileId ?? p.OriginalAudioFileId;
        if (fid == null) return BadRequest(new { error = "Upload the song first." });
        if (!await db.AudioFiles.AnyAsync(a => a.AudioFileId == fid && a.ProjectId == id)) return NotFound(new { error = "Audio file not found." });

        List<SheetChord> chords;
        string source;
        switch (req.Source?.ToLowerInvariant())
        {
            case "audio":
                chords = (await db.DetectedChords.Where(c => c.ProjectId == id && c.AudioFileId == fid).OrderBy(c => c.OrderIndex).ToListAsync())
                    .Select(c => new SheetChord(c.StartSeconds, c.EndSeconds, c.ChordName)).ToList();
                source = "Audio chords (detected from the recording)";
                break;
            case "played":
                if (req.Chords is not { Count: > 0 and <= 20000 } list) return BadRequest(new { error = "Send the played chords (1 to 20000)." });
                chords = list.Select(c => new SheetChord(c.Start, c.End, (c.Name ?? "").Length > 40 ? c.Name![..40] : c.Name ?? "")).ToList();
                source = "Played chords (named from the notes the bass and keyboard players play)";
                break;
            default:
                return BadRequest(new { error = "Source must be audio or played." });
        }
        chords = ChordSheet.Simplify(chords, Math.Clamp(req.MinSeconds, 0, 4));
        if (chords.Count == 0) return NotFound(new { error = "No chords have been detected for this song yet." });

        // Lyrics belong to the song, so a key version (same tempo) uses the original's.
        var lyrics = await db.LyricsTranscriptions.Where(l => l.ProjectId == id).OrderByDescending(l => l.UpdatedAt).FirstOrDefaultAsync();
        var segments = ChordSheet.Segments(lyrics?.SegmentsJson);
        var key = await db.MusicalKeys.Where(k => k.ProjectId == id && k.AudioFileId == fid).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync();
        var version = await db.SongVersions.FirstOrDefaultAsync(v => v.ProjectId == id && v.AudioFileId == fid);
        string? from = null;
        if (version != null)
            from = (await db.MusicalKeys.Where(k => k.AudioFileId == version.SourceAudioFileId).OrderByDescending(k => k.DetectedAt).Select(k => k.KeyName).FirstOrDefaultAsync())
                is { } original ? $" ({version.Semitones:+0;-0} from {original})" : $" ({version.Semitones:+0;-0} semitones)";
        var beats = int.TryParse(p.TimeSignature?.Split('/')[0], out var b) && b is > 0 and <= 16 ? b : 4;
        double? bar = p.Bpm is > 20 and < 400 ? beats * 60.0 / p.Bpm.Value : null;

        var facts = new List<string>();
        if (key != null) facts.Add($"Key: {ChordSheet.Clean(key.KeyName)}{from}");
        if (p.Bpm != null) facts.Add($"{Math.Round(p.Bpm.Value)} BPM");
        if (p.TimeSignature != null) facts.Add(p.TimeSignature);
        facts.Add(source);
        string? note = segments.Count > 0 ? null
            : lyrics != null && lyrics.Text.Trim() != ""
                ? "The lyrics have no timings (they were edited line by line), so this sheet shows the chords bar by bar. Transcribe the lyrics again to place the chords above the words."
                : "No lyrics have been transcribed for this song yet, so this sheet shows the chords bar by bar. Transcribe the lyrics to print the chords above the words.";
        var title = string.IsNullOrWhiteSpace(p.Artist) ? p.Title : $"{p.Title} — {p.Artist}";
        var docx = ChordSheet.Docx(title, string.Join("  ·  ", facts), ChordSheet.Layout(chords, segments, bar), ChordSheet.Vocabulary(chords), note);
        await audit.LogAsync(User.UserId(), "chord-sheet.export", "MusicProject", id.ToString(), req.Source);
        var keyPart = key != null ? $" - {ChordSheet.Clean(key.KeyName)}" : "";
        return File(docx, ChordSheet.Mime, $"{SafeName(p.Title)}{keyPart} - {(req.Source!.ToLowerInvariant() == "played" ? "played" : "audio")} chord sheet.docx");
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
        MasteringProject? mp = null;
        // Saved together with the job: a worker that finishes the job first would otherwise leave this row "Queued".
        var job = await jobs.CreateAsync(User.UserId(), id, req.AudioFileId, JobType.Master, parameters, j =>
        {
            mp = new MasteringProject
            {
                UserId = User.UserId(), ProjectId = id, InputAudioFileId = req.AudioFileId, JobId = j.JobId, Preset = req.Preset,
                ExportFormat = req.ExportFormat, SettingsJson = JsonSerializer.Serialize(parameters),
            };
            db.MasteringProjects.Add(mp);
        });
        return Ok(new { masteringProject = mp, job });
    }

    // ------------------------------------------------------------- the song in other keys

    /// <summary>The original and every saved key version of the song, plus versions still being made.</summary>
    [HttpGet("{id:guid}/song-versions")]
    public async Task<IActionResult> SongVersions(Guid id)
    {
        var p = await OwnedAsync(id);
        var original = p.OriginalAudioFileId;
        var versions = await db.SongVersions.Where(v => v.ProjectId == id).OrderBy(v => v.Semitones).ToListAsync();
        var audioIds = versions.Select(v => v.AudioFileId).Append(original ?? Guid.Empty).ToList();
        var withNotes = await db.NoteTranscriptions.Where(n => n.ProjectId == id && audioIds.Contains(n.AudioFileId)).Select(n => n.AudioFileId).Distinct().ToListAsync();
        var key = await db.MusicalKeys.Where(k => k.ProjectId == id && k.AudioFileId == original).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync();
        var making = await db.AudioProcessingJobs.Where(j => j.ProjectId == id && j.JobType == JobType.TransposeSong)
            .OrderByDescending(j => j.CreatedAt).Take(10).ToListAsync();
        return Ok(new
        {
            original = original == null ? null : new { audioFileId = original, keyName = key?.KeyName, hasNotes = withNotes.Contains(original.Value) },
            versions = versions.Select(v => new { v.SongVersionId, v.AudioFileId, v.Semitones, v.KeyName, v.CreatedAt, hasNotes = withNotes.Contains(v.AudioFileId) }),
            // Finished jobs are already versions; failed ones stay listed so the user sees why.
            jobs = making.Where(j => j.Status != JobStatus.Completed).Select(j => new { j.JobId, j.Status, j.Progress, j.ErrorMessage, j.ParametersJson, j.CreatedAt }),
        });
    }

    /// <summary>Transposes the original recording (and the separated bass/keyboard parts, when they exist) to another key and
    /// saves the result as a version of this song, with the key, chord chart and played notes moved by the same interval.</summary>
    [HttpPost("{id:guid}/song-versions")]
    public async Task<IActionResult> CreateSongVersion(Guid id, SongVersionRequest req)
    {
        var p = await OwnedAsync(id);
        if (p.OriginalAudioFileId is not Guid original) return BadRequest(new { error = "Upload the song first." });
        if (req.Semitones is < -11 or > 11 or 0) return BadRequest(new { error = "Choose a different key: from 11 semitones down to 11 semitones up." });
        var existing = await db.SongVersions.FirstOrDefaultAsync(v => v.ProjectId == id && v.Semitones == req.Semitones);
        if (existing != null) return Conflict(new { error = $"This song is already saved in {(existing.KeyName == "" ? "that key" : existing.KeyName)}.", audioFileId = existing.AudioFileId });
        var busy = await db.AudioProcessingJobs.Where(j => j.ProjectId == id && j.JobType == JobType.TransposeSong && (j.Status == JobStatus.Queued || j.Status == JobStatus.Running))
            .Select(j => j.ParametersJson).ToListAsync();
        if (busy.Any(json => JsonDocument.Parse(json).RootElement.TryGetProperty("semitones", out var s) && s.GetInt32() == req.Semitones))
            return Conflict(new { error = "This key is already being made." });

        var key = await db.MusicalKeys.Where(k => k.ProjectId == id && k.AudioFileId == original).OrderByDescending(k => k.DetectedAt).FirstOrDefaultAsync();
        var target = key == null ? null : SongTransposer.MoveKey(key.Tonic, key.Mode, req.Semitones)?.Name;
        // The isolated players are moved too, so "hear only the bass / keyboard" keeps working in the new key.
        var notes = await db.NoteTranscriptions.Where(n => n.ProjectId == id && n.AudioFileId == original).OrderByDescending(n => n.CreatedAt).FirstOrDefaultAsync();
        var parts = new List<string>();
        var extra = new List<string>();
        foreach (var (fid, category) in new[] { (notes?.BassAudioFileId, "Bass"), (notes?.KeysAudioFileId, "Keys") })
            if (fid is Guid g && await db.AudioFiles.AnyAsync(a => a.AudioFileId == g && a.ProcessingStatus == ProcessingStatus.Completed))
            {
                extra.Add(g.ToString());
                parts.Add(category);
            }

        var plan = await plans.GetPlanAsync(User.UserId());
        var parameters = new Dictionary<string, object?>
        {
            ["semitones"] = req.Semitones, ["targetKey"] = target, ["parts"] = parts, ["extraAudioFileIds"] = extra,
            ["format"] = "mp3", ["quality"] = plan.MaxExportQuality == "standard" ? "standard" : "high",
        };
        var job = await jobs.CreateAsync(User.UserId(), id, original, JobType.TransposeSong, parameters);
        await audit.LogAsync(User.UserId(), "song-version.create", "MusicProject", id.ToString(), $"{req.Semitones:+0;-0} semitones {target}");
        return Ok(job);
    }

    /// <summary>Deletes one key version: its audio, its parts' audio and everything detected from them. The original is untouched.</summary>
    [HttpDelete("{id:guid}/song-versions/{audioFileId:guid}")]
    public async Task<IActionResult> DeleteSongVersion(Guid id, Guid audioFileId)
    {
        await OwnedAsync(id);
        var v = await db.SongVersions.FirstOrDefaultAsync(x => x.ProjectId == id && x.AudioFileId == audioFileId);
        if (v == null) return NotFound(new { error = "Version not found." });
        var parts = await db.NoteTranscriptions.Where(n => n.AudioFileId == audioFileId).Select(n => new { n.BassAudioFileId, n.KeysAudioFileId }).ToListAsync();
        // Its bass/keyboard parts, and any stems separated from it, go with it.
        var stems = await db.AudioStems.Where(s => s.SourceAudioFileId == audioFileId).Select(s => s.AudioFileId).ToListAsync();
        var ids = parts.SelectMany(x => new[] { x.BassAudioFileId, x.KeysAudioFileId }).OfType<Guid>().Concat(stems).Append(audioFileId).Distinct().ToList();
        if (await db.AudioProcessingJobs.AnyAsync(j => ids.Contains(j.InputAudioFileId) && (j.Status == JobStatus.Running || j.Status == JobStatus.Queued)))
            return Conflict(new { error = "Wait for this version's running jobs to finish before deleting it." });
        await db.InTransactionAsync(async () =>
        {
            if (db.Database.IsRelational())
                await db.AudioFileContents.Where(c => ids.Contains(c.AudioFileId)).ExecuteUpdateAsync(s => s.SetProperty(c => c.AudioData, (byte[]?)null));
            await db.SongVersions.Where(x => x.SongVersionId == v.SongVersionId).ExecuteDeleteAsync();
            await db.AudioFileVersions.Where(x => ids.Contains(x.StoredAudioFileId) || ids.Contains(x.AudioFileId)).ExecuteDeleteAsync();
            await db.AudioStems.Where(x => ids.Contains(x.AudioFileId) || ids.Contains(x.SourceAudioFileId)).ExecuteDeleteAsync();
            await db.DetectedChords.Where(x => ids.Contains(x.AudioFileId)).ExecuteDeleteAsync();
            await db.MusicalKeys.Where(x => ids.Contains(x.AudioFileId)).ExecuteDeleteAsync();
            await db.NoteTranscriptions.Where(x => ids.Contains(x.AudioFileId)).ExecuteDeleteAsync();
            await db.LyricsTranscriptions.Where(x => ids.Contains(x.AudioFileId)).ExecuteDeleteAsync();
            await db.MasteringProjects.Where(x => ids.Contains(x.InputAudioFileId) || (x.OutputAudioFileId != null && ids.Contains(x.OutputAudioFileId.Value))).ExecuteDeleteAsync();
            await db.AudioProcessingJobs.Where(x => ids.Contains(x.InputAudioFileId)).ExecuteDeleteAsync();
            foreach (var fid in ids) await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM dbo.AudioFiles WHERE AudioFileId = {fid}");
        });
        await audit.LogAsync(User.UserId(), "song-version.delete", "MusicProject", id.ToString(), $"{v.Semitones:+0;-0} semitones {v.KeyName}");
        return NoContent();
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

public record SongVersionRequest([Range(-11, 11)] int Semitones);
public record SheetChordDto(double Start, double End, string? Name);
/// <param name="MinSeconds">Chords shorter than this (passing chords) are folded into the chord before; 0 keeps every chord.</param>
public record ChordSheetRequest([Required] string Source, Guid? AudioFileId, List<SheetChordDto>? Chords, double MinSeconds = 0);
public record BatchJobRequest([Required] string JobType, [Required] List<Guid> AudioFileIds, Dictionary<string, object?>? Parameters);

public static class MasteringPresets
{
    public static readonly string[] All = ["gospel-worship", "contemporary-gospel", "african-gospel-highlife", "jazz", "pop", "acoustic", "classical"];
}
