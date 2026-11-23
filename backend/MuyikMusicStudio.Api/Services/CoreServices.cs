using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Mail;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;

namespace MuyikMusicStudio.Api.Services;

public class ApiException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}

public static class ClaimsExtensions
{
    public static Guid UserId(this ClaimsPrincipal p) =>
        Guid.Parse(p.FindFirstValue(ClaimTypes.NameIdentifier) ?? p.FindFirstValue(JwtRegisteredClaimNames.Sub)
            ?? throw new ApiException(401, "Not authenticated."));
}

public class TokenService(IConfiguration config)
{
    public string CreateToken(User user)
    {
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config["Jwt:Key"]!));
        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.UserId.ToString()),
            new Claim(ClaimTypes.Email, user.Email),
            new Claim(ClaimTypes.Role, user.Role),
        };
        var token = new JwtSecurityToken(
            issuer: config["Jwt:Issuer"], audience: config["Jwt:Audience"], claims: claims,
            expires: DateTime.UtcNow.AddMinutes(config.GetValue("Jwt:ExpiryMinutes", 720)),
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    public static string NewOpaqueToken() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
        .Replace('+', '-').Replace('/', '_').TrimEnd('=');

    public static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}

public class AuditService(AppDbContext db, IHttpContextAccessor http)
{
    public async Task LogAsync(Guid? userId, string action, string? entityType = null, string? entityId = null, string? details = null)
    {
        db.AuditLogs.Add(new AuditLog
        {
            UserId = userId, Action = action, EntityType = entityType, EntityId = entityId,
            Details = details?.Length > 4000 ? details[..4000] : details,
            IpAddress = http.HttpContext?.Connection.RemoteIpAddress?.ToString(),
        });
        await db.SaveChangesAsync();
    }
}

public interface IEmailSender
{
    Task SendAsync(string to, string subject, string body);
}

/// <summary>Sends via SMTP when Smtp:Host is configured; otherwise writes the message to the log (development).</summary>
public class EmailSender(IConfiguration config, ILogger<EmailSender> log) : IEmailSender
{
    public async Task SendAsync(string to, string subject, string body)
    {
        var host = config["Smtp:Host"];
        if (string.IsNullOrWhiteSpace(host))
        {
            log.LogWarning("SMTP not configured. Email to {To}: {Subject}\n{Body}", to, subject, body);
            return;
        }
        using var client = new SmtpClient(host, config.GetValue("Smtp:Port", 587))
        {
            EnableSsl = config.GetValue("Smtp:EnableSsl", true),
            Credentials = new NetworkCredential(config["Smtp:User"], config["Smtp:Password"]),
        };
        await client.SendMailAsync(new MailMessage(config["Smtp:From"] ?? "no-reply@muyikmusicstudio.local", to, subject, body));
    }
}

public record UsageSummary(string Period, int UploadsThisMonth, int Projects, long StorageBytes, double ProcessingSecondsThisMonth);

public class PlanService(AppDbContext db)
{
    public static string CurrentPeriod => DateTime.UtcNow.ToString("yyyyMM");

    public async Task<SubscriptionPlan> GetPlanAsync(Guid userId)
    {
        var sub = await db.UserSubscriptions.Include(s => s.Plan)
            .Where(s => s.UserId == userId && s.Status == "Active" && (s.EndsAt == null || s.EndsAt > DateTime.UtcNow))
            .OrderByDescending(s => s.StartedAt).FirstOrDefaultAsync();
        return sub?.Plan ?? await db.SubscriptionPlans.FirstAsync(p => p.Code == "FREE");
    }

    public async Task<UsageSummary> GetUsageAsync(Guid userId)
    {
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var uploads = await db.AudioFiles.CountAsync(a => a.UserId == userId && a.AudioCategory == AudioCategory.Original && a.CreatedAt >= monthStart);
        var projects = await db.MusicProjects.CountAsync(p => p.UserId == userId);
        var storage = await db.AudioFiles.Where(a => a.UserId == userId).SumAsync(a => (long?)a.FileSizeBytes) ?? 0;
        var period = CurrentPeriod;
        var seconds = await db.ProcessingUsage.Where(u => u.UserId == userId && u.Period == period).SumAsync(u => (double?)u.AudioSeconds) ?? 0;
        return new UsageSummary(period, uploads, projects, storage, seconds);
    }

    public async Task EnsureCanCreateProjectAsync(Guid userId)
    {
        var plan = await GetPlanAsync(userId);
        var count = await db.MusicProjects.CountAsync(p => p.UserId == userId);
        if (count >= plan.MaxProjects)
            throw new ApiException(403, $"Your {plan.Name} plan allows {plan.MaxProjects} projects. Upgrade to add more.");
    }

