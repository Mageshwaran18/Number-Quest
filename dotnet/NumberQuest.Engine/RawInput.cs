using System.Text.Json;

namespace NumberQuest.Engine;

/// <summary>
/// A guess can arrive as any JSON value ("10", 10, null, true, ...). This turns
/// it into a plain .NET value so the rules can decide what to do with it.
/// </summary>
public static class RawInput
{
    public static object? FromJson(JsonElement value)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.String:
                return value.GetString();
            case JsonValueKind.Number:
                // A number too big for a double is "not a number" to the rules.
                return value.TryGetDouble(out double number) ? number : double.NaN;
            case JsonValueKind.True:
                return true;
            case JsonValueKind.False:
                return false;
            case JsonValueKind.Object:
            case JsonValueKind.Array:
                return value; // not usable as a guess; kept so the rules can say so
            default:
                return null;
        }
    }
}
