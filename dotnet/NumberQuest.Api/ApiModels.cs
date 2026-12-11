using System.Text.Json.Serialization;
using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>The answer to every game action. "code" is left out when there is no error.</summary>
public record Envelope(
    bool Accepted,
    string? SessionId,
    PublicView? State,
    string Message,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Code = null);

/// <summary>The answer to "Suggest Next Guess": the usual envelope plus the suggestion.</summary>
public record SuggestionEnvelope(bool Accepted, string SessionId, PublicView State, string Message, SuggestionResult Suggestion);

/// <summary>The outcome of a game action, before it becomes an Envelope.</summary>
public record ActionResult(bool Accepted, string? Code, string Message, string SessionId, PublicView View);

/// <summary>One line of the event log shown in the browser.</summary>
public record GameEvent(
    string RunId,
    int Sequence,
    string Timestamp,
    string Action,
    string? Input,
    bool Accepted,
    string? Code,
    PublicView? Before,
    PublicView After,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? NextRunId = null);

public record Player(string Id, string Username, string CreatedAt);

public record GameRecord(
    string GameId,
    string StartedAt,
    string FinishedAt,
    string Result,
    int Secret,
    int AttemptsUsed,
    IReadOnlyList<int> Guesses,
    int HintsUsed);

public record HistoryStats(int GamesPlayed, int Wins, int Losses, double? WinPercentage);

public record PlayerHistory(Player Player, HistoryStats Stats, IReadOnlyList<GameRecord> Games);

/// <summary>Everything needed to store one finished game.</summary>
public record CompletedGame(
    string GameId,
    string PlayerId,
    string StartedAt,
    string FinishedAt,
    string Result,
    int Secret,
    IReadOnlyList<int> Guesses,
    int HintsUsed);

/// <summary>Players and finished games. The SQLite version lives in HistoryStore.</summary>
public interface IHistoryStore
{
    Player? GetPlayer(string id);
    Player? FindPlayerByUsername(object? rawUsername);
    (Player Player, bool Created) FindOrCreatePlayer(object? rawUsername);
    bool RecordCompletedGame(CompletedGame game);
    PlayerHistory? GetHistory(string playerId);
}
