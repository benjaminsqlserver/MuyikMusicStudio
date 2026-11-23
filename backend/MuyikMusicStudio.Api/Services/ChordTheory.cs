using MuyikMusicStudio.Api.Domain;

namespace MuyikMusicStudio.Api.Services;

/// <summary>Music-theory helpers: chord transposition and Roman-numeral progression analysis.</summary>
public static class ChordTheory
{
    private static readonly string[] Sharps = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    private static readonly string[] Flats = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
    private static readonly string[] Numerals = ["I", "bII", "II", "bIII", "III", "IV", "#IV", "V", "bVI", "VI", "bVII", "VII"];

    public static int? NoteIndex(string note)
    {
        if (string.IsNullOrEmpty(note)) return null;
        var i = Array.IndexOf(Sharps, note);
        if (i < 0) i = Array.IndexOf(Flats, note);
        if (i < 0 && note == "Cb") i = 11;
        if (i < 0 && note == "Fb") i = 4;
        if (i < 0 && note == "E#") i = 5;
        if (i < 0 && note == "B#") i = 0;
        return i < 0 ? null : i;
    }

    public static (string Root, string Quality, string? Bass) Parse(string chord)
    {
        if (string.IsNullOrEmpty(chord) || chord == "N") return ("", "", null);
        var slash = chord.IndexOf('/');
        string? bass = slash > 0 ? chord[(slash + 1)..] : null;
        var main = slash > 0 ? chord[..slash] : chord;
        var rootLen = main.Length > 1 && (main[1] == '#' || main[1] == 'b') ? 2 : 1;
        return (main[..rootLen], main[rootLen..], bass);
    }

    public static string Transpose(string chord, int semitones, bool preferFlats = false)
    {
        var (root, quality, bass) = Parse(chord);
        if (root == "") return chord;
        var names = preferFlats ? Flats : Sharps;
        string Shift(string n) => NoteIndex(n) is int i ? names[((i + semitones) % 12 + 12) % 12] : n;
        return Shift(root) + quality + (bass != null ? "/" + Shift(bass) : "");
    }

    public static string? RomanNumeral(string chord, string tonic, string mode)
    {
        var (root, quality, bass) = Parse(chord);
        if (NoteIndex(root) is not int r || NoteIndex(tonic) is not int t) return null;
        var degree = ((r - t) % 12 + 12) % 12;
        var numeral = Numerals[degree];
        var minorish = quality.StartsWith('m') && !quality.StartsWith("maj");
        if (minorish || quality.StartsWith("dim")) numeral = numeral.ToLowerInvariant();
        var suffix = quality switch
        {
            "" or "m" => "",
            "dim" => "°", "aug" => "+",
            _ => quality.StartsWith('m') && !quality.StartsWith("maj") ? quality[1..] : quality,
        };
        var result = numeral + suffix;
        if (bass != null && NoteIndex(bass) is int b) result += "/" + Numerals[((b - t) % 12 + 12) % 12];
        return result;
    }

    public static object SummarizeProgression(IReadOnlyList<DetectedChord> chords, MusicalKey? key)
    {
        var sequence = new List<string>();
        foreach (var c in chords.Where(c => c.ChordName != "N"))
            if (sequence.Count == 0 || sequence[^1] != c.ChordName) sequence.Add(c.ChordName);

        // Most frequent 4-chord cycle = the song's main progression.
        var counts = new Dictionary<string, int>();
        for (var i = 0; i + 4 <= sequence.Count; i++)
        {
            var k = string.Join(" - ", sequence.Skip(i).Take(4));
            counts[k] = counts.GetValueOrDefault(k) + 1;
        }
        var main = counts.OrderByDescending(kv => kv.Value).FirstOrDefault();
        var unique = sequence.Distinct().ToList();
        return new
        {
            uniqueChords = unique,
            mainProgression = main.Key,
            mainProgressionCount = main.Value,
            romanNumerals = key == null ? null : unique.ToDictionary(c => c, c => RomanNumeral(c, key.Tonic, key.Mode)),
            extendedHarmonyCount = chords.Count(c => c.Quality.Contains('9') || c.Quality.Contains("11") || c.Quality.Contains("13")),
        };
    }
}
