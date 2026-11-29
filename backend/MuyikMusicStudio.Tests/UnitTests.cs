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

public class SongTransposerTests
{
    [Theory]
    [InlineData("G", "major", 2, "A major")]
    [InlineData("G", "major", -2, "F major")]
    [InlineData("C", "major", 1, "Db major")]
    [InlineData("C", "major", 6, "Gb major")]
    [InlineData("E", "minor", -1, "Eb minor")]
    [InlineData("E", "minor", 2, "F# minor")]
    [InlineData("A", "minor", -11, "Bb minor")]
    [InlineData("Bb", "major", 2, "C major")]
    public void Keys_get_their_conventional_spelling(string tonic, string mode, int semitones, string expected)
        => Assert.Equal(expected, SongTransposer.MoveKey(tonic, mode, semitones)?.Name);

    [Fact]
    public void Key_moves_with_its_alternatives_and_keeps_tempo()
    {
        var src = new MuyikMusicStudio.Api.Domain.MusicalKey
        {
            KeyName = "G major", Tonic = "G", Mode = "major", Confidence = 0.9, Bpm = 98, TimeSignature = "4/4",
            AlternativesJson = """[{"name":"E minor","tonic":"E","mode":"minor","confidence":0.7}]""",
        };
        var id = Guid.NewGuid();
        var k = SongTransposer.Key(src, 3, id)!;
        Assert.Equal(("Bb major", "Bb", id, 98.0), (k.KeyName, k.Tonic, k.AudioFileId, k.Bpm!.Value));
        Assert.Contains("\"G minor\"", k.AlternativesJson);
        Assert.Null(SongTransposer.Key(null, 3, id));
    }

    [Fact]
    public void Chord_chart_is_spelled_in_the_new_key()
    {
        var c = new MuyikMusicStudio.Api.Domain.DetectedChord { ChordName = "G/B", Root = "G", Quality = "", Bass = "B", StartSeconds = 1, EndSeconds = 2, Confidence = 0.8 };
        var flat = SongTransposer.Chord(c, 3, flats: true, Guid.NewGuid());
        Assert.Equal(("Bb/D", "Bb", "D", 1.0, 2.0), (flat.ChordName, flat.Root, flat.Bass, flat.StartSeconds, flat.EndSeconds));
        Assert.Equal("N", SongTransposer.Chord(new MuyikMusicStudio.Api.Domain.DetectedChord { ChordName = "N" }, 3, true, Guid.NewGuid()).ChordName);
    }

    [Fact]
    public void Played_notes_move_and_timing_is_kept()
    {
        var json = """{"keys":[{"start":0.5,"end":1,"midi":60,"velocity":0.7},{"start":0,"end":1,"midi":126,"velocity":0.1}],"bass":[{"start":0,"end":1,"midi":36,"velocity":0.8}],"beats":[0,0.5]}""";
        using var doc = System.Text.Json.JsonDocument.Parse(SongTransposer.Notes(json, 2));
        var keys = doc.RootElement.GetProperty("keys");
        Assert.Equal(1, keys.GetArrayLength());   // 126 + 2 is beyond MIDI and is dropped
        Assert.Equal(62, keys[0].GetProperty("midi").GetInt32());
        Assert.Equal(0.5, keys[0].GetProperty("start").GetDouble());
        Assert.Equal(38, doc.RootElement.GetProperty("bass")[0].GetProperty("midi").GetInt32());
        Assert.Equal(2, doc.RootElement.GetProperty("beats").GetArrayLength());
    }
}

public class ChordSheetTests
{
    private static SheetSegment Line(double start, double end, params (double, string)[] words) =>
        new(start, end, string.Join(" ", words.Select(w => w.Item2)), words);

    [Fact]
    public void Chords_sit_above_the_word_sung_when_they_start()
    {
        var chords = new List<SheetChord> { new(0, 1.2, "C"), new(1.2, 2.6, "G/B"), new(2.6, 4, "Am") };
        var lyrics = new[] { Line(0.1, 3.9, (0.1, "Amazing"), (1.2, "grace"), (1.8, "how"), (2.6, "sweet")) };
        var l = Assert.Single(ChordSheet.Layout(chords, lyrics, null));
        Assert.Equal("Amazing grace how sweet", l.Lyrics);
        Assert.Equal("C       G/B       Am", l.Chords);
        Assert.Equal(l.Lyrics.IndexOf("grace"), l.Chords.IndexOf("G/B"));
        Assert.Equal(l.Lyrics.IndexOf("sweet"), l.Chords.IndexOf("Am"));
    }

