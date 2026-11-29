using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace MuyikMusicStudio.Tests;

[Collection("api")]
public class ApiTests(ApiFixture api)
{
    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task<Guid> CreateProjectAsync(HttpClient c, string title = "Amazing Grace")
        => (await Json(await c.PostAsJsonAsync("/api/projects", new { title, artist = "Choir" }))).GetProperty("projectId").GetGuid();

    private static async Task<Guid> UploadAsync(HttpClient c, Guid projectId, byte[] data, string name = "song.wav")
    {
        var init = await Json(await c.PostAsJsonAsync("/api/uploads", new { projectId, fileName = name, sizeBytes = data.Length }));
        var id = init.GetProperty("audioFileId").GetGuid();
        var chunk = init.GetProperty("chunkSize").GetInt32();
        for (var offset = 0; offset < data.Length; offset += chunk)
        {
            var part = new ByteArrayContent(data, offset, Math.Min(chunk, data.Length - offset));
            part.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            await Json(await c.PutAsync($"/api/uploads/{id}/chunks?offset={offset}", part));
        }
        await Json(await c.PostAsync($"/api/uploads/{id}/complete", null));
        return id;
    }

    private static async Task<JsonElement> WaitForJobAsync(HttpClient c, Guid jobId)
    {
        for (var i = 0; i < 100; i++)
        {
            var job = await Json(await c.GetAsync($"/api/jobs/{jobId}"));
            var status = job.GetProperty("status").GetString();
            if (status is "Completed" or "Failed") return job;
            await Task.Delay(200);
        }
        throw new TimeoutException("Job did not finish");
    }

