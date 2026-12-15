# The C# / .NET version

Number Quest also has a second backend written in C# for .NET 10. It is meant to do the same job as the Node server, with the same browser files, JSON routes and SQLite file. The TypeScript rules and the Node server were not changed and are still in the repository. The Node version is the one that has been run and tested in a browser.

## Status and limitations

| Part | Status |
| --- | --- |
| C# game engine (`NumberQuest.Engine`) | Written. Passes the shared test cases and its own tests, with the same results as the TypeScript rules |
| ASP.NET Core API (`NumberQuest.Api`) | Written. Tested **inside the test process** with `WebApplicationFactory` (routes, errors, SQLite, restart persistence, suggestions) |
| xUnit tests | 221 passed, 0 failed |
| Running the API as a real server | **Yet to Finish.** Blocked on this machine: Windows Application Control stopped `NumberQuest.Api.exe` from starting. See [The Windows restriction](#the-windows-restriction) |
| Browser tests through the .NET server | **Yet to Finish.** `npm run test:e2e:dotnet` stopped at that error, so the full game has not been tried in a browser through .NET |
| Comparing Node and .NET responses side by side | **Yet to Finish.** It needs the .NET server running |

So the .NET version is implemented and unit-tested, but its use together with the browser page is **Yet to Finish**. Do not treat it as finished until `npm run test:e2e:dotnet` has passed on a machine where the executable is allowed to run.

## What the .NET backend does not have

The multi-screen rebuild of the browser app (welcome, home and play screens, themes, points, streaks and the missed-clue answer) changed the TypeScript side only. `dotnet/` was deliberately left as it was, so the C# engine and API do **not** include:

- **The missed-clue marker.** The C# engine accepts such a guess exactly as before (it costs a life and leaves the range alone), but its guess records carry no `missedClue` or `close` field, so the page shows an ordinary "too low" or "too high" answer for it.
- **Points and streaks.** The C# history reply has no `totalPoints`, `currentStreak`, `bestStreak` or per-game `points`.
- **The two newest name rules.** `Username.cs` does not drop the invisible marks (the combining grapheme joiner and the variation selectors) and still accepts a keycap or another enclosing mark at the end of a name. The page cleans a name itself before it sends it, so a player in the browser does not meet the difference; a direct call to the API can.
- **Request IDs, hint modes and the release identity** (added after the rebuild; see [observability.md](observability.md)). The C# API sends no `X-Request-Id` header and no `requestId`, its fallback suggestion has no `reason`, and it ignores `NQ_HINT_MODE` and `NQ_RELEASE_ID`. The page copes: with no ID a banner simply has no "Reference" line. These features are **Node.js only on purpose**, and bringing them to .NET is **Yet to Finish**; the 221 xUnit tests were not changed.

The page copes: when those fields are missing it works the numbers out itself, both for the finished games in the history and for the round that has just ended (each game record has the secret and the guesses, so even missed clues can be counted by replaying them), so the result panel and the history agree. Nothing here has been run in a browser, because the .NET server cannot start on this machine (see below). The shared test fixture keeps the new fields in blocks that only the TypeScript tests read, so the 221 xUnit tests are unaffected.

The browser tests that need the Node-only rules skip themselves when `NQ_BACKEND=dotnet`, so `npm run test:e2e:dotnet` is not expected to fail because of the missing features. It still cannot run here.

## The Windows restriction

The development machine uses Windows Application Control, a security policy that only lets approved programs start. `dotnet run` builds `NumberQuest.Api.exe` and then starts it. Windows refused to start it:

```text
An Application Control policy has blocked this file.
```

What this means:

- **It is a limit of that computer, not a bug in the code.** The policy was not changed and nothing was done to get around it.
- **What still works:** building the C# projects and running the 221 xUnit tests with `dotnet test`. The tests run the API inside the test process, so no separate program has to start.
- **What could not be done:** starting the .NET server, using it from a browser, running `npm run test:e2e:dotnet`, and comparing its answers with the Node server's.
- **How to finish the check:** on a computer where Windows lets the program run, follow [Running it](#running-it), then run `npm run test:e2e:dotnet`. Until that passes, the Node server is the version to use.

## Projects

```text
dotnet/
  NumberQuest.Engine/   The game rules (class library). No web code, no database.
  NumberQuest.Api/      ASP.NET Core web server: routes, sessions, SQLite, suggestions.
  NumberQuest.Tests/    xUnit tests for both.
```

**Engine** (`NumberQuest.Engine`) is a C# port of `src/shared/rules.ts` and `username.ts`: validating a guess, comparing it with the secret, narrowing the range, the three maths hints, win and lose, and the public view that hides the secret. It never picks a random number and never touches files, so it is easy to test. `Suggestion.cs` holds the "next guess" logic.

**Api** (`NumberQuest.Api`) is the part that talks to the outside world.

| File | What it does |
| --- | --- |
| `Program.cs` | Reads the settings and wires everything together |
| `ApiHandler.cs` | Every route, status code and error message |
| `GameService.cs` | Picks the secret, keeps sessions, records finished games, logs events |
| `SessionStore.cs` | Sessions in memory or in `data/sessions.json` (same file format as Node) |
| `Database.cs`, `HistoryStore.cs` | SQLite: migrations, players, history |
| `SuggestionService.cs` | "Suggest Next Guess" with timeout, validation and fallback |
| `StaticFiles.cs` | Serves `public/` and the built `dist/` scripts |

The routes are matched by hand in `ApiHandler.cs` rather than with ASP.NET routing. That keeps the paths, 404/405 answers and message texts identical to the Node server.

## Running it

```sh
npm install
npm run build                  # the browser scripts are built by TypeScript, not by .NET
dotnet run --project dotnet/NumberQuest.Api
```

When it is ready it prints `Number Quest listening on http://127.0.0.1:3000`. Open <http://127.0.0.1:3000> in a browser (or the host and port you set with `HOST` and `PORT`). On the machine used for this project this command is blocked (see [The Windows restriction](#the-windows-restriction)).

It uses `data/number-quest.db` and `data/sessions.json`, the same files as the Node server, so players, history and rounds in progress carry over. Run only one of the two servers at a time.

The settings are the same environment variables as the Node server (`PORT`, `HOST`, `NQ_DATA_FILE`, `NQ_DB_FILE`, `NQ_LOG_EVENTS`, `NQ_QUIET`). Differences: the fixed test secret `NQ_TEST_SECRET` needs `ASPNETCORE_ENVIRONMENT=Testing` (instead of `NODE_ENV=test`), and `NQ_SUGGEST_TIMEOUT_MS` sets how long to wait for a suggestion (default 2000).

## Tests

```sh
dotnet test dotnet/NumberQuest.slnx     # or: npm run test:dotnet
npm run test:e2e:dotnet                 # the Playwright tests against the .NET server
```

The xUnit tests include `shared-cases.json`, the same file the Vitest tests read (`tests/fixtures/`). It holds hint answers for all 30 secrets, whole played rounds with the expected message at every step, 50 guess inputs (empty, decimals, `1e1`, `0x10`, Arabic and full-width digits, huge numbers, true/false, objects) and 34 usernames (accents, emoji, extra spaces, Turkish İ, Greek final sigma). TypeScript and C# must give the same answer for every case. Both sides currently do.

The API tests run the real server inside the test process (`WebApplicationFactory`), so they need no network port.

## Suggest Next Guess

The Node server has the same route with the same behaviour (see [decisions D26](decisions.md)); this section describes the C# version.

`GET /api/games/{id}/suggestion` returns the normal response plus `suggestion: { value, source }`.

- It uses only what the player can already see: the range left and the earlier guesses. The service never receives the secret.
- The default suggestion is the unguessed number closest to the middle of the range left.
- The server checks the answer (inside the game range and the range left, not already guessed). If the service throws, takes longer than the timeout, or gives a bad number, the server uses a simple fallback, the lowest number still possible, and reports `source: "fallback"`.
- It does not use an attempt, does not save anything and adds no event. Asking three times leaves the game exactly as it was.
- Once the round is over it answers `409 GAME_OVER`.
- The browser checks the response again, shows it only while it still fits the game on screen, and drops it when a guess, restart or new round happens first. If the request fails or times out (4 seconds) it shows "Suggestions are not available right now."

No external service is involved. There was no earlier server-side hint adapter in this project to reuse, so the suggestion service is an interface (`ISuggestionService`) with one local implementation. That is where a different one could be plugged in later.

## Differences from the Node server

- The C# tests check each route's status code, message and JSON fields against what the Node server is documented to return. They compare parsed JSON, not raw text, and no side-by-side run against the Node server was possible, so small differences may remain.
- Without `dist/`, the browser files under `/js/` answer 404. Run `npm run build` first.
- Requests the Node server would call malformed (a byte order mark in the body, for example) are rejected the same way, but unusual cases such as invalid UTF-8 inside a JSON string may be reported differently.
- The `/events` log is in memory only, as on Node.

## Test results

Test results in [testing.md](testing.md) are from actual runs on this machine.
