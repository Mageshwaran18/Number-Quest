# Database

Number Quest stores players and completed games in a single SQLite file. Rounds that are still in progress are *not* in the database. They stay in the session file (`data/sessions.json`) as before. This keeps gameplay exactly as it was, and it means a secret is written to SQLite only once its round is over.

The server uses Node's built-in `node:sqlite` module (SQLite 3.54.1 on Node 26.13.1). There is no npm package to install and nothing to compile. It needs Node 22.13 or later.

## Setup

Nothing to do. On startup the server opens `data/number-quest.db`, creating the file and the folder if needed, and applies any migrations it has not yet run. To use a different file, set `NQ_DB_FILE`:

```sh
NQ_DB_FILE=/path/to/history.db npm start      # Git Bash / macOS / Linux
```

`NQ_DB_FILE=memory` keeps the database in memory. The browser tests use it, and everything is lost when the process stops.

In the Docker image the server's root is `/app`, so the files are `/app/data/number-quest.db` and `/app/data/sessions.json`. `docker-compose.yml` mounts the named volume `number-quest-data` there, so the history should survive `docker compose down` and rebuilds (**Yet to Finish**: not tried, because Docker is not installed on the development machine). `docker compose down -v` deletes the volume, and with it every player and game.

Connection settings, applied on every open:

| Setting | Why |
| --- | --- |
| `PRAGMA foreign_keys = ON` | SQLite leaves foreign keys off by default; without this, a game could point at a player who does not exist |
| `PRAGMA journal_mode = WAL` | Readers are not blocked by writers, and the file recovers cleanly after a crash |
| `PRAGMA busy_timeout = 5000` | Waits up to 5 s for a lock instead of failing at once |

WAL mode creates `number-quest.db-wal` and `number-quest.db-shm` next to the database. They are part of the database while the server runs.

## Schema

```text
players 1 ────< games
```

One player has many games. Each game belongs to exactly one player.

### `players`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT, primary key | Random UUID. Not a sequence number, so IDs cannot be guessed by counting |
| `username` | TEXT, not null | Display name as first entered, e.g. `Alice` |
| `username_key` | TEXT, not null, **unique** | Lower-cased, NFC-normalised name. `Alice`, `alice` and ` ALICE ` all map to `alice` and therefore to one player |
| `created_at` | TEXT, not null | ISO 8601 UTC timestamp |

### `games`

One row per **completed** game.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT, primary key | The game's session ID. Being the primary key is what prevents duplicate records |
| `player_id` | TEXT, not null | `REFERENCES players(id) ON DELETE RESTRICT` |
| `started_at` | TEXT, not null | When the round was created |
| `finished_at` | TEXT, not null | When the winning or last guess was accepted |
| `result` | TEXT, not null | `CHECK (result IN ('win', 'loss'))` |
| `secret` | INTEGER, not null | Safe to store and show, because the round is over |
| `attempts_used` | INTEGER, not null | `CHECK (attempts_used >= 1)`; equals the number of accepted guesses |
| `guesses` | TEXT, not null | JSON array in order, e.g. `[10,16,14]`; `CHECK (json_valid(guesses) AND json_type(guesses) = 'array')` |
| `hints_used` | INTEGER, not null | `CHECK (hints_used BETWEEN 0 AND 3)` |

Index: `games_by_player (player_id, finished_at DESC)`, which serves the "my history, newest first" query.

The username is not copied into `games`. It is joined through `player_id`, so a player has one name in one place.

