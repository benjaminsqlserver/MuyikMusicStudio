using System.Data;
using Microsoft.Data.SqlClient;

namespace MuyikMusicStudio.Api.Data;

/// <summary>
/// Binary audio access for the AudioFiles.AudioData column. All reads and writes stream through ADO.NET
/// (SequentialAccess readers, Stream-valued parameters and UPDATE .WRITE appends) so large audio is never
/// fully buffered in application memory. Works unchanged when AudioData is converted to a FILESTREAM column
/// (see database/02-enable-filestream.sql) because T-SQL access to FILESTREAM data is transparent.
/// </summary>
public interface IAudioStorage
{
    Task InitializeEmptyAsync(Guid audioFileId, CancellationToken ct);
    /// <summary>Appends a chunk at the expected offset. Returns the new total size, or null when the offset did not match.</summary>
    Task<long?> AppendChunkAsync(Guid audioFileId, long expectedOffset, byte[] buffer, int count, CancellationToken ct);
    /// <summary>Writes the full content from a stream (replacing nothing: target row must have no data yet).</summary>
    Task<long> WriteFromStreamAsync(Guid audioFileId, Stream source, CancellationToken ct);
    Task<Stream> OpenReadAsync(Guid audioFileId, long start, long length, CancellationToken ct);
    Task<byte[]> ReadHeaderAsync(Guid audioFileId, int count, CancellationToken ct);
    Task<string?> ComputeSha256Async(Guid audioFileId, CancellationToken ct);
    Task ClearAsync(Guid audioFileId, CancellationToken ct);
}

public class SqlAudioStorage(IConfiguration config) : IAudioStorage
{
    private readonly string _cs = config.GetConnectionString("Default")
        ?? throw new InvalidOperationException("ConnectionStrings:Default is not configured.");

    private async Task<SqlConnection> OpenAsync(CancellationToken ct)
    {
        var c = new SqlConnection(_cs);
        await c.OpenAsync(ct);
        return c;
    }

