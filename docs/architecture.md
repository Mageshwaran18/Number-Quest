# Architecture

## Overview

Number Quest has three parts. They talk through a small JSON API.

```text
Browser (TypeScript, plain HTML/CSS)        Server (Node.js, TypeScript)              Storage
  src/client/*  public/*          --HTTP-->   src/server/app.ts  routes + checks
  shows the public view only                  src/server/session.ts  GameService  ---> data/sessions.json   (rounds in progress)
                                              src/shared/rules.ts  pure game rules     data/number-quest.db  (players, finished games; SQLite)
```

- **Frontend:** one HTML page, one stylesheet and a few TypeScript modules compiled with `tsc`. No framework and no bundler. It only displays what the server sends and never works out a result itself.
- **Backend:** a Node `http` server. It chooses the secret, applies the pure rules in `src/shared/rules.ts`, validates every request and keeps the secret private.
- **Database:** SQLite through Node's built-in `node:sqlite`. It holds players and finished games. Rounds in progress live in a JSON file. See [database.md](database.md).

A second backend written in C# (ASP.NET Core) offers the same routes. It is described in [dotnet.md](dotnet.md) and has not been run in a browser (see [testing.md](testing.md#net-backend)). The rest of this file describes the Node version.

## Modules

| Path | Responsibility |
| --- | --- |
| `src/shared/models.ts` | Types: config, rounds (private), public views, decisions, events, API envelope |
| `src/shared/rules.ts` | Pure rules: parsing, comparison, interval updates, hint maths, terminal transitions, public projection |
| `src/server/session.ts` | `GameService`: the only place randomness enters; creates rounds, applies rules, stores results, emits events |
| `src/server/repository.ts` | `MemoryRepository` and `FileRepository` (JSON file, atomic rewrite) for rounds in progress |
| `src/server/database.ts` | Opens the SQLite file (`node:sqlite`), sets PRAGMAs, runs numbered migrations, `transaction()` helper |
| `src/server/history.ts` | `HistoryStore`: players, completed-game records and statistics, all with parameterised SQL |
| `src/shared/username.ts` | Username normalisation and validation, shared by server and browser |
| `src/shared/suggestion.ts` | Pure functions for "Suggest Next Guess": the middle suggestion, the lowest-number fallback, and the check that a suggestion fits a game |
| `src/server/suggestion.ts` | The suggestion service, its two-second timeout and the fallback when it fails or answers badly |
| `src/server/telemetry.ts` | Event collectors; failures are isolated from gameplay |
| `src/server/app.ts` | HTTP routing, request validation, status codes, static files, security headers |
| `src/server/main.ts` | Reads environment settings and wires everything together |
| `src/client/api.ts` | `fetch` wrapper that shape-checks every response and classifies errors |
| `src/client/present.ts` | Pure functions that turn a view into display text |
| `src/client/main.ts` | DOM binding, rendering, busy state, stale-response handling, reload recovery, name entry and My Game History |

The shared folder is compiled once and used by both sides. The browser imports only types and `isHintType` from it. It never imports `rules.ts`, so it cannot compute outcomes itself.

## Data flow for a guess

```text
input "16" -> api.guess(id, "16") -> POST /api/games/{id}/guesses {"guess":"16"}
  -> app.ts: validate ID, content type, body size, JSON object, "guess" present
  -> GameService.guess: load session -> applyGuess(round, "16") -> decision
  -> save new round + sequence -> emit event {before, after} (public views)
  -> 200 {accepted, sessionId, state: PublicView, message}
-> api.ts parseEnvelope -> main.ts renders state, shows message
```

The browser sends the raw text so that the server's validation messages apply to exactly what the player typed. The client never sends counters. Any extra fields in the body, such as `attemptsRemaining` or `secret`, are ignored, and a test checks this.

## Public and private state

`Round` holds the secret and lives only in the repository. Everything that leaves the server, including HTTP responses and telemetry events, goes through `toPublicView`, which adds `secret` only for `won` or `lost`. The server logs request lines (method, path, status, duration) and never logs bodies or state. The collector error handler logs the run ID and sequence number, not the event itself.

The browser keeps the last confirmed public view in `sessionStorage` so it can show it again after a reload. Since that view comes from the server, it contains the secret only once the round is over.

## API

All `/api/games` responses use one envelope:

```json
{ "accepted": true, "sessionId": "…", "state": { "status": "playing", "…": "…" }, "message": "Try higher" }
```

A rejection adds `"code"` and sets `accepted` to false. Where a session exists, `state` is its unchanged current state.

| Endpoint | Success | Notes |
| --- | --- | --- |
| `GET /healthz` | 200 `{"status":"ok"}` | |
| `GET /api/game-config` | 200 config | Range, attempts, hint definitions |
| `POST /api/players` | 201 new / 200 returning | Body `{"username": "Alice"}`; returns `{player, returning}` |
| `GET /api/players?username=Alice` | 200 `{player}` | Lookup without creating; 404 if unknown |
| `GET /api/players/{id}` | 200 `{player}` | |
| `GET /api/players/{id}/history` | 200 | `{player, stats: {gamesPlayed, wins, losses, winPercentage}, games: [...]}`, newest first, up to 50 |
| `POST /api/games` | 201 | Body `{"playerId": "…"}`, required; new session for that player |
| `GET /api/games/{id}` | 200 | Current public view |
| `POST /api/games/{id}/guesses` | 200 | Body `{"guess": 14}` or `{"guess": "14"}` |
| `POST /api/games/{id}/hints` | 200 | Body `{"type": "parity" \| "prime" \| "divisibility"}` |
| `POST /api/games/{id}/restart` | 201 | Issues a **new** session ID; repeating it on the old ID returns the same replacement. Not used by the page since D19 |
| `GET /api/games/{id}/events` | 200 `{runId, events}` | In-memory event log for that run |
| `GET /api/games/{id}/suggestion` | 200 envelope plus `suggestion: {value, source}` | `source` is `service` or `fallback`. Read-only: no attempt used, no event. 409 `GAME_OVER` once the round has ended |

