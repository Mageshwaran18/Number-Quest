# Handover

This file is for the next person who needs to run, fix or extend Number Quest. The project overview is in [../README.md](../README.md).

## What you need

- Node.js 22.13 or later (built and tested on 26.13.1) and npm
- For the browser tests: `npx playwright install chromium`. Microsoft Edge is used too if it is installed (`NQ_EDGE=1`)
- For the C# part only: the .NET 10 SDK
- For the container only: Docker with Compose (not needed for anything else)

## Build and run

```sh
cd <repository root>
npm install
npm run build        # tsc -> dist/
npm start            # http://127.0.0.1:3000
```

Or in a container: `docker compose up --build`, then open <http://localhost:3000>. The history is meant to be kept on the named volume `number-quest-data` (**Yet to Finish**: not tried yet).

Development loop: `npm run dev` builds and starts. There is no watch mode. Rebuild after editing `src/`. Files in `public/` are read from disk on each request.

The page has three screens (Welcome, Home, Play) written as small TypeScript modules under `src/client/`. [architecture.md](architecture.md) lists them, and [ui-design.md](ui-design.md) describes the screens, colours and how contrast was measured.

## Release

`npm run release` produces `release/number-quest-0.1.0/` containing `dist/` (without source maps), `public/`, `README.md`, a minimal `package.json` and `MANIFEST.txt` with SHA-256 checksums. It then starts the packaged server on port 4175 and runs eight checks: health, config, the page, a script, creating a player, starting a game (secret hidden), one guess and the history list. Anything other than eight PASS lines makes the script exit non-zero.

To run a release: `cd release/number-quest-0.1.0 && node dist/server/main.js`. It needs no `npm install`, because the server has no runtime dependencies.

