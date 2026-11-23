using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Domain;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Api.Controllers;

public record ProfileDto([Required, MaxLength(120)] string DisplayName, [MaxLength(2000)] string? Bio, [MaxLength(80)] string? Country,
    [MaxLength(80)] string? PrimaryInstrument, [MaxLength(40)] string? SkillLevel);
public record SettingsDto(string Theme, string DefaultExportFormat, string ChordDiagramInstrument, [Range(0, 4)] int CountInBars,
    string MetronomeSound, string PreferredLanguage, bool EmailNotifications, string EditorMode);
public record ChangePlanRequest([Required] string PlanCode);

[ApiController]
[Authorize]
[Route("api/account")]
public class AccountController(AppDbContext db, PlanService plans, AuditService audit, IConfiguration config) : ControllerBase
{
    [HttpGet("profile")]
    public async Task<IActionResult> GetProfile() => Ok(await db.UserProfiles.FindAsync(User.UserId()));

    [HttpPut("profile")]
    public async Task<IActionResult> PutProfile(ProfileDto dto)
    {
        var p = await db.UserProfiles.FindAsync(User.UserId());
        if (p == null) { p = new UserProfile { UserId = User.UserId() }; db.UserProfiles.Add(p); }
        p.DisplayName = dto.DisplayName.Trim(); p.Bio = dto.Bio; p.Country = dto.Country; p.PrimaryInstrument = dto.PrimaryInstrument;
        p.SkillLevel = dto.SkillLevel; p.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Ok(p);
    }

    [HttpGet("settings")]
    public async Task<IActionResult> GetSettings() => Ok(await db.UserSettings.FindAsync(User.UserId()) ?? new UserSettings { UserId = User.UserId() });

    [HttpPut("settings")]
    public async Task<IActionResult> PutSettings(SettingsDto dto)
    {
        var s = await db.UserSettings.FindAsync(User.UserId());
        if (s == null) { s = new UserSettings { UserId = User.UserId() }; db.UserSettings.Add(s); }
        s.Theme = dto.Theme; s.DefaultExportFormat = dto.DefaultExportFormat; s.ChordDiagramInstrument = dto.ChordDiagramInstrument;
        s.CountInBars = dto.CountInBars; s.MetronomeSound = dto.MetronomeSound; s.PreferredLanguage = dto.PreferredLanguage;
        s.EmailNotifications = dto.EmailNotifications; s.EditorMode = dto.EditorMode; s.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Ok(s);
    }

    /// <summary>Records the user's declaration that they own, or are authorised to process, the voices they upload for harmony generation.</summary>
    [HttpPost("voice-consent")]
    public async Task<IActionResult> VoiceConsent()
    {
        var u = await db.Users.FirstAsync(x => x.UserId == User.UserId());
        u.VoiceConsentAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await audit.LogAsync(u.UserId, "voice.consent_granted", "User", u.UserId.ToString());
        return Ok(new { u.VoiceConsentAt });
    }

    [HttpGet("usage")]
    public async Task<IActionResult> Usage()
    {
        var plan = await plans.GetPlanAsync(User.UserId());
        return Ok(new { plan, usage = await plans.GetUsageAsync(User.UserId()) });
    }

    [AllowAnonymous]
    [HttpGet("plans")]
    public async Task<IActionResult> Plans() => Ok(await db.SubscriptionPlans.Where(p => p.IsActive).OrderBy(p => p.SortOrder).ToListAsync());

    [HttpGet("subscription")]
    public async Task<IActionResult> Subscription()
    {
        var uid = User.UserId();
        var subs = await db.UserSubscriptions.Include(s => s.Plan).Where(s => s.UserId == uid).OrderByDescending(s => s.StartedAt).Take(10).ToListAsync();
        var payments = await db.Payments.Where(p => p.UserId == uid).OrderByDescending(p => p.CreatedAt).Take(20).ToListAsync();
        return Ok(new { current = await plans.GetPlanAsync(uid), subscriptions = subs, payments });
    }

    /// <summary>
    /// Changes plan. Paid plans create a Payment record; with Payments:Provider = "manual" the payment remains Pending until an
    /// administrator approves it (or is auto-approved when Payments:AutoApprove is true, intended for development only).
    /// Plug a payment gateway in here (Stripe, Paystack, Flutterwave...) and activate the subscription from its webhook.
    /// </summary>
    [HttpPost("subscription")]
    public async Task<IActionResult> ChangePlan(ChangePlanRequest req)
    {
        var uid = User.UserId();
        var plan = await db.SubscriptionPlans.FirstOrDefaultAsync(p => p.Code == req.PlanCode && p.IsActive);
        if (plan == null) return NotFound(new { error = "Plan not found." });
        var autoApprove = plan.MonthlyPrice == 0 || config.GetValue("Payments:AutoApprove", false);

        var sub = new UserSubscription
        {
            UserId = uid, SubscriptionPlanId = plan.SubscriptionPlanId, Status = autoApprove ? "Active" : "PendingPayment",
            EndsAt = plan.MonthlyPrice == 0 ? null : DateTime.UtcNow.AddMonths(1),
        };
        await db.InTransactionAsync(async () =>
        {
        db.UserSubscriptions.Add(sub);
        if (plan.MonthlyPrice > 0)
            db.Payments.Add(new Payment
            {
                UserId = uid, UserSubscriptionId = sub.UserSubscriptionId, Amount = plan.MonthlyPrice, Currency = plan.Currency,
                Provider = config["Payments:Provider"] ?? "manual", Status = autoApprove ? "Succeeded" : "Pending",
                ProviderReference = "MMS-" + Guid.NewGuid().ToString("N")[..12].ToUpperInvariant(),
            });
        if (autoApprove)
            await db.UserSubscriptions.Where(s => s.UserId == uid && s.Status == "Active" && s.UserSubscriptionId != sub.UserSubscriptionId)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, "Replaced"));
        await db.SaveChangesAsync();
        });
        await audit.LogAsync(uid, "subscription.change", "UserSubscription", sub.UserSubscriptionId.ToString(), $"plan={plan.Code} status={sub.Status}");
        return Ok(new { sub.Status, plan = plan.Code });
    }

    [HttpPost("subscription/cancel")]
    public async Task<IActionResult> Cancel()
    {
        var uid = User.UserId();
        var n = await db.UserSubscriptions.Where(s => s.UserId == uid && s.Status == "Active" && s.Plan!.Code != "FREE")
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.AutoRenew, false));
        await audit.LogAsync(uid, "subscription.cancel_autorenew", "UserSubscription", null, $"count={n}");
        return Ok(new { message = "Auto-renew disabled. Your plan stays active until the end of the billing period." });
    }
}
