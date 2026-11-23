/*
  Muyik Music Studio - database creation with storage sized for audio.
  Run once as a sysadmin BEFORE the first application start (or let EF create a default database instead).
  Audio lives in AudioFiles.AudioData, so put the data files on a large, fast volume and size them up-front
  to avoid constant autogrowth. Adjust paths and sizes for your server.
*/
USE master;
GO
IF DB_ID(N'MuyikMusicStudio') IS NULL
BEGIN
    CREATE DATABASE MuyikMusicStudio
    ON PRIMARY
        (NAME = MuyikMusicStudio_data, FILENAME = N'D:\SQLData\MuyikMusicStudio.mdf', SIZE = 10GB, FILEGROWTH = 2GB)
    LOG ON
        (NAME = MuyikMusicStudio_log,  FILENAME = N'E:\SQLLogs\MuyikMusicStudio_log.ldf', SIZE = 4GB, FILEGROWTH = 1GB);
END
GO
-- FULL recovery for point-in-time restore. Large chunked uploads are logged; schedule frequent log backups
-- (see 03-backup.sql) so the transaction log is truncated regularly.
ALTER DATABASE MuyikMusicStudio SET RECOVERY FULL;
ALTER DATABASE MuyikMusicStudio SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE; -- readers don't block uploads
ALTER DATABASE MuyikMusicStudio SET PAGE_VERIFY CHECKSUM;
GO

/* Application login (SQL authentication). Prefer Windows/Entra authentication where available. */
-- CREATE LOGIN muyik_app WITH PASSWORD = '<strong password>';
-- USE MuyikMusicStudio; CREATE USER muyik_app FOR LOGIN muyik_app;
-- ALTER ROLE db_datareader ADD MEMBER muyik_app; ALTER ROLE db_datawriter ADD MEMBER muyik_app;
-- GRANT EXECUTE TO muyik_app;
-- The account that runs EF migrations additionally needs db_ddladmin (or run migrations with a separate deploy account).
-- For the admin backup endpoint: GRANT BACKUP DATABASE TO muyik_app; (and ensure the SQL Server service can write to the backup folder)