Only a local release has been made. A Docker image is built only inside GitHub Actions and is not published anywhere (see [Docker and GitHub Actions](#docker-and-github-actions)). A minimal Kubernetes Deployment and Service (`k8s/`) are tested only on a temporary kind cluster inside GitHub Actions. No Argo CD / GitOps setup or classroom deployment exists.

## Docker and GitHub Actions

The `Dockerfile` packages the Node.js server on Node 22 in two stages: the first compiles the TypeScript, the second is a slim image that holds only `package.json`, `dist/` and `public/` and runs as the unprivileged `node` user. `docker-compose.yml` runs it with port 3000, a named volume on `/app/data` and a health check on `/healthz`. The workflow `.github/workflows/docker-build.yml` builds the Dockerfile and checks the running container.

Run #5 succeeded on commit `817f86d` ([workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157)) and also passed the Kubernetes check. An earlier Docker-only run succeeded on commit `1503816` ([workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273)). **Both runs used the earlier single-stage Dockerfile.** The two-stage Dockerfile and the compose file were written afterwards, and Docker is not installed on the computer where that was done. Building and running them, and running the workflow against them, is **Yet to Finish**. `npm run check:runtime` copies only `dist/`, `public/` and `package.json` into a temporary folder, as the runtime stage does, and checks the server from there. It is a rehearsal, not a replacement for building the image.

To reproduce the Docker build with GitHub Actions:

1. Open the repository on GitHub and click the **Actions** tab. You need permission to run workflows.
2. Choose **Number Quest Docker Build** in the list on the left, then **Run workflow** on branch `main`. It does not start by itself when you push.
3. Open the run. The steps are: `npm ci`, build, Vitest, `docker build`, start the container, then requests to `/healthz`, `/` and `/api/game-config`. The log step prints the server's start-up lines. The same run then does the Kubernetes check (see [Kubernetes check](#kubernetes-check)).
4. A green run means the image built, all three container requests answered with a success status, and the Kubernetes check passed.

Things to know:

- Inside a container the server must listen on `0.0.0.0`, or the published port cannot reach it. The `Dockerfile` sets `HOST=0.0.0.0`. Running without Docker still listens on `127.0.0.1`.
- **Container persistence is Yet to Finish.** Players and history are written to `/app/data` inside the container. `docker-compose.yml` puts a named volume there so they should survive `docker compose down` and rebuilds, but nobody has tried it. Plain `docker run` without `-v` loses them when the container is removed. `docker compose down -v` deletes the volume.
- The runtime image has no `curl`, so the compose health check asks `/healthz` with Node itself.
- The workflow only builds and tests. It does not publish the image or deploy it to any real environment. Argo CD / GitOps are **Yet to Finish**.
- The workflow builds with `docker build -t number-quest:latest .` and starts the container with `docker run -d -p 127.0.0.1:3000:3000 number-quest:latest`. Running these on your own computer was not part of the recorded evidence.
- The workflow also runs `npx vitest run`, so the unit tests must pass without a browser. The browser tests (Playwright) are not part of the workflow.

### Kubernetes check

The same workflow also tests a minimal Kubernetes setup on a temporary kind cluster (Kubernetes in Docker). Run #5 succeeded on commit `817f86d`: [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157). In that run the cluster had one control-plane node (`kindest/node:v1.37.0`), the Deployment rolled out, and `/healthz`, `/` and `/api/game-config` all answered through `kubectl port-forward` to the Service. You do not need Kubernetes on your own computer, and nothing is deployed to BP infrastructure.

To reproduce it, run the workflow as described above and open the steps after **Stop test container**:

1. **Create temporary kind cluster** and **Load Docker image into kind**. The image is the one built earlier in the same run, and nothing is published.
2. **Deploy to Kubernetes** applies `k8s/deployment.yaml` (1 replica, port 3000, `HOST=0.0.0.0`) and `k8s/service.yaml`.
3. **Wait for the Deployment to become ready** waits for the Pod and its readiness probe on `/healthz`.
4. **Test the Service** requests `/healthz`, `/` and `/api/game-config` through the Service, using `kubectl port-forward`.
5. **Show Pod details and logs if a check failed** runs only on a failure. **Delete temporary kind cluster** always runs last.

Things to know:

- The Deployment uses `imagePullPolicy: Never`, so the image has to be loaded into the cluster first. If a Pod shows `ErrImageNeverPull`, the load step did not work.
- The workflow uses the `kind` and `kubectl` already on the runner (kind v0.33.0 and kubectl client v1.37.3 in run #5). It only downloads kind v0.24.0 if `kind` is missing, so a newer runner image can bring different versions.
- GitHub shows a warning on the run: `actions/checkout@v4` and `actions/setup-node@v4` target Node.js 20, which is deprecated, and were forced to run on Node.js 24. Run #5 still passed, but those actions may need newer versions in the future.
- **Persistent storage and recovery are Yet to Finish.** The manifests define no volume (they were not changed), so players and history live inside the Pod's container and are lost if the Pod is deleted or recreated. Recovery has not been tested.
- Run #5 used the earlier single-stage image. The manifests set no user, so the new non-root image should fit them, but running it is **Yet to Finish**.
- **Argo CD / GitOps are Yet to Finish.** There is no GitOps setup.
- The cluster is a throwaway test on a GitHub runner, not a real or shared environment.

## Data and recovery

- Sessions live in `data/sessions.json` by default (`NQ_DATA_FILE` overrides). The file is rewritten through a temp file and rename, so a crash mid-write leaves the previous version intact. A stray `sessions.json.<pid>.tmp` can be deleted.
- **Corrupt or unreadable file:** the server refuses to start and reports `Unrecognised session file format` or a JSON parse error. Move the file aside and restart. Players then get "round could not be found" and start a new game. Back the file up first if its contents matter.
- **Lost file:** same effect. Rounds cannot be rebuilt, because the secrets were only in that file.
- **Players and history** are in `data/number-quest.db` (`NQ_DB_FILE` overrides), with `-wal`/`-shm` files beside it while the server runs. Back up by stopping the server and copying the `.db` file. See [database.md](database.md) for backup, inspection and reset.
- **Database will not open** (corrupt file, or `schema is version N, but this build only knows up to M`): the server refuses to start. Restore a backup, or use a newer build for the newer schema. Moving the file aside starts a fresh, empty history; move `data/sessions.json` aside with it, or its open rounds will ask their players to enter their names again when they finish.
- **Database fails while running:** history calls answer 503 `DATABASE_UNAVAILABLE`. Play continues, but a finishing guess is refused until the database works again, so no result is silently lost.
- **Event log:** in memory only, so it is lost on restart. It keeps the newest 200 events of each round and the 1,000 rounds used most recently, so it cannot grow without limit. Set `NQ_LOG_EVENTS=1` to also write events to stdout, where they can be captured. Each event caused by a request carries that request's `requestId`.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `EADDRINUSE` on start | Port 3000 is taken; set `PORT` |
| `No such built-in module: node:sqlite` | Node is older than 22.13; upgrade Node |
| "Game history could not be saved or loaded right now" | Database file locked, read-only or on a full disk; check the server log line starting `[database]` |
| Page loads but shows "Could not load the game settings" | Server stopped or unreachable; check `GET /healthz`. The loading screen has a **Try again** button |
| A banner says "Could not reach the game server… Your round is safe on screen." | The server stopped or the network dropped during play. Start the server again and press **Retry**; the guess is sent then. Nothing on the screen is lost |
| "settings were not what this page expects" | Server config differs from 1–30 / 5 attempts / three hints |
| The page opens on the Welcome screen when you expected Play or Home | Intended: `#/home` and `#/play` need a signed-in player in that tab, and `#/play` needs a round. Sign-in is per tab |
| The page signs out and says "That player could not be found. Enter your name again." | The database was replaced or deleted while a tab was open, or `data/number-quest.db*` was deleted and `data/sessions.json` was kept. Enter the name again. The old history is back only if the database file that holds it is the one in use |
| The theme or the last name is not remembered | The browser blocks storage (private mode, policy). The page still works and keeps its state in memory for that visit |
| `NQ_TEST_SECRET is only allowed when NODE_ENV=test` | Test variable left set in a normal environment; unset it |
| `NQ_HINT_MODE must be one of: success, validation, timeout.` on start | The variable has another value. Unset it, or fix the spelling. `validation` and `timeout` are for showing the fallback on purpose |
| `NQ_RELEASE_ID must be 1 to 80 characters from A-Z a-z 0-9 . _ : + -` on start | The release name has a space or another character that is not allowed |
| A banner shows "Reference: …" and someone asks what happened | Search the server output for `requestId=<that text>`; for a game action `GET /api/games/<sessionId>/events` shows the event with the same `requestId`. See [observability.md](observability.md#tracing-a-failed-request) |
| Vitest fails every file with `reading 'config'` | Default pool on Node 26; make sure `vitest.config.ts` still sets `pool: 'vmThreads'` |
| Playwright says the browser is missing | Run `npx playwright install chromium` |
| `NQ_EDGE=1` fails to launch Edge | Edge is not installed; run without `NQ_EDGE=1` |
| Suggest Next Guess says "Suggestions are not available right now." | The request failed or took over 4 seconds, or the server answered an error. Play is not affected. Check the server log and `GET /api/games/{id}/suggestion` |
| `dotnet run` or `npm run test:e2e:dotnet` stops with "An Application Control policy has blocked this file" | A Windows security policy blocks the .NET executable on that machine. This is a limit of the machine, not of the code. See [dotnet.md](dotnet.md) |
| .NET server answers 404 for `/js/...` | The browser scripts have not been built; run `npm run build` |
| e2e `webServer` fails to start | Port 4173 in use (set `NQ_PORT` to another one), or `npm run build` was skipped (`test:e2e` builds first) |
| Two Playwright runs at once overwrite each other's report | Give each its own `NQ_PORT` and `NQ_TAG`; the report goes to `test-results/playwright-report-<tag>` |
| The Docker container starts but the published port gives no answer | The server is listening on `127.0.0.1` inside the container. Set `HOST=0.0.0.0` (the `Dockerfile` already does) |
| A Pod in the kind cluster shows `ErrImageNeverPull` | The Deployment never pulls images. Load the image first with `kind load docker-image number-quest:latest --name number-quest` (the workflow does this) |

## Maintaining the project

| To do this | Do this |
| --- | --- |
| Change a game rule | Edit `src/shared/rules.ts` (and `src/shared/points.ts` for points) and the contract in [game-design.md](game-design.md). Work the new expected values out by hand in `tests/fixtures/shared-cases.json` and the unit tests. The C# port in `dotnet/NumberQuest.Engine/Rules.cs` only has to match for the fields it already has (`feedback`, the interval, hints); the optional `missedClue` and `close` fields and the points are Node-only (see [dotnet.md](dotnet.md#what-the-net-backend-does-not-have)) |
| Change the database | Append a new migration to `MIGRATIONS` in `src/server/database.ts` (and `Database.cs` for .NET). Never edit one that has shipped. See [database.md](database.md) |
| Change the page | Edit `public/` and `src/client/`. Keep colours in the tokens at the top of `styles.css`, and keep styling out of inline attributes (the CSP forbids them). Then run `npm run check:contrast` and `npm run check:layout`. A ratio below 4.5:1 for text, a control under 44 pixels or any sideways scrolling fails them |
| Check everything | `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run check:contrast`, `npm run check:layout`, `npm run check:runtime`, `node scripts/persistence-check.mjs`, `npm run release`, `npm run evidence`, `npm run rehearse:release`, `npm run test:dotnet` |
| Retake the screenshots | `npm run build`, run the browser tests (for the report picture), then `node scripts/capture-evidence.mjs` for the numbered set in `docs/screenshots/`. `npm run screenshots` renders the full matrix (every screen, five sizes, both themes) into `docs/screenshots/matrix/` |

Generated folders (`dist/`, `release/`, `test-results/`, `node_modules/`, `bin/`, `obj/`) and the `data/` folder are not in git. Delete and rebuild them freely. Do not delete `data/` unless you mean to remove all players and history.

## Sharing the game

GitHub Pages cannot host this game. It serves only static files, and the game needs the Node.js server: the server keeps the secret number, checks every guess and stores the history in SQLite. Ways to let someone else play:

| Way | Steps | Notes |
| --- | --- | --- |
| Send the packaged copy | Run `npm run release` and zip `release/number-quest-0.1.0/` (about 470 KB). The other person installs Node.js 22.13 or later, runs `node dist/server/main.js` inside the unzipped folder and opens <http://127.0.0.1:3000> | Private. Needs Node.js on that computer |
| Clone the repository | `git clone`, `npm ci`, `npm run build`, `npm start` | Needs access to the repository |
| Host the server on a service that runs Node.js | Build command `npm ci --include=dev && npm run build`, start command `npm start`, environment `HOST=0.0.0.0` (the service sets `PORT`), Node.js 22.13 or later, health check `/healthz` | **Yet to Finish**: not set up. Free tiers often sleep when idle and discard `data/` when they restart, so the history resets. There is no login or rate limit, so anyone with the link can play and add players |
| A static version for GitHub Pages | The page would run the rules in the browser and keep the history in `localStorage` (the page's API client already accepts a replacement for `fetch`), and its root-absolute addresses (`/js/...`, `/api/...`) would change for the `/<repository>/` sub-path | **Yet to Finish**: not started. It would be a separate demo build, and the secret would be visible in the browser's tools |
| A temporary link from this computer (a tunnel) | A tunnelling tool exposes the local server for as long as it runs | Check the company's policy first: it opens a local server to the internet |

## Yet to Finish

Every item that is not complete, under one label. The README has the short version ([Yet to Finish](../README.md#yet-to-finish)).

| Item | Status | State today, and what it needs |
| --- | --- | --- |
| Run the .NET server and the browser tests through it (`npm run test:e2e:dotnet`) | **Yet to Finish** | Blocked by Windows Application Control on the development machine. Needs a machine where the executable may run |
| Compare Node and .NET responses side by side | **Yet to Finish** | Needs the .NET server running |
| Test in Firefox, in Safari, on a real phone and with a real screen reader | **Yet to Finish** | Firefox is not installed on the development machine and the others are not available. Chromium (desktop and Pixel 7 profiles) and Edge were tested |
| Contextual "Suggest next guess" (P3) with an academy adapter | **Yet to Finish** | A local version is built and tested (see [decisions D25 and D26](decisions.md)). An academy adapter and approval are still to do |
| C# rules and xUnit parity (P4) | **Yet to Finish** | Built and passing against the shared test cases (221 tests). A check against academy fixtures is still to do |
| Integrated .NET game (P5) | **Yet to Finish** | API built and tested in process; browser integration is still to do |
| Docker image and container check (P1) | **Yet to Finish** for the two-stage image | The earlier single-stage image was built and verified using GitHub Actions only (see above). Not published or deployed |
| Build and run the two-stage image and `docker compose up --build` | **Yet to Finish** | Docker is not installed on the development machine. `npm run check:runtime` rehearses the same file layout |
| Run the GitHub Actions workflow against the new Dockerfile | **Yet to Finish** | Runs #5 and `1503816` used the earlier single-stage Dockerfile. Needs a push and a manual run |
| Data kept across container restarts | **Yet to Finish** | `docker-compose.yml` mounts a named volume on `/app/data`, but it has not been tried |
| Missed-clue markers, points, streaks and the newer name rules in the .NET backend | **Yet to Finish** | The page is written to work without them, but this has not been tried in a browser through .NET (see [dotnet.md](dotnet.md#what-the-net-backend-does-not-have)) |
| Request IDs, hint modes and `NQ_RELEASE_ID` in the .NET backend | **Yet to Finish** | Node.js only for now ([dotnet.md](dotnet.md#what-the-net-backend-does-not-have)) |
| Minimal Kubernetes check on a temporary kind cluster (P1) | Done | Verified using GitHub Actions (run #5, commit `817f86d`, [run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157)). It includes a readiness probe on `/healthz`. It is a temporary one-node test cluster, not a real or shared environment |
| Argo CD / GitOps deployment (P1) | **Yet to Finish** | Needs authorised classroom infrastructure |
| Kubernetes persistent storage and recovery | **Yet to Finish** | No volume is defined and no recovery test was run |
| Grafana (or any log system) for tracing by request ID | **Yet to Finish** | The ID is in the server's output; nothing ships that output anywhere. See [evidence/05-yet-to-finish.md](../evidence/05-yet-to-finish.md) |
| Known-good release and restore on a real pipeline | **Yet to Finish** | The local rehearsal is done (`npm run rehearse:release`, [evidence/04-release-rehearsal.md](../evidence/04-release-rehearsal.md)); it is not a deployment and not GitOps |
| Rounds in progress in SQLite instead of `data/sessions.json` | **Yet to Finish** | A data migration that needs approval ([evidence/05-yet-to-finish.md](../evidence/05-yet-to-finish.md)) |
| The new checks in the GitHub Actions workflow | **Yet to Finish** | A workflow change that needs approval |
| Learner ID, name, owner and timebox of the three improvements; review decision; peer replay; demo; facilitator approval | **Yet to Finish** | To be filled in or done by people ([evidence/05-yet-to-finish.md](../evidence/05-yet-to-finish.md)) |
| `npm audit`, `npm ci` and the unit tests on Node 22 | **Yet to Finish** | They need the network and a second Node version |
| Session expiry and clean-up | **Yet to Finish** | Not implemented |
| Durable event log | **Yet to Finish** | Not implemented |
| A link that other people can play | **Yet to Finish** | See [Sharing the game](#sharing-the-game) |

The git remote `origin` is <https://github.com/Mageshwaran18/Number-Quest.git> (branch `main`).
