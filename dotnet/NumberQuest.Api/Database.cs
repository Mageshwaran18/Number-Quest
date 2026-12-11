using Microsoft.Data.Sqlite;

namespace NumberQuest.Api;

/// <summary>One numbered change to the database layout.</summary>
public record Migration(int Version, string Name, string Sql);

/// <summary>
/// The SQLite connection and its table layout. The layout is exactly the one the
/// Node server created, so both servers can use the same database file.
/// Migrations run once at startup, each inside its own transaction.
/// </summary>
public class Database : IDisposable
{
    public static readonly Migration[] Migrations =
    {
        new(1, "create players and games", """
            CREATE TABLE players (
              id           TEXT PRIMARY KEY,
              username     TEXT NOT NULL,
              username_key TEXT NOT NULL UNIQUE,
              created_at   TEXT NOT NULL
            );

            CREATE TABLE games (
              id            TEXT PRIMARY KEY,
              player_id     TEXT NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
              started_at    TEXT NOT NULL,
              finished_at   TEXT NOT NULL,
              result        TEXT NOT NULL CHECK (result IN ('win', 'loss')),
              secret        INTEGER NOT NULL,
              attempts_used INTEGER NOT NULL CHECK (attempts_used >= 1),
              guesses       TEXT NOT NULL CHECK (json_valid(guesses) AND json_type(guesses) = 'array'),
              hints_used    INTEGER NOT NULL CHECK (hints_used BETWEEN 0 AND 3)
            );

            CREATE INDEX games_by_player ON games (player_id, finished_at DESC);
            """),
    };

    private readonly SqliteConnection _connection;
    private readonly object _gate = new();

    private Database(SqliteConnection connection)
    {
        _connection = connection;
    }

    /// <summary>Opens the file (creating it if needed), or an in-memory database when file is "memory".</summary>
    public static Database Open(string file)
    {
        bool inMemory = file == "memory";
        if (!inMemory)
        {
            string? folder = Path.GetDirectoryName(Path.GetFullPath(file));
            if (folder != null) Directory.CreateDirectory(folder);
        }

        var connection = new SqliteConnection(inMemory ? "Data Source=:memory:" : "Data Source=" + file);
        connection.Open();
        try
        {
            Execute(connection, "PRAGMA foreign_keys = ON");
            Execute(connection, "PRAGMA busy_timeout = 5000");
            // WAL lets reads carry on while a write happens.
            if (!inMemory) Execute(connection, "PRAGMA journal_mode = WAL");
            Migrate(connection, Migrations);
            return new Database(connection);
        }
        catch
        {
            connection.Dispose();
            throw;
        }
    }

    /// <summary>Applies the migrations that have not been applied yet. Returns their version numbers.</summary>
    public static List<int> Migrate(SqliteConnection connection, IEnumerable<Migration> migrations)
    {
        Execute(connection, """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version    INTEGER PRIMARY KEY,
              name       TEXT NOT NULL,
              applied_at TEXT NOT NULL
            )
            """);

        using var command = connection.CreateCommand();
        command.CommandText = "SELECT MAX(version) FROM schema_migrations";
        object? max = command.ExecuteScalar();
        int current = max == null || max is DBNull ? 0 : Convert.ToInt32(max);
        int latest = migrations.Select(m => m.Version).DefaultIfEmpty(0).Max();
        if (current > latest)
        {
            throw new DatabaseException($"Database schema is version {current}, but this build only knows up to {latest}. Use a newer build.");
        }

        var applied = new List<int>();
        foreach (Migration migration in migrations.OrderBy(m => m.Version))
        {
            if (migration.Version <= current) continue;

            Execute(connection, "BEGIN IMMEDIATE");
            try
            {
                Execute(connection, migration.Sql);
                using var insert = connection.CreateCommand();
                insert.CommandText = "INSERT INTO schema_migrations (version, name, applied_at) VALUES ($v, $n, $t)";
                insert.Parameters.AddWithValue("$v", migration.Version);
                insert.Parameters.AddWithValue("$n", migration.Name);
                insert.Parameters.AddWithValue("$t", GameService.Timestamp(DateTime.UtcNow));
                insert.ExecuteNonQuery();
                Execute(connection, "COMMIT");
            }
            catch
            {
                Execute(connection, "ROLLBACK");
                throw;
            }
            applied.Add(migration.Version);
        }
        return applied;
    }

    /// <summary>Runs some database work. One thing at a time, because there is one connection.</summary>
    public T Run<T>(Func<SqliteConnection, T> work)
    {
        lock (_gate) return work(_connection);
    }

    /// <summary>
    /// Runs the work between BEGIN IMMEDIATE and COMMIT, and rolls back on any error.
    /// IMMEDIATE takes the write lock first, so "find or create" cannot be interleaved with another writer.
    /// </summary>
    public T Transaction<T>(Func<SqliteConnection, T> work)
    {
        lock (_gate)
        {
            Execute(_connection, "BEGIN IMMEDIATE");
            try
            {
                T result = work(_connection);
                Execute(_connection, "COMMIT");
                return result;
            }
            catch
            {
                try { Execute(_connection, "ROLLBACK"); } catch (SqliteException) { } // the first error matters more
                throw;
            }
        }
    }

    public static void Execute(SqliteConnection connection, string sql)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    public void Dispose()
    {
        _connection.Dispose();
    }
}
