using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using NumberQuest.Api;
using NumberQuest.Engine;

namespace NumberQuest.Tests;

public class SuggestionRulesTests
{
    // Plays the given guesses against a secret and returns what the player can see.
    private static PublicView ViewAfter(int secret, params int[] guesses)
    {
        Round round = Rules.CreateRound(secret, Rules.DefaultConfig);
        foreach (int guess in guesses) round = Rules.ApplyGuess(round, (double)guess).Round;
        return Rules.ToPublicView(round);
    }

    [Fact]
    public void A_new_game_suggests_a_number_near_the_middle()
    {
        Assert.Equal(15, Suggestion.Middle(ViewAfter(20)));
    }

    [Fact]
    public void The_suggestion_follows_the_range_that_is_left()
    {
        // Secret 20: guessing 10 leaves 11..30, guessing 25 then leaves 11..24.
        Assert.Equal(20, Suggestion.Middle(ViewAfter(20, 10)));
        Assert.Equal(17, Suggestion.Middle(ViewAfter(20, 10, 25)));
    }

    [Fact]
    public void Numbers_already_guessed_are_skipped()
    {
        // The game never leaves a guessed number inside the range, but the check is there anyway.
        PublicView view = ViewAfter(20) with { Guesses = new[] { new GuessRecord(15, Feedback.Higher) } };
        Assert.Equal(16, Suggestion.Middle(view)); // 15 is the closest to the middle, but it was guessed
        Assert.Equal(1, Suggestion.Lowest(view with { Guesses = new[] { new GuessRecord(2, Feedback.Higher) } }));
        Assert.Equal(3, Suggestion.Lowest(view with { Guesses = new[] { new GuessRecord(1, Feedback.Higher), new GuessRecord(2, Feedback.Higher) } }));
    }

    [Fact]
    public void When_one_number_is_left_that_number_is_suggested()
    {
        Assert.Equal(5, Suggestion.Middle(ViewAfter(5, 4, 6)));
    }

    [Fact]
    public void Nothing_is_suggested_when_the_round_is_over()
    {
        PublicView won = ViewAfter(10, 10);
        Assert.Null(Suggestion.Middle(won));
        Assert.Null(Suggestion.Lowest(won));
        Assert.False(Suggestion.IsValid(won, 10));
    }

    [Fact]
    public void The_fallback_is_the_lowest_number_still_possible()
    {
        Assert.Equal(1, Suggestion.Lowest(ViewAfter(20)));
        Assert.Equal(11, Suggestion.Lowest(ViewAfter(20, 10)));
    }

    [Theory]
    [InlineData(15, true)]
    [InlineData(11, true)]
    [InlineData(30, true)]
    [InlineData(10, false)]   // already guessed
    [InlineData(5, false)]    // ruled out by the feedback
    [InlineData(31, false)]   // outside 1 to 30
    [InlineData(0, false)]
    public void Validation(int value, bool expected)
    {
        PublicView view = ViewAfter(20, 10); // the range left is 11..30
        Assert.Equal(expected, Suggestion.IsValid(view, value));
    }

    [Fact]
    public void Working_out_a_suggestion_does_not_change_the_game()
    {
        Round round = Rules.CreateRound(20, Rules.DefaultConfig);
        PublicView view = Rules.ToPublicView(round);
        Suggestion.Middle(view);
        Suggestion.Lowest(view);
        Assert.Equal(5, round.AttemptsRemaining);
        Assert.Empty(round.Guesses);
    }
}

/// <summary>Suggestion services for the failure tests.</summary>
public class ThrowingSuggestionService : ISuggestionService
{
    public Task<int> SuggestAsync(PublicView view, CancellationToken cancellation) =>
        throw new InvalidOperationException("service is down");
}

public class SlowSuggestionService : ISuggestionService
{
    public async Task<int> SuggestAsync(PublicView view, CancellationToken cancellation)
    {
        await Task.Delay(TimeSpan.FromSeconds(30)); // ignores the cancellation, like a stuck service
        return 15;
    }
}

public class FixedSuggestionService : ISuggestionService
{
    private readonly int _value;

    public FixedSuggestionService(int value)
    {
        _value = value;
    }

    public Task<int> SuggestAsync(PublicView view, CancellationToken cancellation) => Task.FromResult(_value);
}

