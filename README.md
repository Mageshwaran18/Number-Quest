# Number Quest

Number Quest is a small browser game. The server hides a whole number from 1 to 30 and you have five guesses to find it. After each guess you are told to try higher or lower, and the page shows the range that is still possible.

The secret stays on the server. The browser only receives a public view of the round, and that view includes the secret only after you win or lose.

![Gameplay](docs/screenshots/05-suggest-next-guess.png)

## Features

- **Guessing:** five attempts, "too low" / "too high" feedback, and a shrinking possible range. A correct guess wins, even on the fifth attempt.
- **Input checks:** empty, decimal, non-numeric, out-of-range and repeated guesses are turned away with a reason and cost no attempt.
- **Three maths hints:** even or odd, prime check, and divisibility by 3 and 5. Each can be used once per round and never costs an attempt.
- **Suggest Next Guess:** suggests a number based on the range that is left. It never costs an attempt, never changes the game, and falls back to a simple suggestion if anything goes wrong.
- **Players and history:** you enter a name before you start. Every finished game is saved in SQLite, and **My Game History** shows past games, wins, losses and win rate. Entering the same name later brings the history back.
- **Layout:** the Sumi Ink theme with three panels (play, hints, history) that never scroll on desktop, and tabs on a phone.
- **Tests:** unit and API tests (Vitest), browser tests (Playwright), and C# tests (xUnit).

Number Quest is a standalone project. It is a *proposed* alternative to the BP Software Engineering Academy treasure-hunt and target-range games and has not been approved or checked against academy fixtures. [evidence.md](evidence.md) records the status of each academy item.

## Technology

