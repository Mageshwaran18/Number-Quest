using System.Text.Json;
using System.Text.Json.Nodes;
using NumberQuest.Engine;

namespace NumberQuest.Tests;

/// <summary>Checks on the rules that the shared fixture file does not cover.</summary>
public class RulesTests
{
    private static Round NewRound(int secret = 14) => Rules.CreateRound(secret, Rules.DefaultConfig);

    // The browser, the session file and the Node server all use this JSON, so compare it as JSON.
    private static void AssertJson(string expected, object actual)
    {
        string text = JsonSerializer.Serialize(actual, GameJson.Options);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), JsonNode.Parse(text)), "JSON was: " + text);
    }

    [Fact]
    public void Default_config_is_1_to_30_with_five_attempts_and_three_hints()
    {
        Assert.Equal(1, Rules.DefaultConfig.Min);
        Assert.Equal(30, Rules.DefaultConfig.Max);
        Assert.Equal(5, Rules.DefaultConfig.MaxAttempts);
        Assert.Equal(new[] { "parity", "prime", "divisibility" }, Rules.DefaultConfig.Hints.Select(h => h.Type));
    }

    [Fact]
    public void Config_json_has_the_shape_the_browser_checks()
    {
        AssertJson("""
            {"min":1,"max":30,"maxAttempts":5,"hints":[
              {"type":"parity","label":"Even or odd","description":"Tells you whether the number is even or odd."},
              {"type":"prime","label":"Prime check","description":"Tells you whether the number is prime."},
              {"type":"divisibility","label":"Divisibility","description":"Tells you whether the number is divisible by 3 and by 5."}]}
            """, Rules.DefaultConfig);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(31)]
    [InlineData(-5)]
    public void A_secret_outside_the_range_is_refused(int secret)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => Rules.CreateRound(secret, Rules.DefaultConfig));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(30)]
    public void The_edge_secrets_are_allowed(int secret)
    {
        Assert.Equal(GameStatus.Playing, NewRound(secret).Status);
    }

    [Fact]
    public void The_primes_up_to_30_are_found()
    {
        var primes = Enumerable.Range(0, 31).Where(Rules.IsPrime);
        Assert.Equal(new[] { 2, 3, 5, 7, 11, 13, 17, 19, 23, 29 }, primes);
    }

    [Fact]
    public void A_guess_does_not_change_the_round_it_was_given()
    {
        Round before = NewRound();
        Rules.ApplyGuess(before, 10);
        Rules.ApplyHint(before, "parity");

        Assert.Equal(5, before.AttemptsRemaining);
        Assert.Empty(before.Guesses);
        Assert.Empty(before.Hints);
        Assert.Equal(new Interval(1, 30), before.Interval);
    }

    [Fact]
    public void A_hint_does_not_use_an_attempt()
    {
        Decision decision = Rules.ApplyHint(NewRound(), "prime");
        Assert.True(decision.Accepted);
        Assert.Equal(5, decision.Round.AttemptsRemaining);
        Assert.Equal(new Interval(1, 30), decision.Round.Interval);
    }

    [Fact]
    public void Hints_can_be_used_in_any_order_once_each()
    {
        Round round = NewRound();
        foreach (string type in new[] { "divisibility", "parity", "prime" })
        {
            Decision decision = Rules.ApplyHint(round, type);
            Assert.True(decision.Accepted);
            round = decision.Round;
        }
        Assert.Equal(3, round.Hints.Count);
        Assert.Equal(Codes.HintAlreadyUsed, Rules.ApplyHint(round, "parity").Code);
    }

    [Fact]
    public void Hints_are_not_available_after_the_round_ends()
    {
        Round won = Rules.ApplyGuess(NewRound(), 14).Round;
        PublicView view = Rules.ToPublicView(won);
        Assert.Empty(view.AvailableHints);
        Assert.Equal(0, view.HintsRemaining);
    }

    [Fact]
    public void The_public_view_hides_the_secret_until_the_round_is_over()
    {
        Round round = NewRound();
        Assert.Null(Rules.ToPublicView(round).Secret);

        Round lost = round;
        foreach (int guess in new[] { 1, 2, 3, 4, 5 }) lost = Rules.ApplyGuess(lost, guess).Round;
        Assert.Equal(GameStatus.Lost, lost.Status);
        Assert.Equal(14, Rules.ToPublicView(lost).Secret);
    }

    [Fact]
    public void Public_view_json_matches_the_one_the_node_server_sends()
    {
        Round round = Rules.ApplyGuess(NewRound(), 10).Round;
        round = Rules.ApplyHint(round, "parity").Round;

        AssertJson("""
            {"status":"playing","min":1,"max":30,"maxAttempts":5,"attemptsRemaining":4,"hintsRemaining":2,
             "availableHints":["prime","divisibility"],"interval":{"low":11,"high":30},
             "guesses":[{"value":10,"feedback":"higher"}],
             "hints":[{"type":"parity","parity":"even","text":"Even"}]}
            """, Rules.ToPublicView(round));
    }

    [Fact]
    public void A_finished_public_view_json_includes_the_secret()
    {
        Round won = Rules.ApplyGuess(NewRound(), 14).Round;

        AssertJson("""
            {"status":"won","secret":14,"min":1,"max":30,"maxAttempts":5,"attemptsRemaining":4,"hintsRemaining":0,
             "availableHints":[],"interval":{"low":14,"high":14},
             "guesses":[{"value":14,"feedback":"correct"}],"hints":[]}
            """, Rules.ToPublicView(won));
    }

    [Fact]
    public void A_round_saved_by_the_node_server_can_be_read()
    {
        // This is the shape written to data/sessions.json by the TypeScript version.
        string json = """
            {"status":"playing","config":{"min":1,"max":30,"maxAttempts":5,"hints":[
              {"type":"parity","label":"Even or odd","description":"Tells you whether the number is even or odd."}]},
             "secret":14,"attemptsRemaining":3,
             "guesses":[{"value":10,"feedback":"higher"},{"value":16,"feedback":"lower"}],
             "hints":[{"type":"prime","primality":"not-prime","text":"Not prime"}],
             "interval":{"low":11,"high":15}}
            """;

        Round round = JsonSerializer.Deserialize<Round>(json, GameJson.Options)!;

        Assert.Equal(14, round.Secret);
        Assert.Equal(2, round.Guesses.Count);
        Assert.Equal("not-prime", round.Hints[0].Primality);
        Assert.Equal(new Interval(11, 15), round.Interval);
        // ...and it writes back out the same way.
        AssertJson(json, round);
    }
}
