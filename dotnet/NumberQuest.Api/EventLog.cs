using System.Text.Json;
using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>
/// Remembers the events of each round (up to 200 per round) for the event log in
/// the browser. It is best effort: a failure here never stops a game action.
/// </summary>
public class EventLog
{
    private const int MaxEventsPerRun = 200;
    private readonly Dictionary<string, List<GameEvent>> _byRun = new();
    private readonly bool _writeToConsole;
    private readonly object _gate = new();

    public EventLog(bool writeToConsole = false)
    {
        _writeToConsole = writeToConsole;
    }

    public void Record(GameEvent gameEvent)
    {
        try
        {
            lock (_gate)
            {
                if (!_byRun.TryGetValue(gameEvent.RunId, out List<GameEvent>? list))
                {
                    list = new List<GameEvent>();
                    _byRun[gameEvent.RunId] = list;
                }
                list.Add(gameEvent);
                if (list.Count > MaxEventsPerRun) list.RemoveAt(0);
            }

            if (_writeToConsole)
            {
                Console.WriteLine(JsonSerializer.Serialize(new
                {
                    kind = "game-event",
                    runId = gameEvent.RunId,
                    sequence = gameEvent.Sequence,
                    action = gameEvent.Action,
                    input = gameEvent.Input,
                    accepted = gameEvent.Accepted,
                    code = gameEvent.Code,
                    status = gameEvent.After.Status,
                }, GameJson.Options));
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("[events] could not record an event: " + error.Message);
        }
    }

    public List<GameEvent> List(string runId)
    {
        lock (_gate)
        {
            return _byRun.TryGetValue(runId, out List<GameEvent>? list) ? new List<GameEvent>(list) : new List<GameEvent>();
        }
    }

    /// <summary>A short, safe copy of what the player sent, for the log.</summary>
    public static string? Describe(object? raw)
    {
        if (raw == null) return null;
        if (raw is string text) return text.Length > 32 ? text.Substring(0, 32) : text;
        if (raw is bool flag) return flag ? "true" : "false";
        if (raw is double number)
        {
            if (number == 0) return "0";
            return number.ToString("R", System.Globalization.CultureInfo.InvariantCulture);
        }
        if (raw is JsonElement element) return element.ValueKind == JsonValueKind.Array ? "<array>" : "<object>";
        return "<object>";
    }
}