    public async Task EnsureCanUploadAsync(Guid userId, long sizeBytes, bool countsAsUpload)
    {
        var plan = await GetPlanAsync(userId);
        var usage = await GetUsageAsync(userId);
        if (sizeBytes > plan.MaxFileSizeMb * 1024L * 1024L)
            throw new ApiException(413, $"File exceeds the {plan.MaxFileSizeMb} MB limit of the {plan.Name} plan.");
        if (countsAsUpload && usage.UploadsThisMonth >= plan.MaxUploadsPerMonth)
            throw new ApiException(403, $"Monthly upload limit ({plan.MaxUploadsPerMonth}) reached for the {plan.Name} plan.");
        if (usage.StorageBytes + sizeBytes > plan.MaxStorageMb * 1024L * 1024L)
            throw new ApiException(403, $"Storage limit ({plan.MaxStorageMb} MB) reached for the {plan.Name} plan.");
    }

    public async Task<SubscriptionPlan> EnsureCanProcessAsync(Guid userId, JobType type, int requestedStems, string? exportQuality)
    {
        var plan = await GetPlanAsync(userId);
        string? missing = type switch
        {
            JobType.Transcribe when !plan.LyricsTranscription => "Lyrics transcription",
            JobType.Master when !plan.Mastering => "AI mastering",
            JobType.VocalPitch or JobType.VocalCleanup or JobType.VocalAlign or JobType.Harmony when !plan.VoiceStudio => "Voice Studio",
            JobType.Separate when requestedStems > plan.StemSeparationLevel => $"{requestedStems}-stem separation",
            _ => null,
        };
        if (missing != null) throw new ApiException(403, $"{missing} is not included in the {plan.Name} plan.");
        if (exportQuality != null && QualityRank(exportQuality) > QualityRank(plan.MaxExportQuality))
            throw new ApiException(403, $"'{exportQuality}' export quality requires a higher plan.");
        var usage = await GetUsageAsync(userId);
        if (usage.ProcessingSecondsThisMonth >= plan.MaxProcessingMinutesPerMonth * 60)
            throw new ApiException(403, $"Monthly processing limit ({plan.MaxProcessingMinutesPerMonth} minutes) reached.");
        return plan;
    }

    public static int QualityRank(string q) => q switch { "standard" => 0, "high" => 1, "studio" => 2, _ => 0 };
}

public static class DbSeeder
{
    public static async Task SeedAsync(AppDbContext db, IConfiguration config)
    {
        if (!await db.SubscriptionPlans.AnyAsync())
        {
            db.SubscriptionPlans.AddRange(
                new SubscriptionPlan
                {
                    Code = "FREE", Name = "Free", SortOrder = 1, MonthlyPrice = 0,
                    Description = "Limited uploads, basic 2-stem separation, basic chord detection and standard practice tools.",
                    MaxUploadsPerMonth = 5, MaxProjects = 5, MaxStorageMb = 500, MaxFileSizeMb = 50, MaxProcessingMinutesPerMonth = 30,
                    StemSeparationLevel = 2, MaxExportQuality = "standard",
                },
                new SubscriptionPlan
                {
                    Code = "PRO", Name = "Pro", SortOrder = 2, MonthlyPrice = 9.99m,
                    Description = "Higher limits, advanced 4-stem separation, full practice studio, advanced chords, lyrics transcription and high-quality exports.",
                    MaxUploadsPerMonth = 100, MaxProjects = 100, MaxStorageMb = 10240, MaxFileSizeMb = 200, MaxProcessingMinutesPerMonth = 600,
                    StemSeparationLevel = 4, AdvancedChords = true, LyricsTranscription = true, FullPracticeStudio = true, MaxExportQuality = "high",
                },
                new SubscriptionPlan
                {
                    Code = "STUDIO", Name = "Studio", SortOrder = 3, MonthlyPrice = 24.99m,
                    Description = "Everything in Pro plus AI mastering, 6-stem separation, Voice Studio, batch and priority processing and extended limits.",
                    MaxUploadsPerMonth = 1000, MaxProjects = 1000, MaxStorageMb = 102400, MaxFileSizeMb = 1024, MaxProcessingMinutesPerMonth = 6000,
                    StemSeparationLevel = 6, AdvancedChords = true, LyricsTranscription = true, FullPracticeStudio = true,
                    Mastering = true, VoiceStudio = true, BatchProcessing = true, PriorityProcessing = true, MaxExportQuality = "studio",
                });
            await db.SaveChangesAsync();
        }

        var adminEmail = config["Admin:Email"];
        var adminPassword = config["Admin:Password"];
        if (!string.IsNullOrWhiteSpace(adminEmail) && !string.IsNullOrWhiteSpace(adminPassword)
            && !await db.Users.AnyAsync(u => u.Email == adminEmail.ToLower()))
        {
            var studio = await db.SubscriptionPlans.FirstAsync(p => p.Code == "STUDIO");
            var admin = new User
            {
                Email = adminEmail.ToLowerInvariant(), Role = Roles.Admin,
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(adminPassword),
            };
            admin.Profile = new UserProfile { UserId = admin.UserId, DisplayName = "Administrator" };
            admin.Settings = new UserSettings { UserId = admin.UserId };
            admin.Subscriptions.Add(new UserSubscription { UserId = admin.UserId, SubscriptionPlanId = studio.SubscriptionPlanId });
            db.Users.Add(admin);
            await db.SaveChangesAsync();
        }
    }
}
