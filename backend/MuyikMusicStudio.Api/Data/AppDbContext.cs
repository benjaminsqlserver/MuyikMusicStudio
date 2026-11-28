using Microsoft.EntityFrameworkCore;
using MuyikMusicStudio.Api.Domain;

namespace MuyikMusicStudio.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();
    public DbSet<UserProfile> UserProfiles => Set<UserProfile>();
    public DbSet<UserSettings> UserSettings => Set<UserSettings>();
    public DbSet<SubscriptionPlan> SubscriptionPlans => Set<SubscriptionPlan>();
    public DbSet<UserSubscription> UserSubscriptions => Set<UserSubscription>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<MusicProject> MusicProjects => Set<MusicProject>();
    public DbSet<AudioFile> AudioFiles => Set<AudioFile>();
    public DbSet<AudioFileContent> AudioFileContents => Set<AudioFileContent>();
    public DbSet<AudioFileVersion> AudioFileVersions => Set<AudioFileVersion>();
    public DbSet<AudioProcessingJob> AudioProcessingJobs => Set<AudioProcessingJob>();
    public DbSet<AudioStem> AudioStems => Set<AudioStem>();
    public DbSet<DetectedChord> DetectedChords => Set<DetectedChord>();
    public DbSet<MusicalKey> MusicalKeys => Set<MusicalKey>();
    public DbSet<LyricsTranscription> LyricsTranscriptions => Set<LyricsTranscription>();
    public DbSet<NoteTranscription> NoteTranscriptions => Set<NoteTranscription>();
    public DbSet<SongVersion> SongVersions => Set<SongVersion>();
    public DbSet<PracticeSession> PracticeSessions => Set<PracticeSession>();
    public DbSet<SavedLoop> SavedLoops => Set<SavedLoop>();
    public DbSet<MasteringProject> MasteringProjects => Set<MasteringProject>();
    public DbSet<ProcessingUsage> ProcessingUsage => Set<ProcessingUsage>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasKey(x => x.UserId);
            e.Property(x => x.Email).HasMaxLength(256).IsRequired();
            e.HasIndex(x => x.Email).IsUnique();
            e.Property(x => x.PasswordHash).HasMaxLength(200);
            e.Property(x => x.Role).HasMaxLength(32);
            e.HasOne(x => x.Profile).WithOne().HasForeignKey<UserProfile>(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Settings).WithOne().HasForeignKey<UserSettings>(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Subscriptions).WithOne().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<PasswordResetToken>(e =>
        {
            e.HasKey(x => x.PasswordResetTokenId);
            e.Property(x => x.TokenHash).HasMaxLength(128);
            e.HasIndex(x => x.TokenHash);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<UserProfile>(e =>
        {
            e.HasKey(x => x.UserId);
            e.Property(x => x.DisplayName).HasMaxLength(120);
            e.Property(x => x.Bio).HasMaxLength(2000);
            e.Property(x => x.Country).HasMaxLength(80);
            e.Property(x => x.PrimaryInstrument).HasMaxLength(80);
            e.Property(x => x.SkillLevel).HasMaxLength(40);
        });

        b.Entity<UserSettings>(e =>
        {
            e.HasKey(x => x.UserId);
            foreach (var p in new[] { "Theme", "DefaultExportFormat", "ChordDiagramInstrument", "MetronomeSound", "PreferredLanguage", "EditorMode" })
                e.Property(p).HasMaxLength(32);
        });

        b.Entity<SubscriptionPlan>(e =>
        {
            e.HasKey(x => x.SubscriptionPlanId);
            e.Property(x => x.Code).HasMaxLength(32);
            e.HasIndex(x => x.Code).IsUnique();
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Description).HasMaxLength(1000);
            e.Property(x => x.MonthlyPrice).HasPrecision(10, 2);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.MaxExportQuality).HasMaxLength(16);
        });

        b.Entity<UserSubscription>(e =>
        {
            e.HasKey(x => x.UserSubscriptionId);
            e.Property(x => x.Status).HasMaxLength(20);
            e.HasOne(x => x.Plan).WithMany().HasForeignKey(x => x.SubscriptionPlanId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.UserId, x.Status });
        });

        b.Entity<Payment>(e =>
        {
            e.HasKey(x => x.PaymentId);
            e.Property(x => x.Amount).HasPrecision(10, 2);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.Provider).HasMaxLength(40);
            e.Property(x => x.ProviderReference).HasMaxLength(200);
            e.Property(x => x.Status).HasMaxLength(20);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<UserSubscription>().WithMany().HasForeignKey(x => x.UserSubscriptionId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.UserId, x.CreatedAt });
        });

        b.Entity<MusicProject>(e =>
        {
            e.HasKey(x => x.ProjectId);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.Artist).HasMaxLength(200);
            e.Property(x => x.Description).HasMaxLength(2000);
            e.Property(x => x.KeyName).HasMaxLength(40);
            e.Property(x => x.TimeSignature).HasMaxLength(10);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.UserId, x.UpdatedAt });
        });

        // AudioFiles: metadata + VARBINARY(MAX) content in the same row via table splitting.
        b.Entity<AudioFile>(e =>
        {
            e.ToTable("AudioFiles");
            e.HasKey(x => x.AudioFileId);
            e.Property(x => x.FileName).HasMaxLength(260).IsRequired();
            e.Property(x => x.FileExtension).HasMaxLength(16);
            e.Property(x => x.MimeType).HasMaxLength(100);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.AudioCategory).HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.ProcessingStatus).HasConversion<string>().HasMaxLength(20);
            e.HasOne(x => x.Content).WithOne().HasForeignKey<AudioFileContent>(c => c.AudioFileId);
            e.Navigation(x => x.Content).IsRequired(false);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.ProjectId, x.AudioCategory });
            e.HasIndex(x => new { x.UserId, x.CreatedAt }).IncludeProperties(x => x.FileSizeBytes);
            e.HasIndex(x => x.SourceAudioFileId);
        });
        b.Entity<AudioFileContent>(e =>
        {
            e.ToTable("AudioFiles");
            e.HasKey(x => x.AudioFileId);
            e.Property(x => x.AudioData).HasColumnType("varbinary(max)");
        });

        b.Entity<AudioFileVersion>(e =>
        {
            e.HasKey(x => x.AudioVersionId);
            e.Property(x => x.VersionDescription).HasMaxLength(500);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.StoredAudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.AudioFileId, x.VersionNumber }).IsUnique();
        });

        b.Entity<AudioProcessingJob>(e =>
        {
            e.HasKey(x => x.JobId);
            e.Property(x => x.JobType).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.ErrorMessage).HasMaxLength(2000);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.InputAudioFileId).OnDelete(DeleteBehavior.NoAction);
            // Queue index used by the background worker.
            e.HasIndex(x => new { x.Status, x.Priority, x.NextAttemptAt, x.CreatedAt });
            e.HasIndex(x => new { x.ProjectId, x.CreatedAt });
        });

        b.Entity<AudioStem>(e =>
        {
            e.HasKey(x => x.StemId);
            e.Property(x => x.StemType).HasMaxLength(32);
            e.Property(x => x.Engine).HasMaxLength(64);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.SourceAudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.ProjectId, x.StemType });
        });

        b.Entity<DetectedChord>(e =>
        {
            e.HasKey(x => x.DetectedChordId);
            e.Property(x => x.ChordName).HasMaxLength(32);
            e.Property(x => x.Root).HasMaxLength(4);
            e.Property(x => x.Quality).HasMaxLength(16);
            e.Property(x => x.Bass).HasMaxLength(4);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.ProjectId, x.OrderIndex });
        });

        b.Entity<MusicalKey>(e =>
        {
            e.HasKey(x => x.MusicalKeyId);
            e.Property(x => x.KeyName).HasMaxLength(40);
            e.Property(x => x.Tonic).HasMaxLength(4);
            e.Property(x => x.Mode).HasMaxLength(16);
            e.Property(x => x.TimeSignature).HasMaxLength(10);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => x.ProjectId);
        });

        b.Entity<LyricsTranscription>(e =>
        {
            e.HasKey(x => x.LyricsTranscriptionId);
            e.Property(x => x.Language).HasMaxLength(16);
            e.Property(x => x.Engine).HasMaxLength(64);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => x.ProjectId);
        });

        b.Entity<NoteTranscription>(e =>
        {
            e.HasKey(x => x.NoteTranscriptionId);
            e.Property(x => x.Engine).HasMaxLength(64);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.ProjectId, x.AudioFileId });
        });

        b.Entity<SongVersion>(e =>
        {
            e.HasKey(x => x.SongVersionId);
            e.Property(x => x.KeyName).HasMaxLength(40);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.AudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => x.AudioFileId).IsUnique();
            e.HasIndex(x => new { x.ProjectId, x.Semitones });
        });

        b.Entity<PracticeSession>(e =>
        {
            e.HasKey(x => x.PracticeSessionId);
            e.Property(x => x.Notes).HasMaxLength(2000);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.UserId, x.StartedAt });
        });

        b.Entity<SavedLoop>(e =>
        {
            e.HasKey(x => x.SavedLoopId);
            e.Property(x => x.Name).HasMaxLength(120);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => new { x.ProjectId, x.UserId });
        });

        b.Entity<MasteringProject>(e =>
        {
            e.HasKey(x => x.MasteringProjectId);
            e.Property(x => x.Preset).HasMaxLength(64);
            e.Property(x => x.ExportFormat).HasMaxLength(16);
            e.Property(x => x.Status).HasMaxLength(20);
            e.HasOne<MusicProject>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.InputAudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<AudioFile>().WithMany().HasForeignKey(x => x.OutputAudioFileId).OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(x => x.ProjectId);
        });

        b.Entity<ProcessingUsage>(e =>
        {
            e.HasKey(x => x.ProcessingUsageId);
            e.Property(x => x.UsageType).HasMaxLength(32);
            e.Property(x => x.Period).HasMaxLength(6);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.UserId, x.Period, x.UsageType });
        });

        b.Entity<AuditLog>(e =>
        {
            e.HasKey(x => x.AuditLogId);
            e.Property(x => x.Action).HasMaxLength(100);
            e.Property(x => x.EntityType).HasMaxLength(60);
            e.Property(x => x.EntityId).HasMaxLength(64);
            e.Property(x => x.Details).HasMaxLength(4000);
            e.Property(x => x.IpAddress).HasMaxLength(64);
            e.HasIndex(x => x.CreatedAt);
            e.HasIndex(x => new { x.UserId, x.CreatedAt });
        });
    }
}

public static class DbContextTransactionExtensions
{
    /// <summary>Runs work in a transaction that is compatible with the SQL Server retrying execution strategy.</summary>
    public static Task InTransactionAsync(this AppDbContext db, Func<Task> work) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            await work();
            await tx.CommitAsync();
        });
}