**Points, streaks and avatars have no column.** The game-points feature needed no migration. Points come from what the row already holds (the secret, the guesses in order, hints used and the result), by replaying the guesses to count missed clues (`src/shared/points.ts`, see [game-design.md](game-design.md#points-and-streaks)). Streaks come from the sequence of results. A player's avatar is a choice made in the browser and is never sent to the server. Because nothing is stored, changing the points formula later also changes the points of old games, which is intended.

Guesses are a JSON array rather than a separate `guesses` table. A round has at most five guesses, they are only ever read together, and one column keeps the schema easy to follow. A separate table would make sense if the game ever needed per-guess queries.

### `schema_migrations`

| Column | Notes |
| --- | --- |
| `version` | Primary key, e.g. `1` |
| `name` | e.g. `create players and games` |
| `applied_at` | ISO timestamp |

## Migrations

Migrations are numbered SQL blocks in `MIGRATIONS` in `src/server/database.ts`. At startup, `migrate()`:

1. Creates `schema_migrations` if it is missing.
2. Reads the highest applied version.
3. Refuses to start if the file has a *higher* version than this build knows, so an older build cannot run against a newer schema.
4. Runs each newer migration inside `BEGIN IMMEDIATE … COMMIT`, together with the insert into `schema_migrations`. A failure rolls back both, so the database is never left half-migrated. A test covers this.

To change the schema, append a new entry (`version: 2`, …). Never edit one that has already shipped.

## How data gets written

**Entering a name** (`POST /api/players`). The name is validated, then `INSERT … ON CONFLICT (username_key) DO NOTHING` runs, followed by a `SELECT` by key, both in one transaction. A new name creates a player. A known name, in any case, returns the existing player and `returning: true`.

**Starting a round** (`POST /api/games {playerId}`). The server checks the player exists and stores the player ID with the session. Nothing is written to SQLite yet.

**Finishing a round.** When a guess moves the round from `playing` to `won` or `lost`, `GameService` writes the game row **before** it saves the session:

```text
accepted final guess
  -> INSERT INTO games … ON CONFLICT (id) DO NOTHING    (transaction)
  -> save session file
  -> emit telemetry
```

| Failure | What happens |
| --- | --- |
| Database write fails | The request answers 503 `DATABASE_UNAVAILABLE`. The session is not saved, so the round is still `playing` and the attempt is not spent. The player sees "Game history could not be saved…" and can submit the same guess again |
| Session save fails after the row was written | The request fails. On retry the insert finds the same game ID and does nothing, so there is still exactly one row |
| A guess arrives after the round ended | Rejected with `GAME_OVER` by the game rules; the database is not touched |

Each of these has a test in `tests/unit/history-integration.test.ts`.

**Reading history** (`GET /api/players/{id}/history`). One query reads every game of the player, newest first (`ORDER BY finished_at DESC, rowid DESC`: two rounds that finish in the same millisecond keep the order in which they were saved, which is what the streaks and the list rely on). The server counts wins and losses, works out each game's points and the streaks from those rows, and sends back `stats` for all games (`gamesPlayed`, `wins`, `losses`, `winPercentage`, `totalPoints`, `currentStreak`, `bestStreak`) together with the 50 most recent games, each with its `points`. The win percentage is rounded to one decimal place and is `null` when no games have been played. A player plays a few dozen games at most in this setting, so replaying five guesses per game on every read costs nothing noticeable.

## Validation and safety

- **Usernames** (`src/shared/username.ts`) are trimmed, NFC-normalised, and have inner whitespace collapsed. They must be 2–20 characters of letters or digits from any script, plus inner spaces or `- _ . '`, and must start and end with a letter or digit. `Bob!`, `<script>` and `x'); DROP TABLE players;--` are refused with a 400 before any SQL runs.
- **All SQL uses `?` parameters.** User input is never concatenated into a statement. A test stores and reads back `O'Brien` to show quotes are handled.
- **Game records** are checked twice: once in `HistoryStore` (integers, known result, at least one guess, 0–3 hints) and again by the table's `CHECK` and foreign-key constraints.
- **IDs** in URLs must be UUIDs; anything else gets a 400.
- **Errors** from the driver become a `DatabaseError`. The server logs the driver's reason and the client gets a plain 503 message.
- **The secret during play.** Active rounds never reach SQLite, and the history endpoint only lists completed games, so the secret cannot leak through history. A test fetches history mid-round and checks that it contains neither the game nor a `secret` field.

## The same database from .NET

The C# / .NET server (`dotnet/NumberQuest.Api`) uses this same file and the same tables, with the same migration (version 1) and the same write order. It was checked by reading a copy of a database written by the Node server. See [dotnet.md](dotnet.md). Run only one of the two servers at a time.

## Usernames are not accounts

A username is a display name. There is no password, and anyone who types `Alice` sees Alice's history and adds games to it. That matches the brief, which asked for no authentication or registration, and it is stated next to the name field on the page. Do not store anything private against a username.

The browser remembers the signed-in player for the current tab only (`sessionStorage`). Closing the tab signs them out, which suits a shared classroom computer. For convenience the browser also keeps the last name and avatar in `localStorage` to fill in the welcome form; that is never sent to the server and holds no history.

## Backup and inspection

- **Backup:** stop the server and copy `number-quest.db`. If it is running, copy the `-wal` file too, or use `sqlite3 number-quest.db ".backup copy.db"`.
- **Inspect:** `sqlite3 data/number-quest.db "SELECT username, COUNT(*) FROM games JOIN players ON players.id = games.player_id GROUP BY username;"`. Or, without the sqlite3 tool: `node -e "const {DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync('data/number-quest.db').prepare('SELECT * FROM games').all())"`.
- **Reset:** stop the server and delete `data/number-quest.db*` and `data/sessions.json`. A fresh schema is created on the next start. This deletes all players and history. The sessions file holds the rounds that are still open, and their players are gone with the database: a round left in it can still be played, but the guess that would finish it is answered with `PLAYER_NOT_FOUND` and the page asks for the name again.

## Limitations

- One server process. SQLite handles one writer at a time; that is plenty for a classroom game but not for many concurrent servers.
- History lists the 50 most recent games. The totals always cover every game.
- There is no way in the app to rename or delete a player, or to delete history.
- Sessions and history live in two files, `sessions.json` and `number-quest.db`, so they cannot share one transaction. The write order and duplicate-proof insert above are what keep them consistent.
