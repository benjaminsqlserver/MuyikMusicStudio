using System.Globalization;
using System.IO.Compression;
using System.Security;
using System.Text;
using System.Text.Json;

namespace MuyikMusicStudio.Api.Services;

/// <summary>One chord change: from <see cref="Start"/> until <see cref="End"/> seconds.</summary>
public record SheetChord(double Start, double End, string Name);

/// <summary>A sung line with its timing; <see cref="Words"/> is empty when only the line is timed (e.g. after editing).</summary>
public record SheetSegment(double Start, double End, string Text, IReadOnlyList<(double Start, string Word)> Words);

/// <summary>One printed row: a section label ("Intro"), a chord line over a lyric line, or (all empty) a blank line between verses.</summary>
public record SheetLine(string? Label, string Chords, string Lyrics);

/// <summary>
/// Lays out a chord sheet the way musicians print them: each chord in a fixed-width chord line directly above the word
/// being sung when the chord starts. Chords before the singing are the Intro, after it the Outro, and longer gaps between
/// lines are Instrumental rows. Without timed lyrics the sheet is a bar-by-bar chord chart. Written as Word (.docx)
/// without third-party dependencies.
/// </summary>
public static class ChordSheet
{
    public const string Mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    /// <summary>Characters per printed row: Consolas 11 pt on A4 with 0.75 in margins fits about 92.</summary>
    public const int Width = 86;
    /// <summary>A chord this much before a line is sung is the pick-up into that line.</summary>
    private const double Lead = 0.6;
    /// <summary>Gaps between sung lines shorter than this keep their chords at the end of the line before.</summary>
    private const double InstrumentalGap = 4.0;
    /// <summary>A pause this long between lines starts a new verse (a blank row).</summary>
    private const double VerseGap = 2.5;

    /// <summary>Plain-text chord name for print: B♭ → Bb, F♯ → F#; a lone bass note is printed as its name.</summary>
    public static string Clean(string name) =>
        name.Replace("♭", "b").Replace("♯", "#").Replace(" (single note)", "").Trim();

    /// <summary>Drops empty and "no chord" entries, folds chords shorter than <paramref name="minSeconds"/> (passing chords)
    /// into the one before, and joins repeats of the same chord.</summary>
    public static List<SheetChord> Simplify(IEnumerable<SheetChord> chords, double minSeconds = 0)
    {
        var list = chords.Select(c => c with { Name = Clean(c.Name) })
            .Where(c => c.Name is not ("" or "N" or "—" or "-") && double.IsFinite(c.Start) && double.IsFinite(c.End) && c.End >= c.Start)
            .OrderBy(c => c.Start).ToList();
        var kept = new List<SheetChord>();
        foreach (var c in list)
        {
            if (kept.Count > 0 && (c.Name == kept[^1].Name || (minSeconds > 0 && c.End - c.Start < minSeconds)))
            {
                kept[^1] = kept[^1] with { End = Math.Max(kept[^1].End, c.End) };
                continue;
            }
            kept.Add(c);
        }
        // A short chord at the very start has nothing to fold into; drop it if the next one starts soon after.
        if (minSeconds > 0 && kept.Count > 1 && kept[0].End - kept[0].Start < minSeconds) kept.RemoveAt(0);
        // Folding can leave two neighbours with the same name.
        for (var i = kept.Count - 1; i > 0; i--)
            if (kept[i].Name == kept[i - 1].Name) { kept[i - 1] = kept[i - 1] with { End = kept[i].End }; kept.RemoveAt(i); }
        return kept;
    }

