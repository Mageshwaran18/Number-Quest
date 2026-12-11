using System.Text.Json;
using NumberQuest.Engine;

namespace NumberQuest.Tests;

/// <summary>
/// Runs tests/fixtures/shared-cases.json against the C# rules. The TypeScript
/// tests (tests/unit/shared-fixtures.test.ts) run the same file, so if both
/// pass, the two implementations give identical results.
/// </summary>
public class FixtureTests
{
    // The file is copied next to the test program (see NumberQuest.Tests.csproj).
    private static readonly JsonElement Root = JsonDocument
        .Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "shared-cases.json")))
        .RootElement;

    // ---- The theory data: small, simple values so each case shows up by name ----

    public static IEnumerable<object[]> HintRows() => Rows("hints", row => $"secret {row.GetProperty("secret").GetInt32()}");

    public static IEnumerable<object[]> RoundRows() => Rows("rounds", row => row.GetProperty("name").GetString()!);

    public static IEnumerable<object[]> GuessInputRows() => Rows("guessInputs", row => row.GetProperty("raw").ToString());

    public static IEnumerable<object[]> UsernameRows() => Rows("usernames", row => row.GetProperty("raw").ToString());

    private static IEnumerable<object[]> Rows(string section, Func<JsonElement, string> title)
    {
        int index = 0;
        foreach (JsonElement row in Root.GetProperty(section).EnumerateArray())
        {
            yield return new object[] { index, title(row) };
            index++;
        }
    }

    private static JsonElement Row(string section, int index) => Root.GetProperty(section)[index];

    // ---- The tests ----

    [Fact]
    public void The_fixture_uses_the_default_contract()
    {
        JsonElement config = Root.GetProperty("config");
        Assert.Equal(Rules.DefaultConfig.Min, config.GetProperty("min").GetInt32());
        Assert.Equal(Rules.DefaultConfig.Max, config.GetProperty("max").GetInt32());
        Assert.Equal(Rules.DefaultConfig.MaxAttempts, config.GetProperty("maxAttempts").GetInt32());
    }

    [Fact]
    public void The_fixture_has_a_hint_row_for_every_secret()
    {
        var secrets = Root.GetProperty("hints").EnumerateArray().Select(row => row.GetProperty("secret").GetInt32());
        Assert.Equal(Enumerable.Range(1, 30), secrets);
    }

    [Theory]
    [MemberData(nameof(HintRows))]
    public void Hints_match(int index, string title)
    {
        JsonElement row = Row("hints", index);
        int secret = row.GetProperty("secret").GetInt32();

        Assert.Equal(row.GetProperty("parity").GetString(), Rules.ComputeHint(secret, HintTypes.Parity).Parity);
        Assert.Equal(row.GetProperty("primality").GetString(), Rules.ComputeHint(secret, HintTypes.Prime).Primality);

        HintResult divisibility = Rules.ComputeHint(secret, HintTypes.Divisibility);
        Assert.Equal(row.GetProperty("divisibleBy3").GetBoolean(), divisibility.DivisibleBy3);
        Assert.Equal(row.GetProperty("divisibleBy5").GetBoolean(), divisibility.DivisibleBy5);
    }

    [Theory]
    [MemberData(nameof(RoundRows))]
    public void Rounds_play_out_as_expected(int index, string title)
    {
        JsonElement row = Row("rounds", index);
        Round round = Rules.CreateRound(row.GetProperty("secret").GetInt32(), Rules.DefaultConfig);

        PublicView start = Rules.ToPublicView(round);
        Assert.Equal(Rules.DefaultConfig.MaxAttempts, start.AttemptsRemaining);
        Assert.Equal(new Interval(Rules.DefaultConfig.Min, Rules.DefaultConfig.Max), start.Interval);

        int stepNumber = 0;
        foreach (JsonElement step in row.GetProperty("steps").EnumerateArray())
        {
            stepNumber++;
            string action = step.GetProperty("action").GetString()!;
            object? input = RawInput.FromJson(step.GetProperty("input"));
            string label = $"step {stepNumber}: {action} {step.GetProperty("input")}";

            Decision decision = action == "guess" ? Rules.ApplyGuess(round, input) : Rules.ApplyHint(round, input);
            PublicView view = Rules.ToPublicView(decision.Round);

            Assert.True(step.GetProperty("accepted").GetBoolean() == decision.Accepted, label);
            if (!decision.Accepted)
            {
                Assert.True(step.GetProperty("code").GetString() == decision.Code, label);
                Assert.True(ReferenceEquals(round, decision.Round), label + " must leave the state unchanged");
            }

            Assert.True(step.GetProperty("status").GetString() == view.Status, label);
            Assert.True(step.GetProperty("attemptsRemaining").GetInt32() == view.AttemptsRemaining, label);

            if (step.TryGetProperty("hintsRemaining", out JsonElement hintsRemaining))
                Assert.True(hintsRemaining.GetInt32() == view.HintsRemaining, label);
            if (step.TryGetProperty("interval", out JsonElement interval))
                Assert.True(new Interval(interval[0].GetInt32(), interval[1].GetInt32()) == view.Interval, label);
            if (step.TryGetProperty("lastFeedback", out JsonElement feedback))
                Assert.True(feedback.GetString() == view.Guesses[^1].Feedback, label);
            if (step.TryGetProperty("hintText", out JsonElement hintText))
                Assert.True(hintText.GetString() == view.Hints[^1].Text, label);
            if (step.TryGetProperty("revealedSecret", out JsonElement secret))
                Assert.True(secret.GetInt32() == view.Secret, label);
            if (step.TryGetProperty("message", out JsonElement message))
                Assert.True(message.GetString() == decision.Message, label + $" (message was \"{decision.Message}\")");

            // The secret must not be in the JSON while the round is still being played.
            if (view.Status == GameStatus.Playing)
                Assert.DoesNotContain("secret", JsonSerializer.Serialize(view, GameJson.Options));

            round = decision.Round;
        }
    }

    [Theory]
    [MemberData(nameof(GuessInputRows))]
    public void Guess_input_is_read_the_same_way(int index, string title)
    {
        JsonElement row = Row("guessInputs", index);
        ParseResult result = Rules.ParseGuess(RawInput.FromJson(row.GetProperty("raw")), Rules.DefaultConfig);

        Assert.Equal(row.GetProperty("ok").GetBoolean(), result.Ok);
        if (result.Ok)
        {
            Assert.Equal(row.GetProperty("value").GetInt32(), result.Value);
        }
        else
        {
            Assert.Equal(row.GetProperty("code").GetString(), result.Code);
            Assert.Equal(row.GetProperty("message").GetString(), result.Message);
        }
    }

    [Theory]
    [MemberData(nameof(UsernameRows))]
    public void Usernames_are_checked_the_same_way(int index, string title)
    {
        JsonElement row = Row("usernames", index);
        UsernameResult result = Username.Validate(RawInput.FromJson(row.GetProperty("raw")));

        Assert.Equal(row.GetProperty("ok").GetBoolean(), result.Ok);
        if (result.Ok)
        {
            Assert.Equal(row.GetProperty("username").GetString(), result.Username);
            Assert.Equal(row.GetProperty("key").GetString(), result.Key);
        }
        else
        {
            Assert.Equal(row.GetProperty("message").GetString(), result.Message);
        }
    }
}