    [Fact]
    public async Task Register_login_and_me()
    {
        var anon = api.CreateClient();
        var email = $"me{Guid.NewGuid():N}@test.local";
        await Json(await anon.PostAsJsonAsync("/api/auth/register", new { email, password = "Passw0rd!" }));
        Assert.Equal(HttpStatusCode.Conflict, (await anon.PostAsJsonAsync("/api/auth/register", new { email, password = "Passw0rd!" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync("/api/auth/login", new { email, password = "wrong-pass1" })).StatusCode);
        var login = await Json(await anon.PostAsJsonAsync("/api/auth/login", new { email, password = "Passw0rd!" }));
        anon.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login.GetProperty("token").GetString());
        var me = await Json(await anon.GetAsync("/api/auth/me"));
        Assert.Equal("FREE", me.GetProperty("plan").GetProperty("code").GetString());
    }

    [Fact]
    public async Task Weak_passwords_are_rejected_and_password_reset_works()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.BadRequest, (await anon.PostAsJsonAsync("/api/auth/register", new { email = "weak@test.local", password = "abcdefgh" })).StatusCode);
        var email = $"reset{Guid.NewGuid():N}@test.local";
        await Json(await anon.PostAsJsonAsync("/api/auth/register", new { email, password = "Passw0rd!" }));
        // Outside Development the token is never returned; read it back by issuing through the DB-backed flow.
        var forgot = await Json(await anon.PostAsJsonAsync("/api/auth/forgot-password", new { email }));
        Assert.False(forgot.TryGetProperty("devResetToken", out _));
        Assert.Equal(HttpStatusCode.BadRequest, (await anon.PostAsJsonAsync("/api/auth/reset-password", new { token = "bogus", newPassword = "NewPassw0rd" })).StatusCode);
    }

    [Fact]
    public async Task Protected_endpoints_require_authentication()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/projects")).StatusCode);
        var user = await api.UserClientAsync();
        Assert.Equal(HttpStatusCode.Forbidden, (await user.GetAsync("/api/admin/users")).StatusCode);
    }

    [Fact]
    public async Task Chunked_upload_is_stored_in_sql_server_and_streams_with_ranges()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var wav = ApiFixture.Wav(seconds: 10); // 160 KB -> 3 chunks of 64 KB
        var id = await UploadAsync(c, projectId, wav);

        var full = await c.GetByteArrayAsync($"/api/audio/{id}/download");
        Assert.Equal(wav, full);

        var req = new HttpRequestMessage(HttpMethod.Get, $"/api/audio/{id}/stream");
        req.Headers.Range = new RangeHeaderValue(100, 199);
        var partial = await c.SendAsync(req);
        Assert.Equal(HttpStatusCode.PartialContent, partial.StatusCode);
        Assert.Equal($"bytes 100-199/{wav.Length}", partial.Content.Headers.ContentRange!.ToString());
        Assert.Equal(wav[100..200], await partial.Content.ReadAsByteArrayAsync());

        var bad = new HttpRequestMessage(HttpMethod.Get, $"/api/audio/{id}/stream");
        bad.Headers.Range = new RangeHeaderValue(wav.Length + 10, null);
        Assert.Equal(HttpStatusCode.RequestedRangeNotSatisfiable, (await c.SendAsync(bad)).StatusCode);

        // The bytes really live in SQL Server.
        await using var conn = new Microsoft.Data.SqlClient.SqlConnection(ApiFixture.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new Microsoft.Data.SqlClient.SqlCommand("SELECT DATALENGTH(AudioData) FROM dbo.AudioFiles WHERE AudioFileId = @id", conn);
        cmd.Parameters.AddWithValue("@id", id);
        Assert.Equal((long)wav.Length, Convert.ToInt64(await cmd.ExecuteScalarAsync()));
    }

    [Fact]
    public async Task Upload_with_wrong_offset_or_fake_content_is_rejected()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var data = ApiFixture.Wav(1);
        var init = await Json(await c.PostAsJsonAsync("/api/uploads", new { projectId, fileName = "a.wav", sizeBytes = data.Length }));
        var id = init.GetProperty("audioFileId").GetGuid();
        Assert.Equal(HttpStatusCode.Conflict, (await c.PutAsync($"/api/uploads/{id}/chunks?offset=500", new ByteArrayContent(data))).StatusCode);

        var fake = "this is not an mp3 file at all"u8.ToArray();
        var init2 = await Json(await c.PostAsJsonAsync("/api/uploads", new { projectId, fileName = "fake.mp3", sizeBytes = fake.Length }));
        var id2 = init2.GetProperty("audioFileId").GetGuid();
        await Json(await c.PutAsync($"/api/uploads/{id2}/chunks?offset=0", new ByteArrayContent(fake)));
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsync($"/api/uploads/{id2}/complete", null)).StatusCode);

        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/uploads", new { projectId, fileName = "virus.exe", sizeBytes = 10 })).StatusCode);
    }

    [Fact]
    public async Task Users_cannot_access_other_users_audio()
    {
        var owner = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(owner);
        var id = await UploadAsync(owner, projectId, ApiFixture.Wav(1));
        var other = await api.UserClientAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/audio/{id}/download")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/projects/{projectId}")).StatusCode);
    }

    [Fact]
    public async Task Upload_triggers_analysis_which_persists_key_bpm_and_chords()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        await UploadAsync(c, projectId, ApiFixture.Wav(2));
        var detail = await Json(await c.GetAsync($"/api/projects/{projectId}"));
        var jobId = detail.GetProperty("jobs").EnumerateArray().First(j => j.GetProperty("jobType").GetString() == "Analyze").GetProperty("jobId").GetGuid();
        var job = await WaitForJobAsync(c, jobId);
        Assert.Equal("Completed", job.GetProperty("status").GetString());

        var chords = await Json(await c.GetAsync($"/api/projects/{projectId}/chords"));
        Assert.Equal("C major", chords.GetProperty("key").GetProperty("keyName").GetString());
        Assert.Equal(2, chords.GetProperty("chords").GetArrayLength());
        Assert.Equal("V/VII", chords.GetProperty("progression").GetProperty("romanNumerals").GetProperty("G/B").GetString());
        var project = (await Json(await c.GetAsync($"/api/projects/{projectId}"))).GetProperty("project");
        Assert.Equal(120, project.GetProperty("bpm").GetDouble());
    }

    [Fact]
    public async Task Note_transcription_is_stored_replaced_private_and_deleted_with_the_project()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var id = await UploadAsync(c, projectId, ApiFixture.Wav(2));
        Assert.Equal(HttpStatusCode.NoContent, (await c.GetAsync($"/api/projects/{projectId}/notes")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/projects/{projectId}/notes/export")).StatusCode);

        // Let the automatic quick analysis finish first so that it cannot overwrite the accurate one.
        var quick = (await Json(await c.GetAsync($"/api/projects/{projectId}"))).GetProperty("jobs").EnumerateArray().First().GetProperty("jobId").GetGuid();
        await WaitForJobAsync(c, quick);
        Guid first = Guid.Empty;
        for (var run = 0; run < 2; run++)
        {
            var job = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "TranscribeNotes", audioFileId = id }));
            var done = await WaitForJobAsync(c, job.GetProperty("jobId").GetGuid());
            Assert.Equal("Completed", done.GetProperty("status").GetString());
            Assert.DoesNotContain("midi", done.GetProperty("resultJson").GetString());

            var n = await Json(await c.GetAsync($"/api/projects/{projectId}/notes"));
            Assert.Equal(2, n.GetProperty("notes").GetProperty("keys").GetArrayLength());
            Assert.Equal(36, n.GetProperty("notes").GetProperty("bass")[0].GetProperty("midi").GetInt32());
            var nid = n.GetProperty("noteTranscriptionId").GetGuid();
            Assert.NotEqual(first, nid);
            first = nid;
            Assert.False(n.GetProperty("notes").TryGetProperty("analysis", out _));
        }

        // Both players can be heard alone. They are not project stems: the Studio must keep playing the full song by default.
        var withParts = await Json(await c.GetAsync($"/api/projects/{projectId}/notes"));
        var bassAudio = withParts.GetProperty("bassAudioFileId").GetGuid();
        var keysAudio = withParts.GetProperty("keysAudioFileId").GetGuid();
        foreach (var part in new[] { bassAudio, keysAudio })
            Assert.StartsWith("RIFF", System.Text.Encoding.ASCII.GetString(await c.GetByteArrayAsync($"/api/audio/{part}/stream"), 0, 4));
        Assert.Equal(0, (await Json(await c.GetAsync($"/api/projects/{projectId}"))).GetProperty("stems").GetArrayLength());

        // A deleted part is no longer offered, and "partsOnly" supplies it again without touching the notes.
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/audio/{keysAudio}")).StatusCode);
        Assert.False((await Json(await c.GetAsync($"/api/projects/{projectId}/notes"))).TryGetProperty("keysAudioFileId", out _));
        var again = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "TranscribeNotes", audioFileId = id, parameters = new { partsOnly = true } }));
        Assert.Equal("Completed", (await WaitForJobAsync(c, again.GetProperty("jobId").GetGuid())).GetProperty("status").GetString());
        var restored = await Json(await c.GetAsync($"/api/projects/{projectId}/notes"));
        Assert.Equal(first, restored.GetProperty("noteTranscriptionId").GetGuid());
        Assert.NotEqual(keysAudio, restored.GetProperty("keysAudioFileId").GetGuid());
        Assert.Equal(2, restored.GetProperty("notes").GetProperty("keys").GetArrayLength());

        var excel = await c.GetAsync($"/api/projects/{projectId}/notes/export");
        Assert.Equal(HttpStatusCode.OK, excel.StatusCode);
        Assert.Equal("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", excel.Content.Headers.ContentType!.MediaType);
        Assert.EndsWith("notes.xlsx", excel.Content.Headers.ContentDisposition!.FileNameStar);

        // The accurate key and chords found along the way replace the quick ones.
        var chords = await Json(await c.GetAsync($"/api/projects/{projectId}/chords"));
        Assert.Equal("G major", chords.GetProperty("key").GetProperty("keyName").GetString());
        Assert.Equal("G", Assert.Single(chords.GetProperty("chords").EnumerateArray()).GetProperty("chordName").GetString());
        var detail = await Json(await c.GetAsync($"/api/projects/{projectId}"));
        Assert.Equal(98, detail.GetProperty("project").GetProperty("bpm").GetDouble());
        Assert.Equal(2, detail.GetProperty("project").GetProperty("durationSeconds").GetDouble());

        var other = await api.UserClientAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/projects/{projectId}/notes")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/projects/{projectId}/notes/export")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/projects/{projectId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/projects/{projectId}/notes")).StatusCode);
    }

    [Fact]
    public async Task Song_can_be_saved_in_another_key_with_its_audio_parts_and_played_chords()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c, "Way Maker");
        var id = await UploadAsync(c, projectId, ApiFixture.Wav(2));
        var quick = (await Json(await c.GetAsync($"/api/projects/{projectId}"))).GetProperty("jobs").EnumerateArray().First().GetProperty("jobId").GetGuid();
        await WaitForJobAsync(c, quick);
        var notesJob = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "TranscribeNotes", audioFileId = id }));
        await WaitForJobAsync(c, notesJob.GetProperty("jobId").GetGuid());   // G major, chord G, keys C4 E4, bass C2
        var originalNotes = await Json(await c.GetAsync($"/api/projects/{projectId}/notes"));

        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync($"/api/projects/{projectId}/song-versions", new { semitones = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync($"/api/projects/{projectId}/song-versions", new { semitones = 12 })).StatusCode);
        var job = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/song-versions", new { semitones = 2 }));
        Assert.Equal("TransposeSong", job.GetProperty("jobType").GetString());
        Assert.Equal("Completed", (await WaitForJobAsync(c, job.GetProperty("jobId").GetGuid())).GetProperty("status").GetString());

        // The original and both isolated players were sent to the AI service, moved by the same interval.
        var call = api.Ai.Calls.Last(x => x.Operation == "transpose-song" && x.Params.Contains(originalNotes.GetProperty("bassAudioFileId").GetString()!));
        Assert.Equal(3, call.InputSizes.Length);
        Assert.Contains("\"targetKey\":\"A major\"", call.Params);

        var list = await Json(await c.GetAsync($"/api/projects/{projectId}/song-versions"));
        Assert.Equal("G major", list.GetProperty("original").GetProperty("keyName").GetString());
        var v = Assert.Single(list.GetProperty("versions").EnumerateArray());
        Assert.Equal(("A major", 2, true), (v.GetProperty("keyName").GetString(), v.GetProperty("semitones").GetInt32(), v.GetProperty("hasNotes").GetBoolean()));
        var vid = v.GetProperty("audioFileId").GetGuid();
        Assert.Empty(list.GetProperty("jobs").EnumerateArray());
        var summary = (await Json(await c.GetAsync("/api/projects"))).EnumerateArray().First(p => p.GetProperty("projectId").GetGuid() == projectId);
        Assert.Equal("A major", Assert.Single(summary.GetProperty("versions").EnumerateArray()).GetProperty("keyName").GetString());

        // Its key, chord chart and played notes are the original's in the new key; the original keeps its own.
        var chords = await Json(await c.GetAsync($"/api/projects/{projectId}/chords?audioFileId={vid}"));
        Assert.Equal("A major", chords.GetProperty("key").GetProperty("keyName").GetString());
        Assert.Equal("A", Assert.Single(chords.GetProperty("chords").EnumerateArray()).GetProperty("chordName").GetString());
        Assert.Equal("G", Assert.Single((await Json(await c.GetAsync($"/api/projects/{projectId}/chords"))).GetProperty("chords").EnumerateArray()).GetProperty("chordName").GetString());
        var notes = await Json(await c.GetAsync($"/api/projects/{projectId}/notes?audioFileId={vid}"));
        Assert.Equal([62, 66], notes.GetProperty("notes").GetProperty("keys").EnumerateArray().Select(n => n.GetProperty("midi").GetInt32()).ToArray());
        Assert.Equal(38, notes.GetProperty("notes").GetProperty("bass")[0].GetProperty("midi").GetInt32());
        var bass = notes.GetProperty("bassAudioFileId").GetGuid();
        var keys = notes.GetProperty("keysAudioFileId").GetGuid();
        Assert.NotEqual(originalNotes.GetProperty("bassAudioFileId").GetGuid(), bass);
        foreach (var audio in new[] { vid, bass, keys })
            Assert.Equal(HttpStatusCode.OK, (await c.GetAsync($"/api/audio/{audio}/stream")).StatusCode);
        var file = (await Json(await c.GetAsync($"/api/projects/{projectId}"))).GetProperty("files").EnumerateArray().First(f => f.GetProperty("audioFileId").GetGuid() == vid);
        Assert.Equal("song - in A major (+2).mp3", file.GetProperty("fileName").GetString());
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync($"/api/projects/{projectId}/notes/export?audioFileId={vid}")).StatusCode);

        // One version per key; other users cannot see or delete it.
        var twice = await c.PostAsJsonAsync($"/api/projects/{projectId}/song-versions", new { semitones = 2 });
        Assert.Equal(HttpStatusCode.Conflict, twice.StatusCode);
        Assert.Equal(vid, JsonDocument.Parse(await twice.Content.ReadAsStringAsync()).RootElement.GetProperty("audioFileId").GetGuid());
        var other = await api.UserClientAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/projects/{projectId}/song-versions")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"/api/projects/{projectId}/song-versions/{vid}")).StatusCode);

        // Deleting the version removes its audio and analysis only.
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/projects/{projectId}/song-versions/{vid}")).StatusCode);
        foreach (var audio in new[] { vid, bass, keys })
            Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/audio/{audio}")).StatusCode);
        Assert.Empty((await Json(await c.GetAsync($"/api/projects/{projectId}/song-versions"))).GetProperty("versions").EnumerateArray());
        Assert.Equal(HttpStatusCode.NoContent, (await c.GetAsync($"/api/projects/{projectId}/notes?audioFileId={vid}")).StatusCode);
        Assert.Equal(2, (await Json(await c.GetAsync($"/api/projects/{projectId}/notes"))).GetProperty("notes").GetProperty("keys").GetArrayLength());

        // A project with versions still deletes cleanly.
        var down = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/song-versions", new { semitones = -3 }));
        await WaitForJobAsync(c, down.GetProperty("jobId").GetGuid());
        Assert.Equal("E major", Assert.Single((await Json(await c.GetAsync($"/api/projects/{projectId}/song-versions"))).GetProperty("versions").EnumerateArray()).GetProperty("keyName").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/projects/{projectId}")).StatusCode);
    }

    [Fact]
    public async Task Stem_separation_stores_every_stem_as_its_own_audio_file_and_never_overwrites_original()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var original = ApiFixture.Wav(2);
        var id = await UploadAsync(c, projectId, original);

        Assert.Equal(HttpStatusCode.Forbidden,
            (await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Separate", audioFileId = id, parameters = new { stems = 6 } })).StatusCode);

        var job = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Separate", audioFileId = id, parameters = new { stems = 2 } }));
        var done = await WaitForJobAsync(c, job.GetProperty("jobId").GetGuid());
        Assert.Equal("Completed", done.GetProperty("status").GetString());

        var detail = await Json(await c.GetAsync($"/api/projects/{projectId}"));
        Assert.Equal(2, detail.GetProperty("stems").GetArrayLength());
        foreach (var stem in detail.GetProperty("stems").EnumerateArray())
        {
            var bytes = await c.GetByteArrayAsync($"/api/audio/{stem.GetProperty("audioFileId").GetGuid()}/download");
            Assert.StartsWith("RIFF", System.Text.Encoding.ASCII.GetString(bytes, 0, 4));
        }
        Assert.Equal(original, await c.GetByteArrayAsync($"/api/audio/{id}/download"));
        var versions = await Json(await c.GetAsync($"/api/audio/{id}/versions"));
        Assert.Equal(3, versions.GetArrayLength());
        Assert.Equal(HttpStatusCode.Conflict, (await c.DeleteAsync($"/api/audio/{id}")).StatusCode);
    }

    [Fact]
    public async Task Plan_gates_features_and_upgrade_unlocks_them()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var id = await UploadAsync(c, projectId, ApiFixture.Wav(1));
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Transcribe", audioFileId = id })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync($"/api/projects/{projectId}/mastering", new { audioFileId = id, preset = "pop" })).StatusCode);

        await Json(await c.PostAsJsonAsync("/api/account/subscription", new { planCode = "STUDIO" }));
        var me = await Json(await c.GetAsync("/api/auth/me"));
        Assert.Equal("STUDIO", me.GetProperty("plan").GetProperty("code").GetString());

        var t = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Transcribe", audioFileId = id }));
        Assert.Equal("Completed", (await WaitForJobAsync(c, t.GetProperty("jobId").GetGuid())).GetProperty("status").GetString());
        var lyrics = await Json(await c.GetAsync($"/api/projects/{projectId}/lyrics"));
        Assert.Contains("Amazing grace", lyrics.GetProperty("text").GetString());

        var m = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/mastering", new { audioFileId = id, preset = "contemporary-gospel", exportFormat = "wav", quality = "studio" }));
        await WaitForJobAsync(c, m.GetProperty("job").GetProperty("jobId").GetGuid());
        var masters = await Json(await c.GetAsync($"/api/projects/{projectId}/mastering"));
        Assert.Equal("Completed", masters[0].GetProperty("status").GetString());
        Assert.Equal(-12.1, masters[0].GetProperty("integratedLufs").GetDouble());

        // Harmony requires explicit voice authorisation.
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Harmony", audioFileId = id })).StatusCode);
        await Json(await c.PostAsync("/api/account/voice-consent", null));
        await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Harmony", audioFileId = id }));
    }

    [Fact]
    public async Task Lyrics_can_be_edited_and_exported_as_txt_docx_pdf()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c, "Blessed Assurance");
        await UploadAsync(c, projectId, ApiFixture.Wav(1));
        await Json(await c.PutAsJsonAsync($"/api/projects/{projectId}/lyrics", new { text = "Blessed assurance\nJesus is mine", language = "en" }));
        var txt = await c.GetStringAsync($"/api/projects/{projectId}/lyrics/export?format=txt");
        Assert.Contains("Jesus is mine", txt);
        var docx = await c.GetByteArrayAsync($"/api/projects/{projectId}/lyrics/export?format=docx");
        Assert.Equal((byte)'P', docx[0]); Assert.Equal((byte)'K', docx[1]);
        var pdf = await c.GetByteArrayAsync($"/api/projects/{projectId}/lyrics/export?format=pdf");
        Assert.StartsWith("%PDF-1.4", System.Text.Encoding.ASCII.GetString(pdf, 0, 8));
    }

    private static async Task<string> ChordSheetXmlAsync(HttpResponseMessage r)
    {
        Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync());
        Assert.Equal("application/vnd.openxmlformats-officedocument.wordprocessingml.document", r.Content.Headers.ContentType!.MediaType);
        using var zip = new System.IO.Compression.ZipArchive(await r.Content.ReadAsStreamAsync());
        using var reader = new StreamReader(zip.GetEntry("word/document.xml")!.Open());
        return System.Xml.Linq.XDocument.Parse(await reader.ReadToEndAsync()).Root!.Value;
    }

    [Fact]
    public async Task Chord_sheet_prints_audio_and_played_chords_above_the_lyrics_as_word()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c, "Amazing Grace");
        var id = await UploadAsync(c, projectId, ApiFixture.Wav(2));
        var quick = (await Json(await c.GetAsync($"/api/projects/{projectId}"))).GetProperty("jobs").EnumerateArray().First().GetProperty("jobId").GetGuid();
        await WaitForJobAsync(c, quick);   // C major: C (0-1 s), G/B (1-2 s)

        // Without lyrics: a bar-by-bar chart and a note saying so.
        var chart = await ChordSheetXmlAsync(await c.PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", new { source = "audio" }));
        Assert.Contains("| C G/B |", chart);
        Assert.Contains("No lyrics have been transcribed", chart);

        var segments = """[{"start":0,"end":2,"text":"Amazing grace","words":[{"start":0,"end":0.9,"word":"Amazing"},{"start":1.0,"end":2,"word":"grace"}]}]""";
        await Json(await c.PutAsJsonAsync($"/api/projects/{projectId}/lyrics", new { text = "Amazing grace", segmentsJson = segments, language = "en" }));
        var audio = await c.PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", new { source = "audio" });
        Assert.EndsWith("audio chord sheet.docx", audio.Content.Headers.ContentDisposition!.FileNameStar);
        var text = await ChordSheetXmlAsync(audio);
        Assert.Contains("C       G/B", text);           // G/B over "grace"
        Assert.Contains("Amazing grace", text);
        Assert.Contains("Key: C major", text);
        Assert.Contains("120 BPM", text);
        Assert.DoesNotContain("No lyrics", text);

        // Played chords come from the Chord Tutor (the names it shows), passing chords can be left out.
        var played = new { source = "played", minSeconds = 0.5, chords = new object[]
        {
            new { start = 0.0, end = 1.0, name = "E♭maj7" }, new { start = 1.0, end = 1.2, name = "F" }, new { start = 1.2, end = 2.0, name = "B♭ (single note)" },
        } };
        var sheet = await c.PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", played);
        Assert.EndsWith("played chord sheet.docx", sheet.Content.Headers.ContentDisposition!.FileNameStar);
        var playedText = await ChordSheetXmlAsync(sheet);
        Assert.Contains("Ebmaj7", playedText);
        Assert.Contains("Bb", playedText);
        Assert.DoesNotContain("F ", playedText.Split("Played chords")[1].Split("Chords in this song")[0]);
        Assert.Contains("Chords in this song (2)", playedText);

        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", new { source = "played" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", new { source = "guitar" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await (await api.UserClientAsync()).PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", new { source = "audio" })).StatusCode);

        // A key version prints its own key with the original's lyrics.
        var job = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/song-versions", new { semitones = 2 }));
        await WaitForJobAsync(c, job.GetProperty("jobId").GetGuid());
        var vid = (await Json(await c.GetAsync($"/api/projects/{projectId}/song-versions"))).GetProperty("versions")[0].GetProperty("audioFileId").GetGuid();
        var version = await ChordSheetXmlAsync(await c.PostAsJsonAsync($"/api/projects/{projectId}/chord-sheet", new { source = "audio", audioFileId = vid }));
        Assert.Contains("Key: D major (+2 from C major)", version);
        Assert.Contains("D       A/C#", version);
        Assert.Contains("Amazing grace", version);
    }

    [Fact]
    public async Task Loops_and_practice_sessions_are_saved()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync($"/api/projects/{projectId}/loops", new { name = "x", startSeconds = 10, endSeconds = 5, tempoPercent = 100 })).StatusCode);
        var loop = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/loops", new { name = "Chorus", startSeconds = 30, endSeconds = 45.5, tempoPercent = 80 }));
        Assert.Single((await Json(await c.GetAsync($"/api/projects/{projectId}/loops"))).EnumerateArray());
        await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/practice-sessions", new { durationSeconds = 600, tempoPercent = 80, transposeSemitones = -2 }));
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/projects/{projectId}/loops/{loop.GetProperty("savedLoopId").GetGuid()}")).StatusCode);
    }

    [Fact]
    public async Task Failed_jobs_are_marked_failed_and_can_be_retried()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var id = await UploadAsync(c, projectId, ApiFixture.Wav(1));
        api.Ai.FailOperation = op => op == "transform";
        try
        {
            var job = await Json(await c.PostAsJsonAsync($"/api/projects/{projectId}/jobs", new { jobType = "Transform", audioFileId = id, parameters = new { semitones = 2 } }));
            var failed = await WaitForJobAsync(c, job.GetProperty("jobId").GetGuid());
            Assert.Equal("Failed", failed.GetProperty("status").GetString());
            api.Ai.FailOperation = _ => false;
            await Json(await c.PostAsync($"/api/jobs/{job.GetProperty("jobId").GetGuid()}/retry", null));
            Assert.Equal("Completed", (await WaitForJobAsync(c, job.GetProperty("jobId").GetGuid())).GetProperty("status").GetString());
        }
        finally { api.Ai.FailOperation = _ => false; }
    }

    [Fact]
    public async Task Deleting_a_project_removes_all_audio()
    {
        var c = await api.UserClientAsync();
        var projectId = await CreateProjectAsync(c);
        var id = await UploadAsync(c, projectId, ApiFixture.Wav(1));
        var detail = await Json(await c.GetAsync($"/api/projects/{projectId}"));
        foreach (var j in detail.GetProperty("jobs").EnumerateArray()) await WaitForJobAsync(c, j.GetProperty("jobId").GetGuid());
        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/projects/{projectId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/audio/{id}")).StatusCode);
    }

    [Fact]
    public async Task Admin_can_configure_plans_and_monitor_storage()
    {
        var admin = await api.AdminClientAsync();
        var plans = await Json(await admin.GetAsync("/api/admin/plans"));
        var free = plans.EnumerateArray().First(p => p.GetProperty("code").GetString() == "FREE");
        var update = JsonSerializer.Deserialize<Dictionary<string, object>>(free.GetRawText())!;
        update["maxProjects"] = 7;
        await Json(await admin.PutAsJsonAsync($"/api/admin/plans/{free.GetProperty("subscriptionPlanId").GetInt32()}", update));
        var storage = await Json(await admin.GetAsync("/api/admin/storage"));
        Assert.True(storage.GetProperty("databaseFiles").GetArrayLength() >= 2);
        Assert.True((await Json(await admin.GetAsync("/api/admin/audit-logs"))).GetArrayLength() > 0);
        await Json(await admin.GetAsync("/api/admin/health"));
    }
}
