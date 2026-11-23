/*
  OPTIONAL: move AudioFiles.AudioData from VARBINARY(MAX) in-row/LOB pages to FILESTREAM.

  When to use it: average files larger than ~1 MB (almost always true for audio), very large libraries, or when
  you want audio blobs to live in NTFS containers managed by SQL Server while keeping full transactional
  consistency and including them in normal database backups.

  The application needs NO code changes: SqlAudioStorage only uses T-SQL (.WRITE, SUBSTRING, DATALENGTH,
  HASHBYTES), which work transparently against FILESTREAM columns.

  Prerequisites (not available on Azure SQL Database / Linux SQL Server):
    1. SQL Server Configuration Manager > SQL Server service > FILESTREAM tab > enable for T-SQL access
       (and for file I/O access if you want Win32 streaming later). Restart the service.
    2. Run this script during a maintenance window. It copies all audio, so size the target volume for 2x data.
*/
EXEC sp_configure 'filestream access level', 2;
RECONFIGURE;
GO
USE MuyikMusicStudio;
GO
IF NOT EXISTS (SELECT 1 FROM sys.filegroups WHERE type = 'FD')
BEGIN
    ALTER DATABASE MuyikMusicStudio ADD FILEGROUP AudioFileStream CONTAINS FILESTREAM;
    ALTER DATABASE MuyikMusicStudio ADD FILE (NAME = AudioFileStreamData, FILENAME = N'D:\SQLData\MuyikAudioFS') TO FILEGROUP AudioFileStream;
END
GO
-- FILESTREAM requires a UNIQUEIDENTIFIER ROWGUIDCOL with a unique constraint. AudioFileId already is a GUID primary key.
ALTER TABLE dbo.AudioFiles ALTER COLUMN AudioFileId ADD ROWGUIDCOL;
GO
ALTER TABLE dbo.AudioFiles SET (FILESTREAM_ON = AudioFileStream);
GO
ALTER TABLE dbo.AudioFiles ADD AudioDataFs VARBINARY(MAX) FILESTREAM NULL;
GO
-- Copy in batches to keep log growth manageable.
DECLARE @n INT = 1;
WHILE @n > 0
BEGIN
    UPDATE TOP (50) dbo.AudioFiles SET AudioDataFs = AudioData WHERE AudioData IS NOT NULL AND AudioDataFs IS NULL;
    SET @n = @@ROWCOUNT;
    CHECKPOINT;
END
GO
ALTER TABLE dbo.AudioFiles DROP COLUMN AudioData;
GO
EXEC sp_rename 'dbo.AudioFiles.AudioDataFs', 'AudioData', 'COLUMN';
GO
/* Note: EF Core migrations still model AudioData as varbinary(max). Future migrations that do not touch the
   column are unaffected; if a migration ever rebuilds AudioFiles, re-apply this script afterwards. */