    /// <summary>Lyric segments from LyricsTranscriptions.SegmentsJson ([{start,end,text,words:[{start,end,word}]}]).</summary>
    public static List<SheetSegment> Segments(string? segmentsJson)
    {
        var result = new List<SheetSegment>();
        if (string.IsNullOrWhiteSpace(segmentsJson)) return result;
        try
        {
            using var doc = JsonDocument.Parse(segmentsJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return result;
            foreach (var s in doc.RootElement.EnumerateArray())
            {
                if (!s.TryGetProperty("start", out var st) || !s.TryGetProperty("end", out var en) || st.ValueKind != JsonValueKind.Number || en.ValueKind != JsonValueKind.Number) continue;
                var words = new List<(double Start, double End, string Word)>();
                if (s.TryGetProperty("words", out var ws) && ws.ValueKind == JsonValueKind.Array)
                    foreach (var w in ws.EnumerateArray())
                        if (w.TryGetProperty("start", out var wst) && wst.ValueKind == JsonValueKind.Number && w.TryGetProperty("word", out var ww) && (ww.GetString() ?? "").Trim() is { Length: > 0 } word)
                        {
                            var end = w.TryGetProperty("end", out var wen) && wen.ValueKind == JsonValueKind.Number ? wen.GetDouble() : wst.GetDouble();
                            words.Add((wst.GetDouble(), Math.Max(end, wst.GetDouble()), word));
                        }
                var text = s.TryGetProperty("text", out var t) ? (t.GetString() ?? "").Trim() : "";
                if (text == "" && words.Count == 0) continue;
                if (words.Count == 0) { result.Add(new SheetSegment(st.GetDouble(), Math.Max(st.GetDouble(), en.GetDouble()), text, [])); continue; }
                // A transcribed line can run on over a long instrumental: split it at long pauses and end it with its last word,
                // so the chords played in between get their own Instrumental row instead of piling up over one word.
                var chunk = new List<(double Start, double End, string Word)>();
                foreach (var w in words)
                {
                    if (chunk.Count > 0 && w.Start - chunk[^1].End >= SplitPause) { result.Add(Chunk(chunk)); chunk = []; }
                    chunk.Add(w);
                }
                result.Add(Chunk(chunk));
            }
        }
        catch (JsonException) { }
        return result.OrderBy(s => s.Start).ToList();
    }

    /// <summary>A pause between two sung words this long splits the line.</summary>
    private const double SplitPause = 3.0;

    private static SheetSegment Chunk(List<(double Start, double End, string Word)> words) =>
        new(words[0].Start, words[^1].End, string.Join(" ", words.Select(w => w.Word)), words.Select(w => (w.Start, w.Word)).ToList());

    /// <summary>Chords over lyrics. With no timed lyrics, a chord chart: bars of <paramref name="barSeconds"/> when the tempo is known.</summary>
    public static List<SheetLine> Layout(IReadOnlyList<SheetChord> chords, IReadOnlyList<SheetSegment> segments, double? barSeconds)
    {
        if (segments.Count == 0) return Chart(chords, barSeconds);
        var lines = new List<SheetLine>();
        var n = segments.Count;
        // Which line (or gap) every chord belongs to. Line k's region runs from just before it is sung until just before line k+1.
        var onLine = Enumerable.Range(0, n).Select(_ => new List<SheetChord>()).ToArray();
        var afterLine = Enumerable.Range(0, n).Select(_ => new List<SheetChord>()).ToArray();
        var intro = new List<SheetChord>();
        foreach (var c in chords)
        {
            var k = -1;
            for (var i = 0; i < n; i++) if (c.Start >= segments[i].Start - Lead) k = i; else break;
            if (k < 0) { intro.Add(c); continue; }
            var gapEnd = k + 1 < n ? segments[k + 1].Start : double.PositiveInfinity;
            var longGap = gapEnd - segments[k].End >= InstrumentalGap;
            if (c.Start <= segments[k].End + 0.3 || !longGap) onLine[k].Add(c); else afterLine[k].Add(c);
        }

        if (intro.Count > 0) { lines.Add(new SheetLine("Intro", "", "")); lines.AddRange(Row(intro)); lines.Add(new SheetLine(null, "", "")); }
        for (var k = 0; k < n; k++)
        {
            var seg = segments[k];
            if (k > 0 && seg.Start - segments[k - 1].End >= VerseGap && lines.Count > 0 && lines[^1] != new SheetLine(null, "", "")) lines.Add(new SheetLine(null, "", ""));
            var (lyric, cols) = Columns(seg);
            var placed = new List<(int Col, string Name)>();
            foreach (var c in onLine[k]) placed.Add((Math.Min(cols(c.Start), lyric.Length), c.Name));
            // Repeat the chord that is still sounding when the line starts, so every row can be played on its own.
            var sounding = chords.LastOrDefault(c => c.Start < seg.Start - Lead);
            if (sounding != null && (placed.Count == 0 || placed[0].Col > sounding.Name.Length)) placed.Insert(0, (0, sounding.Name));
            lines.AddRange(Wrap(ChordLine(placed), lyric, placed));
            if (afterLine[k].Count > 0)
            {
                lines.Add(new SheetLine(null, "", ""));
                lines.Add(new SheetLine(k == n - 1 ? "Outro" : "Instrumental", "", ""));
                lines.AddRange(Row(afterLine[k]));
                lines.Add(new SheetLine(null, "", ""));
            }
        }
        while (lines.Count > 0 && lines[^1] == new SheetLine(null, "", "")) lines.RemoveAt(lines.Count - 1);
        return lines;
    }

    /// <summary>The printed lyric line and a function giving the column of the word sung at a moment.</summary>
    private static (string Lyric, Func<double, int> Column) Columns(SheetSegment seg)
    {
        if (seg.Words.Count > 0)
        {
            var sb = new StringBuilder();
            var starts = new List<(double Time, int Col)>();
            foreach (var (start, word) in seg.Words)
            {
                if (sb.Length > 0) sb.Append(' ');
                starts.Add((start, sb.Length));
                sb.Append(word);
            }
            return (sb.ToString(), t =>
            {
                var col = 0;
                foreach (var s in starts) if (s.Time <= t + 0.08) col = s.Col; else break;
                return col;
            });
        }
        // Only the line is timed: estimate the position from the time, then move to the start of that word.
        var text = seg.Text;
        return (text, t =>
        {
            var span = seg.End - seg.Start;
            var col = span <= 0 ? 0 : (int)Math.Round(Math.Clamp((t - seg.Start) / span, 0, 1) * text.Length);
            col = Math.Clamp(col, 0, Math.Max(0, text.Length - 1));
            while (col > 0 && text[col - 1] != ' ') col--;
            return col;
        });
    }

    /// <summary>Places chord names at their columns, always at least one space apart.</summary>
    private static string ChordLine(List<(int Col, string Name)> placed)
    {
        var sb = new StringBuilder();
        for (var i = 0; i < placed.Count; i++)
        {
            var col = Math.Max(placed[i].Col, sb.Length == 0 ? 0 : sb.Length + 1);
            placed[i] = (col, placed[i].Name);
            sb.Append(' ', col - sb.Length).Append(placed[i].Name);
        }
        return sb.ToString();
    }

    /// <summary>Splits rows wider than the page at a space, keeping every chord over its word.</summary>
    private static IEnumerable<SheetLine> Wrap(string chordLine, string lyric, List<(int Col, string Name)> placed)
    {
        while (Math.Max(lyric.Length, chordLine.Length) > Width && lyric.Length > Width)
        {
            var cut = lyric.LastIndexOf(' ', Width);
            if (cut < 20) cut = Width;
            var first = placed.Where(p => p.Col < cut).ToList();
            var rest = placed.Where(p => p.Col >= cut).Select(p => (Col: Math.Max(0, p.Col - cut - 1), p.Name)).ToList();
            yield return new SheetLine(null, ChordLine(first), lyric[..cut].TrimEnd());
            lyric = lyric[cut..].TrimStart();
            placed = rest;
            chordLine = ChordLine(placed);
        }
        // Chords that run past the words (many changes on the last word) continue on a chord-only row.
        var extra = new List<string>();
        while (chordLine.Length > Width)
        {
            var cut = chordLine.LastIndexOf(' ', Width);
            if (cut <= Math.Max(lyric.Length, 10)) cut = chordLine.IndexOf(' ', Math.Max(lyric.Length, 10));
            if (cut < 0) break;
            extra.Add(chordLine[(cut + 1)..]);
            chordLine = chordLine[..cut].TrimEnd();
            if (extra.Count > 50) break;
        }
        yield return new SheetLine(null, chordLine, lyric);
        // Rejoin what was cut off as rows of chords, in playing order.
        if (extra.Count > 0)
            foreach (var row in Row(string.Join(" ", Enumerable.Reverse(extra)).Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(n => new SheetChord(0, 0, n))))
                yield return row;
    }

    /// <summary>A row of chords without words (intro, instrumental, outro), wrapped to the page.</summary>
    private static IEnumerable<SheetLine> Row(IEnumerable<SheetChord> chords)
    {
        var sb = new StringBuilder();
        foreach (var c in chords)
        {
            if (sb.Length > 0 && sb.Length + 3 + c.Name.Length > Width) { yield return new SheetLine(null, sb.ToString(), ""); sb.Clear(); }
            if (sb.Length > 0) sb.Append("   ");
            sb.Append(c.Name);
        }
        if (sb.Length > 0) yield return new SheetLine(null, sb.ToString(), "");
    }

    /// <summary>Bar-by-bar chart, four bars a row with the time in front: "1:04  | C     | G  Am | F     | /     |".
    /// "/" means the chord before carries on. Without a tempo, eight chord changes a row.</summary>
    private static List<SheetLine> Chart(IReadOnlyList<SheetChord> chords, double? barSeconds)
    {
        var lines = new List<SheetLine>();
        if (chords.Count == 0) return lines;
        if (barSeconds is not > 0.3)
        {
            for (var i = 0; i < chords.Count; i += 8)
                lines.Add(new SheetLine(null, $"{Time(chords[i].Start),5}  " + string.Join("   ", chords.Skip(i).Take(8).Select(c => c.Name)), ""));
            return lines;
        }
        var bar = barSeconds.Value;
        var origin = chords[0].Start;
        var bars = (int)Math.Ceiling((chords[^1].End - origin) / bar);
        bars = Math.Clamp(bars, 1, 2000);
        var cells = new List<string>();
        for (var b = 0; b < bars; b++)
        {
            var from = origin + b * bar;
            var inBar = chords.Where(c => c.Start >= from - 0.05 && c.Start < from + bar - 0.05).Select(c => c.Name).ToList();
            cells.Add(inBar.Count > 0 ? string.Join(" ", inBar) : "/");
        }
        const int perRow = 4;
        var width = Math.Min(18, Math.Max(5, cells.Max(c => c.Length)));
        for (var i = 0; i < cells.Count; i += perRow)
        {
            var row = cells.Skip(i).Take(perRow).Select(c => c.PadRight(width));
            lines.Add(new SheetLine(null, $"{Time(origin + i * bar),5}  | " + string.Join(" | ", row) + " |", ""));
        }
        return lines;
    }

    private static string Time(double s) => $"{(int)(s / 60)}:{(int)(s % 60):00}";

    /// <summary>Chords in the order the song first plays them.</summary>
    public static List<string> Vocabulary(IEnumerable<SheetChord> chords) => chords.Select(c => c.Name).Distinct().ToList();

    // ------------------------------------------------------------------------------------------------ Word

    public static byte[] Docx(string title, string subtitle, IReadOnlyList<SheetLine> lines, IReadOnlyList<string> vocabulary, string? note)
    {
        const string mono = "<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\"/>";
        static string T(string s) => $"<w:t xml:space=\"preserve\">{SecurityElement.Escape(s)}</w:t>";
        var body = new StringBuilder();
        body.Append($"<w:p><w:pPr><w:spacing w:after=\"60\"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val=\"36\"/></w:rPr>{T(title)}</w:r></w:p>");
        body.Append($"<w:p><w:pPr><w:spacing w:after=\"240\"/></w:pPr><w:r><w:rPr><w:color w:val=\"595959\"/><w:sz w:val=\"20\"/></w:rPr>{T(subtitle)}</w:r></w:p>");
        if (note != null)
            body.Append($"<w:p><w:pPr><w:spacing w:after=\"240\"/></w:pPr><w:r><w:rPr><w:i/><w:color w:val=\"7F7F7F\"/><w:sz w:val=\"18\"/></w:rPr>{T(note)}</w:r></w:p>");

        foreach (var l in lines)
        {
            if (l.Label != null)
            {
                body.Append($"<w:p><w:pPr><w:keepNext/><w:spacing w:before=\"60\" w:after=\"40\"/></w:pPr><w:r><w:rPr><w:b/><w:i/><w:color w:val=\"595959\"/><w:sz w:val=\"20\"/></w:rPr>{T(l.Label)}</w:r></w:p>");
                continue;
            }
            if (l.Chords == "" && l.Lyrics == "") { body.Append("<w:p><w:pPr><w:spacing w:after=\"0\"/></w:pPr></w:p>"); continue; }
            if (l.Chords != "")
            {
                // The chord row stays on the same page as its words.
                var keep = l.Lyrics != "" ? "<w:keepNext/>" : "";
                var after = l.Lyrics != "" ? "0" : "80";
                body.Append($"<w:p><w:pPr>{keep}<w:spacing w:after=\"{after}\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:rPr>{mono}<w:b/><w:color w:val=\"1F4E79\"/><w:sz w:val=\"22\"/></w:rPr>{T(l.Chords)}</w:r></w:p>");
            }
            if (l.Lyrics != "")
                body.Append($"<w:p><w:pPr><w:spacing w:after=\"100\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:rPr>{mono}<w:sz w:val=\"22\"/></w:rPr>{T(l.Lyrics)}</w:r></w:p>");
        }

        if (vocabulary.Count > 0)
        {
            body.Append($"<w:p><w:pPr><w:spacing w:before=\"360\" w:after=\"60\"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val=\"20\"/></w:rPr>{T($"Chords in this song ({vocabulary.Count})")}</w:r></w:p>");
            body.Append($"<w:p><w:r><w:rPr>{mono}<w:color w:val=\"1F4E79\"/><w:sz w:val=\"20\"/></w:rPr>{T(string.Join("   ", vocabulary))}</w:r></w:p>");
        }

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            void Add(string path, string content)
            {
                using var w = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false));
                w.Write(content);
            }
            var created = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
            Add("[Content_Types].xml", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>""");
            Add("_rels/.rels", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>""");
            Add("docProps/core.xml", $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{SecurityElement.Escape(title)}</dc:title><dc:creator>Muyik Music Studio</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">{created}</dcterms:created></cp:coreProperties>""");
            Add("word/document.xml", $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>""");
        }
        return ms.ToArray();
    }
}
