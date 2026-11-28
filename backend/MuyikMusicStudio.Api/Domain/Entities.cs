namespace MuyikMusicStudio.Api.Domain;

public static class Roles
{
    public const string User = "User";
    public const string Admin = "Admin";
}

public enum AudioCategory
{
    Original, LeadVocals, BackingVocals, Vocals, Drums, Bass, ElectricGuitar, AcousticGuitar, Guitar,
    Piano, Keys, Strings, Brass, Other, Instrumental, Mastered, Recording, Processed, Generated, Mixdown, Transformed
}

public enum ProcessingStatus { Uploading, Processing, Completed, Failed }

public enum JobType
{
    Analyze,        // metadata, BPM, key, time signature, chords
    Separate,       // AI stem separation
    Transcribe,     // lyrics transcription
    Transform,      // pitch / tempo rendering
    Master,         // AI mastering
    VocalPitch,     // vocal pitch analysis
    VocalCleanup,   // vocal cleanup
    VocalAlign,     // vocal timing alignment
    Harmony,        // harmony generation
    Mixdown,        // multitrack export
    TranscribeNotes, // note-by-note transcription of the keyboard and bass parts
    TransposeSong   // the song (and the isolated players' audio) moved to another key, saved as a version of the same song
}

public enum JobStatus { Queued, Running, Completed, Failed, Cancelled }