    public async Task InitializeEmptyAsync(Guid id, CancellationToken ct)
    {
        await using var c = await OpenAsync(ct);
        await using var cmd = new SqlCommand(
            "UPDATE dbo.AudioFiles SET AudioData = 0x, FileSizeBytes = 0 WHERE AudioFileId = @id", c);
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<long?> AppendChunkAsync(Guid id, long expectedOffset, byte[] buffer, int count, CancellationToken ct)
    {
        await using var c = await OpenAsync(ct);
        // .WRITE(@chunk, NULL, NULL) appends to the existing VARBINARY(MAX) value with minimal logging under
        // SIMPLE/BULK_LOGGED recovery. The offset check makes retried chunks idempotent.
        await using var cmd = new SqlCommand(@"
UPDATE dbo.AudioFiles
SET AudioData.WRITE(@chunk, NULL, NULL), FileSizeBytes = FileSizeBytes + @len, UpdatedAt = SYSUTCDATETIME()
OUTPUT inserted.FileSizeBytes
WHERE AudioFileId = @id AND FileSizeBytes = @offset AND ProcessingStatus = 'Uploading'", c);
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        cmd.Parameters.Add("@offset", SqlDbType.BigInt).Value = expectedOffset;
        cmd.Parameters.Add("@len", SqlDbType.BigInt).Value = count;
        cmd.Parameters.Add("@chunk", SqlDbType.VarBinary, -1).Value = new ArraySegment<byte>(buffer, 0, count).ToArray();
        var result = await cmd.ExecuteScalarAsync(ct);
        return result is long l ? l : null;
    }

    public async Task<long> WriteFromStreamAsync(Guid id, Stream source, CancellationToken ct)
    {
        await using var c = await OpenAsync(ct);
        // A Stream-valued parameter is streamed to SQL Server by SqlClient without buffering the whole payload.
        await using var cmd = new SqlCommand(@"
UPDATE dbo.AudioFiles SET AudioData = @data, UpdatedAt = SYSUTCDATETIME() WHERE AudioFileId = @id;
SELECT CAST(DATALENGTH(AudioData) AS BIGINT) FROM dbo.AudioFiles WHERE AudioFileId = @id;", c);
        cmd.CommandTimeout = 0;
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        cmd.Parameters.Add("@data", SqlDbType.VarBinary, -1).Value = source;
        var size = (long)(await cmd.ExecuteScalarAsync(ct) ?? 0L);
        await using var upd = new SqlCommand("UPDATE dbo.AudioFiles SET FileSizeBytes = @s WHERE AudioFileId = @id", c);
        upd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        upd.Parameters.Add("@s", SqlDbType.BigInt).Value = size;
        await upd.ExecuteNonQueryAsync(ct);
        return size;
    }

    public async Task<Stream> OpenReadAsync(Guid id, long start, long length, CancellationToken ct)
    {
        var c = await OpenAsync(ct);
        try
        {
            var cmd = new SqlCommand(
                "SELECT SUBSTRING(AudioData, @start, @len) FROM dbo.AudioFiles WHERE AudioFileId = @id", c);
            cmd.CommandTimeout = 0;
            cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
            cmd.Parameters.Add("@start", SqlDbType.BigInt).Value = start + 1; // SUBSTRING is 1-based
            cmd.Parameters.Add("@len", SqlDbType.BigInt).Value = length;
            var reader = await cmd.ExecuteReaderAsync(CommandBehavior.SequentialAccess | CommandBehavior.SingleRow, ct);
            if (!await reader.ReadAsync(ct) || await reader.IsDBNullAsync(0, ct))
            {
                await reader.DisposeAsync();
                await c.DisposeAsync();
                return Stream.Null;
            }
            return new OwnedStream(reader.GetStream(0), reader, cmd, c);
        }
        catch
        {
            await c.DisposeAsync();
            throw;
        }
    }

    public async Task<byte[]> ReadHeaderAsync(Guid id, int count, CancellationToken ct)
    {
        await using var c = await OpenAsync(ct);
        await using var cmd = new SqlCommand("SELECT SUBSTRING(AudioData, 1, @n) FROM dbo.AudioFiles WHERE AudioFileId = @id", c);
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        cmd.Parameters.Add("@n", SqlDbType.Int).Value = count;
        return await cmd.ExecuteScalarAsync(ct) as byte[] ?? [];
    }

    public async Task<string?> ComputeSha256Async(Guid id, CancellationToken ct)
    {
        await using var c = await OpenAsync(ct);
        await using var cmd = new SqlCommand("SELECT HASHBYTES('SHA2_256', AudioData) FROM dbo.AudioFiles WHERE AudioFileId = @id", c);
        cmd.CommandTimeout = 0;
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        return await cmd.ExecuteScalarAsync(ct) is byte[] h ? Convert.ToHexString(h) : null;
    }

    public async Task ClearAsync(Guid id, CancellationToken ct)
    {
        await using var c = await OpenAsync(ct);
        await using var cmd = new SqlCommand("UPDATE dbo.AudioFiles SET AudioData = NULL WHERE AudioFileId = @id", c);
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        await cmd.ExecuteNonQueryAsync(ct);
    }

    /// <summary>Stream that owns the reader/command/connection used to produce it.</summary>
    private sealed class OwnedStream(Stream inner, SqlDataReader reader, SqlCommand cmd, SqlConnection conn) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => inner.Read(buffer, offset, count);
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken ct) => inner.ReadAsync(buffer, offset, count, ct);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) => inner.ReadAsync(buffer, ct);
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing)
        {
            if (disposing) { inner.Dispose(); reader.Dispose(); cmd.Dispose(); conn.Dispose(); }
            base.Dispose(disposing);
        }
        public override async ValueTask DisposeAsync()
        {
            await inner.DisposeAsync(); await reader.DisposeAsync(); await cmd.DisposeAsync(); await conn.DisposeAsync();
            GC.SuppressFinalize(this);
        }
    }
}
