using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>
/// The only place where the secret is picked, sessions are stored and events
/// are logged. The rules themselves live in NumberQuest.Engine.
/// </summary>
public class GameService
{
    public GameConfig Config { get; } = Rules.DefaultConfig;

    private readonly ISessionStore _sessions;
    private readonly EventLog _events;
    private readonly ISecretProvider _secrets;
    private readonly IHistoryStore? _history;
    private readonly Func<DateTime> _clock;
    private readonly object _gate = new();

    public GameService(
        ISessionStore sessions,
        EventLog events,
        ISecretProvider secrets,
        IHistoryStore? history = null,
        Func<DateTime>? clock = null)
    {
        _sessions = sessions;
        _events = events;
        _secrets = secrets;
        _history = history;
        _clock = clock ?? (() => DateTime.UtcNow);
    }

    /// <summary>Time as text, like the Node server: 2026-01-31T10:20:30.123Z.</summary>
    public static string Timestamp(DateTime time) => time.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'");

    // One request at a time keeps the session file and the database simple.
    // The game is small, so waiting a few milliseconds does not matter.

    public ActionResult Start(string? playerId)
    {
        lock (_gate)
        {
            if (_history != null)
            {
                if (string.IsNullOrEmpty(playerId))
                {
                    throw new PlayerException("PLAYER_REQUIRED", "Enter your name before starting a game.");
                }
                if (_history.GetPlayer(playerId) == null)
                {
                    throw new PlayerException("PLAYER_NOT_FOUND", "That player could not be found. Enter your name again.");
                }
            }

            int secret = _secrets.Next(Config.Min, Config.Max);
            Round round = Rules.CreateRound(secret, Config); // refuses a secret outside the range
            var session = new StoredSession(Guid.NewGuid().ToString(), Timestamp(_clock()), 0, round, null, string.IsNullOrEmpty(playerId) ? null : playerId);
            PublicView view = Rules.ToPublicView(round);
            StoredSession stored = Record(session, round, "start", null, true, null, null, view, null);
            string message = "New round started. Guess a number from " + Config.Min + " to " + Config.Max + ".";
            return new ActionResult(true, null, message, stored.Id, view);
        }
    }

    public PublicView? View(string id)
    {
        lock (_gate)
        {
            StoredSession? session = _sessions.Get(id);
            return session == null ? null : Rules.ToPublicView(session.Round);
        }
    }

    public ActionResult? Guess(string id, object? raw)
    {
        lock (_gate) return Act(id, "guess", raw, round => Rules.ApplyGuess(round, raw));
    }

    public ActionResult? Hint(string id, object? type)
    {
        lock (_gate) return Act(id, "hint", type, round => Rules.ApplyHint(round, type));
    }

    /// <summary>
    /// Restart gives a new session ID. Restarting a session that was already
    /// replaced returns the replacement, so a double click on Play Again does
    /// not start two rounds.
    /// </summary>
    public ActionResult? Restart(string id)
    {
        lock (_gate)
        {
            StoredSession? old = _sessions.Get(id);
            if (old == null) return null;

            if (old.ReplacedBy != null)
            {
                StoredSession? replacement = _sessions.Get(old.ReplacedBy);
                if (replacement != null)
                {
                    return new ActionResult(true, null, "New round started.", replacement.Id, Rules.ToPublicView(replacement.Round));
                }
            }

            // The new round belongs to the same player.
            ActionResult next = Start(old.PlayerId);
            PublicView before = Rules.ToPublicView(old.Round);
            Record(old with { ReplacedBy = next.SessionId }, old.Round, "restart", null, true, null, before, before, next.SessionId);
            return next with { Message = "New round started. Good luck!" };
        }
    }

    private ActionResult? Act(string id, string action, object? raw, Func<Round, Decision> rule)
    {
        StoredSession? session = _sessions.Get(id);
        if (session == null) return null;

        PublicView before = Rules.ToPublicView(session.Round);
        Decision decision = rule(session.Round);
        PublicView after = Rules.ToPublicView(decision.Round);

        // A round that just finished goes into the history database BEFORE the
        // session is saved. If that fails, the session keeps its old state and
        // the player can try the guess again. The insert ignores a game ID it
        // has already seen, so a retry never creates a duplicate.
        if (session.Round.Status == GameStatus.Playing && decision.Round.Status != GameStatus.Playing)
        {
            RecordFinishedRound(session, decision.Round);
        }

        Record(session, decision.Round, action, raw, decision.Accepted, decision.Code, before, after, null);
        return new ActionResult(decision.Accepted, decision.Code, decision.Message, id, after);
    }

    private void RecordFinishedRound(StoredSession session, Round round)
    {
        if (_history == null || session.PlayerId == null) return; // rounds without a player are not stored

        _history.RecordCompletedGame(new CompletedGame(
            session.Id,
            session.PlayerId,
            session.CreatedAt,
            Timestamp(_clock()),
            round.Status == GameStatus.Won ? "win" : "loss",
            round.Secret,
            round.Guesses.Select(g => g.Value).ToList(),
            round.Hints.Count));
    }

    /// <summary>Saves the new state first, then logs the event.</summary>
    private StoredSession Record(
        StoredSession session, Round round, string action, object? raw, bool accepted,
        string? code, PublicView? before, PublicView after, string? nextRunId)
    {
        int sequence = session.Sequence + 1;
        StoredSession updated = session with { Round = round, Sequence = sequence };
        _sessions.Save(updated);

        _events.Record(new GameEvent(
            session.Id, sequence, Timestamp(_clock()), action, EventLog.Describe(raw),
            accepted, code, before, after, nextRunId));
        return updated;
    }

    public List<GameEvent> Events(string id) => _events.List(id);
}
