using System.ComponentModel.DataAnnotations;
using System.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Api.Controllers;

public record PlanUpdate([Required, MaxLength(80)] string Name, [MaxLength(1000)] string Description, [Range(0, 100000)] decimal MonthlyPrice,
    [Range(0, int.MaxValue)] int MaxUploadsPerMonth, [Range(0, int.MaxValue)] int MaxProjects, [Range(0, long.MaxValue)] long MaxStorageMb,
    [Range(1, 10240)] int MaxFileSizeMb, [Range(0, int.MaxValue)] int MaxProcessingMinutesPerMonth, [Range(2, 6)] int StemSeparationLevel,
    bool AdvancedChords, bool LyricsTranscription, bool Mastering, bool VoiceStudio, bool BatchProcessing, bool PriorityProcessing,
    bool FullPracticeStudio, string MaxExportQuality, bool IsActive);
public record UserUpdate(string? Role, bool? IsActive, string? PlanCode);
public record BackupRequest(string? Directory);

[ApiController]
[Authorize(Roles = Roles.Admin)]
[Route("api/admin")]
public class AdminController(AppDbContext db, AuditService audit, IAiServiceClient ai, IConfiguration config) : ControllerBase
{
    [HttpGet("plans")]
    public async Task<IActionResult> Plans() => Ok(await db.SubscriptionPlans.OrderBy(p => p.SortOrder).ToListAsync());

    [HttpPut("plans/{id:int}")]
    public async Task<IActionResult> UpdatePlan(int id, PlanUpdate u)
    {
        var p = await db.SubscriptionPlans.FindAsync(id) ?? throw new ApiException(404, "Plan not found.");
        if (!new[] { "standard", "high", "studio" }.Contains(u.MaxExportQuality)) return BadRequest(new { error = "Invalid export quality." });
        p.Name = u.Name; p.Description = u.Description; p.MonthlyPrice = u.MonthlyPrice; p.MaxUploadsPerMonth = u.MaxUploadsPerMonth;
        p.MaxProjects = u.MaxProjects; p.MaxStorageMb = u.MaxStorageMb; p.MaxFileSizeMb = u.MaxFileSizeMb;
        p.MaxProcessingMinutesPerMonth = u.MaxProcessingMinutesPerMonth; p.StemSeparationLevel = u.StemSeparationLevel;
        p.AdvancedChords = u.AdvancedChords; p.LyricsTranscription = u.LyricsTranscription; p.Mastering = u.Mastering;
        p.VoiceStudio = u.VoiceStudio; p.BatchProcessing = u.BatchProcessing; p.PriorityProcessing = u.PriorityProcessing;
        p.FullPracticeStudio = u.FullPracticeStudio; p.MaxExportQuality = u.MaxExportQuality; p.IsActive = u.IsActive;
        await db.SaveChangesAsync();
        await audit.LogAsync(User.UserId(), "admin.plan_update", "SubscriptionPlan", id.ToString(), p.Code);
        return Ok(p);
    }

    [HttpGet("users")]
    public async Task<IActionResult> Users([FromQuery] string? q, [FromQuery] int take = 100)
    {
        var query = db.Users.AsQueryable();
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(u => u.Email.Contains(q));
        var users = await query.OrderByDescending(u => u.CreatedAt).Take(Math.Clamp(take, 1, 500)).Select(u => new
        {
            u.UserId, u.Email, u.Role, u.IsActive, u.CreatedAt, u.LastLoginAt,
            displayName = db.UserProfiles.Where(p => p.UserId == u.UserId).Select(p => p.DisplayName).FirstOrDefault(),
            plan = db.UserSubscriptions.Where(s => s.UserId == u.UserId && s.Status == "Active").OrderByDescending(s => s.StartedAt).Select(s => s.Plan!.Code).FirstOrDefault() ?? "FREE",
            storageBytes = db.AudioFiles.Where(a => a.UserId == u.UserId).Sum(a => (long?)a.FileSizeBytes) ?? 0,
            projects = db.MusicProjects.Count(p => p.UserId == u.UserId),
        }).ToListAsync();
        return Ok(users);
    }

