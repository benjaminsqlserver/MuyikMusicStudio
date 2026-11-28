using System.IO.Compression;
using MuyikMusicStudio.Api.Controllers;
using MuyikMusicStudio.Api.Services;

namespace MuyikMusicStudio.Tests;

public class ChordTheoryTests
{
    [Theory]
    [InlineData("C", 2, false, "D")]
    [InlineData("Am7", 3, false, "Cm7")]
    [InlineData("G/B", -2, true, "F/A")]
    [InlineData("Ebmaj9", 1, false, "Emaj9")]
    [InlineData("F#7b9", -1, true, "F7b9")]
    [InlineData("N", 5, false, "N")]
    public void Transposes_chords_including_slash_and_extensions(string chord, int semis, bool flats, string expected)
        => Assert.Equal(expected, ChordTheory.Transpose(chord, semis, flats));

    [Theory]
    [InlineData("C", "C", "major", "I")]
    [InlineData("Am", "C", "major", "vi")]
    [InlineData("Dm7", "C", "major", "ii7")]
    [InlineData("G7", "C", "major", "V7")]
    [InlineData("Bdim", "C", "major", "vii°")]
    [InlineData("Bb", "C", "major", "bVII")]
    [InlineData("C/E", "C", "major", "I/III")]
    [InlineData("Ebmaj7", "Eb", "major", "Imaj7")]
    public void Roman_numerals(string chord, string tonic, string mode, string expected)
        => Assert.Equal(expected, ChordTheory.RomanNumeral(chord, tonic, mode));
}

public class AudioFormatTests
{
    [Fact]
    public void Recognises_audio_signatures()
    {
        Assert.True(AudioFormats.SignatureMatches("wav", ApiFixture.Wav(1)[..16]));
        Assert.True(AudioFormats.SignatureMatches("mp3", "ID3\u0004\0\0\0\0\0\0\0\0\0\0\0\0"u8.ToArray()));
        Assert.True(AudioFormats.SignatureMatches("mp3", [0xFF, 0xFB, 0x90, 0x64]));
        Assert.True(AudioFormats.SignatureMatches("flac", "fLaC\0\0\0\0"u8.ToArray()));
        Assert.True(AudioFormats.SignatureMatches("webm", [0x1A, 0x45, 0xDF, 0xA3, 0, 0]));
        Assert.False(AudioFormats.SignatureMatches("wav", "MZ\u0090\0\u0003\0\0\0\u0004\0\0\0"u8.ToArray()));
        Assert.False(AudioFormats.SignatureMatches("flac", "RIFF0000WAVE"u8.ToArray()));
    }
}

public class LyricsExporterTests
{
    [Fact]
    public void Docx_is_a_valid_package()
    {
        var (data, mime, ext) = LyricsExporter.Export("docx", "Title & <Test>", "Line one\nLine two");
        Assert.Equal("docx", ext);
        Assert.Contains("wordprocessingml", mime);
        using var zip = new ZipArchive(new MemoryStream(data));
        var doc = new StreamReader(zip.GetEntry("word/document.xml")!.Open()).ReadToEnd();
        Assert.Contains("Title &amp; &lt;Test&gt;", doc);
        Assert.Contains("Line two", doc);
    }

    [Fact]
    public void Notes_workbook_has_time_bass_and_keyboard_columns()
    {
        const string json = """{"keys":[{"start":1.5,"end":2,"midi":64,"velocity":0.5},{"start":1.52,"end":2,"midi":60,"velocity":0.5},{"start":62.25,"end":63,"midi":70,"velocity":0.5}],"bass":[{"start":1.51,"end":2,"midi":36,"velocity":0.8},{"start":3,"end":4,"midi":34,"velocity":0.8}],"beats":[]}""";
        Assert.Equal([new(1.5, "C2", "C4, E4"), new(3, "Bb1", ""), new(62.25, "", "Bb4")], NotesExporter.Rows(json, true));
        Assert.Equal("A#1", NotesExporter.Rows(json, false)[1].Bass);
        Assert.Empty(NotesExporter.Rows("{}", false));

        using var zip = new ZipArchive(new MemoryStream(NotesExporter.Xlsx(json, true)));
        var xml = new Dictionary<string, System.Xml.Linq.XDocument>();
        foreach (var e in zip.Entries) { using var s = e.Open(); xml[e.FullName] = System.Xml.Linq.XDocument.Load(s); }
        var ns = xml["xl/worksheets/sheet1.xml"].Root!.Name.Namespace;
        var rows = xml["xl/worksheets/sheet1.xml"].Descendants(ns + "row").ToList();
        Assert.Equal(["Time", "Bass notes", "Piano/Keyboard notes"], rows[0].Elements(ns + "c").Select(x => x.Value));
        Assert.Equal(4, rows.Count);
        Assert.Equal(62.25, double.Parse(rows[3].Elements(ns + "c").First().Value, System.Globalization.CultureInfo.InvariantCulture) * 86400, 3);
    }

    [Fact]
    public void Pdf_has_valid_structure_and_paginates()
    {
        var lyrics = string.Join("\n", Enumerable.Range(1, 120).Select(i => $"Line {i} (with parens) \\ backslash"));
        var (data, _, _) = LyricsExporter.Export("pdf", "Hymn", lyrics);
        var text = System.Text.Encoding.Latin1.GetString(data);
        Assert.StartsWith("%PDF-1.4", text);
        Assert.EndsWith("%%EOF", text);
        Assert.Contains("/Count 3", text);
        Assert.Contains("\\(with parens\\)", text);
    }

    [Fact]
    public void Rejects_unknown_format() => Assert.Throws<ApiException>(() => LyricsExporter.Export("rtf", "a", "b"));
}

public class PasswordPolicyTests
{
    [Theory]
    [InlineData("short1", false)]
    [InlineData("allletters", false)]
    [InlineData("12345678", false)]
    [InlineData("Passw0rd!", true)]
    public void Enforces_policy(string password, bool ok) => Assert.Equal(ok, AuthController.PasswordIsStrong(password));
}
