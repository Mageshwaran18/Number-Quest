using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using NumberQuest.Api;

namespace NumberQuest.Tests;

/// <summary>Like TestApp, but with real files in a temp folder, so a "restart" can be tested.</summary>
public class FileApp : WebApplicationFactory<Program>
{
    public string Folder { get; }
    public int Secret { get; init; } = 14;

    public FileApp(string folder)
    {
        Folder = folder;
    }

    public string DbFile => Path.Combine(Folder, "game.db");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("NQ_DATA_FILE", Path.Combine(Folder, "sessions.json"));
        builder.UseSetting("NQ_DB_FILE", DbFile);
        builder.UseSetting("NQ_QUIET", "1");
        builder.UseSetting("NQ_TEST_SECRET", Secret.ToString());
    }
}

public class HistoryTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "nq-history-" + Guid.NewGuid());

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { if (Directory.Exists(_folder)) Directory.Delete(_folder, true); } catch (IOException) { }
    }

    private static async Task<(HttpStatusCode Status, JsonNode Body)> Send(HttpClient client, HttpMethod method, string url, string? body = null)
    {
        var request = new HttpRequestMessage(method, url);
        if (body != null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        HttpResponseMessage response = await client.SendAsync(request);
        return (response.StatusCode, JsonNode.Parse(await response.Content.ReadAsStringAsync())!);
    }

    private static Task<(HttpStatusCode Status, JsonNode Body)> Post(HttpClient c, string url, string body) =>
        Send(c, HttpMethod.Post, url, body);

    private static async Task<(string PlayerId, string GameId)> NewPlayerAndGame(HttpClient client, string name)
    {
        var (_, player) = await Post(client, "/api/players", $$"""{"username": "{{name}}"}""");
        string playerId = player["player"]!["id"]!.GetValue<string>();
        var (_, game) = await Post(client, "/api/games", $$"""{"playerId": "{{playerId}}"}""");
        return (playerId, game["sessionId"]!.GetValue<string>());
    }

    [Fact]
    public async Task Players_are_created_once_and_found_again_ignoring_case()
    {
        using var app = new TestApp();
        HttpClient client = app.CreateClient();

        var (status, first) = await Post(client, "/api/players", """{"username": "  Alice  "}""");
        Assert.Equal(HttpStatusCode.Created, status);
        Assert.False(first["returning"]!.GetValue<bool>());
        Assert.Equal("Alice", first["player"]!["username"]!.GetValue<string>());

        var (again, second) = await Post(client, "/api/players", """{"username": "aLICE"}""");
        Assert.Equal(HttpStatusCode.OK, again);
        Assert.True(second["returning"]!.GetValue<bool>());
        Assert.Equal(first["player"]!["id"]!.GetValue<string>(), second["player"]!["id"]!.GetValue<string>());
        Assert.Equal("Alice", second["player"]!["username"]!.GetValue<string>());

        var (lookup, found) = await Send(client, HttpMethod.Get, "/api/players?username=ALICE");
        Assert.Equal(HttpStatusCode.OK, lookup);
        Assert.Equal(first["player"]!["id"]!.GetValue<string>(), found["player"]!["id"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("""{"username": ""}""", "Enter a name to play.")]
    [InlineData("""{"username": "A"}""", "Names must be 2 to 20 characters long.")]
    [InlineData("""{"username": 42}""", "Enter a name to play.")]
    [InlineData("""{"username": "<b>hi</b>"}""", null)]
    public async Task Bad_names_are_400(string body, string? message)
    {
        using var app = new TestApp();
        var (status, result) = await Post(app.CreateClient(), "/api/players", body);
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal("INVALID_USERNAME", result["code"]!.GetValue<string>());
        if (message != null) Assert.Equal(message, result["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_game_needs_a_known_player()
    {
        using var app = new TestApp();
        HttpClient client = app.CreateClient();

        var (none, noPlayer) = await Post(client, "/api/games", "{}");
        Assert.Equal(HttpStatusCode.BadRequest, none);
        Assert.Equal("PLAYER_REQUIRED", noPlayer["code"]!.GetValue<string>());

        var (unknown, missing) = await Post(client, "/api/games", """{"playerId": "11111111-1111-1111-1111-111111111111"}""");
        Assert.Equal(HttpStatusCode.NotFound, unknown);
        Assert.Equal("PLAYER_NOT_FOUND", missing["code"]!.GetValue<string>());

        var (bad, malformed) = await Post(client, "/api/games", """{"playerId": 5}""");
        Assert.Equal(HttpStatusCode.BadRequest, bad);
        Assert.Equal("playerId must be a player ID string.", malformed["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Finished_games_appear_in_history_with_stats()
    {
        using var app = new TestApp();
        HttpClient client = app.CreateClient();
        var (playerId, game1) = await NewPlayerAndGame(client, "Winner");

        // An unfinished game is not in the history.
        await Post(client, $"/api/games/{game1}/guesses", """{"guess": 5}""");
        var (_, before) = await Send(client, HttpMethod.Get, $"/api/players/{playerId}/history");
        Assert.Equal(0, before["stats"]!["gamesPlayed"]!.GetValue<int>());
        Assert.Null(before["stats"]!["winPercentage"]); // null when nothing has been played

        await Post(client, $"/api/games/{game1}/hints", """{"type": "prime"}""");
        await Post(client, $"/api/games/{game1}/guesses", """{"guess": 14}""");

        var (_, restarted) = await Post(client, $"/api/games/{game1}/restart", "");
        string game2 = restarted["sessionId"]!.GetValue<string>();
        foreach (int guess in new[] { 1, 2, 3, 4, 5 }) await Post(client, $"/api/games/{game2}/guesses", $$"""{"guess": {{guess}}}""");

        var (status, history) = await Send(client, HttpMethod.Get, $"/api/players/{playerId}/history");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(2, history["stats"]!["gamesPlayed"]!.GetValue<int>());
        Assert.Equal(1, history["stats"]!["wins"]!.GetValue<int>());
        Assert.Equal(1, history["stats"]!["losses"]!.GetValue<int>());
        Assert.Equal(50.0, history["stats"]!["winPercentage"]!.GetValue<double>());

        JsonArray games = history["games"]!.AsArray();
        Assert.Equal(2, games.Count);
        JsonNode win = games.Single(g => g!["result"]!.GetValue<string>() == "win")!;
        Assert.Equal(game1, win["gameId"]!.GetValue<string>());
        Assert.Equal(14, win["secret"]!.GetValue<int>());
        Assert.Equal(2, win["attemptsUsed"]!.GetValue<int>());
        Assert.Equal(1, win["hintsUsed"]!.GetValue<int>());
        Assert.Equal("[5,14]", win["guesses"]!.ToJsonString());
    }

    [Fact]
    public async Task Win_percentage_is_rounded_to_one_decimal_place()
    {
        using var app = new TestApp();
        HttpClient client = app.CreateClient();
        var (playerId, game) = await NewPlayerAndGame(client, "Rounder");

        // One win, then two losses: 1 of 3 is 33.3%.
        for (int round = 0; round < 3; round++)
        {
            int[] guesses = round == 0 ? new[] { 14 } : new[] { 1, 2, 3, 4, 5 };
            foreach (int guess in guesses) await Post(client, $"/api/games/{game}/guesses", $$"""{"guess": {{guess}}}""");
            var (_, next) = await Post(client, $"/api/games/{game}/restart", "");
            game = next["sessionId"]!.GetValue<string>();
        }

        var (_, history) = await Send(client, HttpMethod.Get, $"/api/players/{playerId}/history");
        Assert.Equal(33.3, history["stats"]!["winPercentage"]!.GetValue<double>());
    }

    [Fact]
    public async Task History_and_a_game_in_progress_survive_a_restart()
    {
        string playerId, gameId, other;
        using (var app = new FileApp(_folder))
        {
            HttpClient client = app.CreateClient();
            (playerId, gameId) = await NewPlayerAndGame(client, "Persistent");
            await Post(client, $"/api/games/{gameId}/guesses", """{"guess": 14}""");   // finished win, in the database
            var (_, restarted) = await Post(client, $"/api/games/{gameId}/restart", "");
            other = restarted["sessionId"]!.GetValue<string>();
            await Post(client, $"/api/games/{other}/guesses", """{"guess": 3}""");     // still playing, in sessions.json
        }
        SqliteConnection.ClearAllPools();

        using (var app = new FileApp(_folder))
        {
            HttpClient client = app.CreateClient();
            var (_, found) = await Send(client, HttpMethod.Get, "/api/players?username=persistent");
            Assert.Equal(playerId, found["player"]!["id"]!.GetValue<string>());

            var (_, history) = await Send(client, HttpMethod.Get, $"/api/players/{playerId}/history");
            Assert.Equal(1, history["stats"]!["gamesPlayed"]!.GetValue<int>());

            var (status, resumed) = await Send(client, HttpMethod.Get, $"/api/games/{other}");
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.Single(resumed["state"]!["guesses"]!.AsArray());
            Assert.Equal("playing", resumed["state"]!["status"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task A_database_failure_gives_503_and_the_guess_can_be_retried()
    {
        using var app = new FileApp(_folder);
        HttpClient client = app.CreateClient();
        var (playerId, gameId) = await NewPlayerAndGame(client, "Unlucky");

        // Break the games table from a second connection.
        using (var other = new SqliteConnection("Data Source=" + app.DbFile))
        {
            other.Open();
            Database.Execute(other, "ALTER TABLE games RENAME TO games_broken");
        }

        var (status, failed) = await Post(client, $"/api/games/{gameId}/guesses", """{"guess": 14}""");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, status);
        Assert.Equal("DATABASE_UNAVAILABLE", failed["code"]!.GetValue<string>());
        Assert.DoesNotContain("games_broken", failed.ToJsonString()); // no driver details for the player

        // The game itself was not changed.
        var (_, still) = await Send(client, HttpMethod.Get, $"/api/games/{gameId}");
        Assert.Equal("playing", still["state"]!["status"]!.GetValue<string>());
        Assert.Equal(5, still["state"]!["attemptsRemaining"]!.GetValue<int>());

        // Repair the table, then the same guess works.
        using (var other = new SqliteConnection("Data Source=" + app.DbFile))
        {
            other.Open();
            Database.Execute(other, "ALTER TABLE games_broken RENAME TO games");
        }
        var (retry, won) = await Post(client, $"/api/games/{gameId}/guesses", """{"guess": 14}""");
        Assert.Equal(HttpStatusCode.OK, retry);
        Assert.Equal("won", won["state"]!["status"]!.GetValue<string>());

        var (_, history) = await Send(client, HttpMethod.Get, $"/api/players/{playerId}/history");
        Assert.Equal(1, history["stats"]!["gamesPlayed"]!.GetValue<int>());
    }

    [Fact]
    public void Recording_the_same_game_twice_adds_one_row()
    {
        using var database = Database.Open("memory");
        var store = new HistoryStore(database);
        Player player = store.FindOrCreatePlayer("Dupe").Player;
        var game = new CompletedGame("g1", player.Id, "2026-01-01T00:00:00.000Z", "2026-01-01T00:01:00.000Z", "win", 14, new[] { 14 }, 0);

        Assert.True(store.RecordCompletedGame(game));
        Assert.False(store.RecordCompletedGame(game));
        Assert.Equal(1, store.GetHistory(player.Id)!.Stats.GamesPlayed);
    }

    [Fact]
    public void Invalid_games_are_refused()
    {
        using var database = Database.Open("memory");
        var store = new HistoryStore(database);
        Player player = store.FindOrCreatePlayer("Check").Player;

        var noGuesses = new CompletedGame("g1", player.Id, "a", "b", "win", 14, Array.Empty<int>(), 0);
        Assert.Throws<DatabaseException>(() => store.RecordCompletedGame(noGuesses));

        var unknownPlayer = new CompletedGame("g2", "nobody", "a", "b", "win", 14, new[] { 14 }, 0); // foreign key fails
        Assert.Throws<DatabaseException>(() => store.RecordCompletedGame(unknownPlayer));
    }

    [Fact]
    public void Migrations_run_once_and_a_newer_database_is_refused()
    {
        string file = Path.Combine(_folder, "migrate.db");
        using (Database.Open(file)) { }
        using (Database.Open(file)) { } // second open applies nothing and does not fail

        using (var connection = new SqliteConnection("Data Source=" + file))
        {
            connection.Open();
            Database.Execute(connection, "INSERT INTO schema_migrations VALUES (99, 'future', 'now')");
        }
        SqliteConnection.ClearAllPools();
        Assert.Throws<DatabaseException>(() => Database.Open(file));
    }
}