| Status | Meaning | Codes |
| --- | --- | --- |
| 400 | Malformed request or invalid input value | `MALFORMED_REQUEST`, `EMPTY_GUESS`, `NOT_A_NUMBER`, `NOT_INTEGER`, `OUT_OF_RANGE`, `UNKNOWN_HINT`, `INVALID_USERNAME`, `PLAYER_REQUIRED` |
| 404 | No such session or player, or unknown API path | `SESSION_NOT_FOUND`, `PLAYER_NOT_FOUND`, `NOT_FOUND` |
| 405 | Wrong method | `MALFORMED_REQUEST` |
| 409 | Valid input that conflicts with game state | `DUPLICATE_GUESS`, `HINT_ALREADY_USED`, `GAME_OVER` |
| 500 | Unexpected server error | `INTERNAL_ERROR` |
| 503 | The history database could not be read or written | `DATABASE_UNAVAILABLE` |

Session IDs must be UUIDs, and anything else gets a 400. Request bodies are limited to 1 KB and must be `application/json` objects.

## Suggest Next Guess

```text
button -> api.suggestion(id) -> GET /api/games/{id}/suggestion
  -> app.ts: UUID check, session lookup, public view (no secret)
  -> getSuggestion(view, service, timeout): service answer -> suggestionFits? -> use it
                                            failure / timeout / bad number -> lowest possible number
  -> 200 { ...envelope, suggestion: { value, source } }
-> api.ts parseSuggestion re-checks the number against the returned state
-> main.ts shows it only if the game on screen has not changed since the request
```

The service receives the public view only. Nothing is saved and no event is emitted, so asking never changes a game. The browser keeps a counter that goes up whenever the game on screen changes, so an answer that arrives after a guess or a new round is dropped. If the request fails or takes more than four seconds, the page shows "Suggestions are not available right now." and play carries on. The built-in service runs inside the server; no external service is used.

## Error handling in the browser

`api.ts` separates two kinds of failure:

- **Transport errors** raise `ApiError`: network failure, any 5xx, unreadable JSON, a 4xx without a valid envelope, or configuration that does not match the expected contract. The page shows a banner with **Try again**. The last confirmed state stays on screen and controls remain usable.
- **Game rejections** are ordinary envelopes with `accepted: false`. The page shows the reason beside the input and changes nothing else.

The client checks the configuration against the exact contract (1–30, five attempts, the three known hints). The UI text and layout assume those values, so any drift is better reported than rendered wrongly.

While a request is in flight, controls are disabled. Each request takes a token, and any response that arrives after a newer request, or for a different session ID, is ignored. Focus moves only after controls are re-enabled, because a disabled input cannot take focus.

On reload, the page shows the cached view straight away and then asks the server for the current state. If that request fails, the cached view stays and a retry banner appears. If the server answers 404, the cache is cleared and the welcome screen returns.

## Telemetry

Each action, accepted or rejected, produces one event:

```ts
{ runId, sequence, timestamp, action: 'start'|'guess'|'hint'|'restart',
  input /* ≤32 chars */, accepted, code, before: PublicView|null, after: PublicView, nextRunId? }
```

`runId` is the session ID, and `sequence` is stored with the session, so it continues across restarts. The service saves state **before** emitting, and `Telemetry.emit` catches both thrown errors and rejected promises from each collector. A broken collector therefore cannot undo or block an accepted action. Tests cover both the sync and async cases.

## Browser page

The page layout, theme and accessibility choices are described in [ui-design.md](ui-design.md). The client still only renders public state from the server. Display wording is built in `src/client/present.ts`, which has no DOM access, so it is unit-tested.

**Starting over.** **Play Again** and the header **New Game** clear this tab's player and round from `sessionStorage`, set a one-time `numberQuest.askName` flag and reload the page. The reloaded page asks for the next player's name (D19). New Game asks for confirmation first if the round has guesses (D21). A plain refresh keeps the saved session and resumes the round. `POST /api/games/{id}/restart` is still served and tested, but the page no longer calls it.

**Layout.** The page fills the viewport with three panels: play, hints and history (tabs on phones). It never scrolls. The history panel pages through the latest games, and `fitHistoryPage()` measures how many rows fit. The event log opens in a paged `<dialog>`. See [ui-design.md](ui-design.md#layout) and decision D22.

## Design choices

See [decisions.md](decisions.md) for the reasoning and the alternatives considered.

## Players and history

Players and completed games are stored in SQLite; see [database.md](database.md) for the schema and write order. In outline:

```text
name form -> POST /api/players -> HistoryStore.findOrCreatePlayer -> players row
          -> POST /api/games {playerId} -> GameService.start(playerId) -> session (sessions.json)
final guess -> applyGuess -> won/lost -> HistoryStore.recordCompletedGame (games row)
            -> save session -> telemetry
history panel -> GET /api/players/{id}/history -> totals + 50 latest games
```

`GameService` receives the store through a small `GameRecorder` interface (`getPlayer`, `recordCompletedGame`). Tests can pass a failing double to check the error paths. When no recorder is passed, which only the pure gameplay tests do, the service runs exactly as before: no player required, nothing recorded. The running server always passes one.

The history panel loads outside the main request queue. It never disables game controls, its errors appear only in the panel ("Your current game is not affected"), and a slower, older history response cannot overwrite a newer one.
