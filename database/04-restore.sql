/*
  Restore procedure. Stop the API (and its background workers) first so no connections are open.
  Point-in-time example: restore last FULL, latest DIFF, then LOG backups up to STOPAT.
*/
USE master;
GO
ALTER DATABASE MuyikMusicStudio SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
GO
RESTORE DATABASE MuyikMusicStudio FROM DISK = N'F:\SQLBackups\MuyikMusicStudio\MuyikMusicStudio_FULL_20261122_010000.bak'
    WITH NORECOVERY, REPLACE, CHECKSUM, STATS = 5;
RESTORE DATABASE MuyikMusicStudio FROM DISK = N'F:\SQLBackups\MuyikMusicStudio\MuyikMusicStudio_DIFF_20261123_010000.bak'
    WITH NORECOVERY, CHECKSUM;
RESTORE LOG MuyikMusicStudio FROM DISK = N'F:\SQLBackups\MuyikMusicStudio\MuyikMusicStudio_LOG_20261123_101500.trn'
    WITH NORECOVERY, STOPAT = '2026-11-23T10:10:00';
RESTORE DATABASE MuyikMusicStudio WITH RECOVERY;
GO
ALTER DATABASE MuyikMusicStudio SET MULTI_USER;
GO
-- To restore to a different name for testing:
-- RESTORE DATABASE MuyikMusicStudio_Test FROM DISK = N'...bak'
--   WITH MOVE 'MuyikMusicStudio_data' TO N'D:\SQLData\MuyikMusicStudio_Test.mdf',
--        MOVE 'MuyikMusicStudio_log'  TO N'E:\SQLLogs\MuyikMusicStudio_Test_log.ldf', RECOVERY;
DBCC CHECKDB (MuyikMusicStudio) WITH NO_INFOMSGS;
