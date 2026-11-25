using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using MuyikMusicStudio.Api.Domain;

namespace MuyikMusicStudio.Api.Services;

/// <summary>Writes the detected bass and keyboard notes as an Excel workbook (Office Open XML, no third-party dependencies).</summary>
public static class NotesExporter
{
    public const string Mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    public record Row(double Seconds, string Bass, string Keys);
    private record Hit(double Start, int Midi, bool Bass);

    /// <summary>Notes within this many seconds are one strike; the notes pages group their steps the same way.</summary>
    private const double Together = 0.07;
    private static readonly string[] Sharps = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    private static readonly string[] Flats = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
    private static readonly string[] FlatKeys = ["F major", "D minor", "G minor", "C minor", "F minor"];

    public static bool UsesFlats(MusicalKey? key) => key != null && (key.Tonic.Contains('b') || FlatKeys.Contains(key.KeyName));

    /// <summary>One row per moment at which something is played. Every detected note appears once, when it is struck.</summary>
    public static List<Row> Rows(string notesJson, bool flats)
    {
        using var doc = JsonDocument.Parse(notesJson);
        var hits = new List<Hit>();
        foreach (var part in new[] { "bass", "keys" })
            if (doc.RootElement.TryGetProperty(part, out var list) && list.ValueKind == JsonValueKind.Array)
                foreach (var n in list.EnumerateArray())
                    hits.Add(new Hit(n.GetProperty("start").GetDouble(), n.GetProperty("midi").GetInt32(), part == "bass"));
        hits = hits.OrderBy(h => h.Start).ThenBy(h => h.Midi).ToList();

        var rows = new List<Row>();
        for (int i = 0, next; i < hits.Count; i = next)
        {
            for (next = i + 1; next < hits.Count && hits[next].Start - hits[i].Start <= Together; next++) { }
            var group = hits[i..next];
            string Names(bool bass) => string.Join(", ", group.Where(h => h.Bass == bass).Select(h => h.Midi).Distinct().Order().Select(m => NoteName(m, flats)));
            rows.Add(new Row(hits[i].Start, Names(true), Names(false)));
        }
        return rows;
    }

    private static string NoteName(int midi, bool flats) => (flats ? Flats : Sharps)[midi % 12] + (midi / 12 - 1).ToString(CultureInfo.InvariantCulture);

    public static byte[] Xlsx(string notesJson, bool flats)
    {
        static string Text(string cell, string value) => value == "" ? "" : $"<c r=\"{cell}\" t=\"inlineStr\"><is><t>{value}</t></is></c>";
        var sheet = new StringBuilder("""<row r="1"><c r="A1" s="1" t="inlineStr"><is><t>Time</t></is></c><c r="B1" s="1" t="inlineStr"><is><t>Bass notes</t></is></c><c r="C1" s="1" t="inlineStr"><is><t>Piano/Keyboard notes</t></is></c></row>""");
        var r = 1;
        foreach (var row in Rows(notesJson, flats))
        {
            r++;
            // A true Excel time (fraction of a day), so it sorts and can be calculated with.
            var time = (row.Seconds / 86400).ToString("0.############", CultureInfo.InvariantCulture);
            sheet.Append($"<row r=\"{r}\"><c r=\"A{r}\" s=\"2\"><v>{time}</v></c>").Append(Text($"B{r}", row.Bass)).Append(Text($"C{r}", row.Keys)).Append("</row>");
        }

        const string head = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""";
        const string main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        const string rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            void Add(string path, string content)
            {
                using var w = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false));
                w.Write(head + content);
            }
            Add("[Content_Types].xml", """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>""");
            Add("_rels/.rels", $"""<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>""");
            Add("xl/workbook.xml", $"""<workbook xmlns="{main}" xmlns:r="{rel}"><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/></sheets></workbook>""");
            Add("xl/_rels/workbook.xml.rels", $"""<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="{rel}/styles" Target="styles.xml"/></Relationships>""");
            Add("xl/styles.xml", $"""<styleSheet xmlns="{main}"><numFmts count="1"><numFmt numFmtId="164" formatCode="mm:ss.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>""");
            Add("xl/worksheets/sheet1.xml", $"""<worksheet xmlns="{main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="2" width="18" customWidth="1"/><col min="3" max="3" width="48" customWidth="1"/></cols><sheetData>{sheet}</sheetData></worksheet>""");
        }
        return ms.ToArray();
    }
}
