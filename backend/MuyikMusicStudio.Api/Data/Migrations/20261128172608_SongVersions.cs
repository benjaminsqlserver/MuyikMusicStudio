using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MuyikMusicStudio.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class SongVersions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "SongVersions",
                columns: table => new
                {
                    SongVersionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SourceAudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Semitones = table.Column<int>(type: "int", nullable: false),
                    KeyName = table.Column<string>(type: "nvarchar(40)", maxLength: 40, nullable: false),
                    JobId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SongVersions", x => x.SongVersionId);
                    table.ForeignKey(
                        name: "FK_SongVersions_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_SongVersions_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_SongVersions_AudioFileId",
                table: "SongVersions",
                column: "AudioFileId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_SongVersions_ProjectId_Semitones",
                table: "SongVersions",
                columns: new[] { "ProjectId", "Semitones" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "SongVersions");
        }
    }
}
