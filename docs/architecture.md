# Architecture

## Overview

Number Quest has three parts. The browser and the server talk through a small JSON API.

```text
Browser                      public/, src/client/
   |   JSON over HTTP        shows what the server sends, never works out a result
   v
Node.js server               src/server/, src/shared/rules.ts
   |                         picks the secret, applies the rules, checks every request
   +--> data/sessions.json      rounds in progress
   +--> data/number-quest.db    players and finished games (SQLite)
```

- **Frontend:** a small multi-screen app (welcome, home, play) in plain TypeScript compiled with `tsc`, one HTML page and one stylesheet. No framework, no bundler, no chart or CSS library, and no font or image from another site.
- **Backend:** a Node `http` server. It chooses the secret, applies the pure rules, validates every request and keeps the secret private.
- **Storage:** SQLite (Node's built-in `node:sqlite`) holds players and finished games. Rounds in progress live in a JSON file. See [database.md](database.md).
- **Packaging:** a multi-stage `Dockerfile` and a `docker-compose.yml` (see [Running in a container](#running-in-a-container)).

A second backend written in C# (ASP.NET Core) offers the same routes. It is described in [dotnet.md](dotnet.md), running it in a browser is **Yet to Finish**, and it does **not** include the features added with the multi-screen rebuild (see [dotnet.md](dotnet.md#what-the-net-backend-does-not-have)). The rest of this file describes the Node version.

## Modules

### Shared and server

| Path | Responsibility |
| --- | --- |
| `src/shared/models.ts` | Types: config, rounds (private), public views, guess records (with the optional `missedClue` and `close`), decisions, events, history, API envelope |
| `src/shared/rules.ts` | Pure rules: parsing, comparison, interval updates, missed-clue detection (`findMissedClue`, `guessKind`), hint maths, terminal transitions, public projection |
| `src/shared/points.ts` | Pure points and streaks: `scoreRound`, `scoreGame`, `scoreFinishedView`, `countMissedClues`, `computeStreaks` |
| `src/shared/username.ts` | Username normalisation and validation, shared by server and browser |
| `src/shared/suggestion.ts` | Pure functions for "Suggest next guess": the middle suggestion, the lowest-number fallback, and the check that a suggestion fits a game |
| `src/server/session.ts` | `GameService`: the only place randomness enters; creates rounds, applies rules, stores results, emits events |
| `src/server/repository.ts` | `MemoryRepository` and `FileRepository` (JSON file, atomic rewrite) for rounds in progress |
| `src/server/database.ts` | Opens the SQLite file (`node:sqlite`), sets PRAGMAs, runs numbered migrations, `transaction()` helper |
| `src/server/history.ts` | `HistoryStore`: players, completed-game records and statistics (including points and streaks, worked out from the stored rows), all with parameterised SQL |
| `src/server/suggestion.ts` | The suggestion service, its two-second timeout and the fallback when it fails or answers badly |
| `src/server/telemetry.ts` | Event collectors; failures are isolated from gameplay |
| `src/server/app.ts` | HTTP routing, request validation, status codes, static files, security headers |
| `src/server/main.ts` | Reads environment settings and wires everything together |

The shared folder is compiled once and used by both sides. The browser imports from it only types, the pure helpers that do not decide an outcome (hint types, username rules, the points and streak arithmetic, `guessKind`, the suggestion fit check) and never calls `applyGuess`, so it cannot compute the result of a guess itself.

### Browser (`src/client/`)

| Path | Responsibility |
| --- | --- |
| `main.ts` | Start-up: builds the controller, theme, header, banner and router, mounts the screen for the current route, re-checks the round when the tab regains focus, tracks online and offline |
| `theme-init.ts` | A tiny classic script, loaded in the page head, that sets the theme before the first paint |
| `api.ts` | `fetch` wrapper that shape-checks every response, classifies errors and derives points and streaks when the server sends none |
| `present.ts` | Pure display text (the game description, the round-log lines) |
| `core/controller.ts` | `GameController`: everything the app knows (player, avatar, history, round, busy flag, banner, online flag) and every conversation with the server |
| `core/router.ts` | Hash routes, route guards and the "leave this round?" question |
| `core/storage.ts` | `localStorage` and `sessionStorage` behind a small interface, with an in-memory fallback when storage is blocked |
| `core/profile.ts` | The last player, avatar ids and labels, and the avatar chosen for each name |
| `core/theme.ts` | Dark and light theme: the system preference, the saved choice, the toggle |
| `core/motion.ts` | The reduced-motion check, `countUp` and `animate` |
| `core/dom.ts` | `h()` and `svg()` element builders (no `innerHTML`), and the two screen-reader announcers |
| `game/*` | Pure game-screen logic: `digits` (keyboard number entry), `tiles` (what each tile looks like and says), `reactions` (the words for each answer), `format` (times, rates, streaks), `chart` (chart geometry and summaries) |
| `components/*` | Small widgets: avatars, hearts, board, range bar, reaction card, hint sheet, dialogs, banner, countdown, confetti, animated background, charts, stat tiles, history list, round log, header, icons |
| `screens/*` | `welcome`, `home` and `play`; each is `{ el, update(state), focusTarget(), destroy() }` |

Nothing under `core/` and `game/` touches the page except `dom.ts`, `motion.ts` and `theme.ts`, so most of the logic is unit-tested without a browser (Vitest, no jsdom).

## Data flow for a guess

```text
tap tile 16 + Guess -> controller.submitGuess(16) -> api.guess(id, 16)
  -> POST /api/games/{id}/guesses {"guess":16}
  -> app.ts: validate ID, content type, body size, JSON object, "guess" present
  -> GameService.guess: load session -> applyGuess(round, 16) -> decision
  -> save new round + sequence -> emit event {before, after} (public views)
  -> 200 {accepted, sessionId, state: PublicView, message}
  -> api.ts parseEnvelope -> controller picks the reaction (guessReaction / duplicateReaction / invalidReaction)
  -> screens re-render from the new AppState
```

The server's own validation messages still apply to anything a client sends. The page only offers 1–30. The client never sends counters: any extra fields in the body, such as `attemptsRemaining` or `secret`, are ignored, and a test checks this.

## The browser app

### State and requests

`GameController` keeps one `AppState`:

```ts
{ boot, bootMessage, config, player, avatar, returning, history, round, busy, banner, online }
```

Screens never call the API. They read `getState()`, subscribe to changes and call controller methods (`signIn`, `loadHistory`, `startRound`, `playAgain`, `submitGuess`, `useHint`, `suggest`, `resync`, `logout`, `abandonRound`). Rules that used to be scattered through the page now live in one place:

- **One request at a time.** While a request runs, `busy` is true and a second call is ignored. This is what makes a double tap or a repeated Enter send a single guess.
- **Stale answers are dropped.** Each request takes a token; an answer for an older token (a newer request, a logout, a restart) is discarded. `resync()` takes the token before it asks, so a slow refresh can never undo a newer guess.
- **The round stays on screen when a request fails.** A banner (floating, not blocking) explains the problem and offers **Retry**, which repeats the action. Game rejections (duplicate, out of range, game over) are not errors: they become a friendly reaction card and cost nothing.
- **Reloading a round.** The last confirmed round is kept in `sessionStorage`. After a refresh the page shows it at once, then asks the server. If the server no longer has the round, or it has ended, the page forgets it quietly and the player lands on Home. A guess or hint sent to a round the server has lost drops it with a short message instead.
- **A player the server does not know.** If the database was replaced while a tab was open, the server answers `PLAYER_NOT_FOUND` (to starting a round, to Play again, to the guess that would finish a round, or to the history). The page signs the player out, goes to the welcome screen and says "That player could not be found. Enter your name again."
- **A request that never answers.** Every request gives up after 15 seconds (the suggestion after 4), so a stalled connection ends in the same Retry banner as a refused one instead of leaving the page busy for ever.
- **Two tabs.** When a tab regains focus (or becomes visible, or is restored from the back-forward cache) the page asks the server for the round again, so a second tab catches up with guesses made in the first. Home reloads the history the same way.
- **Offline.** The browser's online and offline events show a banner; a request that gets through clears it.

The server remains the source of truth: the controller shows what the server answers and never decides whether a guess was right. The only things it works out itself are display extras that need no secret: the reaction wording, the points breakdown of the round that has just finished (from the finished view the server sent) and, if the server did not send them, points and streaks for the history.

### Routes and guards

| Route | Screen | Guard |
| --- | --- | --- |
| `#/` (or empty) | Welcome | none; never redirects away, so a signed-in player can still change name |
| `#/home` | Home | no signed-in player → `#/` |
| `#/play` | Play | no signed-in player → `#/`; no round in progress → `#/home` |
| anything else | | → `#/` |

`resolveRoute` is a pure function and is unit-tested. The `Router` class listens to `hashchange`; leaving `#/play` with at least one guess on the round asks "Leave this round?" (**Keep playing** or **Leave round**). The same question covers the browser's Back button: the router puts the player back on Play if they decline. Leaving Play always abandons the round on this tab; it is never saved to the history. The **Home** button on Play, when Play was opened from Home inside the app, steps back to that Home entry instead of pushing a second one, so one press of the browser's Back button afterwards leaves the app and there is no dead `#/play` entry in between. Only one such step is on its way at a time: the app asks for Home on every change of its state when the server no longer has the round, and a second request waits for the first. A question that is answered after the app has moved on (the round was lost while it was open) changes nothing, and Back or Forward onto an entry the guards send to the screen already showing only puts the address right, without building the screen again. After a reload, a typed address or the browser's own Back and Forward the router does not know what is behind the current entry, and pushes as usual.

### What is stored in the browser

| Key | Store | Holds |
| --- | --- | --- |
| `numberQuest.player` | `sessionStorage` | The signed-in player (this tab only) |
| `numberQuest.sessionId`, `numberQuest.lastState` | `sessionStorage` | The open round and the last public view of it; the view has no secret while the round is in play |
| `numberQuest.lastPlayer` | `localStorage` | The last name and avatar, to pre-fill the welcome screen |
| `numberQuest.avatars`, `numberQuest.avatarOrder` | `localStorage` | The avatar each name used (up to 20 names) |
| `numberQuest.theme` | `localStorage` | `light` or `dark`, once the player has used the toggle |

If the browser blocks storage, `core/storage.ts` falls back to memory: the game still works, nothing survives a reload, and no error is thrown.

### Theme before first paint

`public/index.html` loads `/js/client/theme-init.js` as a blocking classic script in the head. It reads `numberQuest.theme`, falls back to the system's colour-scheme preference and sets `data-theme` on `<html>` before the stylesheet paints, so there is no flash of the wrong colours. `core/theme.ts` then takes over (toggle, saving, following the system until a choice is made). The script is why `tsconfig.json` has `"moduleDetection": "legacy"`: without it, `tsc` would treat the file as a module and add an `export {}` that a classic script cannot contain.

### Content Security Policy and static files

Every response carries `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'`, plus `nosniff` and `no-referrer`. The page therefore has no inline script, no `<style>`, no `style=""` attributes (positions and sizes set at run time go through the CSS object model and custom properties), and loads nothing from another origin. The favicon is a `data:` image. The server serves only an allowlist: `/` and `/index.html` and `/styles.css` from `public/`, and `/js/client/**` and `/js/shared/**` from `dist/`. Source files, tests, `package.json` and the `data/` folder are not reachable (`npm run check:runtime` checks this).

### Rendering and animation

There is no virtual DOM. `h()` builds elements, each screen creates its nodes once and its `update(state)` changes only text, attributes and classes, so focus, scroll and running animations survive updates. Motion is CSS transitions and keyframes plus two small scripts: `countUp` (numbers on Home and the points total) and the confetti and welcome-background canvases, which stop when the tab is hidden. All of it checks `prefers-reduced-motion` (see [ui-design.md](ui-design.md#motion)).

## API

All `/api/games` responses use one envelope:

```json
{ "accepted": true, "sessionId": "…", "state": { "status": "playing", "…": "…" }, "message": "Too low" }
```

A rejection adds `"code"` and sets `accepted` to false. Every envelope also carries `"requestId"`, the same value as the `X-Request-Id` header that **every** response has (see [observability.md](observability.md)). Where a session exists, `state` is its unchanged current state. A guess in the public view looks like `{ "value": 3, "feedback": "higher", "missedClue": { "contradicts": 10 }, "close": true }`; the last two are optional.

| Endpoint | Success | Notes |
| --- | --- | --- |
| `GET /healthz` | 200 `{"status":"ok"}` | With `NQ_RELEASE_ID` set: `{"status":"ok","release":"<id>"}` |
| `GET /api/game-config` | 200 config | Range, attempts, hint definitions |
| `POST /api/players` | 201 new / 200 returning | Body `{"username": "Alice"}`; returns `{player, returning}` |
| `GET /api/players?username=Alice` | 200 `{player}` | Lookup without creating; 404 if unknown |
| `GET /api/players/{id}` | 200 `{player}` | |
| `GET /api/players/{id}/history` | 200 | `{player, stats: {gamesPlayed, wins, losses, winPercentage, totalPoints, currentStreak, bestStreak}, games: [{…, points}]}`, newest first, up to 50 games; the stats cover every game |
| `POST /api/games` | 201 | Body `{"playerId": "…"}`, required; new session for that player |
| `GET /api/games/{id}` | 200 | Current public view |
| `POST /api/games/{id}/guesses` | 200 | Body `{"guess": 14}` or `{"guess": "14"}` |
| `POST /api/games/{id}/hints` | 200 | Body `{"type": "parity" \| "prime" \| "divisibility"}` |
| `POST /api/games/{id}/restart` | 201 | Issues a **new** session ID; repeating it on the old ID returns the same replacement. **Play again** uses it first and, if the old round is gone (404), starts a new game for the same player instead |
| `GET /api/games/{id}/events` | 200 `{runId, events}` | In-memory event log for that run (shown in the round log dialog). It keeps the newest 200 events of a run and the 1,000 runs used most recently |
| `GET /api/games/{id}/suggestion` | 200 envelope plus `suggestion: {value, source, reason?}` | `source` is `service` or `fallback`; `reason` (`invalid`, `timeout` or `error`) is there only for a fallback. Read-only: no life used, no event. 409 `GAME_OVER` once the round has ended |

| Status | Meaning | Codes |
| --- | --- | --- |
| 400 | Malformed request or invalid input value | `MALFORMED_REQUEST`, `EMPTY_GUESS`, `NOT_A_NUMBER`, `NOT_INTEGER`, `OUT_OF_RANGE`, `UNKNOWN_HINT`, `INVALID_USERNAME`, `PLAYER_REQUIRED` |
| 404 | No such session or player, or unknown API path. `PLAYER_NOT_FOUND` is also the answer to the guess that would finish a round whose player is no longer in the database; that round is left as it was | `SESSION_NOT_FOUND`, `PLAYER_NOT_FOUND`, `NOT_FOUND` |
| 405 | Wrong method | `MALFORMED_REQUEST` |
| 409 | Valid input that conflicts with game state | `DUPLICATE_GUESS`, `HINT_ALREADY_USED`, `GAME_OVER` |
| 500 | Unexpected server error | `INTERNAL_ERROR` |
| 503 | The history database could not be read or written | `DATABASE_UNAVAILABLE` |

Session IDs must be UUIDs, and anything else gets a 400. Request bodies are limited to 1 KB and must be `application/json` objects. A request address that the URL parser refuses (Node passes `//`, `///` or `//[` on unchanged) is answered with a 400 `MALFORMED_REQUEST`; an error that nothing caught ends in a 500 for that one request, never in a stopped server.

## Suggest next guess

```text
button -> controller.suggest() -> api.suggestion(id) -> GET /api/games/{id}/suggestion
  -> app.ts: UUID check, session lookup, public view (no secret)
  -> getSuggestion(view, service, timeout): service answer -> suggestionFits? -> use it
                                            failure / timeout / bad number -> lowest possible number
  -> 200 { ...envelope, suggestion: { value, source, reason? } }   (log line ends hint=service or hint=fallback:<reason>)
  -> api.ts parseSuggestion re-checks the number against the returned state
  -> controller keeps it only if the round on screen has not changed since the request
```

The service receives the public view only. Nothing is saved and no event is emitted, so asking never changes a game. The controller counts changes to the round, so an answer that arrives after a guess or a new round is dropped. If the request fails or takes more than four seconds, the page shows "Suggestions are not available right now." and play carries on. The built-in service runs inside the server; no external service is used. With `NQ_HINT_MODE=validation` or `timeout` the server swaps it for a simulated service that advises a number it must refuse, or answers one second after the timeout, so the two fallback paths can be shown on demand ([observability.md](observability.md#2-hint-modes)). This is Node-only.

## Error handling in the browser

`api.ts` separates two kinds of failure:

- **Transport errors** raise `ApiError`: network failure, any 5xx, unreadable JSON, a 4xx without a valid envelope, or configuration that does not match the expected contract. During start-up the boot screen shows the message with **Try again**. Later, a floating banner with **Retry** appears and the last confirmed round stays on screen and usable.
- **Game rejections** are ordinary envelopes with `accepted: false`. The page shows a friendly reaction card ("Already tried!", "Out of range") and changes nothing else.

When a server answer causes a banner, the page also keeps the request ID the server sent (the `X-Request-Id` header, or the body's `requestId` as a fallback, accepted only if it fits the ID pattern) and shows it as a second line, **Reference: `<id>`**, so that someone can find the matching server log line. A network failure or the offline banner has no answer and so no reference.

The client checks the configuration against the exact contract (1–30, five attempts, the three known hints). The UI text and layout assume those values, so any drift is better reported than rendered wrongly.

## Telemetry

Each action, accepted or rejected, produces one event:

```ts
{ runId, sequence, timestamp, action: 'start'|'guess'|'hint'|'restart',
  input /* ≤32 chars */, accepted, code, before: PublicView|null, after: PublicView, nextRunId?, requestId? }
```

`runId` is the session ID, and `sequence` is stored with the session, so it continues across restarts. The service saves state **before** emitting, and `Telemetry.emit` catches both thrown errors and rejected promises from each collector. A broken collector therefore cannot undo or block an accepted action. Tests cover both the sync and async cases.

## Players and history

Players and completed games are stored in SQLite; see [database.md](database.md) for the schema and write order. In outline:

```text
welcome form -> POST /api/players -> HistoryStore.findOrCreatePlayer -> players row
Play         -> POST /api/games {playerId} -> GameService.start(playerId) -> session (sessions.json)
final guess  -> applyGuess -> won/lost -> HistoryStore.recordCompletedGame (games row)
             -> save session -> telemetry
Home         -> GET /api/players/{id}/history -> stats (with points and streaks) + 50 latest games
```

`GameService` receives the store through a small `GameRecorder` interface (`getPlayer`, `recordCompletedGame`). Tests can pass a failing double to check the error paths. When no recorder is passed, which only the pure gameplay tests do, the service runs exactly as before: no player required, nothing recorded. The running server always passes one.

Points and streaks are not stored. `HistoryStore` reads the games it already keeps (secret, guesses, hints used, result) and `src/shared/points.ts` turns them into points on each read, so adding them needed no migration. History loads on its own request: a failure appears only on Home ("Your current game is not affected") and never blocks play, and an older response cannot overwrite a newer one.

## Running in a container

The `Dockerfile` has two stages. The **build** stage (`node:22-bookworm-slim`) runs `npm ci` and `npm run build`. The **runtime** stage starts from the same slim image and copies only `package.json`, `dist/` and `public/` (no source, tests, scripts or dev dependencies), creates `/app/data` for the user `node` and runs `node dist/server/main.js` as that non-root user with `HOST=0.0.0.0` and `PORT=3000`. `docker-compose.yml` publishes port 3000, keeps `/app/data` on a named volume (`number-quest-data`) so that players and history should survive `docker compose down` (**Yet to Finish**: not tried), and checks `/healthz`. `.dockerignore` keeps the build context small. `npm run check:runtime` checks the same slim layout without Docker.

## Design choices

See [decisions.md](decisions.md) for the reasoning and the alternatives considered.
