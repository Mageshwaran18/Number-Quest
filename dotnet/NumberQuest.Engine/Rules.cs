using System.Globalization;
using System.Numerics;
using System.Text.RegularExpressions;

namespace NumberQuest.Engine;

/// <summary>
/// The game rules. Nothing here picks random numbers, reads the clock or changes
/// the objects it is given: every method takes a state and returns a new one.
/// This is the C# version of src/shared/rules.ts, and both must give the same
/// answers (the tests check this with tests/fixtures/shared-cases.json).
/// </summary>
public static class Rules
{
    public static readonly GameConfig DefaultConfig = new GameConfig(
        Min: 1,
        Max: 30,
        MaxAttempts: 5,
        Hints: new List<HintDefinition>
        {
            new HintDefinition(HintTypes.Parity, "Even or odd", "Tells you whether the number is even or odd."),
            new HintDefinition(HintTypes.Prime, "Prime check", "Tells you whether the number is prime."),
            new HintDefinition(HintTypes.Divisibility, "Divisibility", "Tells you whether the number is divisible by 3 and by 5."),
        });

    // ---------------------------------------------------------------------
    // Hints
    // ---------------------------------------------------------------------

    public static bool IsPrime(int n)
    {
        if (n < 2) return false;
        for (int d = 2; d * d <= n; d++)
        {
            if (n % d == 0) return false;
        }
        return true;
    }

    public static HintResult ComputeHint(int secret, string type)
    {
        switch (type)
        {
            case HintTypes.Parity:
                bool isEven = secret % 2 == 0;
                return new HintResult(type, isEven ? "Even" : "Odd", Parity: isEven ? "even" : "odd");

            case HintTypes.Prime:
                // 1 is neither prime nor composite.
                if (secret == 1)
                {
                    return new HintResult(type, "Neither prime nor composite", Primality: "neither");
                }
                return IsPrime(secret)
                    ? new HintResult(type, "Prime", Primality: "prime")
                    : new HintResult(type, "Not prime", Primality: "not-prime");

            case HintTypes.Divisibility:
                bool by3 = secret % 3 == 0;
                bool by5 = secret % 5 == 0;
                string text = (by3 ? "Divisible" : "Not divisible") + " by 3; " + (by5 ? "divisible" : "not divisible") + " by 5";
                return new HintResult(type, text, DivisibleBy3: by3, DivisibleBy5: by5);

            default:
                throw new ArgumentException("Unknown hint type: " + type);
        }
    }

    // ---------------------------------------------------------------------
    // Reading a guess
    // ---------------------------------------------------------------------

    // [0-9] and not \d: \d would also accept digits from other scripts.
    private static readonly Regex IntegerPattern = new Regex(@"^[+-]?[0-9]+\z");
    private static readonly Regex DecimalPattern = new Regex(@"^[+-]?([0-9]+\.[0-9]*|\.[0-9]+)\z");

    /// <summary>
    /// Accepts a number or a string. A string is trimmed and must then be a plain
    /// whole number: "10abc", "1e1" and "0x10" are rejected, not guessed at.
    /// </summary>
    public static ParseResult ParseGuess(object? raw, GameConfig config)
    {
        if (raw == null)
        {
            return Reject(Codes.EmptyGuess, "Enter a number before submitting.");
        }

        if (raw is string)
        {
            string text = JsText.Trim((string)raw);
            if (text == "") return Reject(Codes.EmptyGuess, "Enter a number before submitting.");
            if (DecimalPattern.IsMatch(text)) return Reject(Codes.NotInteger, "Use a whole number, not a decimal.");
            if (!IntegerPattern.IsMatch(text)) return Reject(Codes.NotANumber, "\"" + Shorten(text) + "\" is not a whole number.");

            // BigInteger so that a very long string of digits is "out of range", not an error.
            BigInteger number = BigInteger.Parse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);
            if (number < config.Min || number > config.Max) return OutOfRange(config);
            return new ParseResult(true, (int)number, null, null);
        }

        if (raw is int || raw is long || raw is double || raw is float || raw is decimal)
        {
            double number = Convert.ToDouble(raw, CultureInfo.InvariantCulture);
            if (double.IsNaN(number) || double.IsInfinity(number)) return Reject(Codes.NotANumber, "That is not a number.");
            if (number != Math.Floor(number)) return Reject(Codes.NotInteger, "Use a whole number, not a decimal.");
            if (number < config.Min || number > config.Max) return OutOfRange(config);
            return new ParseResult(true, (int)number, null, null);
        }

