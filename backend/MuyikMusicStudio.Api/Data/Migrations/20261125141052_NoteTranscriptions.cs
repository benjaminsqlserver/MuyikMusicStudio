using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MuyikMusicStudio.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class NoteTranscriptions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "NoteTranscriptions",
                columns: table => new
                {
                    NoteTranscriptionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ProjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AudioFileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    NotesJson = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Engine = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_NoteTranscriptions", x => x.NoteTranscriptionId);
                    table.ForeignKey(
                        name: "FK_NoteTranscriptions_AudioFiles_AudioFileId",
                        column: x => x.AudioFileId,
                        principalTable: "AudioFiles",
                        principalColumn: "AudioFileId");
                    table.ForeignKey(
                        name: "FK_NoteTranscriptions_MusicProjects_ProjectId",
                        column: x => x.ProjectId,
                        principalTable: "MusicProjects",
                        principalColumn: "ProjectId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_NoteTranscriptions_AudioFileId",
                table: "NoteTranscriptions",
                column: "AudioFileId");

            migrationBuilder.CreateIndex(
                name: "IX_NoteTranscriptions_ProjectId_AudioFileId",
                table: "NoteTranscriptions",
                columns: new[] { "ProjectId", "AudioFileId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "NoteTranscriptions");
        }
    }
}
