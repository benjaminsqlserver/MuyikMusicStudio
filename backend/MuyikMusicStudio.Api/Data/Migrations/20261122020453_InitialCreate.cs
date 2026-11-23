using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MuyikMusicStudio.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class InitialCreate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "AuditLogs",
                columns: table => new
                {
                    AuditLogId = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Action = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
                    EntityType = table.Column<string>(type: "nvarchar(60)", maxLength: 60, nullable: true),
                    EntityId = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true),
                    Details = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: true),
                    IpAddress = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AuditLogs", x => x.AuditLogId);
                });

            migrationBuilder.CreateTable(
                name: "SubscriptionPlans",
                columns: table => new
                {
                    SubscriptionPlanId = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    Code = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    Name = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: false),
                    Description = table.Column<string>(type: "nvarchar(1000)", maxLength: 1000, nullable: false),
                    MonthlyPrice = table.Column<decimal>(type: "decimal(10,2)", precision: 10, scale: 2, nullable: false),
                    Currency = table.Column<string>(type: "nvarchar(3)", maxLength: 3, nullable: false),
                    MaxUploadsPerMonth = table.Column<int>(type: "int", nullable: false),
                    MaxProjects = table.Column<int>(type: "int", nullable: false),
                    MaxStorageMb = table.Column<long>(type: "bigint", nullable: false),
                    MaxFileSizeMb = table.Column<int>(type: "int", nullable: false),
                    MaxProcessingMinutesPerMonth = table.Column<int>(type: "int", nullable: false),
                    StemSeparationLevel = table.Column<int>(type: "int", nullable: false),
                    AdvancedChords = table.Column<bool>(type: "bit", nullable: false),
                    LyricsTranscription = table.Column<bool>(type: "bit", nullable: false),
                    Mastering = table.Column<bool>(type: "bit", nullable: false),
                    VoiceStudio = table.Column<bool>(type: "bit", nullable: false),
                    BatchProcessing = table.Column<bool>(type: "bit", nullable: false),
                    PriorityProcessing = table.Column<bool>(type: "bit", nullable: false),
                    FullPracticeStudio = table.Column<bool>(type: "bit", nullable: false),
                    MaxExportQuality = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    IsActive = table.Column<bool>(type: "bit", nullable: false),
                    SortOrder = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SubscriptionPlans", x => x.SubscriptionPlanId);
                });

            migrationBuilder.CreateTable(
                name: "Users",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Email = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: false),
                    PasswordHash = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    Role = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    IsActive = table.Column<bool>(type: "bit", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    LastLoginAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    VoiceConsentAt = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Users", x => x.UserId);
                });

            migrationBuilder.CreateTable(
                name: "MusicProjects",
                columns: table => new
                {
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Title = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    Artist = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    Description = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: true),
                    OriginalAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Bpm = table.Column<double>(type: "float", nullable: true),
                    KeyName = table.Column<string>(type: "nvarchar(40)", maxLength: 40, nullable: true),
                    TimeSignature = table.Column<string>(type: "nvarchar(10)", maxLength: 10, nullable: true),
                    DurationSeconds = table.Column<double>(type: "float", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MusicProjects", x => x.ProjectId);
                    table.ForeignKey(
                        name: "FK_MusicProjects_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "PasswordResetTokens",
                columns: table => new
                {
                    PasswordResetTokenId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    TokenHash = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: false),
                    ExpiresAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UsedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PasswordResetTokens", x => x.PasswordResetTokenId);
                    table.ForeignKey(
                        name: "FK_PasswordResetTokens_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ProcessingUsage",
                columns: table => new
                {
                    ProcessingUsageId = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    UsageType = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    Period = table.Column<string>(type: "nvarchar(6)", maxLength: 6, nullable: false),
                    AudioSeconds = table.Column<double>(type: "float", nullable: false),
                    Bytes = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ProcessingUsage", x => x.ProcessingUsageId);
                    table.ForeignKey(
                        name: "FK_ProcessingUsage_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "UserProfiles",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    DisplayName = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false),
                    Bio = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: true),
                    Country = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: true),
                    PrimaryInstrument = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: true),
                    SkillLevel = table.Column<string>(type: "nvarchar(40)", maxLength: 40, nullable: true),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserProfiles", x => x.UserId);
                    table.ForeignKey(
                        name: "FK_UserProfiles_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "UserSettings",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Theme = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    DefaultExportFormat = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    ChordDiagramInstrument = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    CountInBars = table.Column<int>(type: "int", nullable: false),
                    MetronomeSound = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    PreferredLanguage = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    EmailNotifications = table.Column<bool>(type: "bit", nullable: false),
                    EditorMode = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserSettings", x => x.UserId);
                    table.ForeignKey(
                        name: "FK_UserSettings_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "UserSubscriptions",
                columns: table => new
                {
                    UserSubscriptionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SubscriptionPlanId = table.Column<int>(type: "int", nullable: false),
                    Status = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    StartedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    EndsAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    AutoRenew = table.Column<bool>(type: "bit", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserSubscriptions", x => x.UserSubscriptionId);
                    table.ForeignKey(
                        name: "FK_UserSubscriptions_SubscriptionPlans_SubscriptionPlanId",
                        column: x => x.SubscriptionPlanId,
                        principalTable: "SubscriptionPlans",
                        principalColumn: "SubscriptionPlanId",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_UserSubscriptions_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "AudioFiles",
                columns: table => new
                {
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    FileName = table.Column<string>(type: "nvarchar(260)", maxLength: 260, nullable: false),
                    FileExtension = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    MimeType = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
                    FileSizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    ExpectedSizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    DurationSeconds = table.Column<double>(type: "float", nullable: true),
                    SampleRate = table.Column<int>(type: "int", nullable: true),
                    BitDepth = table.Column<int>(type: "int", nullable: true),
                    BitRate = table.Column<int>(type: "int", nullable: true),
                    NumberOfChannels = table.Column<int>(type: "int", nullable: true),
                    AudioCategory = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    ProcessingStatus = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    SourceAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Sha256 = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    AudioData = table.Column<byte[]>(type: "varbinary(max)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AudioFiles", x => x.AudioFileId);
                    table.ForeignKey(
                        name: "FK_AudioFiles_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_AudioFiles_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId");
                });

            migrationBuilder.CreateTable(
                name: "PracticeSessions",
                columns: table => new
                {
                    PracticeSessionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    StartedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    DurationSeconds = table.Column<int>(type: "int", nullable: false),
                    TempoPercent = table.Column<double>(type: "float", nullable: false),
                    TransposeSemitones = table.Column<int>(type: "int", nullable: false),
                    Notes = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PracticeSessions", x => x.PracticeSessionId);
                    table.ForeignKey(
                        name: "FK_PracticeSessions_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_PracticeSessions_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId");
                });

            migrationBuilder.CreateTable(
                name: "SavedLoops",
                columns: table => new
                {
                    SavedLoopId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Name = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false),
                    StartSeconds = table.Column<double>(type: "float", nullable: false),
                    EndSeconds = table.Column<double>(type: "float", nullable: false),
                    TempoPercent = table.Column<double>(type: "float", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SavedLoops", x => x.SavedLoopId);
                    table.ForeignKey(
                        name: "FK_SavedLoops_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_SavedLoops_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId");
                });

            migrationBuilder.CreateTable(
                name: "Payments",
                columns: table => new
                {
                    PaymentId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserSubscriptionId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Amount = table.Column<decimal>(type: "decimal(10,2)", precision: 10, scale: 2, nullable: false),
                    Currency = table.Column<string>(type: "nvarchar(3)", maxLength: 3, nullable: false),
                    Provider = table.Column<string>(type: "nvarchar(40)", maxLength: 40, nullable: false),
                    ProviderReference = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    Status = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Payments", x => x.PaymentId);
                    table.ForeignKey(
                        name: "FK_Payments_UserSubscriptions_UserSubscriptionId",
                        column: x => x.UserSubscriptionId,
                        principalTable: "UserSubscriptions",
                        principalColumn: "UserSubscriptionId");
                    table.ForeignKey(
                        name: "FK_Payments_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "AudioFileVersions",
                columns: table => new
                {
                    AudioVersionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    VersionNumber = table.Column<int>(type: "int", nullable: false),
                    VersionDescription = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                    StoredAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    FileSizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AudioFileVersions", x => x.AudioVersionId);
                    table.ForeignKey(
                        name: "FK_AudioFileVersions_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_AudioFileVersions_AudioFiles_StoredAudioFileId",
                        column: x => x.StoredAudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                });

            migrationBuilder.CreateTable(
                name: "AudioProcessingJobs",
                columns: table => new
                {
                    JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    InputAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    JobType = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    Status = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    ParametersJson = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    ResultJson = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    ErrorMessage = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: true),
                    Progress = table.Column<int>(type: "int", nullable: false),
                    Attempts = table.Column<int>(type: "int", nullable: false),
                    MaxAttempts = table.Column<int>(type: "int", nullable: false),
                    Priority = table.Column<int>(type: "int", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    StartedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    CompletedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    NextAttemptAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AudioProcessingJobs", x => x.JobId);
                    table.ForeignKey(
                        name: "FK_AudioProcessingJobs_AudioFiles_InputAudioFileId",
                        column: x => x.InputAudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_AudioProcessingJobs_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_AudioProcessingJobs_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId");
                });

            migrationBuilder.CreateTable(
                name: "AudioStems",
                columns: table => new
                {
                    StemId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SourceAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    StemType = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    Engine = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AudioStems", x => x.StemId);
                    table.ForeignKey(
                        name: "FK_AudioStems_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_AudioStems_AudioFiles_SourceAudioFileId",
                        column: x => x.SourceAudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_AudioStems_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "DetectedChords",
                columns: table => new
                {
                    DetectedChordId = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    OrderIndex = table.Column<int>(type: "int", nullable: false),
                    StartSeconds = table.Column<double>(type: "float", nullable: false),
                    EndSeconds = table.Column<double>(type: "float", nullable: false),
                    ChordName = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    Root = table.Column<string>(type: "nvarchar(4)", maxLength: 4, nullable: false),
                    Quality = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    Bass = table.Column<string>(type: "nvarchar(4)", maxLength: 4, nullable: true),
                    Confidence = table.Column<double>(type: "float", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DetectedChords", x => x.DetectedChordId);
                    table.ForeignKey(
                        name: "FK_DetectedChords_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_DetectedChords_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "LyricsTranscriptions",
                columns: table => new
                {
                    LyricsTranscriptionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Language = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    Text = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    SegmentsJson = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Engine = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    IsEdited = table.Column<bool>(type: "bit", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_LyricsTranscriptions", x => x.LyricsTranscriptionId);
                    table.ForeignKey(
                        name: "FK_LyricsTranscriptions_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_LyricsTranscriptions_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MasteringProjects",
                columns: table => new
                {
                    MasteringProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    InputAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    OutputAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Preset = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    SettingsJson = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    ExportFormat = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    Status = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    IntegratedLufs = table.Column<double>(type: "float", nullable: true),
                    TruePeakDb = table.Column<double>(type: "float", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MasteringProjects", x => x.MasteringProjectId);
                    table.ForeignKey(
                        name: "FK_MasteringProjects_AudioFiles_InputAudioFileId",
                        column: x => x.InputAudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_MasteringProjects_AudioFiles_OutputAudioFileId",
                        column: x => x.OutputAudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_MasteringProjects_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_MasteringProjects_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "UserId");
                });

            migrationBuilder.CreateTable(
                name: "MusicalKeys",
                columns: table => new
                {
                    MusicalKeyId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    KeyName = table.Column<string>(type: "nvarchar(40)", maxLength: 40, nullable: false),
                    Tonic = table.Column<string>(type: "nvarchar(4)", maxLength: 4, nullable: false),
                    Mode = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    Confidence = table.Column<double>(type: "float", nullable: false),
                    Bpm = table.Column<double>(type: "float", nullable: true),
                    TimeSignature = table.Column<string>(type: "nvarchar(10)", maxLength: 10, nullable: true),
                    AlternativesJson = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    DetectedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MusicalKeys", x => x.MusicalKeyId);
                    table.ForeignKey(
                        name: "FK_MusicalKeys_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_MusicalKeys_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_AudioFiles_ProjectId_AudioCategory",
                table: "AudioFiles",
                columns: new[] { "ProjectId", "AudioCategory" });

            migrationBuilder.CreateIndex(
                name: "IX_AudioFiles_SourceAudioFileId",
                table: "AudioFiles",
                column: "SourceAudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_AudioFiles_UserId_CreatedAt",
                table: "AudioFiles",
                columns: new[] { "UserId", "CreatedAt" })
                .Annotation("SqlServer:Include", new[] { "FileSizeBytes" });

            migrationBuilder.CreateIndex(
                name: "IX_AudioFileVersions_AudioFileId_VersionNumber",
                table: "AudioFileVersions",
                columns: new[] { "AudioFileId", "VersionNumber" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_AudioFileVersions_StoredAudioFileId",
                table: "AudioFileVersions",
                column: "StoredAudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_AudioProcessingJobs_InputAudioFileId",
                table: "AudioProcessingJobs",
                column: "InputAudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_AudioProcessingJobs_ProjectId_CreatedAt",
                table: "AudioProcessingJobs",
                columns: new[] { "ProjectId", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_AudioProcessingJobs_Status_Priority_NextAttemptAt_CreatedAt",
                table: "AudioProcessingJobs",
                columns: new[] { "Status", "Priority", "NextAttemptAt", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_AudioProcessingJobs_UserId",
                table: "AudioProcessingJobs",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_AudioStems_AudioFileId",
                table: "AudioStems",
                column: "AudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_AudioStems_ProjectId_StemType",
                table: "AudioStems",
                columns: new[] { "ProjectId", "StemType" });

            migrationBuilder.CreateIndex(
                name: "IX_AudioStems_SourceAudioFileId",
                table: "AudioStems",
                column: "SourceAudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_AuditLogs_CreatedAt",
                table: "AuditLogs",
                column: "CreatedAt");

            migrationBuilder.CreateIndex(
                name: "IX_AuditLogs_UserId_CreatedAt",
                table: "AuditLogs",
                columns: new[] { "UserId", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_DetectedChords_AudioFileId",
                table: "DetectedChords",
                column: "AudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_DetectedChords_ProjectId_OrderIndex",
                table: "DetectedChords",
                columns: new[] { "ProjectId", "OrderIndex" });

            migrationBuilder.CreateIndex(
                name: "IX_LyricsTranscriptions_AudioFileId",
                table: "LyricsTranscriptions",
                column: "AudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_LyricsTranscriptions_ProjectId",
                table: "LyricsTranscriptions",
                column: "ProjectId");

            migrationBuilder.CreateIndex(
                name: "IX_MasteringProjects_InputAudioFileId",
                table: "MasteringProjects",
                column: "InputAudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_MasteringProjects_OutputAudioFileId",
                table: "MasteringProjects",
                column: "OutputAudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_MasteringProjects_ProjectId",
                table: "MasteringProjects",
                column: "ProjectId");

            migrationBuilder.CreateIndex(
                name: "IX_MasteringProjects_UserId",
                table: "MasteringProjects",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_MusicalKeys_AudioFileId",
                table: "MusicalKeys",
                column: "AudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_MusicalKeys_ProjectId",
                table: "MusicalKeys",
                column: "ProjectId");

            migrationBuilder.CreateIndex(
                name: "IX_MusicProjects_UserId_UpdatedAt",
                table: "MusicProjects",
                columns: new[] { "UserId", "UpdatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_PasswordResetTokens_TokenHash",
                table: "PasswordResetTokens",
                column: "TokenHash");

            migrationBuilder.CreateIndex(
                name: "IX_PasswordResetTokens_UserId",
                table: "PasswordResetTokens",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_Payments_UserId_CreatedAt",
                table: "Payments",
                columns: new[] { "UserId", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_Payments_UserSubscriptionId",
                table: "Payments",
                column: "UserSubscriptionId");

            migrationBuilder.CreateIndex(
                name: "IX_PracticeSessions_ProjectId",
                table: "PracticeSessions",
                column: "ProjectId");

            migrationBuilder.CreateIndex(
                name: "IX_PracticeSessions_UserId_StartedAt",
                table: "PracticeSessions",
                columns: new[] { "UserId", "StartedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_ProcessingUsage_UserId_Period_UsageType",
                table: "ProcessingUsage",
                columns: new[] { "UserId", "Period", "UsageType" });

            migrationBuilder.CreateIndex(
                name: "IX_SavedLoops_ProjectId_UserId",
                table: "SavedLoops",
                columns: new[] { "ProjectId", "UserId" });

            migrationBuilder.CreateIndex(
                name: "IX_SavedLoops_UserId",
                table: "SavedLoops",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_SubscriptionPlans_Code",
                table: "SubscriptionPlans",
                column: "Code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Users_Email",
                table: "Users",
                column: "Email",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_UserSubscriptions_SubscriptionPlanId",
                table: "UserSubscriptions",
                column: "SubscriptionPlanId");

            migrationBuilder.CreateIndex(
                name: "IX_UserSubscriptions_UserId_Status",
                table: "UserSubscriptions",
                columns: new[] { "UserId", "Status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AudioFileVersions");

            migrationBuilder.DropTable(
                name: "AudioProcessingJobs");

            migrationBuilder.DropTable(
                name: "AudioStems");

            migrationBuilder.DropTable(
                name: "AuditLogs");

            migrationBuilder.DropTable(
                name: "DetectedChords");

            migrationBuilder.DropTable(
                name: "LyricsTranscriptions");

            migrationBuilder.DropTable(
                name: "MasteringProjects");

            migrationBuilder.DropTable(
                name: "MusicalKeys");

            migrationBuilder.DropTable(
                name: "PasswordResetTokens");

            migrationBuilder.DropTable(
                name: "Payments");

            migrationBuilder.DropTable(
                name: "PracticeSessions");

            migrationBuilder.DropTable(
                name: "ProcessingUsage");

            migrationBuilder.DropTable(
                name: "SavedLoops");

            migrationBuilder.DropTable(
                name: "UserProfiles");

            migrationBuilder.DropTable(
                name: "UserSettings");

            migrationBuilder.DropTable(
                name: "AudioFiles");

            migrationBuilder.DropTable(
                name: "UserSubscriptions");

            migrationBuilder.DropTable(
                name: "MusicProjects");

            migrationBuilder.DropTable(
                name: "SubscriptionPlans");

            migrationBuilder.DropTable(
                name: "Users");
        }
    }
}
