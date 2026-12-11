using System.Text.Json.Nodes;
using NumberQuest.Api;
using NumberQuest.Engine;

namespace NumberQuest.Tests;

public class SessionStoreTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "nq-test-" + Guid.NewGuid());

    public void Dispose()
    {
        if (Directory.Exists(_folder)) Directory.Delete(_folder, true);
    }

    private static GameService NewService(ISessionStore store, int secret = 14) =>
        new(store, new EventLog(), new FixedSecretProvider(secret));

    [Fact]
    public void A_game_survives_a_restart()
    {
        string file = Path.Combine(_folder, "sessions.json");
        ActionResult started = NewService(new FileSessionStore(file)).Start(null);

        var firstRun = NewService(new FileSessionStore(file));
        firstRun.Guess(started.SessionId, 3.0);

        // A new store and service read the same file, like a server restart.
        var secondRun = NewService(new FileSessionStore(file));
        PublicView? view = secondRun.View(started.SessionId);
        Assert.NotNull(view);
        Assert.Single(view.Guesses);
        Assert.Equal(4, view.AttemptsRemaining);
    }

    [Fact]
    public void The_file_has_the_same_shape_as_the_one_the_Node_server_writes()
    {
        string file = Path.Combine(_folder, "sessions.json");
        NewService(new FileSessionStore(file)).Start(null);

        JsonNode data = JsonNode.Parse(File.ReadAllText(file))!;
        Assert.Equal(1, data["version"]!.GetValue<int>());
        JsonNode session = data["sessions"]![0]!;
        Assert.Equal(["id", "createdAt", "sequence", "round"], session.AsObject().Select(p => p.Key).ToArray());
        Assert.Equal(14, session["round"]!["secret"]!.GetValue<int>());
    }

    [Fact]
    public void A_session_file_written_by_the_Node_server_can_be_loaded()
    {
        Directory.CreateDirectory(_folder);
        string file = Path.Combine(_folder, "sessions.json");
        File.WriteAllText(file, """
            {"version":1,"sessions":[{"id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","createdAt":"2026-01-01T00:00:00.000Z","sequence":2,
            "playerId":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","replacedBy":"cccccccc-cccc-cccc-cccc-cccccccccccc",
            "round":{"status":"playing","config":{"min":1,"max":30,"maxAttempts":5,"hints":[{"type":"parity","label":"Parity","description":"d"}]},
            "secret":9,"attemptsRemaining":4,"guesses":[{"value":20,"feedback":"lower"}],"hints":[],"interval":{"low":1,"high":19}}}]}
            """);

        var store = new FileSessionStore(file);
        StoredSession? session = store.Get("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
        Assert.NotNull(session);
        Assert.Equal("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", session.PlayerId);
        Assert.Equal(9, session.Round.Secret);
        Assert.Equal(19, session.Round.Interval.High);
    }

    [Fact]
    public void An_unknown_file_format_is_refused_and_not_overwritten()
    {
        Directory.CreateDirectory(_folder);
        string file = Path.Combine(_folder, "sessions.json");
        File.WriteAllText(file, """{"version":2,"sessions":[]}""");

        Assert.Throws<InvalidOperationException>(() => new FileSessionStore(file));
        Assert.Equal("""{"version":2,"sessions":[]}""", File.ReadAllText(file));
    }
}
