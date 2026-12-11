using System.Text.Json.Serialization;

namespace NumberQuest.Engine;

// These types match the JSON the browser and the session file already use,
// so the property names become camelCase when they are serialised.

// Text values used in that JSON.
public static class GameStatus
{
    public const string Playing = "playing";
    public const string Won = "won";
    public const string Lost = "lost";
}

/// <summary>"Higher" means the secret is higher than the guess.</summary>
public static class Feedback
{
    public const string Correct = "correct";
    public const string Higher = "higher";
    public const string Lower = "lower";
}

public static class HintTypes
{
    public const string Parity = "parity";
    public const string Prime = "prime";
    public const string Divisibility = "divisibility";

    public static readonly string[] All = { Parity, Prime, Divisibility };
}

/// <summary>Why a guess or hint was turned away.</summary>
public static class Codes
{
    public const string EmptyGuess = "EMPTY_GUESS";
    public const string NotANumber = "NOT_A_NUMBER";
    public const string NotInteger = "NOT_INTEGER";
    public const string OutOfRange = "OUT_OF_RANGE";
    public const string DuplicateGuess = "DUPLICATE_GUESS";
    public const string GameOver = "GAME_OVER";
    public const string UnknownHint = "UNKNOWN_HINT";
    public const string HintAlreadyUsed = "HINT_ALREADY_USED";
}

public record HintDefinition(string Type, string Label, string Description);

public record GameConfig(int Min, int Max, int MaxAttempts, IReadOnlyList<HintDefinition> Hints);

public record GuessRecord(int Value, string Feedback);

/// <summary>The numbers that are still possible, both ends included.</summary>
public record Interval(int Low, int High);

/// <summary>
/// The answer to one hint. Only the fields for that hint type are filled in;
/// the others are left out of the JSON.
/// </summary>
public record HintResult(
    string Type,
    string Text,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Parity = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Primality = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? DivisibleBy3 = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? DivisibleBy5 = null);

/// <summary>The private state of one game. It holds the secret, so it never leaves the server.</summary>
public record Round(
    string Status,
    GameConfig Config,
    int Secret,
    int AttemptsRemaining,
    IReadOnlyList<GuessRecord> Guesses,
    IReadOnlyList<HintResult> Hints,
    Interval Interval);

/// <summary>What the browser is allowed to see. The secret appears only after the round is over.</summary>
public record PublicView(
    string Status,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Secret,
    int Min,
    int Max,
    int MaxAttempts,
    int AttemptsRemaining,
    int HintsRemaining,
    IReadOnlyList<string> AvailableHints,
    Interval Interval,
    IReadOnlyList<GuessRecord> Guesses,
    IReadOnlyList<HintResult> Hints);

/// <summary>The result of trying a guess or a hint. A rejected one returns the same round it was given.</summary>
public record Decision(bool Accepted, Round Round, string? Code, string Message);

public record ParseResult(bool Ok, int Value, string? Code, string? Message);
