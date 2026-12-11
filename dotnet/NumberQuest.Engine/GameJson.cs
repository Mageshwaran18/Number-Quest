using System.Text.Encodings.Web;
using System.Text.Json;

namespace NumberQuest.Engine;

/// <summary>
/// JSON settings shared by the API and the session file: camelCase names, and
/// null values are written out (the browser expects fields such as sessionId: null).
/// </summary>
public static class GameJson
{
    public static readonly JsonSerializerOptions Options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
    {
        // Write letters such as e-acute as they are (like the Node server), not as \u00e9.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };
}
