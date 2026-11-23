using System.IO.Compression;
using System.Security;
using System.Text;

namespace MuyikMusicStudio.Api.Services;

/// <summary>Generates TXT, DOCX (Office Open XML) and PDF lyric sheets without third-party dependencies.</summary>
public static class LyricsExporter
{
    public static (byte[] Data, string Mime, string Ext) Export(string format, string title, string lyrics) => format.ToLowerInvariant() switch
    {
        "txt" => (Encoding.UTF8.GetBytes($"{title}\r\n\r\n{lyrics.Replace("\n", "\r\n")}"), "text/plain; charset=utf-8", "txt"),
        "docx" => (Docx(title, lyrics), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
        "pdf" => (Pdf(title, lyrics), "application/pdf", "pdf"),
        _ => throw new ApiException(400, "Format must be txt, docx or pdf."),
    };

    private static byte[] Docx(string title, string lyrics)
    {
        static string Para(string text, bool heading) =>
            $"<w:p>{(heading ? "<w:pPr><w:pStyle w:val=\"Title\"/></w:pPr>" : "")}<w:r>{(heading ? "<w:rPr><w:b/><w:sz w:val=\"36\"/></w:rPr>" : "")}<w:t xml:space=\"preserve\">{SecurityElement.Escape(text)}</w:t></w:r></w:p>";
        var body = new StringBuilder(Para(title, true));
        foreach (var line in lyrics.Replace("\r", "").Split('\n')) body.Append(Para(line, false));

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            void Add(string path, string content)
            {
                using var w = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false));
                w.Write(content);
            }
            Add("[Content_Types].xml", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>""");
            Add("_rels/.rels", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>""");
            Add("word/document.xml", $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>""");
        }
        return ms.ToArray();
    }

    private static byte[] Pdf(string title, string lyrics)
    {
        // Single-font (Helvetica, WinAnsi) multi-page PDF. Characters outside Latin-1 are replaced with '?'.
        static string Esc(string s)
        {
            var sb = new StringBuilder();
            foreach (var ch in s)
            {
                if (ch is '(' or ')' or '\\') sb.Append('\\').Append(ch);
                else if (ch < 32) continue;
                else if (ch > 255) sb.Append('?');
                else if (ch > 126) sb.Append('\\').Append(Convert.ToString(ch, 8).PadLeft(3, '0'));
                else sb.Append(ch);
            }
            return sb.ToString();
        }
        var lines = new List<string>();
        foreach (var raw in lyrics.Replace("\r", "").Split('\n'))
        {
            var line = raw;
            while (line.Length > 90) { var cut = line.LastIndexOf(' ', 90); if (cut < 20) cut = 90; lines.Add(line[..cut]); line = line[cut..].TrimStart(); }
            lines.Add(line);
        }
        const int perPage = 48;
        var pages = new List<string>();
        for (var i = 0; i < Math.Max(1, lines.Count); i += perPage)
        {
            var sb = new StringBuilder("BT\n");
            var y = 790;
            if (i == 0) { sb.Append($"/F1 18 Tf 56 {y} Td ({Esc(title)}) Tj\n"); y -= 34; sb.Append("/F1 11 Tf 0 -34 Td\n"); }
            else sb.Append($"/F1 11 Tf 56 {y} Td\n");
            foreach (var l in lines.Skip(i).Take(perPage)) sb.Append($"({Esc(l)}) Tj 0 -15 Td\n");
            sb.Append("ET");
            pages.Add(sb.ToString());
        }

        var objects = new List<string>
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            "", // pages placeholder
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        };
        var kids = new List<int>();
        foreach (var content in pages)
        {
            var contentId = objects.Count + 1;
            objects.Add($"<< /Length {Encoding.Latin1.GetByteCount(content)} >>\nstream\n{content}\nendstream");
            kids.Add(objects.Count + 1);
            objects.Add($"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {contentId} 0 R >>");
        }
        objects[1] = $"<< /Type /Pages /Kids [{string.Join(" ", kids.Select(k => $"{k} 0 R"))}] /Count {kids.Count} >>";

        var output = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Count; i++)
        {
            offsets.Add(Encoding.Latin1.GetByteCount(output.ToString()));
            output.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }
        var xref = Encoding.Latin1.GetByteCount(output.ToString());
        output.Append($"xref\n0 {objects.Count + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) output.Append($"{o:D10} 00000 n \n");
        output.Append($"trailer\n<< /Size {objects.Count + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF");
        return Encoding.Latin1.GetBytes(output.ToString());
    }
}
