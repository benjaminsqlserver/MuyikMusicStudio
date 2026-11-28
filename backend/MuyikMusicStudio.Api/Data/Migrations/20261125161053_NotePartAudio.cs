using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MuyikMusicStudio.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class NotePartAudio : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "BassAudioFileId",
                table: "NoteTranscriptions",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "KeysAudioFileId",
                table: "NoteTranscriptions",
                type: "uniqueidentifier",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "BassAudioFileId",
                table: "NoteTranscriptions");

            migrationBuilder.DropColumn(
                name: "KeysAudioFileId",
                table: "NoteTranscriptions");
        }
    }
}