        // true, false, arrays, objects
        return Reject(Codes.NotANumber, "That is not a number.");
    }

    private static ParseResult Reject(string code, string message)
    {
        return new ParseResult(false, 0, code, message);
    }

    private static ParseResult OutOfRange(GameConfig config)
    {
        return Reject(Codes.OutOfRange, "Choose a number from " + config.Min + " to " + config.Max + ".");
    }

    /// <summary>Shortens long input for messages: the first 12 characters and an ellipsis.</summary>
    private static string Shorten(string text)
    {
        return text.Length > 12 ? text.Substring(0, 12) + "\u2026" : text;
    }

    // ---------------------------------------------------------------------
    // Playing a round
    // ---------------------------------------------------------------------

    public static Round CreateRound(int secret, GameConfig config)
    {
        if (secret < config.Min || secret > config.Max)
        {
            throw new ArgumentOutOfRangeException(nameof(secret), "Secret must be an integer from " + config.Min + " to " + config.Max + ".");
        }
        return new Round(
            Status: GameStatus.Playing,
            Config: config,
            Secret: secret,
            AttemptsRemaining: config.MaxAttempts,
            Guesses: new List<GuessRecord>(),
            Hints: new List<HintResult>(),
            Interval: new Interval(config.Min, config.Max));
    }

    public static string CompareGuess(int guess, int secret)
    {
        if (guess == secret) return Feedback.Correct;
        return guess < secret ? Feedback.Higher : Feedback.Lower;
    }

    /// <summary>
    /// Narrows the possible numbers after one guess. Max and Min make sure a guess
    /// outside the current range (which is allowed) never makes the range bigger.
    /// </summary>
    public static Interval NarrowInterval(Interval interval, int guess, string feedback)
    {
        if (feedback == Feedback.Correct) return new Interval(guess, guess);
        if (feedback == Feedback.Higher) return new Interval(Math.Max(interval.Low, guess + 1), interval.High);
        return new Interval(interval.Low, Math.Min(interval.High, guess - 1));
    }

    public static Decision ApplyGuess(Round round, object? raw)
    {
        if (round.Status != GameStatus.Playing)
        {
            return new Decision(false, round, Codes.GameOver, "This round is over. Choose Play Again to start a new one.");
        }

        ParseResult parsed = ParseGuess(raw, round.Config);
        if (!parsed.Ok)
        {
            return new Decision(false, round, parsed.Code, parsed.Message!);
        }

        int guess = parsed.Value;
        if (round.Guesses.Any(g => g.Value == guess))
        {
            return new Decision(false, round, Codes.DuplicateGuess, "You already guessed " + guess + ". Try a different number.");
        }

        string feedback = CompareGuess(guess, round.Secret);
        int attemptsRemaining = round.AttemptsRemaining - 1;
        List<GuessRecord> guesses = round.Guesses.Append(new GuessRecord(guess, feedback)).ToList();
        Interval interval = NarrowInterval(round.Interval, guess, feedback);

        // A correct guess wins, even when it used the last attempt.
        if (feedback == Feedback.Correct)
        {
            int used = round.Config.MaxAttempts - attemptsRemaining;
            string message = "Correct! The number was " + round.Secret + ". You found it in " + used + " " + (used == 1 ? "guess" : "guesses") + ".";
            Round won = round with { Status = GameStatus.Won, AttemptsRemaining = attemptsRemaining, Guesses = guesses, Interval = interval };
            return new Decision(true, won, null, message);
        }

        string direction = feedback == Feedback.Higher ? "Try higher" : "Try lower";
        if (attemptsRemaining == 0)
        {
            Round lost = round with { Status = GameStatus.Lost, AttemptsRemaining = 0, Guesses = guesses, Interval = interval };
            return new Decision(true, lost, null, direction + ", but that was your last attempt. The number was " + round.Secret + ".");
        }

        Round next = round with { AttemptsRemaining = attemptsRemaining, Guesses = guesses, Interval = interval };
        return new Decision(true, next, null, direction);
    }

    public static Decision ApplyHint(Round round, object? rawType)
    {
        if (round.Status != GameStatus.Playing)
        {
            return new Decision(false, round, Codes.GameOver, "Hints are unavailable because this round is over.");
        }

        string? type = rawType as string;
        if (type == null || !HintTypes.All.Contains(type) || !round.Config.Hints.Any(h => h.Type == type))
        {
            return new Decision(false, round, Codes.UnknownHint, "Unknown hint. Choose one of: " + string.Join(", ", HintTypes.All) + ".");
        }

        if (round.Hints.Any(h => h.Type == type))
        {
            return new Decision(false, round, Codes.HintAlreadyUsed, "You have already used that hint this round.");
        }

        HintResult result = ComputeHint(round.Secret, type);
        Round next = round with { Hints = round.Hints.Append(result).ToList() };
        return new Decision(true, next, null, "Hint: " + result.Text + ".");
    }

    // ---------------------------------------------------------------------
    // What the browser may see
    // ---------------------------------------------------------------------

    /// <summary>The only shape that leaves the server. The secret is included only after the round ends.</summary>
    public static PublicView ToPublicView(Round round)
    {
        bool playing = round.Status == GameStatus.Playing;
        List<string> available = playing
            ? round.Config.Hints.Select(h => h.Type).Where(type => !round.Hints.Any(used => used.Type == type)).ToList()
            : new List<string>();

        return new PublicView(
            Status: round.Status,
            Secret: playing ? null : round.Secret,
            Min: round.Config.Min,
            Max: round.Config.Max,
            MaxAttempts: round.Config.MaxAttempts,
            AttemptsRemaining: round.AttemptsRemaining,
            HintsRemaining: available.Count,
            AvailableHints: available,
            Interval: round.Interval,
            Guesses: round.Guesses.ToList(),
            Hints: round.Hints.ToList());
    }
}
