# Number Quest

Number Quest is a mobile-friendly number-guessing game. The server hides a whole number from 1 to 30 and you have five lives to find it. After each guess you are told to go higher or lower, the page shows the range that is still possible, and three maths hints and a "suggest next guess" button help when you are stuck. Points, streaks and charts on a home screen give you a reason to play again.

The secret stays on the server. The browser only receives a public view of the round, and that view includes the secret only after you win or lose.

![Playing a round: lives, range bar, reaction and the tile board](docs/screenshots/04-higher-lower-feedback.png)

| Home | Phone |
| --- | --- |
| ![Home screen with stats, charts and recent games](docs/screenshots/12-home-dashboard.png) | ![Playing on a 390 × 844 phone](docs/screenshots/16-mobile-play.png) |

## Features

- **Three screens:** a **Welcome** screen (name, avatar, a 3-2-1-GO countdown), a **Home** dashboard and the **Play** screen. They live at `#/`, `#/home` and `#/play`, and the address bar, Back button and refresh all behave.
- **Playing:** five lives drawn as hearts, a board of tiles from 1 to 30 (tap a tile, then **Guess**, or tap it again), the keyboard (digits, Backspace, Enter, Esc), a bar showing the range that is left, and a short, friendly reaction to every guess. A guess within three of the number says you are warm.
- **Missed clue:** guessing a number that your earlier clues had already ruled out is allowed, but it costs a life and 10 points, and the game tells you which clue you missed.
- **Three maths hints** (even or odd, divisibility by 3 and 5, prime check) on flip cards, and **Suggest next guess**. Neither costs a life.
- **Points and streaks:** a win scores 50 + 20 per life left + 10 per unused hint − 10 per missed clue, a loss scores 5. The home screen shows total points, games, wins, win rate and current and best streak, with a points-per-game chart and a win/loss ring.
- **Players and history:** you enter a name (no password), and every finished game is saved in SQLite. The same name later brings the history back.
- **Looks and feel:** a dark and a light theme (it follows your system, and the sun/moon button overrides it), animated but calm, and it respects "reduce motion". It works from 320 to 1920 pixels wide, with touch targets of 44 pixels or more.
- **Accessible:** keyboard-only play, visible focus, screen-reader announcements for every answer, a text alternative for each chart, and colour is never the only signal. Both themes were measured against WCAG AA ([docs/ui-design.md](docs/ui-design.md#contrast)).
- **Robust:** the round survives a refresh; if the server cannot be reached a banner offers **Retry** and nothing on the screen is lost; two tabs catch up when you switch to them; the page still works if the browser blocks storage.
- **Traceable errors:** every answer carries a request ID (the `X-Request-Id` header and `requestId` in the JSON), the server's log line and the game event of that request carry it too, and a banner caused by a server answer shows **Reference: `<id>`**. `NQ_HINT_MODE` can make the suggestion service fail on purpose, and a local rehearsal builds a known-good and a candidate release ([how to use them](#tracing-a-failed-request-and-the-hint-modes)).
- **Tests:** unit and API tests (Vitest), browser tests (Playwright), C# tests (xUnit), and scripts that measure contrast, layout and the container file layout.

Number Quest is a standalone project. It is a *proposed* alternative to the BP Software Engineering Academy treasure-hunt and target-range games. Approval by the facilitator and a check against the academy fixtures are **Yet to Finish**. [evidence.md](evidence.md) records the status of each academy item.

## Project status

**Done and checked on the development machine:** the Node.js game and server (three screens, rules, points and streaks, SQLite history, Suggest Next Guess), request IDs with a "Reference" line on error banners, hint modes for the suggestion service, a local release rehearsal, and the tests and checks listed in [evidence/06-test-results.md](evidence/06-test-results.md). The scope of the three latest improvements, the failing-before and passing-after runs and the raw output are in [evidence/](evidence/README.md).

### Yet to Finish

Everything that is not complete is listed here under the same label, **Yet to Finish**. The last column says where the detail is.

| # | Yet to Finish | Why | Detail |
| --- | --- | --- | --- |
| 1 | Learner ID, name, owner and timebox of the three improvements | Placeholder values are still in place | [evidence/01-scope-and-baseline.md](evidence/01-scope-and-baseline.md), [evidence.md](evidence.md) |
| 2 | Review decision, peer replay and demo | Nobody else has reviewed or repeated the work yet | [evidence/05-yet-to-finish.md](evidence/05-yet-to-finish.md) |
| 3 | Facilitator approval of Number Quest as the project | It is a proposed alternative; the academy's treasure game is not what is built | [evidence.md](evidence.md#academy-criteria-status) |
| 4 | The .NET backend in a browser, and the newer features in .NET | Windows Application Control blocks the .NET server on the development machine. Missed-clue markers, points, streaks, request IDs, hint modes and the release identity exist only in the Node.js server | [docs/dotnet.md](docs/dotnet.md) |
| 5 | Docker: build and run the two-stage image, keep data across container restarts, run the GitHub Actions workflow on the new Dockerfile | Docker is not installed on the development machine, and the workflow starts by hand | [docs/handover.md](docs/handover.md#docker-and-github-actions) |
| 6 | Kubernetes persistent storage and recovery, Argo CD / GitOps, a pipeline and a registry | They need authorised classroom infrastructure. The known-good restore was rehearsed on one machine only | [docs/handover.md](docs/handover.md#yet-to-finish), [evidence/04-release-rehearsal.md](evidence/04-release-rehearsal.md) |
| 7 | Grafana (or another log system) to trace a request ID | None is available here. Tracing is a text search of the server's output | [docs/observability.md](docs/observability.md) |
| 8 | Rounds in progress stored in SQLite instead of `data/sessions.json` | A data migration that needs approval | [evidence/05-yet-to-finish.md](evidence/05-yet-to-finish.md) |
| 9 | The new checks in the GitHub Actions workflow | A workflow change that needs approval | [evidence/05-yet-to-finish.md](evidence/05-yet-to-finish.md) |
| 10 | Firefox, Safari, a real phone and a real screen reader | Not available on the development machine | [docs/testing.md](docs/testing.md#yet-to-finish) |
| 11 | `npm audit`, `npm ci` and the unit tests on Node 22 | They need the network and a second Node version | [evidence.md](evidence.md#final-verification-results) |
| 12 | Session expiry and clean-up, and a durable event log | Not implemented | [docs/handover.md](docs/handover.md#yet-to-finish) |
| 13 | A link that other people can play | Hosting is not set up | [docs/handover.md](docs/handover.md#sharing-the-game) |

## Technology

- **Node.js is the working and tested backend.** It uses TypeScript (no framework, no bundler, no runtime dependency), the built-in `node:sqlite` module, Vitest and Playwright. This is the version to run. The browser code is plain TypeScript compiled by `tsc` into small modules (router, screens, components).
- **The C# / ASP.NET Core (.NET 10) backend is included but does not have the new features.** It has no missed-clue markers and does not send points or streaks, so those are not part of its API, and its name rules do not yet drop invisible marks. The new page still works against it, because the page works the points out itself from the finished game, and the Node-only browser tests skip themselves when run against .NET. Its code and 221 xUnit tests pass, but Windows Application Control blocked the .NET server on the development machine, so running the game in a browser through .NET is **Yet to Finish**. See [docs/dotnet.md](docs/dotnet.md#what-the-net-backend-does-not-have).
- **Docker:** a two-stage `Dockerfile` and a `docker-compose.yml`. Building and running them is **Yet to Finish** (Docker is not installed on the development machine). The earlier single-stage image was verified using GitHub Actions. See [Docker](#docker).
- **Kubernetes: a minimal Deployment and Service were verified on a temporary kind cluster in GitHub Actions.** Argo CD / GitOps and Kubernetes persistent storage and recovery are **Yet to Finish**. See [Kubernetes check](#kubernetes-check). The `k8s/` folder was not changed.

## Prerequisites

- Node.js 22.13 or later, for the built-in `node:sqlite` module (developed and tested on Node 26.13.1, npm 11.20.0, Windows 11)
- For browser tests only: Playwright's Chromium (`npx playwright install chromium`)
- For the C# part only: the .NET 10 SDK (developed on 10.0.405)
- For the container only: Docker with Compose

The server has no runtime dependencies: SQLite comes with Node, so there is no database server to install and no native module to compile. TypeScript, Vitest and Playwright are development dependencies.

## Setup and run

Get the code, then run the commands from the repository root (the folder containing `package.json`):

```sh
git clone https://github.com/Mageshwaran18/Number-Quest.git
cd Number-Quest
npm ci
npm run build
npm start
```

Then open <http://127.0.0.1:3000>.

### Run with Docker

```sh
docker compose up --build
```

Then open <http://localhost:3000>. Players and history are written to the named volume `number-quest-data`, which is meant to keep them across `docker compose down` and rebuilds (**Yet to Finish**: not tried, because Docker is not installed on the development machine). `docker compose down -v` also deletes the volume. See [Docker](#docker) for what has and has not been verified.

### The .NET backend (optional)

```sh
npm ci
npm run build                                  # builds the browser scripts
dotnet run --project dotnet/NumberQuest.Api
```

It listens on the same address and uses the same database and session files. Run only one of the two servers at a time. **The .NET backend does not include the new features** (missed-clue markers, points and streak fields). **On the machine this project was built on, Windows Application Control blocks this command**, so running the .NET server in a browser is **Yet to Finish**. See [docs/dotnet.md](docs/dotnet.md).

## Database setup

There is nothing to set up by hand. On first start the server creates `data/number-quest.db` and runs the schema migrations. Later starts apply only migrations the file has not seen. Players and game history stay in that file across restarts. To start over, stop the server and delete `data/number-quest.db*` and `data/sessions.json` (the rounds in progress: without the database their players no longer exist).

Points and streaks are not stored: they are worked out from the finished games each time, so the points feature needed no migration.

The schema, the write order for completed games, backups and limitations are described in [docs/database.md](docs/database.md).

## Settings

Settings are read from environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address (the container sets `0.0.0.0`) |
| `NQ_DATA_FILE` | `data/sessions.json` | Session file for rounds in progress; `memory` disables persistence |
| `NQ_DB_FILE` | `data/number-quest.db` | SQLite file for players and history; `memory` keeps it in memory |
| `NQ_LOG_EVENTS` | unset | `1` prints each game event as a JSON line |
| `NQ_QUIET` | unset | `1` turns off request logging |
| `NQ_SUGGEST_TIMEOUT_MS` | `2000` | How long to wait for a suggestion before using the fallback (Node and .NET) |
| `NQ_TEST_SECRET` | unset | Fixed secret for tests; refused unless `NODE_ENV=test` (Node) or `ASPNETCORE_ENVIRONMENT=Testing` (.NET) |
| `NQ_HINT_MODE` | `success` | `success`, `validation` or `timeout`: makes the simulated advice behind "Suggest next guess" answer well, answer badly or answer late (**Node only**). See [Tracing a failed request](#tracing-a-failed-request-and-the-hint-modes) |
| `NQ_RELEASE_ID` | unset | Names the running build; `/healthz` then answers `{"status":"ok","release":"<id>"}` (**Node only**) |

For the browser tests only: `NQ_PORT` (default 4173) and `NQ_TAG` choose the test server's port and the report folder, so two runs can happen side by side.

## Tests

```sh
npm run typecheck        # TypeScript, no output files
npm test                 # unit, fixture and HTTP tests (Vitest)
npm run test:e2e         # builds, then runs browser journeys (Playwright, desktop and phone)
npm run test:dotnet      # C# engine and API tests (xUnit)
npm run test:e2e:dotnet  # the browser tests against the .NET server (Yet to Finish: blocked on the development machine)
npm run check:contrast   # WCAG AA: colour tokens and every painted piece of text, both themes
npm run check:layout     # no sideways scroll, 44px touch targets, 7 sizes x 2 themes x 16 states
npm run check:runtime    # the container's file layout (without Docker) and a server stopped mid-round
npm run screenshots      # screenshots of every screen and state, 5 sizes x 2 themes
node scripts/persistence-check.mjs   # game and history survive a real server restart
npm run evidence         # builds, then runs the real server through restart, rejection, hint-mode and request-ID scenarios (writes evidence/raw/)
```

The browser tests start their own server on port 4173 with a fixed secret of 14 and an in-memory database. To include Microsoft Edge, set `NQ_EDGE=1`. [docs/testing.md](docs/testing.md) lists the scenarios and the results of the final run.

## Release

```sh
npm run release
```

This builds the project, writes `release/number-quest-<version>/` with a checksum manifest, and starts the packaged server to smoke-test it. To run the packaged copy, go into that folder and run `node dist/server/main.js`.

### Local release rehearsal

```sh
npm run rehearse:release
```

This is a **local rehearsal on one machine, not a deployment and not the classroom GitOps pipeline.** It builds a *known-good* release from the last commit (`git archive HEAD`) and a *candidate* from the working tree, writes both under `release/` with `RELEASES.json` and `SELECTED.json`, runs each on its own port against **one shared workspace**, "restores" the known-good by selecting it again, and checks that the database file (same inode and creation time), the history and an open round are exactly as they were. The candidate names itself in `/healthz` through `NQ_RELEASE_ID`. The known-good build is the last commit, which does not have that setting until the new work is committed, so its `/healthz` has no `release` field; the script follows the last commit and expects the field once it exists. The report is written to `evidence/raw/rehearsal/`; see [evidence/04-release-rehearsal.md](evidence/04-release-rehearsal.md) for what it proves and what it does not. Restoring a release does not restore data: for that, copy the database back from a backup ([docs/database.md](docs/database.md)).

## Tracing a failed request and the hint modes

Every response the application sends carries an `X-Request-Id` header, and every game answer carries the same `requestId` in its JSON. The ID appears at the end of the server's log line for that request (`POST /api/games/<id>/guesses 409 4ms requestId=<id> code=GAME_OVER`) and on the game event the request caused. When a server answer makes a banner appear, the page shows **Reference: `<id>`** under its text. To find what happened:

1. Read the reference on the banner, or the `X-Request-Id` header, or `requestId` in the JSON. You may also send your own header (`curl -H "X-Request-Id: try-001" …`; 1 to 64 characters from `A-Z a-z 0-9 . _ -`).
2. Search the server output for it: `requestId=<id>`. The server prints its log to standard output; nothing here sends it to Grafana or any other log system.
3. For a game action, `GET /api/games/<sessionId>/events` lists the event with the same `requestId`. The session ID is the `sessionId` in the answer of `POST /api/games`.

To watch the advisory service fail on purpose, start the server with `NQ_HINT_MODE=validation` (advice the server must refuse) or `NQ_HINT_MODE=timeout` (advice that comes too late; add `NQ_SUGGEST_TIMEOUT_MS=1000` to wait less) and press "Suggest next guess" or call `GET /api/games/<sessionId>/suggestion`. The answer then has `source: "fallback"` and a `reason` (`invalid` or `timeout`), and the log line ends with `hint=fallback:<reason>`. A normal start (`success`) is unchanged. In PowerShell set the variable first: `$env:NQ_HINT_MODE = 'timeout'; npm start`. The rules are in [docs/observability.md](docs/observability.md).

## Docker

**Status of the new files: written; building and running them is Yet to Finish.** The `Dockerfile` now has two stages (the first compiles the TypeScript, the second is a slim image with only `package.json`, `dist/` and `public/`, running as a non-root user), and `docker-compose.yml` publishes port 3000, mounts the named volume `number-quest-data` on `/app/data` and checks `/healthz`. Docker is not installed on the computer where they were written, so `docker compose up --build` has **not** been run, and neither has the GitHub Actions workflow against them (**Yet to Finish**). `npm run check:runtime` copies only `dist/`, `public/` and `package.json` into a temporary folder, as the runtime stage does, and checks the server from there. That is a rehearsal, not a replacement for building the image.

**Earlier verification: the single-stage image.** It was built and verified using GitHub Actions (commit `1503816`, [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273)), and run #5 repeated these checks on commit `817f86d` and passed again.

The image packages the Node.js server (not the .NET one). To run the Docker workflow:

1. On GitHub, open the **Actions** tab of the repository.
2. Choose **Number Quest Docker Build** and click **Run workflow** (branch `main`).
3. Open the finished run. It installs the packages, builds, runs the Vitest tests, builds the Docker image, starts the container and checks `/healthz`, `/` and `/api/game-config`. The same run then does the Kubernetes check below.

Keeping players and history across container restarts is **Yet to Finish**; the compose file is set up for it. More detail is in [docs/handover.md](docs/handover.md#docker-and-github-actions).

### Kubernetes check

**Status: verified using GitHub Actions on a temporary kind cluster** (run #5, commit `817f86d`, [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157)). It is the same **Number Quest Docker Build** workflow. After the Docker checks it creates a temporary kind (Kubernetes in Docker) cluster on the GitHub runner, loads the image, applies `k8s/deployment.yaml` and `k8s/service.yaml`, waits for the Pod to be ready and checks `/healthz`, `/` and `/api/game-config` through `kubectl port-forward` to the Service. In run #5 every step passed: the cluster became ready, the Deployment rolled out, and all three Service requests succeeded. The cluster is deleted at the end. Nothing is published and nothing is deployed to BP infrastructure. That run used the earlier single-stage image. Details: [evidence.md](evidence.md#kubernetes-check).

**Yet to Finish:** Argo CD / GitOps, Kubernetes persistent storage and recovery (the Pod keeps its data inside its own container, so the data is lost if the Pod is deleted), and .NET browser integration.

## How to play

1. On the **Welcome** screen type your name, pick an avatar (or keep the neutral one) and choose **Let's play**. A 3-2-1-GO countdown follows; tap or press Enter to skip it. Use the same name next time and your history comes back. A name is 2 to 20 letters or digits (any script, with single spaces and - _ . ' inside); capitals do not matter, so "aiko" and "Aiko" are the same player.
2. **Home** shows your points, games, wins, win rate and streaks, a chart of your last 15 games and your recent games. Choose **Play** to start a round.
3. **Pick a number from 1 to 30.** Tap a tile and then **Guess**, or tap the same tile again. On a keyboard, type the digits, press Backspace to fix a typo, Enter to guess and Esc to clear.
4. The reaction says whether the number is higher or lower, and the bar shows the range that is left. Tiles the clues ruled out fade and are struck through, but you can still pick one. That is a **missed clue**: it costs a life and 10 points, so only do it on purpose.
5. Tap the lightbulb for the hints. Each of the three cards flips once to show its answer, and **Suggest next guess** highlights a tile on the board. Hints never cost a life.
6. **Win** by finding the number, even on your last life: confetti, the number, your points with a breakdown, and your streak. **Lose** on the fifth wrong guess: the number is revealed, with what you would have needed. A win scores 50 + 20 per life left + 10 per unused hint − 10 per missed clue (at least 10), a loss scores 5.
7. **Play again** starts a new round for the same player at once. **Back to home** returns to the dashboard. Use the logout button in the header when someone else is playing. Leaving a round that has a guess asks first, because an unfinished round is not saved. A refresh in the middle of a round keeps the round.
8. The sun/moon button switches between the dark and light theme.

## Project layout

```text
src/shared/   models.ts (types), rules.ts (pure game rules), points.ts (points and streaks),
              username.ts (name validation), suggestion.ts (next-guess logic),
              request-id.ts (the request ID rule)
src/server/   session.ts, repository.ts, telemetry.ts, app.ts (HTTP), main.ts, suggestion.ts,
              database.ts (SQLite + migrations), history.ts (players and game history),
              request-id.ts, release-id.ts (request IDs, release identity)
src/client/   main.ts (start-up), api.ts (validated API client), present.ts (display text),
              theme-init.ts (sets the theme before first paint),
              core/        storage, profile, theme, motion, router, dom, controller
              game/        digits, tiles, format, reactions, chart (pure, no DOM)
              components/  hearts, board, range bar, reaction, hint sheet, dialogs, charts, ...
              screens/     welcome, home, play
dotnet/       NumberQuest.Engine (C# rules), NumberQuest.Api (ASP.NET Core), NumberQuest.Tests (xUnit)
public/       index.html (the empty shell), styles.css (tokens, both themes, every screen)
Dockerfile    the two-stage image; docker-compose.yml runs it with a volume and a health check
.github/workflows/docker-build.yml   the manual GitHub Actions check
k8s/          deployment.yaml and service.yaml, tested in the same workflow
tests/unit/   Vitest tests; tests/fixtures/shared-cases.json (shared by TypeScript and C#)
tests/e2e/    Playwright journeys
scripts/      release.mjs, persistence-check.mjs, contrast-check.mjs, layout-check.mjs,
              runtime-check.mjs, capture-evidence.mjs, screenshots.mjs, e2e-dotnet.mjs, lib/,
              evidence.mjs (real-server scenarios), release-rehearsal.mjs (local release rehearsal)
docs/         the documents below, plus screenshots/ and logs/
evidence/     scope, failing-before and passing-after runs, results and raw output of the latest work (evidence/README.md)
```

## Documentation

| File | Contents |
| --- | --- |
| [evidence.md](evidence.md) | What was built, test results, screenshots and limitations |
| [reflection.md](reflection.md) | The learner's own reflection |
| [docs/game-design.md](docs/game-design.md) | Game rules, missed clues, points, workflow and functionality |
| [docs/architecture.md](docs/architecture.md) | Frontend modules, backend, database, API, container |
| [docs/database.md](docs/database.md) | SQLite schema, write order, backup |
| [docs/ui-design.md](docs/ui-design.md) | Screens, palette, measured contrast, motion, accessibility |
| [docs/testing.md](docs/testing.md) | Test commands, cases and actual results |
| [docs/decisions.md](docs/decisions.md) | Technical decisions and the alternatives |
| [docs/dotnet.md](docs/dotnet.md) | The C# / .NET version and its limits |
| [docs/handover.md](docs/handover.md) | Run, troubleshoot, share and maintain the project, and what is Yet to Finish |
| [docs/observability.md](docs/observability.md) | Request IDs, hint modes and the release identity: the rules and their limits |
| [evidence/](evidence/README.md) | Evidence for the three latest improvements: scope, test-first runs, results and what is Yet to Finish |
| `docs/screenshots/` | Screenshots of the running game, both themes and five sizes (see evidence.md) |
| `docs/logs/` | Output of the final test run |

## Limitations

- **Verified locally only.** The Node.js version works on the development machine (Windows 11). Deploying it anywhere is **Yet to Finish**. The earlier single-stage Docker image and a minimal Kubernetes Deployment were checked in GitHub Actions only, on a temporary kind cluster. Building the two-stage image and the compose file is **Yet to Finish**, as are Argo CD / GitOps and Kubernetes persistent storage and recovery.
- **The .NET version does not have the new features, and running it end to end is Yet to Finish.** The C# engine and API pass their 221 xUnit tests, but Windows Application Control blocks the .NET executable on the development machine. Running the full game through .NET in a browser is **Yet to Finish**, and the browser tests that need the new rules skip themselves against .NET.
- **Browsers and devices.** Tests ran in Chromium (desktop and Pixel 7 sizes) and Microsoft Edge. Testing in Firefox and Safari, on a real phone and with a real screen reader is **Yet to Finish** (phone sizes are emulated).
- Sessions are stored in one JSON file that is rewritten on every action. That suits a single local process, not concurrent servers or heavy traffic. Sessions never expire and are never removed, so the file only grows. A player's history is read in full each time Home loads, because the totals and streaks need every game; that is fine for the few dozen games a player has here.
- The event log is kept in memory only, so it is empty for a round after a server restart. The round itself survives.
- There are no accounts and no authentication. A name is a display name: anyone who types it sees and adds to that history, and anyone holding a session ID can play that round.
- Rounds in progress (`sessions.json`) and finished games (`number-quest.db`) are in two files. The write order described in [docs/database.md](docs/database.md) keeps them consistent, but they do not share one transaction.
- History lists the 50 most recent games; totals and streaks cover all of them. Players cannot be renamed or deleted from the app. Avatars are chosen in the browser and are not stored on the server, so a different browser shows the neutral one until you pick again.
- Suggest Next Guess uses a local service inside the server, not an external one, so its timeout and failure handling are tested with stand-in services. Approval as meeting academy P3 is **Yet to Finish**.