    [HttpPut("users/{id:guid}")]
    public async Task<IActionResult> UpdateUser(Guid id, UserUpdate u)
    {
        var user = await db.Users.FindAsync(id) ?? throw new ApiException(404, "User not found.");
        if (u.Role != null)
        {
            if (u.Role is not (Roles.User or Roles.Admin)) return BadRequest(new { error = "Invalid role." });
            if (id == User.UserId() && u.Role != Roles.Admin) return BadRequest(new { error = "You cannot remove your own admin role." });
            user.Role = u.Role;
        }
        if (u.IsActive != null)
        {
            if (id == User.UserId() && u.IsActive == false) return BadRequest(new { error = "You cannot disable your own account." });
            user.IsActive = u.IsActive.Value;
        }
        if (u.PlanCode != null)
        {
            var plan = await db.SubscriptionPlans.FirstOrDefaultAsync(p => p.Code == u.PlanCode) ?? throw new ApiException(404, "Plan not found.");
            await db.UserSubscriptions.Where(s => s.UserId == id && s.Status == "Active").ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, "Replaced"));
            db.UserSubscriptions.Add(new UserSubscription { UserId = id, SubscriptionPlanId = plan.SubscriptionPlanId, Status = "Active" });
        }
        await db.SaveChangesAsync();
        await audit.LogAsync(User.UserId(), "admin.user_update", "User", id.ToString(), $"role={u.Role} active={u.IsActive} plan={u.PlanCode}");
        return Ok();
    }

    [HttpGet("payments")]
    public async Task<IActionResult> Payments() => Ok(await db.Payments.OrderByDescending(p => p.CreatedAt).Take(200).ToListAsync());

    [HttpPost("payments/{id:guid}/approve")]
    public async Task<IActionResult> ApprovePayment(Guid id)
    {
        var p = await db.Payments.FindAsync(id) ?? throw new ApiException(404, "Payment not found.");
        if (p.Status != "Pending") return Conflict(new { error = "Payment is not pending." });
        await db.InTransactionAsync(async () => {
        p.Status = "Succeeded";
        if (p.UserSubscriptionId != null)
        {
            await db.UserSubscriptions.Where(s => s.UserId == p.UserId && s.Status == "Active").ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, "Replaced"));
            var sub = await db.UserSubscriptions.FindAsync(p.UserSubscriptionId.Value);
            if (sub != null) { sub.Status = "Active"; sub.StartedAt = DateTime.UtcNow; sub.EndsAt = DateTime.UtcNow.AddMonths(1); }
        }
        await db.SaveChangesAsync();
        });
        await audit.LogAsync(User.UserId(), "admin.payment_approve", "Payment", id.ToString());
        return Ok(p);
    }

    [HttpGet("jobs")]
    public async Task<IActionResult> Jobs([FromQuery] string? status) =>
        Ok(await db.AudioProcessingJobs.Where(j => status == null || j.Status.ToString() == status)
            .OrderByDescending(j => j.CreatedAt).Take(200).ToListAsync());

    [HttpGet("audit-logs")]
    public async Task<IActionResult> AuditLogs([FromQuery] int take = 200) =>
        Ok(await db.AuditLogs.OrderByDescending(a => a.AuditLogId).Take(Math.Clamp(take, 1, 1000)).ToListAsync());

    /// <summary>Storage monitoring: database/log file sizes, audio volume and top consumers.</summary>
    [HttpGet("storage")]
    public async Task<IActionResult> Storage()
    {
        var byCategory = await db.AudioFiles.GroupBy(a => a.AudioCategory)
            .Select(g => new { category = g.Key.ToString(), files = g.Count(), bytes = g.Sum(a => a.FileSizeBytes) }).ToListAsync();
        var topUsers = await db.AudioFiles.GroupBy(a => a.UserId)
            .Select(g => new { userId = g.Key, bytes = g.Sum(a => a.FileSizeBytes), files = g.Count() })
            .OrderByDescending(x => x.bytes).Take(10).ToListAsync();
        var dbFiles = new List<object>();
        object? log = null;
        if (db.Database.IsRelational())
        {
            await using var c = new SqlConnection(config.GetConnectionString("Default"));
            await c.OpenAsync();
            await using (var cmd = new SqlCommand("SELECT name, type_desc, physical_name, CAST(size AS BIGINT) * 8192, CAST(FILEPROPERTY(name, 'SpaceUsed') AS BIGINT) * 8192 FROM sys.database_files", c))
            await using (var r = await cmd.ExecuteReaderAsync())
                while (await r.ReadAsync())
                    dbFiles.Add(new { name = r.GetString(0), type = r.GetString(1), path = r.GetString(2), sizeBytes = r.GetInt64(3), usedBytes = r.IsDBNull(4) ? (long?)null : r.GetInt64(4) });
            await using (var cmd = new SqlCommand("SELECT total_log_size_in_bytes, used_log_space_in_bytes, used_log_space_in_percent FROM sys.dm_db_log_space_usage", c))
            await using (var r = await cmd.ExecuteReaderAsync())
                if (await r.ReadAsync()) log = new { totalBytes = r.GetInt64(0), usedBytes = r.GetInt64(1), usedPercent = r.GetFloat(2) };
        }
        return Ok(new { byCategory, topUsers, databaseFiles = dbFiles, transactionLog = log, totalAudioBytes = byCategory.Sum(x => x.bytes) });
    }

    /// <summary>Runs a full, checksummed, copy-only backup to a directory on the SQL Server host.</summary>
    [HttpPost("backup")]
    public async Task<IActionResult> Backup(BackupRequest req)
    {
        var dir = string.IsNullOrWhiteSpace(req.Directory) ? config["Backup:Directory"] : req.Directory;
        if (string.IsNullOrWhiteSpace(dir)) return BadRequest(new { error = "Configure Backup:Directory or provide a directory." });
        await using var c = new SqlConnection(config.GetConnectionString("Default"));
        await c.OpenAsync();
        var dbName = c.Database;
        var path = Path.Combine(dir, $"{dbName}_{DateTime.UtcNow:yyyyMMdd_HHmmss}.bak");
        var sql = $"BACKUP DATABASE [{dbName.Replace("]", "]]")}] TO DISK = @path WITH COPY_ONLY, CHECKSUM, INIT, STATS = 10";
        await using var cmd = new SqlCommand(sql + ", COMPRESSION", c) { CommandTimeout = 0 };
        cmd.Parameters.Add("@path", SqlDbType.NVarChar, 4000).Value = path;
        try { await cmd.ExecuteNonQueryAsync(); }
        catch (SqlException ex) when (ex.Message.Contains("COMPRESSION", StringComparison.OrdinalIgnoreCase))
        {
            // Editions without backup compression (e.g. Express).
            cmd.CommandText = sql;
            await cmd.ExecuteNonQueryAsync();
        }
        await using (var verify = new SqlCommand("RESTORE VERIFYONLY FROM DISK = @path WITH CHECKSUM", c) { CommandTimeout = 0 })
        {
            verify.Parameters.Add("@path", SqlDbType.NVarChar, 4000).Value = path;
            await verify.ExecuteNonQueryAsync();
        }
        await audit.LogAsync(User.UserId(), "admin.backup", "Database", dbName, path);
        return Ok(new { path, verified = true });
    }

    [HttpGet("health")]
    public async Task<IActionResult> Health()
    {
        var aiHealth = await ai.HealthAsync(HttpContext.RequestAborted);
        var queued = await db.AudioProcessingJobs.CountAsync(j => j.Status == JobStatus.Queued);
        var running = await db.AudioProcessingJobs.CountAsync(j => j.Status == JobStatus.Running);
        var failed24h = await db.AudioProcessingJobs.CountAsync(j => j.Status == JobStatus.Failed && j.CompletedAt > DateTime.UtcNow.AddDays(-1));
        return Ok(new { aiService = aiHealth, queue = new { queued, running, failed24h } });
    }
}
