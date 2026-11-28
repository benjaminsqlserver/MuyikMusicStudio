using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Tests;

/// <summary>
/// Hosts the real API against a dedicated SQL Server test database (audio really is stored in VARBINARY(MAX)).
/// Only the Python AI service is replaced by <see cref="FakeAiClient"/>.
/// Override the server with the MUYIK_TEST_SQL environment variable.
/// </summary>
public class ApiFixture : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string DbName = "MuyikMusicStudio_Tests";
    public static string ConnectionString =>
        (Environment.GetEnvironmentVariable("MUYIK_TEST_SQL") ?? "Server=.;Trusted_Connection=True;Encrypt=True;TrustServerCertificate=True")
        + $";Database={DbName}";

    public FakeAiClient Ai { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("ConnectionStrings:Default", ConnectionString);
        builder.UseSetting("Jwt:Key", "test-signing-key-test-signing-key-0123456789");
        builder.UseSetting("Jwt:Issuer", "MuyikMusicStudio");
        builder.UseSetting("Jwt:Audience", "MuyikMusicStudio.Web");
        builder.UseSetting("AiService:BaseUrl", "http://localhost:1");
        builder.UseSetting("AiService:ApiKey", "test");
        builder.UseSetting("Processing:PollIntervalMs", "200");
        builder.UseSetting("Uploads:ChunkSizeBytes", "65536");
        builder.UseSetting("Payments:AutoApprove", "true");
        builder.UseSetting("RateLimiting:AuthPermitsPerMinute", "10000");
        builder.UseSetting("Admin:Email", "admin@test.local");
        builder.UseSetting("Admin:Password", "Admin12345!");
        builder.ConfigureServices(s =>
        {
            s.RemoveAll<IAiServiceClient>();
            s.AddSingleton<IAiServiceClient>(Ai);
        });
    }

    public async Task InitializeAsync()
    {
        var master = new SqlConnectionStringBuilder(ConnectionString) { InitialCatalog = "master" }.ConnectionString;
        await using var c = new SqlConnection(master);
        await c.OpenAsync();
        await using var cmd = new SqlCommand($"IF DB_ID('{DbName}') IS NOT NULL BEGIN ALTER DATABASE [{DbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{DbName}]; END", c);
        await cmd.ExecuteNonQueryAsync();
        _ = Server; // start host -> migrations + seed
    }

    Task IAsyncLifetime.DisposeAsync() => Task.CompletedTask;

    public async Task<HttpClient> UserClientAsync(string? email = null, string password = "Passw0rd!")
    {
        var client = CreateClient();
        email ??= $"user{Guid.NewGuid():N}@test.local";
        var resp = await client.PostAsJsonAsync("/api/auth/register", new { email, password, displayName = "Tester" });
        resp.EnsureSuccessStatusCode();
        var token = (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    public async Task<HttpClient> AdminClientAsync()
    {
        var client = CreateClient();
        var resp = await client.PostAsJsonAsync("/api/auth/login", new { email = "admin@test.local", password = "Admin12345!" });
        resp.EnsureSuccessStatusCode();
        var token = (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    /// <summary>Minimal valid PCM WAV with a sine tone.</summary>
    public static byte[] Wav(int seconds = 2, int sampleRate = 8000)
    {
        var samples = seconds * sampleRate;
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms);
        w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(36 + samples * 2); w.Write(Encoding.ASCII.GetBytes("WAVE"));
        w.Write(Encoding.ASCII.GetBytes("fmt ")); w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(sampleRate);
        w.Write(sampleRate * 2); w.Write((short)2); w.Write((short)16);
        w.Write(Encoding.ASCII.GetBytes("data")); w.Write(samples * 2);
        for (var i = 0; i < samples; i++) w.Write((short)(Math.Sin(2 * Math.PI * 440 * i / sampleRate) * 12000));
        return ms.ToArray();
    }
}

[CollectionDefinition("api")]
public class ApiCollection : ICollectionFixture<ApiFixture>;

public class FakeAiClient : IAiServiceClient
{
    public List<(string Operation, long[] InputSizes, string Params)> Calls { get; } = new();
    public Func<string, bool> FailOperation { get; set; } = _ => false;

    public async Task<AiResponse> ProcessAsync(string operation, IReadOnlyList<AiInput> inputs, string parametersJson, CancellationToken ct)
    {
        var sizes = new List<long>();
        foreach (var i in inputs)
        {
            var ms = new MemoryStream();
            await i.Content.CopyToAsync(ms, ct);
            sizes.Add(ms.Length);
        }
        lock (Calls) Calls.Add((operation, sizes.ToArray(), parametersJson));
        if (FailOperation(operation)) throw new AiServiceException("simulated failure", retryable: false);

        string result = "{}";
        var outputs = new List<AiOutput>();
        switch (operation)
        {
            case "analyze":
                result = """{"duration_seconds":2.0,"sample_rate":8000,"channels":1,"bit_depth":16,"bpm":120.0,"time_signature":"4/4","key":{"name":"C major","tonic":"C","mode":"major","confidence":0.9,"alternatives":[]},"chords":[{"start":0,"end":1,"name":"C","root":"C","quality":"","bass":null,"confidence":0.9},{"start":1,"end":2,"name":"G/B","root":"G","quality":"","bass":"B","confidence":0.8}]}""";
                break;
            case "separate":
                outputs.Add(new AiOutput { Name = "vocals.wav", Category = "Vocals", StemType = "vocals", DurationSeconds = 2 });
                outputs.Add(new AiOutput { Name = "instrumental.wav", Category = "Instrumental", StemType = "instrumental", DurationSeconds = 2 });
                break;
            case "transcribe":
                result = """{"language":"en","text":"Amazing grace\nhow sweet the sound","segments":[{"start":0,"end":1,"text":"Amazing grace","words":[{"start":0,"end":0.5,"word":"Amazing"},{"start":0.5,"end":1,"word":"grace"}]}]}""";
                break;
            case "transcribe-notes":
                outputs.Add(new AiOutput { Name = "bass.mp3", Category = "Bass", StemType = "bass", Extension = "mp3", MimeType = "audio/mpeg" });
                outputs.Add(new AiOutput { Name = "keyboard.mp3", Category = "Keys", StemType = "keyboard", Extension = "mp3", MimeType = "audio/mpeg" });
                if (parametersJson.Contains("partsOnly")) break;
                result = """{"keys":[{"start":0,"end":1,"midi":60,"velocity":0.7},{"start":0,"end":1,"midi":64,"velocity":0.6}],"bass":[{"start":0,"end":1,"midi":36,"velocity":0.8}],"beats":[0,0.5,1,1.5],"analysis":{"bpm":98.0,"time_signature":"4/4","key":{"name":"G major","tonic":"G","mode":"major","confidence":0.95,"alternatives":[]},"chords":[{"start":0,"end":2,"name":"G","root":"G","quality":"","bass":null,"confidence":0.95}]}}""";
                break;
            case "transpose-song":
            {
                using var p = JsonDocument.Parse(parametersJson);
                var st = p.RootElement.GetProperty("semitones").GetInt32();
                result = $$"""{"semitones":{{st}}}""";
                outputs.Add(new AiOutput { Name = "song.mp3", Category = "Transformed", Extension = "mp3", MimeType = "audio/mpeg", DurationSeconds = 2 });
                foreach (var part in p.RootElement.GetProperty("parts").EnumerateArray())
                    outputs.Add(new AiOutput { Name = $"{part.GetString()!.ToLowerInvariant()}.mp3", Category = part.GetString()!, Extension = "mp3", MimeType = "audio/mpeg" });
                break;
            }
            case "master":
                result = """{"integrated_lufs":-12.1,"true_peak_db":-1.0}""";
                outputs.Add(new AiOutput { Name = "mastered.wav", Category = "Mastered" });
                break;
            default:
                outputs.Add(new AiOutput { Name = "out.wav", Category = "Processed" });
                break;
        }
        return new AiResponse { ResultId = Guid.NewGuid().ToString("N"), Engine = "fake", Result = JsonDocument.Parse(result).RootElement.Clone(), Outputs = outputs };
    }

    public Task<Stream> OpenResultAsync(string resultId, string name, CancellationToken ct) => Task.FromResult<Stream>(new MemoryStream(ApiFixture.Wav(1)));
    public Task DeleteResultAsync(string resultId, CancellationToken ct) => Task.CompletedTask;
    public Task<JsonElement?> HealthAsync(CancellationToken ct) => Task.FromResult<JsonElement?>(JsonDocument.Parse("""{"status":"ok"}""").RootElement.Clone());
}
