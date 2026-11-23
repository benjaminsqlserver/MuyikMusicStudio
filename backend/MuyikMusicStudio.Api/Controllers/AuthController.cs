using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Api.Controllers;

public record RegisterRequest([Required, EmailAddress, MaxLength(256)] string Email, [Required, MinLength(8), MaxLength(128)] string Password, [MaxLength(120)] string? DisplayName);
public record LoginRequest([Required] string Email, [Required] string Password);
public record ForgotPasswordRequest([Required, EmailAddress] string Email);
public record ResetPasswordRequest([Required] string Token, [Required, MinLength(8), MaxLength(128)] string NewPassword);
public record ChangePasswordRequest([Required] string CurrentPassword, [Required, MinLength(8), MaxLength(128)] string NewPassword);

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("auth")]
public class AuthController(AppDbContext db, TokenService tokens, AuditService audit, IEmailSender email,
    IConfiguration config, IWebHostEnvironment env, PlanService plans) : ControllerBase
{
    [HttpPost("register")]
    public async Task<IActionResult> Register(RegisterRequest req)
    {
        var emailNorm = req.Email.Trim().ToLowerInvariant();
        if (await db.Users.AnyAsync(u => u.Email == emailNorm))
            return Conflict(new { error = "An account with this email already exists." });
        if (!PasswordIsStrong(req.Password))
            return BadRequest(new { error = "Password must be at least 8 characters and include letters and numbers." });

        var free = await db.SubscriptionPlans.FirstAsync(p => p.Code == "FREE");
        var user = new User { Email = emailNorm, PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password) };
        user.Profile = new UserProfile { UserId = user.UserId, DisplayName = string.IsNullOrWhiteSpace(req.DisplayName) ? emailNorm.Split('@')[0] : req.DisplayName.Trim() };
        user.Settings = new UserSettings { UserId = user.UserId };
        user.Subscriptions.Add(new UserSubscription { UserId = user.UserId, SubscriptionPlanId = free.SubscriptionPlanId });
        db.Users.Add(user);
        await db.SaveChangesAsync();
        await audit.LogAsync(user.UserId, "user.register", "User", user.UserId.ToString());
        return Ok(new { token = tokens.CreateToken(user), user = await MeDto(user) });
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest req)
    {
        var emailNorm = req.Email.Trim().ToLowerInvariant();
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == emailNorm);
        if (user == null || !BCrypt.Net.BCrypt.Verify(req.Password, user.PasswordHash))
        {
            await audit.LogAsync(user?.UserId, "user.login_failed", "User", emailNorm);
            return Unauthorized(new { error = "Invalid email or password." });
        }
        if (!user.IsActive) return StatusCode(403, new { error = "This account has been disabled." });
        user.LastLoginAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await audit.LogAsync(user.UserId, "user.login", "User", user.UserId.ToString());
        return Ok(new { token = tokens.CreateToken(user), user = await MeDto(user) });
    }

    [HttpPost("forgot-password")]
    public async Task<IActionResult> ForgotPassword(ForgotPasswordRequest req)
    {
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == req.Email.Trim().ToLowerInvariant());
        string? devToken = null;
        if (user != null && user.IsActive)
        {
            var token = TokenService.NewOpaqueToken();
            db.PasswordResetTokens.Add(new PasswordResetToken
            {
                UserId = user.UserId, TokenHash = TokenService.Hash(token), ExpiresAt = DateTime.UtcNow.AddHours(1),
            });
            await db.SaveChangesAsync();
            var link = $"{config["App:FrontendUrl"]?.TrimEnd('/')}/reset-password?token={token}";
            await email.SendAsync(user.Email, "Reset your Muyik Music Studio password",
                $"Use this link within one hour to reset your password:\n\n{link}\n\nIf you did not request this, ignore this email.");
            await audit.LogAsync(user.UserId, "user.password_reset_requested", "User", user.UserId.ToString());
            if (env.IsDevelopment()) devToken = token;
        }
        // Always the same response so the endpoint cannot be used to discover accounts.
        return Ok(new { message = "If the email is registered, a reset link has been sent.", devResetToken = devToken });
    }

    [HttpPost("reset-password")]
    public async Task<IActionResult> ResetPassword(ResetPasswordRequest req)
    {
        if (!PasswordIsStrong(req.NewPassword))
            return BadRequest(new { error = "Password must be at least 8 characters and include letters and numbers." });
        var hash = TokenService.Hash(req.Token);
        var rec = await db.PasswordResetTokens.FirstOrDefaultAsync(t => t.TokenHash == hash && t.UsedAt == null && t.ExpiresAt > DateTime.UtcNow);
        if (rec == null) return BadRequest(new { error = "The reset link is invalid or has expired." });
        var user = await db.Users.FirstAsync(u => u.UserId == rec.UserId);
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.NewPassword);
        rec.UsedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await audit.LogAsync(user.UserId, "user.password_reset", "User", user.UserId.ToString());
        return Ok(new { message = "Password updated. You can now sign in." });
    }

    [Authorize]
    [HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword(ChangePasswordRequest req)
    {
        var user = await db.Users.FirstAsync(u => u.UserId == User.UserId());
        if (!BCrypt.Net.BCrypt.Verify(req.CurrentPassword, user.PasswordHash)) return BadRequest(new { error = "Current password is incorrect." });
        if (!PasswordIsStrong(req.NewPassword)) return BadRequest(new { error = "Password must be at least 8 characters and include letters and numbers." });
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.NewPassword);
        await db.SaveChangesAsync();
        await audit.LogAsync(user.UserId, "user.password_changed", "User", user.UserId.ToString());
        return Ok(new { message = "Password changed." });
    }

    [Authorize]
    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == User.UserId());
        return user == null ? Unauthorized() : Ok(await MeDto(user));
    }

    private async Task<object> MeDto(User user)
    {
        var profile = await db.UserProfiles.FindAsync(user.UserId);
        var plan = await plans.GetPlanAsync(user.UserId);
        return new
        {
            user.UserId, user.Email, user.Role, displayName = profile?.DisplayName, user.VoiceConsentAt,
            plan = new { plan.Code, plan.Name, plan.StemSeparationLevel, plan.AdvancedChords, plan.LyricsTranscription, plan.Mastering, plan.VoiceStudio, plan.BatchProcessing, plan.FullPracticeStudio, plan.MaxExportQuality, plan.MaxFileSizeMb },
        };
    }

    public static bool PasswordIsStrong(string p) => p.Length >= 8 && p.Any(char.IsLetter) && p.Any(char.IsDigit);
}
