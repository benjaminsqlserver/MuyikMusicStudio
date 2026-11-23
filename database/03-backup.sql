/*
  Backup strategy for a database that stores ALL audio.
  Schedule with SQL Server Agent (or Windows Task Scheduler + sqlcmd on Express):
    - FULL      : weekly (e.g. Sunday 01:00)
    - DIFFERENTIAL: nightly
    - LOG       : every 15 minutes (keeps the log small after big uploads and gives point-in-time recovery)
  Copy backups off the server (another disk/site). Test restores regularly (04-restore.sql).
  COMPRESSION has little effect on already-compressed audio (MP3/AAC) but helps WAV/FLAC and metadata;
  remove it on editions without backup compression.
*/
DECLARE @dir NVARCHAR(400) = N'F:\SQLBackups\MuyikMusicStudio\';
DECLARE @stamp NVARCHAR(20) = FORMAT(SYSUTCDATETIME(), 'yyyyMMdd_HHmmss');
DECLARE @kind NVARCHAR(10) = N'FULL';   -- FULL | DIFF | LOG
DECLARE @file NVARCHAR(500) = @dir + N'MuyikMusicStudio_' + @kind + N'_' + @stamp + CASE @kind WHEN N'LOG' THEN N'.trn' ELSE N'.bak' END;

IF @kind = N'FULL'
    BACKUP DATABASE MuyikMusicStudio TO DISK = @file WITH CHECKSUM, COMPRESSION, STATS = 5,
        MAXTRANSFERSIZE = 4194304, BUFFERCOUNT = 64;   -- larger buffers speed up big LOB-heavy backups
ELSE IF @kind = N'DIFF'
    BACKUP DATABASE MuyikMusicStudio TO DISK = @file WITH DIFFERENTIAL, CHECKSUM, COMPRESSION, STATS = 10;
ELSE
    BACKUP LOG MuyikMusicStudio TO DISK = @file WITH CHECKSUM, COMPRESSION;

RESTORE VERIFYONLY FROM DISK = @file WITH CHECKSUM;
GO
/* Encryption at rest: enable Transparent Data Encryption (Enterprise/Standard 2019+):
   USE master; CREATE MASTER KEY ENCRYPTION BY PASSWORD = '<pwd>';
   CREATE CERTIFICATE MuyikTdeCert WITH SUBJECT = 'Muyik TDE';
   BACKUP CERTIFICATE MuyikTdeCert TO FILE = '...' WITH PRIVATE KEY (FILE = '...', ENCRYPTION BY PASSWORD = '<pwd>');  -- keep safe!
   USE MuyikMusicStudio; CREATE DATABASE ENCRYPTION KEY WITH ALGORITHM = AES_256 ENCRYPTION BY SERVER CERTIFICATE MuyikTdeCert;
   ALTER DATABASE MuyikMusicStudio SET ENCRYPTION ON;
*/