public class User
{
    public Guid UserId { get; set; } = Guid.NewGuid();
    public string Email { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public string Role { get; set; } = Roles.User;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? LastLoginAt { get; set; }
    /// <summary>When the user confirmed they own / are authorised to process the voice used for generated vocals.</summary>
    public DateTime? VoiceConsentAt { get; set; }
    public UserProfile? Profile { get; set; }
    public UserSettings? Settings { get; set; }
    public List<UserSubscription> Subscriptions { get; set; } = new();
}

public class PasswordResetToken
{
    public Guid PasswordResetTokenId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public string TokenHash { get; set; } = "";
    public DateTime ExpiresAt { get; set; }
    public DateTime? UsedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class UserProfile
{
    public Guid UserId { get; set; }
    public string DisplayName { get; set; } = "";
    public string? Bio { get; set; }
    public string? Country { get; set; }
    public string? PrimaryInstrument { get; set; }
    public string? SkillLevel { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class UserSettings
{
    public Guid UserId { get; set; }
    public string Theme { get; set; } = "dark";
    public string DefaultExportFormat { get; set; } = "wav";
    public string ChordDiagramInstrument { get; set; } = "piano";
    public int CountInBars { get; set; } = 1;
    public string MetronomeSound { get; set; } = "click";
    public string PreferredLanguage { get; set; } = "auto";
    public bool EmailNotifications { get; set; } = true;
    public string EditorMode { get; set; } = "simple";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class SubscriptionPlan
{
    public int SubscriptionPlanId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal MonthlyPrice { get; set; }
    public string Currency { get; set; } = "USD";
    public int MaxUploadsPerMonth { get; set; }
    public int MaxProjects { get; set; }
    public long MaxStorageMb { get; set; }
    public int MaxFileSizeMb { get; set; }
    public int MaxProcessingMinutesPerMonth { get; set; }
    /// <summary>2 = vocals/accompaniment, 4 = vocals/drums/bass/other, 6 = adds guitar and piano.</summary>
    public int StemSeparationLevel { get; set; } = 2;
    public bool AdvancedChords { get; set; }
    public bool LyricsTranscription { get; set; }
    public bool Mastering { get; set; }
    public bool VoiceStudio { get; set; }
    public bool BatchProcessing { get; set; }
    public bool PriorityProcessing { get; set; }
    public bool FullPracticeStudio { get; set; }
    /// <summary>Highest export quality: standard (mp3 192), high (mp3 320 / wav 16), studio (wav 24 / flac).</summary>
    public string MaxExportQuality { get; set; } = "standard";
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public class UserSubscription
{
    public Guid UserSubscriptionId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public int SubscriptionPlanId { get; set; }
    public SubscriptionPlan? Plan { get; set; }
    public string Status { get; set; } = "Active";
    public DateTime StartedAt { get; set; } = DateTime.UtcNow;
    public DateTime? EndsAt { get; set; }
    public bool AutoRenew { get; set; } = true;
}

public class Payment
{
    public Guid PaymentId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid? UserSubscriptionId { get; set; }
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "USD";
    public string Provider { get; set; } = "manual";
    public string? ProviderReference { get; set; }
    public string Status { get; set; } = "Pending";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class MusicProject
{
    public Guid ProjectId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public string Title { get; set; } = "";
    public string? Artist { get; set; }
    public string? Description { get; set; }
    public Guid? OriginalAudioFileId { get; set; }
    public double? Bpm { get; set; }
    public string? KeyName { get; set; }
    public string? TimeSignature { get; set; }
    public double? DurationSeconds { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Audio metadata row. The audio bytes live in the same SQL Server row (AudioFiles.AudioData,
/// VARBINARY(MAX) or FILESTREAM) and are mapped through <see cref="AudioFileContent"/> via table splitting
/// so normal queries never pull binary data into memory.</summary>
public class AudioFile
{
    public Guid AudioFileId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid ProjectId { get; set; }
    public string FileName { get; set; } = "";
    public string FileExtension { get; set; } = "";
    public string MimeType { get; set; } = "";
    public long FileSizeBytes { get; set; }
    public long ExpectedSizeBytes { get; set; }
    public double? DurationSeconds { get; set; }
    public int? SampleRate { get; set; }
    public int? BitDepth { get; set; }
    public int? BitRate { get; set; }
    public int? NumberOfChannels { get; set; }
    public AudioCategory AudioCategory { get; set; } = AudioCategory.Original;
    public ProcessingStatus ProcessingStatus { get; set; } = ProcessingStatus.Uploading;
    public Guid? SourceAudioFileId { get; set; }
    public string? Sha256 { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public AudioFileContent? Content { get; set; }
}

public class AudioFileContent
{
    public Guid AudioFileId { get; set; }
    public byte[]? AudioData { get; set; }
}

public class AudioFileVersion
{
    public Guid AudioVersionId { get; set; } = Guid.NewGuid();
    /// <summary>The logical (original) audio file this is a version of.</summary>
    public Guid AudioFileId { get; set; }
    public int VersionNumber { get; set; }
    public string VersionDescription { get; set; } = "";
    /// <summary>Reference to the AudioFiles row that stores this version's binary data.</summary>
    public Guid StoredAudioFileId { get; set; }
    public long FileSizeBytes { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class AudioProcessingJob
{
    public Guid JobId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid ProjectId { get; set; }
    public Guid InputAudioFileId { get; set; }
    public JobType JobType { get; set; }
    public JobStatus Status { get; set; } = JobStatus.Queued;
    public string ParametersJson { get; set; } = "{}";
    public string? ResultJson { get; set; }
    public string? ErrorMessage { get; set; }
    public int Progress { get; set; }
    public int Attempts { get; set; }
    public int MaxAttempts { get; set; } = 3;
    public int Priority { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    public DateTime NextAttemptAt { get; set; } = DateTime.UtcNow;
}

public class AudioStem
{
    public Guid StemId { get; set; } = Guid.NewGuid();
    public Guid ProjectId { get; set; }
    public Guid SourceAudioFileId { get; set; }
    public Guid AudioFileId { get; set; }
    public string StemType { get; set; } = "";
    public string Engine { get; set; } = "";
    public Guid? JobId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class DetectedChord
{
    public long DetectedChordId { get; set; }
    public Guid ProjectId { get; set; }
    public Guid AudioFileId { get; set; }
    public int OrderIndex { get; set; }
    public double StartSeconds { get; set; }
    public double EndSeconds { get; set; }
    public string ChordName { get; set; } = "";
    public string Root { get; set; } = "";
    public string Quality { get; set; } = "";
    public string? Bass { get; set; }
    public double Confidence { get; set; }
}

public class MusicalKey
{
    public Guid MusicalKeyId { get; set; } = Guid.NewGuid();
    public Guid ProjectId { get; set; }
    public Guid AudioFileId { get; set; }
    public string KeyName { get; set; } = "";
    public string Tonic { get; set; } = "";
    public string Mode { get; set; } = "";
    public double Confidence { get; set; }
    public double? Bpm { get; set; }
    public string? TimeSignature { get; set; }
    public string? AlternativesJson { get; set; }
    public DateTime DetectedAt { get; set; } = DateTime.UtcNow;
}

public class LyricsTranscription
{
    public Guid LyricsTranscriptionId { get; set; } = Guid.NewGuid();
    public Guid ProjectId { get; set; }
    public Guid AudioFileId { get; set; }
    public string Language { get; set; } = "";
    public string Text { get; set; } = "";
    /// <summary>JSON array of segments: [{start,end,text,words:[{start,end,word}]}]</summary>
    public string SegmentsJson { get; set; } = "[]";
    public string Engine { get; set; } = "";
    public bool IsEdited { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>The notes the keyboard and bass players perform. One row per analysed audio file.</summary>
public class NoteTranscription
{
    public Guid NoteTranscriptionId { get; set; } = Guid.NewGuid();
    public Guid ProjectId { get; set; }
    public Guid AudioFileId { get; set; }
    /// <summary>JSON object: {keys:[{start,end,midi,velocity}], bass:[...], beats:[seconds]}</summary>
    public string NotesJson { get; set; } = "{}";
    /// <summary>The two players' isolated audio. Not AudioStems: they are not a full set that could replace the mix.</summary>
    public Guid? BassAudioFileId { get; set; }
    public Guid? KeysAudioFileId { get; set; }
    public string Engine { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>The same song in another key. Its audio (and the bass/keyboard parts) are pitch-shifted copies of the original;
/// its key, chords and played notes are stored against <see cref="AudioFileId"/> exactly like the original's, so every
/// Chord Tutor page works on it unchanged.</summary>
public class SongVersion
{
    public Guid SongVersionId { get; set; } = Guid.NewGuid();
    public Guid ProjectId { get; set; }
    /// <summary>The upload this version was made from: always the project's original, so shifts never compound.</summary>
    public Guid SourceAudioFileId { get; set; }
    /// <summary>The transposed full recording.</summary>
    public Guid AudioFileId { get; set; }
    /// <summary>Semitones from the original, -11..11, never 0.</summary>
    public int Semitones { get; set; }
    /// <summary>e.g. "D major"; empty when the original's key is unknown.</summary>
    public string KeyName { get; set; } = "";
    public Guid? JobId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class PracticeSession
{
    public Guid PracticeSessionId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid ProjectId { get; set; }
    public DateTime StartedAt { get; set; } = DateTime.UtcNow;
    public int DurationSeconds { get; set; }
    public double TempoPercent { get; set; } = 100;
    public int TransposeSemitones { get; set; }
    public string? Notes { get; set; }
}

public class SavedLoop
{
    public Guid SavedLoopId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid ProjectId { get; set; }
    public string Name { get; set; } = "";
    public double StartSeconds { get; set; }
    public double EndSeconds { get; set; }
    public double TempoPercent { get; set; } = 100;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class MasteringProject
{
    public Guid MasteringProjectId { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid ProjectId { get; set; }
    public Guid InputAudioFileId { get; set; }
    public Guid? OutputAudioFileId { get; set; }
    public Guid? JobId { get; set; }
    public string Preset { get; set; } = "";
    public string SettingsJson { get; set; } = "{}";
    public string ExportFormat { get; set; } = "wav";
    public string Status { get; set; } = "Queued";
    public double? IntegratedLufs { get; set; }
    public double? TruePeakDb { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class ProcessingUsage
{
    public long ProcessingUsageId { get; set; }
    public Guid UserId { get; set; }
    public Guid? JobId { get; set; }
    public string UsageType { get; set; } = "";
    public string Period { get; set; } = "";  // yyyyMM
    public double AudioSeconds { get; set; }
    public long Bytes { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class AuditLog
{
    public long AuditLogId { get; set; }
    public Guid? UserId { get; set; }
    public string Action { get; set; } = "";
    public string? EntityType { get; set; }
    public string? EntityId { get; set; }
    public string? Details { get; set; }
    public string? IpAddress { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
