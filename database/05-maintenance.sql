/* Monitoring & maintenance queries for an audio-heavy SQL Server database. */
USE MuyikMusicStudio;
GO
-- 1. Audio volume by category and by user
SELECT AudioCategory, COUNT(*) AS Files, SUM(FileSizeBytes) / 1048576.0 AS MB FROM dbo.AudioFiles GROUP BY AudioCategory ORDER BY MB DESC;
SELECT TOP (20) u.Email, COUNT(*) AS Files, SUM(a.FileSizeBytes) / 1048576.0 AS MB
FROM dbo.AudioFiles a JOIN dbo.Users u ON u.UserId = a.UserId GROUP BY u.Email ORDER BY MB DESC;

-- 2. Data/log file usage and log reuse waits (LOG_BACKUP => schedule more frequent log backups)
SELECT name, type_desc, size * 8 / 1024 AS SizeMB, FILEPROPERTY(name, 'SpaceUsed') * 8 / 1024 AS UsedMB FROM sys.database_files;
SELECT name, log_reuse_wait_desc, recovery_model_desc FROM sys.databases WHERE name = DB_NAME();

-- 3. Space used by the AudioFiles table (LOB pages hold the audio)
EXEC sp_spaceused N'dbo.AudioFiles';

-- 4. Abandoned chunked uploads (> 24 h in Uploading) - safe to delete
SELECT AudioFileId, FileName, FileSizeBytes, ExpectedSizeBytes, CreatedAt FROM dbo.AudioFiles
WHERE ProcessingStatus = 'Uploading' AND CreatedAt < DATEADD(HOUR, -24, SYSUTCDATETIME());
-- DELETE FROM dbo.AudioFiles WHERE ProcessingStatus = 'Uploading' AND CreatedAt < DATEADD(HOUR, -24, SYSUTCDATETIME());

-- 5. Reclaim LOB space after large deletions (online, low impact). Never use SHRINKDATABASE routinely.
-- ALTER INDEX ALL ON dbo.AudioFiles REORGANIZE WITH (LOB_COMPACTION = ON);

-- 6. Integrity check (weekly)
-- DBCC CHECKDB (MuyikMusicStudio) WITH NO_INFOMSGS, PHYSICAL_ONLY;

-- 7. Failed processing jobs in the last day
SELECT JobType, COUNT(*) AS Failed, MAX(ErrorMessage) AS SampleError FROM dbo.AudioProcessingJobs
WHERE Status = 'Failed' AND CompletedAt > DATEADD(DAY, -1, SYSUTCDATETIME()) GROUP BY JobType;
