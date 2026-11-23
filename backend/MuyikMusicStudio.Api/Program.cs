using System.Text;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using MuyikMusicStudio.Api.Data;
using MuyikMusicStudio.Api.Services;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

if (string.IsNullOrWhiteSpace(config["Jwt:Key"]) || config["Jwt:Key"]!.Length < 32)
    throw new InvalidOperationException("Jwt:Key must be configured with at least 32 characters.");

builder.Services.AddDbContext<AppDbContext>(o => o.UseSqlServer(config.GetConnectionString("Default"),
    sql => sql.EnableRetryOnFailure(3).CommandTimeout(120))
    // AudioFileContent is intentionally an optional table-split dependent: it is never materialised through EF.
    .ConfigureWarnings(w => w.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.RelationalEventId.OptionalDependentWithoutIdentifyingPropertyWarning)));

builder.Services.AddHttpContextAccessor();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<IAudioStorage, SqlAudioStorage>();
builder.Services.AddSingleton<IEmailSender, EmailSender>();
builder.Services.AddSingleton<IJobNotifier, JobNotifier>();
builder.Services.AddScoped<AuditService>();
builder.Services.AddScoped<PlanService>();
builder.Services.AddScoped<JobService>();
builder.Services.AddScoped<JobProcessor>();
builder.Services.AddHostedService<ProcessingWorker>();
builder.Services.AddHttpClient<IAiServiceClient, AiServiceClient>(c =>
{
    c.BaseAddress = new Uri(config["AiService:BaseUrl"]!.TrimEnd('/') + "/");
    c.Timeout = TimeSpan.FromMinutes(config.GetValue("AiService:TimeoutMinutes", 60));
    c.DefaultRequestHeaders.Add("X-Service-Key", config["AiService:ApiKey"]);
});

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true, ValidIssuer = config["Jwt:Issuer"],
        ValidateAudience = true, ValidAudience = config["Jwt:Audience"],
        ValidateIssuerSigningKey = true, IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config["Jwt:Key"]!)),
        ValidateLifetime = true, ClockSkew = TimeSpan.FromMinutes(1),
    };
    // Browsers cannot attach headers to <audio src> or WebSocket upgrades, so allow the token in the query string
    // for the SignalR hub and the audio stream/download endpoints only.
    o.Events = new JwtBearerEvents
    {
        OnMessageReceived = ctx =>
        {
            var path = ctx.HttpContext.Request.Path;
            var token = ctx.Request.Query["access_token"];
            if (!string.IsNullOrEmpty(token) && (path.StartsWithSegments("/hubs") ||
                (path.StartsWithSegments("/api/audio") && (path.Value!.EndsWith("/stream") || path.Value.EndsWith("/download")))))
                ctx.Token = token;
            return Task.CompletedTask;
        },
    };
});
builder.Services.AddAuthorization();
builder.Services.AddSignalR();
builder.Services.AddControllers().AddJsonOptions(o =>
{
    o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});
builder.Services.AddOpenApi();
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(config.GetSection("Cors:Origins").Get<string[]>() ?? ["http://localhost:3000"])
    .AllowAnyHeader().AllowAnyMethod().AllowCredentials()
    .WithExposedHeaders("Content-Range", "Accept-Ranges", "Content-Disposition")));
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddFixedWindowLimiter("auth", l => { l.PermitLimit = config.GetValue("RateLimiting:AuthPermitsPerMinute", 20); l.Window = TimeSpan.FromMinutes(1); });
});
builder.Services.Configure<KestrelServerOptions>(o => o.Limits.MaxRequestBodySize = 64 * 1024 * 1024);

var app = builder.Build();

app.UseExceptionHandler(e => e.Run(async ctx =>
{
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
    (int status, string message) = ex switch
    {
        ApiException api => (api.Status, api.Message),
        Microsoft.AspNetCore.Http.BadHttpRequestException bad => (bad.StatusCode, bad.Message),
        _ => (500, "An unexpected error occurred."),
    };
    if (status == 500) app.Logger.LogError(ex, "Unhandled exception");
    ctx.Response.StatusCode = status;
    await ctx.Response.WriteAsJsonAsync(new { error = message });
}));

if (!app.Environment.IsDevelopment()) app.UseHsts();
if (config.GetValue("App:UseHttpsRedirection", !app.Environment.IsDevelopment())) app.UseHttpsRedirection();

app.MapOpenApi();
app.UseSwaggerUI(o => { o.SwaggerEndpoint("/openapi/v1.json", "Muyik Music Studio API v1"); o.DocumentTitle = "Muyik Music Studio API"; });
app.UseCors();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.MapHub<ProcessingHub>("/hubs/processing");
app.MapGet("/health", () => Results.Ok(new { status = "ok", service = "MuyikMusicStudio.Api" }));

if (config.GetValue("Database:MigrateOnStartup", true))
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    if (db.Database.IsRelational()) await db.Database.MigrateAsync();
    else await db.Database.EnsureCreatedAsync();
    await DbSeeder.SeedAsync(db, config);
}

app.Run();

public partial class Program;