public class SuggestionApiTests
{
    private static WebApplicationFactory<Program> AppWith(ISuggestionService? service)
    {
        return new TestApp().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("NQ_SUGGEST_TIMEOUT_MS", "200"); // keeps the timeout test quick
            if (service != null) builder.ConfigureServices(services => services.AddSingleton(service));
        });
    }

    private static async Task<JsonNode> Json(HttpResponseMessage response) => JsonNode.Parse(await response.Content.ReadAsStringAsync())!;

    private static async Task<string> StartGame(HttpClient client)
    {
        var player = await client.PostAsync("/api/players", new StringContent("""{"username": "Suggest"}""", Encoding.UTF8, "application/json"));
        string playerId = (await Json(player))["player"]!["id"]!.GetValue<string>();
        var game = await client.PostAsync("/api/games", new StringContent($$"""{"playerId": "{{playerId}}"}""", Encoding.UTF8, "application/json"));
        return (await Json(game))["sessionId"]!.GetValue<string>();
    }

    private static Task<HttpResponseMessage> Guess(HttpClient client, string id, int guess) =>
        client.PostAsync($"/api/games/{id}/guesses", new StringContent($$"""{"guess": {{guess}}}""", Encoding.UTF8, "application/json"));

    [Fact]
    public async Task A_suggestion_comes_from_the_service_and_is_a_valid_guess()
    {
        using var app = AppWith(null);
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);
        await Guess(client, id, 10); // secret is 14, so the range left is 11..30

        HttpResponseMessage response = await client.GetAsync($"/api/games/{id}/suggestion");
        JsonNode body = await Json(response);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("service", body["suggestion"]!["source"]!.GetValue<string>());
        Assert.Equal(20, body["suggestion"]!["value"]!.GetValue<int>());
        Assert.Single(body["state"]!["guesses"]!.AsArray());
    }

    [Fact]
    public async Task Asking_for_a_suggestion_uses_no_attempt_and_changes_nothing()
    {
        using var app = AppWith(null);
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);
        await Guess(client, id, 10);

        string before = await client.GetStringAsync($"/api/games/{id}");
        string eventsBefore = await client.GetStringAsync($"/api/games/{id}/events");
        for (int i = 0; i < 3; i++) await client.GetAsync($"/api/games/{id}/suggestion");

        Assert.Equal(before, await client.GetStringAsync($"/api/games/{id}"));
        Assert.Equal(eventsBefore, await client.GetStringAsync($"/api/games/{id}/events"));
    }

    [Fact]
    public async Task The_suggestion_never_includes_the_secret_while_playing()
    {
        using var app = AppWith(null);
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);
        string text = await client.GetStringAsync($"/api/games/{id}/suggestion");
        Assert.DoesNotContain("\"secret\"", text);
    }

    [Fact]
    public async Task A_failing_service_gives_the_fallback()
    {
        using var app = AppWith(new ThrowingSuggestionService());
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);
        await Guess(client, id, 10);

        JsonNode body = await Json(await client.GetAsync($"/api/games/{id}/suggestion"));
        Assert.Equal("fallback", body["suggestion"]!["source"]!.GetValue<string>());
        Assert.Equal(11, body["suggestion"]!["value"]!.GetValue<int>()); // the lowest number still possible
    }

    [Fact]
    public async Task A_slow_service_times_out_and_gives_the_fallback()
    {
        using var app = AppWith(new SlowSuggestionService());
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);

        var watch = System.Diagnostics.Stopwatch.StartNew();
        JsonNode body = await Json(await client.GetAsync($"/api/games/{id}/suggestion"));
        watch.Stop();

        Assert.Equal("fallback", body["suggestion"]!["source"]!.GetValue<string>());
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(5), "the timeout should have ended the wait");
    }

    [Theory]
    [InlineData(10)]  // already guessed
    [InlineData(5)]   // ruled out by earlier feedback
    [InlineData(99)]  // outside the game range
    [InlineData(0)]
    [InlineData(-3)]
    public async Task An_invalid_suggestion_is_not_shown(int badValue)
    {
        using var app = AppWith(new FixedSuggestionService(badValue));
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);
        await Guess(client, id, 10);

        JsonNode body = await Json(await client.GetAsync($"/api/games/{id}/suggestion"));
        Assert.Equal("fallback", body["suggestion"]!["source"]!.GetValue<string>());
        Assert.Equal(11, body["suggestion"]!["value"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_finished_round_has_nothing_to_suggest()
    {
        using var app = AppWith(null);
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);
        await Guess(client, id, 14); // wins

        HttpResponseMessage response = await client.GetAsync($"/api/games/{id}/suggestion");
        JsonNode body = await Json(response);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("GAME_OVER", body["code"]!.GetValue<string>());
        Assert.Null(body["suggestion"]);
    }

    [Fact]
    public async Task Unknown_sessions_and_wrong_methods_are_rejected()
    {
        using var app = AppWith(null);
        HttpClient client = app.CreateClient();
        string id = await StartGame(client);

        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/games/11111111-1111-1111-1111-111111111111/suggestion")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/games/nope/suggestion")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await client.PostAsync($"/api/games/{id}/suggestion", null)).StatusCode);
    }
}