    [Fact]
    public void Intro_instrumental_and_outro_get_their_own_rows_and_held_chords_are_repeated()
    {
        var chords = new List<SheetChord> { new(0, 4, "D"), new(4, 8, "A"), new(8, 14, "Bm"), new(14, 20, "G"), new(20, 24, "D"), new(24, 30, "A") };
        var lyrics = new[] { Line(8, 12, (8, "first"), (10, "line")), Line(19.8, 23, (19.8, "second"), (21, "line")) };
        var rows = ChordSheet.Layout(chords, lyrics, null);
        Assert.Equal("Intro", rows[0].Label);
        Assert.Equal("D   A", rows[1].Chords);
        var first = rows.First(r => r.Lyrics == "first line");
        Assert.StartsWith("Bm", first.Chords);
        Assert.Contains(rows, r => r.Label == "Instrumental");
        var second = rows.First(r => r.Lyrics == "second line");
        Assert.StartsWith("D", second.Chords);   // G (14 s) is an instrumental; D starts with the word
        Assert.Equal("Outro", rows[rows.FindLastIndex(r => r.Label != null)].Label);
        Assert.Equal("A", rows[^1].Chords);
    }

    [Fact]
    public void A_line_without_a_chord_change_repeats_the_chord_still_sounding()
    {
        var chords = new List<SheetChord> { new(0, 10, "E") };
        var lyrics = new[] { Line(2, 4, (2, "hold")), Line(5, 7, (5, "on")) };
        Assert.All(ChordSheet.Layout(chords, lyrics, null).Where(r => r.Lyrics != ""), r => Assert.Equal("E", r.Chords));
    }

    [Fact]
    public void Passing_chords_fold_into_the_chord_before_and_names_print_plainly()
    {
        var s = ChordSheet.Simplify([new(0, 2, "B♭maj7"), new(2, 2.2, "F♯m"), new(2.2, 4, "B♭maj7"), new(4, 5, "N"), new(5, 6, "E (single note)")], minSeconds: 0.5);
        Assert.Equal(["Bbmaj7", "E"], s.Select(c => c.Name));
        Assert.Equal(4, s[0].End);
        Assert.Equal(3, ChordSheet.Simplify([new(0, 2, "C"), new(2, 2.2, "D"), new(2.2, 4, "C")]).Count);
    }

    [Fact]
    public void Long_lines_wrap_with_every_chord_still_over_its_word()
    {
        var words = Enumerable.Range(0, 30).Select(i => (i * 1.0, $"word{i}")).ToArray();
        var chords = Enumerable.Range(0, 6).Select(i => new SheetChord(i * 5, i * 5 + 5, $"C{i}")).ToList();
        var rows = ChordSheet.Layout(chords, [Line(0, 30, words)], null);
        Assert.True(rows.Count >= 2);
        Assert.All(rows, r => Assert.True(r.Lyrics.Length <= ChordSheet.Width));
        foreach (var r in rows)
            foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(r.Chords, @"C(\d)"))
                Assert.Equal(r.Lyrics.IndexOf($"word{int.Parse(m.Groups[1].Value) * 5}"), m.Index);
    }

    [Fact]
    public void Without_lyrics_the_sheet_is_a_bar_chart()
    {
        var chords = new List<SheetChord> { new(1, 3, "C"), new(3, 5, "G"), new(5, 6, "Am"), new(6, 9, "F") };
        var rows = ChordSheet.Layout(chords, [], barSeconds: 2);
        Assert.Equal(" 0:01  | C     | G     | Am F  | /     |", Assert.Single(rows).Chords);
        Assert.Equal(" 0:01  C   G   Am   F", Assert.Single(ChordSheet.Layout(chords, [], barSeconds: null)).Chords);
    }

    [Fact]
    public void Lyric_segments_are_read_from_the_transcription()
    {
        var segs = ChordSheet.Segments("""[{"start":0,"end":1,"text":"Amazing grace","words":[{"start":0,"end":0.5,"word":" Amazing"},{"start":0.5,"end":1,"word":" grace"}]},{"start":2,"end":3,"text":"edited line"},{"start":4,"end":5,"text":"  "}]""");
        Assert.Equal(2, segs.Count);
        Assert.Equal(["Amazing", "grace"], segs[0].Words.Select(w => w.Word));
        Assert.Empty(segs[1].Words);
        Assert.Empty(ChordSheet.Segments("not json"));
    }

    [Fact]
    public void Word_document_is_a_valid_package()
    {
        var docx = ChordSheet.Docx("Song <&>", "Key: C major", [new(null, "C   G", "words here"), new("Outro", "", ""), new(null, "", "")], ["C", "G"], "note");
        using var zip = new ZipArchive(new MemoryStream(docx));
        Assert.NotNull(zip.GetEntry("[Content_Types].xml"));
        using var r = new StreamReader(zip.GetEntry("word/document.xml")!.Open());
        var xml = System.Xml.Linq.XDocument.Parse(r.ReadToEnd()).ToString();
        Assert.Contains("Song &lt;&amp;&gt;", xml);
        Assert.Contains("C   G", xml);
        Assert.Contains("Consolas", xml);
    }
}
