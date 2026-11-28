IF OBJECT_ID(N'[__EFMigrationsHistory]') IS NULL
BEGIN
    CREATE TABLE [__EFMigrationsHistory] (
        [MigrationId] nvarchar(150) NOT NULL,
        [ProductVersion] nvarchar(32) NOT NULL,
        CONSTRAINT [PK___EFMigrationsHistory] PRIMARY KEY ([MigrationId])
    );
END;
GO

BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [AuditLogs] (
        [AuditLogId] bigint NOT NULL IDENTITY,
        [UserId] uniqueidentifier NULL,
        [Action] nvarchar(100) NOT NULL,
        [EntityType] nvarchar(60) NULL,
        [EntityId] nvarchar(64) NULL,
        [Details] nvarchar(4000) NULL,
        [IpAddress] nvarchar(64) NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_AuditLogs] PRIMARY KEY ([AuditLogId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [SubscriptionPlans] (
        [SubscriptionPlanId] int NOT NULL IDENTITY,
        [Code] nvarchar(32) NOT NULL,
        [Name] nvarchar(80) NOT NULL,
        [Description] nvarchar(1000) NOT NULL,
        [MonthlyPrice] decimal(10,2) NOT NULL,
        [Currency] nvarchar(3) NOT NULL,
        [MaxUploadsPerMonth] int NOT NULL,
        [MaxProjects] int NOT NULL,
        [MaxStorageMb] bigint NOT NULL,
        [MaxFileSizeMb] int NOT NULL,
        [MaxProcessingMinutesPerMonth] int NOT NULL,
        [StemSeparationLevel] int NOT NULL,
        [AdvancedChords] bit NOT NULL,
        [LyricsTranscription] bit NOT NULL,
        [Mastering] bit NOT NULL,
        [VoiceStudio] bit NOT NULL,
        [BatchProcessing] bit NOT NULL,
        [PriorityProcessing] bit NOT NULL,
        [FullPracticeStudio] bit NOT NULL,
        [MaxExportQuality] nvarchar(16) NOT NULL,
        [IsActive] bit NOT NULL,
        [SortOrder] int NOT NULL,
        CONSTRAINT [PK_SubscriptionPlans] PRIMARY KEY ([SubscriptionPlanId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [Users] (
        [UserId] uniqueidentifier NOT NULL,
        [Email] nvarchar(256) NOT NULL,
        [PasswordHash] nvarchar(200) NOT NULL,
        [Role] nvarchar(32) NOT NULL,
        [IsActive] bit NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        [LastLoginAt] datetime2 NULL,
        [VoiceConsentAt] datetime2 NULL,
        CONSTRAINT [PK_Users] PRIMARY KEY ([UserId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [MusicProjects] (
        [ProjectId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [Title] nvarchar(200) NOT NULL,
        [Artist] nvarchar(200) NULL,
        [Description] nvarchar(2000) NULL,
        [OriginalAudioFileId] uniqueidentifier NULL,
        [Bpm] float NULL,
        [KeyName] nvarchar(40) NULL,
        [TimeSignature] nvarchar(10) NULL,
        [DurationSeconds] float NULL,
        [CreatedAt] datetime2 NOT NULL,
        [UpdatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_MusicProjects] PRIMARY KEY ([ProjectId]),
        CONSTRAINT [FK_MusicProjects_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [PasswordResetTokens] (
        [PasswordResetTokenId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [TokenHash] nvarchar(128) NOT NULL,
        [ExpiresAt] datetime2 NOT NULL,
        [UsedAt] datetime2 NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_PasswordResetTokens] PRIMARY KEY ([PasswordResetTokenId]),
        CONSTRAINT [FK_PasswordResetTokens_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [ProcessingUsage] (
        [ProcessingUsageId] bigint NOT NULL IDENTITY,
        [UserId] uniqueidentifier NOT NULL,
        [JobId] uniqueidentifier NULL,
        [UsageType] nvarchar(32) NOT NULL,
        [Period] nvarchar(6) NOT NULL,
        [AudioSeconds] float NOT NULL,
        [Bytes] bigint NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_ProcessingUsage] PRIMARY KEY ([ProcessingUsageId]),
        CONSTRAINT [FK_ProcessingUsage_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [UserProfiles] (
        [UserId] uniqueidentifier NOT NULL,
        [DisplayName] nvarchar(120) NOT NULL,
        [Bio] nvarchar(2000) NULL,
        [Country] nvarchar(80) NULL,
        [PrimaryInstrument] nvarchar(80) NULL,
        [SkillLevel] nvarchar(40) NULL,
        [UpdatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_UserProfiles] PRIMARY KEY ([UserId]),
        CONSTRAINT [FK_UserProfiles_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [UserSettings] (
        [UserId] uniqueidentifier NOT NULL,
        [Theme] nvarchar(32) NOT NULL,
        [DefaultExportFormat] nvarchar(32) NOT NULL,
        [ChordDiagramInstrument] nvarchar(32) NOT NULL,
        [CountInBars] int NOT NULL,
        [MetronomeSound] nvarchar(32) NOT NULL,
        [PreferredLanguage] nvarchar(32) NOT NULL,
        [EmailNotifications] bit NOT NULL,
        [EditorMode] nvarchar(32) NOT NULL,
        [UpdatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_UserSettings] PRIMARY KEY ([UserId]),
        CONSTRAINT [FK_UserSettings_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [UserSubscriptions] (
        [UserSubscriptionId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [SubscriptionPlanId] int NOT NULL,
        [Status] nvarchar(20) NOT NULL,
        [StartedAt] datetime2 NOT NULL,
        [EndsAt] datetime2 NULL,
        [AutoRenew] bit NOT NULL,
        CONSTRAINT [PK_UserSubscriptions] PRIMARY KEY ([UserSubscriptionId]),
        CONSTRAINT [FK_UserSubscriptions_SubscriptionPlans_SubscriptionPlanId] FOREIGN KEY ([SubscriptionPlanId]) REFERENCES [SubscriptionPlans] ([SubscriptionPlanId]) ON DELETE NO ACTION,
        CONSTRAINT [FK_UserSubscriptions_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [AudioFiles] (
        [AudioFileId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [FileName] nvarchar(260) NOT NULL,
        [FileExtension] nvarchar(16) NOT NULL,
        [MimeType] nvarchar(100) NOT NULL,
        [FileSizeBytes] bigint NOT NULL,
        [ExpectedSizeBytes] bigint NOT NULL,
        [DurationSeconds] float NULL,
        [SampleRate] int NULL,
        [BitDepth] int NULL,
        [BitRate] int NULL,
        [NumberOfChannels] int NULL,
        [AudioCategory] nvarchar(32) NOT NULL,
        [ProcessingStatus] nvarchar(20) NOT NULL,
        [SourceAudioFileId] uniqueidentifier NULL,
        [Sha256] nvarchar(64) NULL,
        [CreatedAt] datetime2 NOT NULL,
        [UpdatedAt] datetime2 NOT NULL,
        [AudioData] varbinary(max) NULL,
        CONSTRAINT [PK_AudioFiles] PRIMARY KEY ([AudioFileId]),
        CONSTRAINT [FK_AudioFiles_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE,
        CONSTRAINT [FK_AudioFiles_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [PracticeSessions] (
        [PracticeSessionId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [StartedAt] datetime2 NOT NULL,
        [DurationSeconds] int NOT NULL,
        [TempoPercent] float NOT NULL,
        [TransposeSemitones] int NOT NULL,
        [Notes] nvarchar(2000) NULL,
        CONSTRAINT [PK_PracticeSessions] PRIMARY KEY ([PracticeSessionId]),
        CONSTRAINT [FK_PracticeSessions_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE,
        CONSTRAINT [FK_PracticeSessions_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [SavedLoops] (
        [SavedLoopId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [Name] nvarchar(120) NOT NULL,
        [StartSeconds] float NOT NULL,
        [EndSeconds] float NOT NULL,
        [TempoPercent] float NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_SavedLoops] PRIMARY KEY ([SavedLoopId]),
        CONSTRAINT [FK_SavedLoops_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE,
        CONSTRAINT [FK_SavedLoops_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [Payments] (
        [PaymentId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [UserSubscriptionId] uniqueidentifier NULL,
        [Amount] decimal(10,2) NOT NULL,
        [Currency] nvarchar(3) NOT NULL,
        [Provider] nvarchar(40) NOT NULL,
        [ProviderReference] nvarchar(200) NULL,
        [Status] nvarchar(20) NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_Payments] PRIMARY KEY ([PaymentId]),
        CONSTRAINT [FK_Payments_UserSubscriptions_UserSubscriptionId] FOREIGN KEY ([UserSubscriptionId]) REFERENCES [UserSubscriptions] ([UserSubscriptionId]),
        CONSTRAINT [FK_Payments_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [AudioFileVersions] (
        [AudioVersionId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [VersionNumber] int NOT NULL,
        [VersionDescription] nvarchar(500) NOT NULL,
        [StoredAudioFileId] uniqueidentifier NOT NULL,
        [FileSizeBytes] bigint NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_AudioFileVersions] PRIMARY KEY ([AudioVersionId]),
        CONSTRAINT [FK_AudioFileVersions_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_AudioFileVersions_AudioFiles_StoredAudioFileId] FOREIGN KEY ([StoredAudioFileId]) REFERENCES [AudioFiles] ([AudioFileId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [AudioProcessingJobs] (
        [JobId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [InputAudioFileId] uniqueidentifier NOT NULL,
        [JobType] nvarchar(20) NOT NULL,
        [Status] nvarchar(20) NOT NULL,
        [ParametersJson] nvarchar(max) NOT NULL,
        [ResultJson] nvarchar(max) NULL,
        [ErrorMessage] nvarchar(2000) NULL,
        [Progress] int NOT NULL,
        [Attempts] int NOT NULL,
        [MaxAttempts] int NOT NULL,
        [Priority] int NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        [StartedAt] datetime2 NULL,
        [CompletedAt] datetime2 NULL,
        [NextAttemptAt] datetime2 NOT NULL,
        CONSTRAINT [PK_AudioProcessingJobs] PRIMARY KEY ([JobId]),
        CONSTRAINT [FK_AudioProcessingJobs_AudioFiles_InputAudioFileId] FOREIGN KEY ([InputAudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_AudioProcessingJobs_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE,
        CONSTRAINT [FK_AudioProcessingJobs_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [AudioStems] (
        [StemId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [SourceAudioFileId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [StemType] nvarchar(32) NOT NULL,
        [Engine] nvarchar(64) NOT NULL,
        [JobId] uniqueidentifier NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_AudioStems] PRIMARY KEY ([StemId]),
        CONSTRAINT [FK_AudioStems_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_AudioStems_AudioFiles_SourceAudioFileId] FOREIGN KEY ([SourceAudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_AudioStems_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [DetectedChords] (
        [DetectedChordId] bigint NOT NULL IDENTITY,
        [ProjectId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [OrderIndex] int NOT NULL,
        [StartSeconds] float NOT NULL,
        [EndSeconds] float NOT NULL,
        [ChordName] nvarchar(32) NOT NULL,
        [Root] nvarchar(4) NOT NULL,
        [Quality] nvarchar(16) NOT NULL,
        [Bass] nvarchar(4) NULL,
        [Confidence] float NOT NULL,
        CONSTRAINT [PK_DetectedChords] PRIMARY KEY ([DetectedChordId]),
        CONSTRAINT [FK_DetectedChords_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_DetectedChords_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [LyricsTranscriptions] (
        [LyricsTranscriptionId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [Language] nvarchar(16) NOT NULL,
        [Text] nvarchar(max) NOT NULL,
        [SegmentsJson] nvarchar(max) NOT NULL,
        [Engine] nvarchar(64) NOT NULL,
        [IsEdited] bit NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        [UpdatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_LyricsTranscriptions] PRIMARY KEY ([LyricsTranscriptionId]),
        CONSTRAINT [FK_LyricsTranscriptions_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_LyricsTranscriptions_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [MasteringProjects] (
        [MasteringProjectId] uniqueidentifier NOT NULL,
        [UserId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [InputAudioFileId] uniqueidentifier NOT NULL,
        [OutputAudioFileId] uniqueidentifier NULL,
        [JobId] uniqueidentifier NULL,
        [Preset] nvarchar(64) NOT NULL,
        [SettingsJson] nvarchar(max) NOT NULL,
        [ExportFormat] nvarchar(16) NOT NULL,
        [Status] nvarchar(20) NOT NULL,
        [IntegratedLufs] float NULL,
        [TruePeakDb] float NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_MasteringProjects] PRIMARY KEY ([MasteringProjectId]),
        CONSTRAINT [FK_MasteringProjects_AudioFiles_InputAudioFileId] FOREIGN KEY ([InputAudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_MasteringProjects_AudioFiles_OutputAudioFileId] FOREIGN KEY ([OutputAudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_MasteringProjects_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE,
        CONSTRAINT [FK_MasteringProjects_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [Users] ([UserId])
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE TABLE [MusicalKeys] (
        [MusicalKeyId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [KeyName] nvarchar(40) NOT NULL,
        [Tonic] nvarchar(4) NOT NULL,
        [Mode] nvarchar(16) NOT NULL,
        [Confidence] float NOT NULL,
        [Bpm] float NULL,
        [TimeSignature] nvarchar(10) NULL,
        [AlternativesJson] nvarchar(max) NULL,
        [DetectedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_MusicalKeys] PRIMARY KEY ([MusicalKeyId]),
        CONSTRAINT [FK_MusicalKeys_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_MusicalKeys_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioFiles_ProjectId_AudioCategory] ON [AudioFiles] ([ProjectId], [AudioCategory]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioFiles_SourceAudioFileId] ON [AudioFiles] ([SourceAudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioFiles_UserId_CreatedAt] ON [AudioFiles] ([UserId], [CreatedAt]) INCLUDE ([FileSizeBytes]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE UNIQUE INDEX [IX_AudioFileVersions_AudioFileId_VersionNumber] ON [AudioFileVersions] ([AudioFileId], [VersionNumber]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioFileVersions_StoredAudioFileId] ON [AudioFileVersions] ([StoredAudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioProcessingJobs_InputAudioFileId] ON [AudioProcessingJobs] ([InputAudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioProcessingJobs_ProjectId_CreatedAt] ON [AudioProcessingJobs] ([ProjectId], [CreatedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioProcessingJobs_Status_Priority_NextAttemptAt_CreatedAt] ON [AudioProcessingJobs] ([Status], [Priority], [NextAttemptAt], [CreatedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioProcessingJobs_UserId] ON [AudioProcessingJobs] ([UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioStems_AudioFileId] ON [AudioStems] ([AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioStems_ProjectId_StemType] ON [AudioStems] ([ProjectId], [StemType]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AudioStems_SourceAudioFileId] ON [AudioStems] ([SourceAudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AuditLogs_CreatedAt] ON [AuditLogs] ([CreatedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_AuditLogs_UserId_CreatedAt] ON [AuditLogs] ([UserId], [CreatedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_DetectedChords_AudioFileId] ON [DetectedChords] ([AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_DetectedChords_ProjectId_OrderIndex] ON [DetectedChords] ([ProjectId], [OrderIndex]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_LyricsTranscriptions_AudioFileId] ON [LyricsTranscriptions] ([AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_LyricsTranscriptions_ProjectId] ON [LyricsTranscriptions] ([ProjectId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MasteringProjects_InputAudioFileId] ON [MasteringProjects] ([InputAudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MasteringProjects_OutputAudioFileId] ON [MasteringProjects] ([OutputAudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MasteringProjects_ProjectId] ON [MasteringProjects] ([ProjectId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MasteringProjects_UserId] ON [MasteringProjects] ([UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MusicalKeys_AudioFileId] ON [MusicalKeys] ([AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MusicalKeys_ProjectId] ON [MusicalKeys] ([ProjectId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_MusicProjects_UserId_UpdatedAt] ON [MusicProjects] ([UserId], [UpdatedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_PasswordResetTokens_TokenHash] ON [PasswordResetTokens] ([TokenHash]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_PasswordResetTokens_UserId] ON [PasswordResetTokens] ([UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_Payments_UserId_CreatedAt] ON [Payments] ([UserId], [CreatedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_Payments_UserSubscriptionId] ON [Payments] ([UserSubscriptionId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_PracticeSessions_ProjectId] ON [PracticeSessions] ([ProjectId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_PracticeSessions_UserId_StartedAt] ON [PracticeSessions] ([UserId], [StartedAt]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_ProcessingUsage_UserId_Period_UsageType] ON [ProcessingUsage] ([UserId], [Period], [UsageType]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_SavedLoops_ProjectId_UserId] ON [SavedLoops] ([ProjectId], [UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_SavedLoops_UserId] ON [SavedLoops] ([UserId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE UNIQUE INDEX [IX_SubscriptionPlans_Code] ON [SubscriptionPlans] ([Code]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE UNIQUE INDEX [IX_Users_Email] ON [Users] ([Email]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_UserSubscriptions_SubscriptionPlanId] ON [UserSubscriptions] ([SubscriptionPlanId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    CREATE INDEX [IX_UserSubscriptions_UserId_Status] ON [UserSubscriptions] ([UserId], [Status]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261122020453_InitialCreate'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261122020453_InitialCreate', N'10.0.15');
END;

COMMIT;
GO

BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125141052_NoteTranscriptions'
)
BEGIN
    CREATE TABLE [NoteTranscriptions] (
        [NoteTranscriptionId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [NotesJson] nvarchar(max) NOT NULL,
        [Engine] nvarchar(64) NOT NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_NoteTranscriptions] PRIMARY KEY ([NoteTranscriptionId]),
        CONSTRAINT [FK_NoteTranscriptions_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_NoteTranscriptions_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125141052_NoteTranscriptions'
)
BEGIN
    CREATE INDEX [IX_NoteTranscriptions_AudioFileId] ON [NoteTranscriptions] ([AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125141052_NoteTranscriptions'
)
BEGIN
    CREATE INDEX [IX_NoteTranscriptions_ProjectId_AudioFileId] ON [NoteTranscriptions] ([ProjectId], [AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125141052_NoteTranscriptions'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261125141052_NoteTranscriptions', N'10.0.15');
END;

COMMIT;
GO

BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125161053_NotePartAudio'
)
BEGIN
    ALTER TABLE [NoteTranscriptions] ADD [BassAudioFileId] uniqueidentifier NULL;
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125161053_NotePartAudio'
)
BEGIN
    ALTER TABLE [NoteTranscriptions] ADD [KeysAudioFileId] uniqueidentifier NULL;
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261125161053_NotePartAudio'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261125161053_NotePartAudio', N'10.0.15');
END;

COMMIT;
GO

BEGIN TRANSACTION;
IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261128172608_SongVersions'
)
BEGIN
    CREATE TABLE [SongVersions] (
        [SongVersionId] uniqueidentifier NOT NULL,
        [ProjectId] uniqueidentifier NOT NULL,
        [SourceAudioFileId] uniqueidentifier NOT NULL,
        [AudioFileId] uniqueidentifier NOT NULL,
        [Semitones] int NOT NULL,
        [KeyName] nvarchar(40) NOT NULL,
        [JobId] uniqueidentifier NULL,
        [CreatedAt] datetime2 NOT NULL,
        CONSTRAINT [PK_SongVersions] PRIMARY KEY ([SongVersionId]),
        CONSTRAINT [FK_SongVersions_AudioFiles_AudioFileId] FOREIGN KEY ([AudioFileId]) REFERENCES [AudioFiles] ([AudioFileId]),
        CONSTRAINT [FK_SongVersions_MusicProjects_ProjectId] FOREIGN KEY ([ProjectId]) REFERENCES [MusicProjects] ([ProjectId]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261128172608_SongVersions'
)
BEGIN
    CREATE UNIQUE INDEX [IX_SongVersions_AudioFileId] ON [SongVersions] ([AudioFileId]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261128172608_SongVersions'
)
BEGIN
    CREATE INDEX [IX_SongVersions_ProjectId_Semitones] ON [SongVersions] ([ProjectId], [Semitones]);
END;

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261128172608_SongVersions'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261128172608_SongVersions', N'10.0.15');
END;

COMMIT;
GO

