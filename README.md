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
- **Tests:** unit and API tests (Vitest), browser tests (Playwright), C# tests (xUnit), and scripts that measure contrast, layout and the container file layout.

Number Quest is a standalone project. It is a *proposed* alternative to the BP Software Engineering Academy treasure-hunt and target-range games and has not been approved or checked against academy fixtures. [evidence.md](evidence.md) records the status of each academy item.

## Technology

- **Node.js is the working and tested backend.** It uses TypeScript (no framework, no bundler, no runtime dependency), the built-in `node:sqlite` module, Vitest and Playwright. This is the version to run. The browser code is plain TypeScript compiled by `tsc` into small modules (router, screens, components).
- **The C# / ASP.NET Core (.NET 10) backend is included but does not have the new features.** It has no missed-clue markers and does not send points or streaks, so those are not part of its API, and its name rules do not yet drop invisible marks. The new page still works against it, because the page works the points out itself from the finished game, and the Node-only browser tests skip themselves when run against .NET. Its code and 221 xUnit tests pass, but Windows Application Control blocked the .NET server on the development machine, so the game has not been run in a browser through .NET. See [docs/dotnet.md](docs/dotnet.md#what-the-net-backend-does-not-have).
- **Docker:** a two-stage `Dockerfile` and a `docker-compose.yml`. They have **not been built yet** (Docker is not installed on the development machine). The earlier single-stage image was verified using GitHub Actions. See [Docker](#docker).
- **Kubernetes: a minimal Deployment and Service were verified on a temporary kind cluster in GitHub Actions.** Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete. See [Kubernetes check](#kubernetes-check). The `k8s/` folder was not changed.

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

Then open <http://localhost:3000>. Players and history are written to the named volume `number-quest-data`, which is meant to keep them across `docker compose down` and rebuilds (not yet tried: Docker is not installed on the development machine). `docker compose down -v` also deletes the volume. See [Docker](#docker) for what has and has not been verified.

### The .NET backend (optional)

```sh
npm ci
npm run build                                  # builds the browser scripts
dotnet run --project dotnet/NumberQuest.Api
```

It listens on the same address and uses the same database and session files. Run only one of the two servers at a time. **The .NET backend does not include the new features** (missed-clue markers, points and streak fields). **On the machine this project was built on, Windows Application Control blocks this command**, so the .NET server has not been run in a browser. See [docs/dotnet.md](docs/dotnet.md).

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

For the browser tests only: `NQ_PORT` (default 4173) and `NQ_TAG` choose the test server's port and the report folder, so two runs can happen side by side.

## Tests

```sh
npm run typecheck        # TypeScript, no output files
npm test                 # unit, fixture and HTTP tests (Vitest)
npm run test:e2e         # builds, then runs browser journeys (Playwright, desktop and phone)
npm run test:dotnet      # C# engine and API tests (xUnit)
npm run test:e2e:dotnet  # the browser tests against the .NET server (blocked on the development machine)
npm run check:contrast   # WCAG AA: colour tokens and every painted piece of text, both themes
npm run check:layout     # no sideways scroll, 44px touch targets, 7 sizes x 2 themes x 16 states
npm run check:runtime    # the container's file layout (without Docker) and a server stopped mid-round
npm run screenshots      # screenshots of every screen and state, 5 sizes x 2 themes
node scripts/persistence-check.mjs   # game and history survive a real server restart
```

The browser tests start their own server on port 4173 with a fixed secret of 14 and an in-memory database. To include Microsoft Edge, set `NQ_EDGE=1`. [docs/testing.md](docs/testing.md) lists the scenarios and the results of the final run.

## Release

```sh
npm run release
```

This builds the project, writes `release/number-quest-<version>/` with a checksum manifest, and starts the packaged server to smoke-test it. To run the packaged copy, go into that folder and run `node dist/server/main.js`.

## Docker

**Status of the new files: written but not built.** The `Dockerfile` now has two stages (the first compiles the TypeScript, the second is a slim image with only `package.json`, `dist/` and `public/`, running as a non-root user), and `docker-compose.yml` publishes port 3000, mounts the named volume `number-quest-data` on `/app/data` and checks `/healthz`. Docker is not installed on the computer where they were written, so `docker compose up --build` has **not** been run, and neither has the GitHub Actions workflow against them (Pending). `npm run check:runtime` copies only `dist/`, `public/` and `package.json` into a temporary folder, as the runtime stage does, and checks the server from there. That is a rehearsal, not a replacement for building the image.

**Earlier verification: the single-stage image.** It was built and verified using GitHub Actions (commit `1503816`, [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273)), and run #5 repeated these checks on commit `817f86d` and passed again.

The image packages the Node.js server (not the .NET one). To run the Docker workflow:

1. On GitHub, open the **Actions** tab of the repository.
2. Choose **Number Quest Docker Build** and click **Run workflow** (branch `main`).
3. Open the finished run. It installs the packages, builds, runs the Vitest tests, builds the Docker image, starts the container and checks `/healthz`, `/` and `/api/game-config`. The same run then does the Kubernetes check below.

Keeping players and history across container restarts has not been verified; the compose file is set up for it. More detail is in [docs/handover.md](docs/handover.md#docker-and-github-actions).

### Kubernetes check

**Status: verified using GitHub Actions on a temporary kind cluster** (run #5, commit `817f86d`, [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157)). It is the same **Number Quest Docker Build** workflow. After the Docker checks it creates a temporary kind (Kubernetes in Docker) cluster on the GitHub runner, loads the image, applies `k8s/deployment.yaml` and `k8s/service.yaml`, waits for the Pod to be ready and checks `/healthz`, `/` and `/api/game-config` through `kubectl port-forward` to the Service. In run #5 every step passed: the cluster became ready, the Deployment rolled out, and all three Service requests succeeded. The cluster is deleted at the end. Nothing is published and nothing is deployed to BP infrastructure. That run used the earlier single-stage image. Details: [evidence.md](evidence.md#kubernetes-check).

Incomplete: Argo CD / GitOps, Kubernetes persistent storage and recovery (the Pod keeps its data inside its own container, so the data is lost if the Pod is deleted), and .NET browser integration.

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
              username.ts (name validation), suggestion.ts (next-guess logic)
src/server/   session.ts, repository.ts, telemetry.ts, app.ts (HTTP), main.ts, suggestion.ts,
              database.ts (SQLite + migrations), history.ts (players and game history)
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
              runtime-check.mjs, capture-evidence.mjs, screenshots.mjs, e2e-dotnet.mjs, lib/
docs/         the documents below, plus screenshots/ and logs/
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
| [docs/handover.md](docs/handover.md) | Run, troubleshoot and maintain the project |
| `docs/screenshots/` | Screenshots of the running game, both themes and five sizes (see evidence.md) |
| `docs/logs/` | Output of the final test run |

## Limitations

- **Verified locally only.** The Node.js version works on the development machine (Windows 11). It has not been deployed anywhere. The earlier single-stage Docker image and a minimal Kubernetes Deployment were checked in GitHub Actions only, on a temporary kind cluster. The two-stage image and the compose file have not been built. Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete.
- **The .NET version does not have the new features and is not verified end to end.** The C# engine and API pass their 221 xUnit tests, but Windows Application Control blocks the .NET executable on the development machine. The full game through .NET in a browser has not been tested, and the browser tests that need the new rules skip themselves against .NET.
- **Browsers and devices.** Tests ran in Chromium (desktop and Pixel 7 sizes) and Microsoft Edge. Firefox and Safari were not tested, and neither were a real phone or a real screen reader (phone sizes are emulated).
- Sessions are stored in one JSON file that is rewritten on every action. That suits a single local process, not concurrent servers or heavy traffic. Sessions never expire and are never removed, so the file only grows. A player's history is read in full each time Home loads, because the totals and streaks need every game; that is fine for the few dozen games a player has here.
- The event log is kept in memory only, so it is empty for a round after a server restart. The round itself survives.
- There are no accounts and no authentication. A name is a display name: anyone who types it sees and adds to that history, and anyone holding a session ID can play that round.
- Rounds in progress (`sessions.json`) and finished games (`number-quest.db`) are in two files. The write order described in [docs/database.md](docs/database.md) keeps them consistent, but they do not share one transaction.
- History lists the 50 most recent games; totals and streaks cover all of them. Players cannot be renamed or deleted from the app. Avatars are chosen in the browser and are not stored on the server, so a different browser shows the neutral one until you pick again.
- Suggest Next Guess uses a local service inside the server, not an external one, so its timeout and failure handling are tested with stand-in services. It has not been approved as meeting academy P3.
