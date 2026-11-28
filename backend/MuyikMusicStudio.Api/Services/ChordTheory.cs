using System.Text.Json;
using System.Text.Json.Nodes;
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

/// <summary>Moves a song's analysis (key, chord chart, played notes) by a whole number of semitones, so that a
/// transposed version gets exactly the original's chords in the new key instead of a fresh, noisier detection.</summary>
public static class SongTransposer
{
    private static readonly string[] Sharps = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    private static readonly string[] Flats = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
    // Same spelling as the AI service (chords.py): F Bb Eb Ab Db Gb major, D G C F Bb Eb minor use flats.
    private static readonly int[] FlatMajor = [5, 10, 3, 8, 1, 6];
    private static readonly int[] FlatMinor = [2, 7, 0, 5, 10, 3];

    public static bool KeyUsesFlats(int tonic, string mode) => (mode == "minor" ? FlatMinor : FlatMajor).Contains(tonic);

    /// <summary>The conventional name of the key <paramref name="semitones"/> away, e.g. ("G", "major", 2) → ("A", "A major").</summary>
    public static (string Tonic, string Name)? MoveKey(string tonic, string mode, int semitones)
    {
        if (ChordTheory.NoteIndex(tonic) is not int t) return null;
        var pc = ((t + semitones) % 12 + 12) % 12;
        var name = (KeyUsesFlats(pc, mode) ? Flats : Sharps)[pc];
        return (name, $"{name} {mode}");
    }

    /// <summary>The key of the transposed audio, alternatives included. Null when the original key is unknown.</summary>
    public static MusicalKey? Key(MusicalKey? source, int semitones, Guid audioFileId)
    {
        if (source == null || MoveKey(source.Tonic, source.Mode, semitones) is not { } key) return null;
        var (tonic, name) = key;
        string? alternatives = null;
        if (source.AlternativesJson != null)
        {
            try
            {
                var list = new List<object>();
                using var doc = JsonDocument.Parse(source.AlternativesJson);
                foreach (var a in doc.RootElement.EnumerateArray())
                {
                    var mode = a.GetProperty("mode").GetString() ?? "";
                    if (MoveKey(a.GetProperty("tonic").GetString() ?? "", mode, semitones) is not { } alt) continue;
                    var (t, n) = alt;
                    list.Add(new { name = n, tonic = t, mode, confidence = a.GetProperty("confidence").GetDouble() });
                }
                alternatives = JsonSerializer.Serialize(list);
            }
            catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException) { alternatives = null; }
        }
        return new MusicalKey
        {
            ProjectId = source.ProjectId, AudioFileId = audioFileId, KeyName = name, Tonic = tonic, Mode = source.Mode,
            Confidence = source.Confidence, Bpm = source.Bpm, TimeSignature = source.TimeSignature, AlternativesJson = alternatives,
        };
    }

    public static DetectedChord Chord(DetectedChord c, int semitones, bool flats, Guid audioFileId)
    {
        string Note(string? n) => n is null or "" ? n ?? "" : ChordTheory.NoteIndex(n) is int i ? (flats ? Flats : Sharps)[((i + semitones) % 12 + 12) % 12] : n;
        return new DetectedChord
        {
            ProjectId = c.ProjectId, AudioFileId = audioFileId, OrderIndex = c.OrderIndex, StartSeconds = c.StartSeconds, EndSeconds = c.EndSeconds,
            ChordName = ChordTheory.Transpose(c.ChordName, semitones, flats), Root = Note(c.Root), Quality = c.Quality,
            Bass = c.Bass == null ? null : Note(c.Bass), Confidence = c.Confidence,
        };
    }

    /// <summary>{keys:[{start,end,midi,velocity}], bass:[...], beats:[...]} with every MIDI note moved; notes pushed
    /// outside 0..127 are dropped. Everything else (timing, beats, unknown fields) is kept as is.</summary>
    public static string Notes(string notesJson, int semitones)
    {
        var root = JsonNode.Parse(notesJson) as JsonObject ?? new JsonObject();
        foreach (var part in new[] { "keys", "bass" })
        {
            if (root[part] is not JsonArray notes) continue;
            for (var i = notes.Count - 1; i >= 0; i--)
            {
                if (notes[i] is not JsonObject n || n["midi"] is not JsonValue v || !v.TryGetValue<double>(out var midi)) continue;
                var moved = (int)Math.Round(midi) + semitones;
                if (moved is < 0 or > 127) notes.RemoveAt(i); else n["midi"] = moved;
            }
        }
        return root.ToJsonString();
    }
}
