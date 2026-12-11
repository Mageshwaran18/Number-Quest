using System.Text.Json;
using Microsoft.Data.Sqlite;
using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>
/// Players and finished games in SQLite. Every query uses parameters, so no
/// user input is ever put into the SQL text. A database problem becomes a
/// DatabaseException, which the API answers with 503.
/// </summary>
public class HistoryStore : IHistoryStore
{
    public const int HistoryLimit = 50;

    private readonly Database _database;
    private readonly Func<DateTime> _clock;

    public HistoryStore(Database database, Func<DateTime>? clock = null)
    {
        _database = database;
        _clock = clock ?? (() => DateTime.UtcNow);
    }

    /// <summary>
    /// Finds the player with this name, or creates one. Names match without
    /// regard to case; the first spelling used is the one shown.
    /// </summary>
    public (Player Player, bool Created) FindOrCreatePlayer(object? rawUsername)
    {
        UsernameResult checkedName = CheckName(rawUsername);

        return Guard(() => _database.Transaction(connection =>
        {
            using var insert = connection.CreateCommand();
            insert.CommandText = """
                INSERT INTO players (id, username, username_key, created_at)
                VALUES ($id, $username, $key, $created)
                ON CONFLICT (username_key) DO NOTHING
                """;
            insert.Parameters.AddWithValue("$id", Guid.NewGuid().ToString());
            insert.Parameters.AddWithValue("$username", checkedName.Username);
            insert.Parameters.AddWithValue("$key", checkedName.Key);
            insert.Parameters.AddWithValue("$created", GameService.Timestamp(_clock()));
            bool created = insert.ExecuteNonQuery() == 1;

            Player? player = SelectPlayer(connection, "username_key", checkedName.Key);
            if (player == null) throw new DatabaseException("Player row missing after insert.");
            return (player, created);
        }));
    }

    public Player? FindPlayerByUsername(object? rawUsername)
    {
        UsernameResult checkedName = CheckName(rawUsername);
        return Guard(() => _database.Run(connection => SelectPlayer(connection, "username_key", checkedName.Key)));
    }

    public Player? GetPlayer(string id) => Guard(() => _database.Run(connection => SelectPlayer(connection, "id", id)));

    /// <summary>
    /// Stores a finished game once. The game ID is the primary key, so storing
    /// the same game again (for example a retried request) does nothing.
    /// Returns true when a new row was added.
    /// </summary>
    public bool RecordCompletedGame(CompletedGame game)
    {
        CheckGame(game);

        return Guard(() => _database.Transaction(connection =>
        {
            using var insert = connection.CreateCommand();
            insert.CommandText = """
                INSERT INTO games
                  (id, player_id, started_at, finished_at, result, secret, attempts_used, guesses, hints_used)
                VALUES ($id, $player, $started, $finished, $result, $secret, $attempts, $guesses, $hints)
                ON CONFLICT (id) DO NOTHING
                """;
            insert.Parameters.AddWithValue("$id", game.GameId);
            insert.Parameters.AddWithValue("$player", game.PlayerId);
            insert.Parameters.AddWithValue("$started", game.StartedAt);
            insert.Parameters.AddWithValue("$finished", game.FinishedAt);
            insert.Parameters.AddWithValue("$result", game.Result);
            insert.Parameters.AddWithValue("$secret", game.Secret);
            insert.Parameters.AddWithValue("$attempts", game.Guesses.Count);
            insert.Parameters.AddWithValue("$guesses", JsonSerializer.Serialize(game.Guesses));
            insert.Parameters.AddWithValue("$hints", game.HintsUsed);
            return insert.ExecuteNonQuery() == 1;
        }));
    }

    public PlayerHistory? GetHistory(string playerId)
    {
        return Guard(() => _database.Run(connection =>
        {
            Player? player = SelectPlayer(connection, "id", playerId);
            if (player == null) return null;

            int played, wins, losses;
            using (var totals = connection.CreateCommand())
            {
                totals.CommandText = """
                    SELECT COUNT(*),
                           COALESCE(SUM(result = 'win'), 0),
                           COALESCE(SUM(result = 'loss'), 0)
                    FROM games WHERE player_id = $player
                    """;
                totals.Parameters.AddWithValue("$player", playerId);
                using SqliteDataReader reader = totals.ExecuteReader();
                reader.Read();
                played = reader.GetInt32(0);
                wins = reader.GetInt32(1);
                losses = reader.GetInt32(2);
            }

            var games = new List<GameRecord>();
            using (var list = connection.CreateCommand())
            {
                list.CommandText = """
                    SELECT id, started_at, finished_at, result, secret, attempts_used, guesses, hints_used
                    FROM games WHERE player_id = $player
                    ORDER BY finished_at DESC, id DESC
                    LIMIT $limit
                    """;
                list.Parameters.AddWithValue("$player", playerId);
                list.Parameters.AddWithValue("$limit", HistoryLimit);
                using SqliteDataReader reader = list.ExecuteReader();
                while (reader.Read())
                {
                    games.Add(new GameRecord(
                        reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                        reader.GetInt32(4), reader.GetInt32(5),
                        JsonSerializer.Deserialize<List<int>>(reader.GetString(6))!,
                        reader.GetInt32(7)));
                }
            }

            // One decimal place, halves rounded up (like Math.round in JavaScript).
            double? percentage = played == 0 ? null : Math.Round((double)wins / played * 1000, MidpointRounding.AwayFromZero) / 10;
            return new PlayerHistory(player, new HistoryStats(played, wins, losses, percentage), games);
        }));
    }

    // ---------------------------------------------------------------------

    private static UsernameResult CheckName(object? rawUsername)
    {
        UsernameResult result = Username.Validate(rawUsername);
        if (!result.Ok) throw new InvalidUsernameException(result.Message);
        return result;
    }

    private static Player? SelectPlayer(SqliteConnection connection, string column, string value)
    {
        using var command = connection.CreateCommand();
        // The column name is one of two fixed words from this file, never user input.
        command.CommandText = $"SELECT id, username, created_at FROM players WHERE {column} = $value";
        command.Parameters.AddWithValue("$value", value);
        using SqliteDataReader reader = command.ExecuteReader();
        return reader.Read() ? new Player(reader.GetString(0), reader.GetString(1), reader.GetString(2)) : null;
    }

    /// <summary>A second check behind the CHECK constraints in the table.</summary>
    private static void CheckGame(CompletedGame game)
    {
        var problems = new List<string>();
        if (game.Result != "win" && game.Result != "loss") problems.Add("unknown result");
        if (game.Guesses.Count == 0) problems.Add("no guesses");
        if (game.HintsUsed < 0 || game.HintsUsed > 3) problems.Add("hint count out of range");
        if (string.IsNullOrEmpty(game.GameId)) problems.Add("missing game ID");
        if (string.IsNullOrEmpty(game.PlayerId)) problems.Add("missing player ID");
        if (problems.Count > 0)
        {
            throw new DatabaseException("Refusing to store an invalid game record: " + string.Join(", ", problems) + ".");
        }
    }

    /// <summary>Turns any database error into a DatabaseException.</summary>
    private static T Guard<T>(Func<T> work)
    {
        try
        {
            return work();
        }
        catch (Exception error) when (error is not DatabaseException && error is not InvalidUsernameException)
        {
            throw new DatabaseException("The game history database is unavailable.", error);
        }
    }
}
