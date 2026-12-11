using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace NumberQuest.Tests;

/// <summary>Starts the real API in memory (no network port, no files) with the secret fixed at 14.</summary>
public class TestApp : WebApplicationFactory<Program>
{
    public int Secret { get; init; } = 14;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("NQ_DATA_FILE", "memory");
        builder.UseSetting("NQ_DB_FILE", "memory");
        builder.UseSetting("NQ_QUIET", "1");
        builder.UseSetting("NQ_TEST_SECRET", Secret.ToString());
    }
}

public class ApiTests : IClassFixture<TestApp>
{
    private readonly HttpClient _client;

    public ApiTests(TestApp app)
    {
        _client = app.CreateClient();
    }

    private static StringContent Json(string text, string type = "application/json") =>
        new(text, Encoding.UTF8, type);

    private async Task<(HttpStatusCode Status, JsonNode Body)> Send(HttpMethod method, string url, string? body = null)
    {
        var request = new HttpRequestMessage(method, url);
        if (body != null) request.Content = Json(body);
        HttpResponseMessage response = await _client.SendAsync(request);
        string text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, JsonNode.Parse(text)!);
    }

    private async Task<string> StartGame()
    {
        // Every game belongs to a player.
        var (_, player) = await Send(HttpMethod.Post, "/api/players", """{"username": "Tester"}""");
        string playerId = player["player"]!["id"]!.GetValue<string>();
        var (status, body) = await Send(HttpMethod.Post, "/api/games", $$"""{"playerId": "{{playerId}}"}""");
        Assert.Equal(HttpStatusCode.Created, status);
        return body["sessionId"]!.GetValue<string>();
    }

    [Fact]
    public async Task Health_and_config()
    {
        var (status, body) = await Send(HttpMethod.Get, "/healthz");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("ok", body["status"]!.GetValue<string>());

        var (_, config) = await Send(HttpMethod.Get, "/api/game-config");
        Assert.Equal(1, config["min"]!.GetValue<int>());
        Assert.Equal(30, config["max"]!.GetValue<int>());
        Assert.Equal(5, config["maxAttempts"]!.GetValue<int>());
        Assert.Equal(3, config["hints"]!.AsArray().Count);
    }

    [Fact]
    public async Task Start_returns_a_view_without_the_secret()
    {
        var (_, player) = await Send(HttpMethod.Post, "/api/players", """{"username": "Tester"}""");
        string playerId = player["player"]!["id"]!.GetValue<string>();
        var (status, body) = await Send(HttpMethod.Post, "/api/games", $$"""{"playerId": "{{playerId}}"}""");
        Assert.Equal(HttpStatusCode.Created, status);
        Assert.True(body["accepted"]!.GetValue<bool>());
        Assert.Equal("playing", body["state"]!["status"]!.GetValue<string>());
        Assert.Null(body["state"]!["secret"]);
        Assert.Null(body["code"]);
        Assert.Equal("New round started. Guess a number from 1 to 30.", body["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Guess_feedback_and_winning()
    {
        string id = await StartGame();

        var (status, low) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": 5}""");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Try higher", low["message"]!.GetValue<string>());
        Assert.Equal(4, low["state"]!["attemptsRemaining"]!.GetValue<int>());

        var (_, won) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": "14"}""");
        Assert.Equal("won", won["state"]!["status"]!.GetValue<string>());
        Assert.Equal(14, won["state"]!["secret"]!.GetValue<int>());
    }

    [Fact]
    public async Task Losing_after_five_wrong_guesses_shows_the_secret()
    {
        string id = await StartGame();
        JsonNode last = null!;
        foreach (int guess in new[] { 1, 2, 3, 4, 5 })
        {
            (_, last) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", $$"""{"guess": {{guess}}}""");
        }
        Assert.Equal("lost", last["state"]!["status"]!.GetValue<string>());
        Assert.Equal(14, last["state"]!["secret"]!.GetValue<int>());

        var (status, again) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": 6}""");
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Equal("GAME_OVER", again["code"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("""{"guess": ""}""", "EMPTY_GUESS")]
    [InlineData("""{"guess": "abc"}""", "NOT_A_NUMBER")]
    [InlineData("""{"guess": 2.5}""", "NOT_INTEGER")]
    [InlineData("""{"guess": 31}""", "OUT_OF_RANGE")]
    [InlineData("""{"guess": null}""", "EMPTY_GUESS")]
    [InlineData("""{"guess": true}""", "NOT_A_NUMBER")]
    public async Task Bad_guesses_get_400_and_cost_no_attempt(string body, string code)
    {
        string id = await StartGame();
        var (status, result) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", body);
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.False(result["accepted"]!.GetValue<bool>());
        Assert.Equal(code, result["code"]!.GetValue<string>());
        Assert.Equal(5, result["state"]!["attemptsRemaining"]!.GetValue<int>());
    }

    [Fact]
    public async Task Duplicate_guess_is_409()
    {
        string id = await StartGame();
        await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": 3}""");
        var (status, body) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": 3}""");
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Equal("DUPLICATE_GUESS", body["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task Hints_work_once_each_and_do_not_use_attempts()
    {
        string id = await StartGame();
        var (status, hint) = await Send(HttpMethod.Post, $"/api/games/{id}/hints", """{"type": "parity"}""");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("even", hint["state"]!["hints"]![0]!["parity"]!.GetValue<string>());
        Assert.Equal(5, hint["state"]!["attemptsRemaining"]!.GetValue<int>());

        var (again, body) = await Send(HttpMethod.Post, $"/api/games/{id}/hints", """{"type": "parity"}""");
        Assert.Equal(HttpStatusCode.Conflict, again);
        Assert.Equal("HINT_ALREADY_USED", body["code"]!.GetValue<string>());

        var (unknown, bad) = await Send(HttpMethod.Post, $"/api/games/{id}/hints", """{"type": "colour"}""");
        Assert.Equal(HttpStatusCode.BadRequest, unknown);
        Assert.Equal("UNKNOWN_HINT", bad["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task Get_session_returns_the_current_state()
    {
        string id = await StartGame();
        await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": 3}""");
        var (status, body) = await Send(HttpMethod.Get, $"/api/games/{id}");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Single(body["state"]!["guesses"]!.AsArray());
        Assert.Equal("", body["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Restart_gives_a_new_session_and_repeating_it_gives_the_same_one()
    {
        string id = await StartGame();
        var (status, first) = await Send(HttpMethod.Post, $"/api/games/{id}/restart");
        Assert.Equal(HttpStatusCode.Created, status);
        string next = first["sessionId"]!.GetValue<string>();
        Assert.NotEqual(id, next);
        Assert.Equal("New round started. Good luck!", first["message"]!.GetValue<string>());

        var (_, second) = await Send(HttpMethod.Post, $"/api/games/{id}/restart");
        Assert.Equal(next, second["sessionId"]!.GetValue<string>());
        Assert.Equal("New round started.", second["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Events_list_each_action_and_keep_the_secret_out_while_playing()
    {
        string id = await StartGame();
        await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": "abc"}""");
        await Send(HttpMethod.Post, $"/api/games/{id}/guesses", """{"guess": 5}""");

        var (status, body) = await Send(HttpMethod.Get, $"/api/games/{id}/events");
        Assert.Equal(HttpStatusCode.OK, status);
        JsonArray events = body["events"]!.AsArray();
        Assert.Equal(3, events.Count);
        Assert.Equal("start", events[0]!["action"]!.GetValue<string>());
        Assert.Contains("\"input\":null", events[0]!.ToJsonString()); // nulls are written out
        Assert.Equal("NOT_A_NUMBER", events[1]!["code"]!.GetValue<string>());
        Assert.Equal("abc", events[1]!["input"]!.GetValue<string>());
        Assert.Equal("5", events[2]!["input"]!.GetValue<string>());
        Assert.DoesNotContain("\"secret\"", body.ToJsonString());
    }

    [Theory]
    [InlineData("/api/games/not-a-uuid", "GET", 400, "MALFORMED_REQUEST")]
    [InlineData("/api/games/11111111-1111-1111-1111-111111111111", "GET", 404, "SESSION_NOT_FOUND")]
    [InlineData("/api/games/11111111-1111-1111-1111-111111111111/events", "GET", 404, "SESSION_NOT_FOUND")]
    [InlineData("/api/nothing", "GET", 404, "NOT_FOUND")]
    [InlineData("/api/games/", "GET", 404, "NOT_FOUND")]
    [InlineData("/healthz", "POST", 405, "MALFORMED_REQUEST")]
    [InlineData("/api/games", "GET", 405, "MALFORMED_REQUEST")]
    [InlineData("/api/players", "PUT", 405, "MALFORMED_REQUEST")]
    [InlineData("/api/players?username=", "GET", 400, "INVALID_USERNAME")]
    [InlineData("/api/players?username=Nobody", "GET", 404, "PLAYER_NOT_FOUND")]
    [InlineData("/api/players/not-a-uuid", "GET", 400, "MALFORMED_REQUEST")]
    [InlineData("/api/players/11111111-1111-1111-1111-111111111111", "GET", 404, "PLAYER_NOT_FOUND")]
    [InlineData("/api/players/11111111-1111-1111-1111-111111111111/history", "GET", 404, "PLAYER_NOT_FOUND")]
    [InlineData("/api/players/11111111-1111-1111-1111-111111111111/other", "GET", 404, "NOT_FOUND")]
    public async Task Error_responses(string url, string method, int expectedStatus, string code)
    {
        var (status, body) = await Send(new HttpMethod(method), url);
        Assert.Equal(expectedStatus, (int)status);
        Assert.False(body["accepted"]?.GetValue<bool>() ?? false);
        Assert.Equal(code, body["code"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("not json", "Request body is not valid JSON.")]
    [InlineData("[1]", "Request body must be a JSON object.")]
    [InlineData("""{"other": 1}""", "Request body must include \"guess\".")]
    public async Task Bad_bodies_are_400(string body, string message)
    {
        string id = await StartGame();
        var (status, result) = await Send(HttpMethod.Post, $"/api/games/{id}/guesses", body);
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal(message, result["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Body_must_be_json_and_small()
    {
        string id = await StartGame();

        var wrongType = await _client.PostAsync($"/api/games/{id}/guesses", Json("""{"guess": 1}""", "text/plain"));
        Assert.Equal(HttpStatusCode.BadRequest, wrongType.StatusCode);
        Assert.Contains("Content-Type must be application/json.", await wrongType.Content.ReadAsStringAsync());

        string big = "{\"guess\": \"" + new string('1', 2000) + "\"}";
        var tooBig = await _client.PostAsync($"/api/games/{id}/guesses", Json(big));
        Assert.Equal(HttpStatusCode.BadRequest, tooBig.StatusCode);
        Assert.Contains("Request body is too large.", await tooBig.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Responses_have_security_headers_and_no_store()
    {
        HttpResponseMessage response = await _client.GetAsync("/api/game-config");
        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("no-referrer", response.Headers.GetValues("Referrer-Policy").Single());
        Assert.Contains("default-src 'self'", response.Headers.GetValues("Content-Security-Policy").Single());
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
        Assert.Equal("application/json; charset=utf-8", response.Content.Headers.ContentType!.ToString());
    }

    [Fact]
    public async Task Static_files_are_served_and_other_files_are_not()
    {
        HttpResponseMessage page = await _client.GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        Assert.Contains("Number Quest", await page.Content.ReadAsStringAsync());

        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync("/styles.css")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/package.json")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/js/client/../../package.json")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/js/client/%2e%2e/%2e%2e/package.json")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/js/client/%zz")).StatusCode);
    }

    [Fact]
    public async Task The_secret_is_never_in_a_playing_response()
    {
        string id = await StartGame();
        var response = await _client.GetStringAsync($"/api/games/{id}");
        Assert.DoesNotContain("secret", response);
    }
}