- **Node.js is the working and tested backend.** It uses TypeScript (no framework, no bundler), the built-in `node:sqlite` module, Vitest and Playwright. This is the version to run.
- **The C# / ASP.NET Core (.NET 10) backend is included, but its browser integration is incomplete.** Its code and 219 xUnit tests pass, but Windows Application Control blocked the .NET server on the development machine, so the game has not been run in a browser through .NET. See [docs/dotnet.md](docs/dotnet.md).
- **Docker: built and verified using GitHub Actions.** The image builds and the container passes basic checks (`/healthz`, `/` and `/api/game-config`). See [Docker](#docker).
- **Kubernetes: a minimal Deployment and Service were verified on a temporary kind cluster in GitHub Actions.** Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete. See [Kubernetes check](#kubernetes-check).

## Prerequisites

- Node.js 22.13 or later, for the built-in `node:sqlite` module (developed and tested on Node 26.13.1, npm 11.20.0, Windows 11)
- For browser tests only: Playwright's Chromium (`npx playwright install chromium`)
- For the C# part only: the .NET 10 SDK (developed on 10.0.405)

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

### The .NET backend (optional)

```sh
npm ci
npm run build                                  # builds the browser scripts
dotnet run --project dotnet/NumberQuest.Api
```

It listens on the same address and uses the same database and session files. Run only one of the two servers at a time. **On the machine this project was built on, Windows Application Control blocks this command**, so the .NET server has not been run in a browser. See [docs/dotnet.md](docs/dotnet.md).

## Database setup

There is nothing to set up by hand. On first start the server creates `data/number-quest.db` and runs the schema migrations. Later starts apply only migrations the file has not seen. Players and game history stay in that file across restarts. To start over, stop the server and delete `data/number-quest.db*`.

The schema, the write order for completed games, backups and limitations are described in [docs/database.md](docs/database.md).

## Settings

Settings are read from environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `NQ_DATA_FILE` | `data/sessions.json` | Session file for rounds in progress; `memory` disables persistence |
| `NQ_DB_FILE` | `data/number-quest.db` | SQLite file for players and history; `memory` keeps it in memory |
| `NQ_LOG_EVENTS` | unset | `1` prints each game event as a JSON line |
| `NQ_QUIET` | unset | `1` turns off request logging |
| `NQ_SUGGEST_TIMEOUT_MS` | `2000` | How long to wait for a suggestion before using the fallback (Node and .NET) |
| `NQ_TEST_SECRET` | unset | Fixed secret for tests; refused unless `NODE_ENV=test` (Node) or `ASPNETCORE_ENVIRONMENT=Testing` (.NET) |

## Tests

```sh
npm run typecheck        # TypeScript, no output files
npm test                 # unit, fixture and HTTP tests (Vitest)
npm run test:e2e         # builds, then runs browser journeys (Playwright, desktop and mobile)
npm run test:dotnet      # C# engine and API tests (xUnit)
npm run test:e2e:dotnet  # the browser tests against the .NET server (blocked on the development machine)
node scripts/layout-check.mjs        # no-scrolling layout at five screen sizes
node scripts/persistence-check.mjs   # game and history survive a real server restart
```

The browser tests start their own server on port 4173 with a fixed secret of 14 and an in-memory database. To include Microsoft Edge, set `NQ_EDGE=1`. [docs/testing.md](docs/testing.md) lists the scenarios and the results of the final run.

## Release

```sh
npm run release
```

This builds the project, writes `release/number-quest-<version>/` with a checksum manifest, and starts the packaged server to smoke-test it. To run the packaged copy, go into that folder and run `node dist/server/main.js`.

## Docker

**Status: built and verified using GitHub Actions** (commit `1503816`, [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273)). Run #5 repeated these checks on commit `817f86d` and passed again. The Kubernetes check is described below.

The `Dockerfile` packages the Node.js server (not the .NET one). To run the Docker workflow:

1. On GitHub, open the **Actions** tab of the repository.
2. Choose **Number Quest Docker Build** and click **Run workflow** (branch `main`).
3. Open the finished run. It installs the packages, builds, runs the Vitest tests, builds the Docker image, starts the container and checks `/healthz`, `/` and `/api/game-config`. The same run then does the Kubernetes check below.

Players and history are stored inside the container, so they are lost when the container is removed. Keeping them across restarts has not been verified. More detail is in [docs/handover.md](docs/handover.md#docker-and-github-actions).

### Kubernetes check

**Status: verified using GitHub Actions on a temporary kind cluster** (run #5, commit `817f86d`, [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157)). It is the same **Number Quest Docker Build** workflow. After the Docker checks it creates a temporary kind (Kubernetes in Docker) cluster on the GitHub runner, loads the image, applies `k8s/deployment.yaml` and `k8s/service.yaml`, waits for the Pod to be ready and checks `/healthz`, `/` and `/api/game-config` through `kubectl port-forward` to the Service. In run #5 every step passed: the cluster became ready, the Deployment rolled out, and all three Service requests succeeded. The cluster is deleted at the end. Nothing is published and nothing is deployed to BP infrastructure. Details: [evidence.md](evidence.md#kubernetes-check).

Incomplete: Argo CD / GitOps, Kubernetes persistent storage and recovery (the Pod keeps its data inside its own container, so the data is lost if the Pod is deleted), and .NET browser integration.

## How to play

1. Type your name and choose **Start Game**. Use the same name next time; names match regardless of upper or lower case.
2. Type a whole number from 1 to 30 and press Enter or **Submit Guess**.
3. Read the feedback ("Too Low: Try a higher number." or "Too High: Try a lower number."). Watch the possible range narrow and the attempt dots empty.
4. Use a hint, or choose **Suggest Next Guess**, when you are stuck. Neither costs a guess.
5. A correct guess wins, even on your fifth and last attempt. Five wrong guesses lose, and the number is revealed. Five guesses are always enough with careful play: halving the range each time finds any number from 1 to 30.
6. Choose **Play Again**, or **New Game** in the header, for a fresh round with a new number. The page reloads and asks for a name again, because the next player may be someone else. New Game asks first if the current round has guesses, since an unfinished round is not saved. A normal browser refresh in the middle of a round keeps the round.
7. Check **My Game History** in the lower right (on a phone, the **History** tab, or the **Game History** link in the header) for your past results. Use **Newer** and **Older** to page through them. To see it without playing, type your name and choose **View my history**.

## Project layout

```text
src/shared/   models.ts (types), rules.ts (pure game rules), username.ts (name validation),
              suggestion.ts (next-guess logic)
src/server/   session.ts, repository.ts, telemetry.ts, app.ts (HTTP), main.ts, suggestion.ts,
              database.ts (SQLite + migrations), history.ts (players and game history)
src/client/   api.ts (validated API client), present.ts (display text), main.ts (DOM)
dotnet/       NumberQuest.Engine (C# rules), NumberQuest.Api (ASP.NET Core), NumberQuest.Tests (xUnit)
public/       index.html, styles.css (Sumi Ink theme, three-panel layout)
Dockerfile    the container image; .github/workflows/docker-build.yml is its GitHub Actions check
k8s/          deployment.yaml and service.yaml, tested in the same workflow
tests/unit/   Vitest tests; tests/fixtures/shared-cases.json (shared by TypeScript and C#)
tests/e2e/    Playwright journeys
scripts/      release.mjs, persistence-check.mjs, layout-check.mjs, capture-evidence.mjs,
              screenshots.mjs, e2e-dotnet.mjs
docs/         the documents below, plus screenshots/ and logs/
```

## Documentation

| File | Contents |
| --- | --- |
| [evidence.md](evidence.md) | What was built, test results, screenshots and limitations |
| [reflection.md](reflection.md) | The learner's own reflection |
| [docs/game-design.md](docs/game-design.md) | Game rules, workflow and functionality |
| [docs/architecture.md](docs/architecture.md) | Frontend, backend and database structure, API |
| [docs/database.md](docs/database.md) | SQLite schema, write order, backup |
| [docs/ui-design.md](docs/ui-design.md) | Sumi Ink theme and the three-panel layout |
| [docs/testing.md](docs/testing.md) | Test commands, cases and actual results |
| [docs/decisions.md](docs/decisions.md) | Technical decisions and the alternatives |
| [docs/dotnet.md](docs/dotnet.md) | The C# / .NET version and its limits |
| [docs/handover.md](docs/handover.md) | Run, troubleshoot and maintain the project |
| `docs/screenshots/` | Screenshots of the running game (see evidence.md) |
| `docs/logs/` | Output of the final test run |

## Limitations

- **Verified locally only.** The Node.js version works on the development machine (Windows 11). It has not been deployed anywhere. The Docker image and a minimal Kubernetes Deployment were checked in GitHub Actions only, on a temporary kind cluster. Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete.
- **The .NET version is not verified end to end.** The C# engine and API are written and pass their 219 xUnit tests, but Windows Application Control blocks the .NET executable on the development machine. The full game through .NET in a browser has not been tested.
- **Browsers.** Tests ran in Chromium (desktop and Pixel 7 sizes) and Microsoft Edge. Firefox was not tested.
- Sessions are stored in one JSON file that is rewritten on every action. That suits a single local process, not concurrent servers or heavy traffic. Sessions never expire.
- The event log is kept in memory only, so it is empty for a round after a server restart. The round itself survives.
- There are no accounts and no authentication. A name is a display name: anyone who types it sees and adds to that history, and anyone holding a session ID can play that round.
- Rounds in progress (`sessions.json`) and finished games (`number-quest.db`) are in two files. The write order described in [docs/database.md](docs/database.md) keeps them consistent, but they do not share one transaction.
- History lists the 50 most recent games; totals cover all of them. Players cannot be renamed or deleted from the app.
- Suggest Next Guess uses a local service inside the server, not an external one, so its timeout and failure handling are tested with stand-in services. It has not been approved as meeting academy P3.
