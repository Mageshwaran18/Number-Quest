# Evidence

Learner ID: `LEARNER-SYNTHETIC-001` (synthetic placeholder; replace with the real ID if the academy requires one)

This file records what was built, what was tested, what the results were, and what is still open. It is not the learner's own reflection or assessment answers, which belong in separate documents. The reflection is in [reflection.md](reflection.md).

## Summary

| Area | Status |
| --- | --- |
| Number Quest game (Node.js, TypeScript, SQLite) | Built, tested and working locally |
| Suggest Next Guess | Built on the Node server and in the browser; tested |
| C# game engine | Built; passes the shared test cases with the same results as TypeScript |
| ASP.NET Core API | Built; tested inside the test process only. **Not run as a server: Windows Application Control blocks it** |
| Full game through .NET in a browser | **Incomplete** (not verified: Windows Application Control blocks the .NET server) |
| Firefox | **Not tested** |
| Docker image and container check | Built and verified using GitHub Actions on commit `1503816`. See [Docker build and container check](#docker-build-and-container-check) |
| Data kept across container restarts | **Not verified** |
| Kubernetes (minimal Deployment and Service on a temporary kind cluster) | Verified using GitHub Actions (run #5, commit `817f86d`). See [Kubernetes check](#kubernetes-check) |
| Argo CD / GitOps | **Incomplete** |
| Kubernetes persistent storage and recovery | **Incomplete** |
| Deployment | None. The container and the Kubernetes Deployment were only run as tests inside GitHub Actions |

## Starting point

There was no academy starter code, no treasure or target-range routes, no fixtures, no C# projects and no git repository. Nothing supplied was modified or replaced.

## What was built

- **Game:** a hidden number from 1 to 30, five attempts, higher/lower feedback, three maths hints and win/lose handling. The range and attempts were changed from the brief's 1–20 and six at the learner's request (decision D13 in [docs/decisions.md](docs/decisions.md)).
- **Backend:** a Node `http` server in TypeScript that owns the secret, validates every request and keeps rounds in progress in a JSON file.
- **Database:** players and finished games in SQLite (`node:sqlite`), with migrations. See [docs/database.md](docs/database.md).
- **Frontend:** one HTML page and TypeScript modules, the Sumi Ink theme, three panels with no scrolling on desktop and tabs on a phone. See [docs/ui-design.md](docs/ui-design.md).
- **Suggest Next Guess:** a read-only route and a button. The server checks the answer and uses a fallback if the service fails, is slow or answers badly.
- **C# / .NET:** an engine, an ASP.NET Core API using the same SQLite file, and xUnit tests. See [docs/dotnet.md](docs/dotnet.md).
- **Tests and checks:** Vitest, Playwright, xUnit, a shared test-case file used by both TypeScript and C#, and scripts for layout, persistence and release.

## How it was developed

All steps below happened on 2026-12-11.

1. The Node/TypeScript game.
2. Range 1–30 and five attempts (D13). Every expected test value was worked out again by hand.
3. SQLite players and game history (D14–D18). Baseline before: 149 unit and 28 browser tests; the 149 passed unchanged afterwards.
4. Play Again reloads the page and asks for the next player's name (D19).
5. The Sumi Ink redesign from the learner's brief (D20, D21). The brief set new wording, so five browser and three unit expectations changed; each is listed in [docs/testing.md](docs/testing.md).
6. The three-panel, no-scrolling layout from the learner's hand drawing (D22).
7. The C# engine and .NET API, SQLite for .NET, and Suggest Next Guess (D23–D25).
8. Suggest Next Guess for the Node server (D26), Edge testing, and the final documentation.

## Final verification results

Run on 2026-12-11 on Windows 11 Enterprise, Node 26.13.1, npm 11.20.0, .NET SDK 10.0.405. The output of each command is saved in [docs/logs/](docs/logs/). Details are in [docs/testing.md](docs/testing.md#final-verification-submission-run).

| Check | Result | Status |
| --- | --- | --- |
| `npm run build` | exit 0 | Passed |
| `npm run typecheck` | exit 0 | Passed |
| `npx vitest run` | 393 passed, 0 failed (9 files) | Passed |
| `dotnet test dotnet/NumberQuest.slnx` | 219 passed, 0 failed | Passed |
| `NQ_EDGE=1 npx playwright test` (Chromium, Pixel 7, Edge) | 139 passed, 0 failed | Passed |
| same run | 20 skipped | Skipped by design (layout tests run in one project only) |
| `node scripts/layout-check.mjs` | 56 of 56 PASS | Passed |
| `NQ_BROWSER=edge node scripts/layout-check.mjs` | 56 of 56 PASS | Passed |
| `node scripts/persistence-check.mjs` | 7 of 7 PASS | Passed |
| `npm run release` | 8 of 8 PASS | Passed |
| `npm audit` | 0 vulnerabilities | Passed |
| Rebuild from the submission files, in a new empty folder (`npm ci`, build, typecheck, Vitest, xUnit, Playwright on Chromium and Pixel 7, persistence, release) | All passed: 393 Vitest, 219 xUnit, 96 Playwright (10 skipped by design), persistence 7 of 7, release 8 of 8 ([log](docs/logs/rebuild-check.txt)) | Passed |
| `npm run test:e2e:dotnet` | Stopped before any test ran: "An Application Control policy has blocked this file" | **Blocked** |
| `dotnet run --project dotnet/NumberQuest.Api` | Could not start, same reason | **Blocked** |
| Node vs .NET response comparison | Script not written; needs the .NET server | **Not run** |
| Firefox | Not installed on this machine | **Not run** |

The Windows policy was not changed or worked around.

## Docker build and container check

**Result.** The GitHub Actions workflow **Number Quest Docker Build** succeeded on commit `1503816` ("Fixed container access"). Workflow run: <https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273>. The workflow file is `.github/workflows/docker-build.yml` and the image is described by `Dockerfile`.

What the workflow does, and the result of the successful run:

| Step | What it does | Result |
| --- | --- | --- |
| Install, build, unit tests | `npm ci`, `npm run build`, `npx vitest run` on the GitHub runner (Node 22) | Passed |
| Docker image build | `docker build -t number-quest:latest .` (Node 22 image, builds the TypeScript, starts `node dist/server/main.js`) | Passed |
| Start the container | Runs the image with port 3000 published on the runner's `127.0.0.1` | Passed |
| `GET /healthz` | Waits up to 15 tries, then requests it | Passed |
| `GET /` | Requests the game page | Passed |
| `GET /api/game-config` | Requests the game settings | Passed |

Each request uses `curl --fail`, so an error response would have failed the job. Because the job succeeded, all three requests returned a success status.

**Earlier container networking failure and its fix.** An earlier run built the image but failed the container check. Inside the container the server listened only on `127.0.0.1`, so the published port could not reach it. The fix, in commit `1503816`, adds `ENV HOST=0.0.0.0` to the `Dockerfile`. The server code already read the `HOST` setting, so no application code was changed. Running locally without `HOST` still listens on `127.0.0.1`.

**Not recorded or not verified.**

- The link and commit of the earlier failed run were not recorded here.
- The response bodies, the run date and duration, and the number of Vitest tests were not copied from this run. The run page is the record. Run #5 (next section) repeated the same Docker steps on commit `817f86d` and passed again, and its results are recorded there.
- Whether players and history survive a container restart: **not verified**. The `Dockerfile` has no volume, so data stays inside the container.
- No game play, browser tests or persistence check were run inside the container.
- Kubernetes is covered in the next section. Argo CD / GitOps are incomplete. The .NET server was not put in a container, and .NET browser integration is still unverified.

## Kubernetes check

**Result.** The GitHub Actions workflow **Number Quest Docker Build** succeeded, including the Kubernetes check. It was run #5, started by hand on branch `main`. The tested commit is `817f86d` ("Added Kubernetes checks"); the checkout step logged its full ID, `817f86d6020ad84dc542f26c8aaf5bdc3197d6a6`. Workflow run: <https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157>. The Kubernetes files are `k8s/deployment.yaml` and `k8s/service.yaml`, and the steps are in `.github/workflows/docker-build.yml`.

The check runs after the Docker checks, in the same job. What the step logs of run #5 show:

| Step | What it does | Result in run #5 |
| --- | --- | --- |
| Check kind and kubectl | Prints the tool versions | kind v0.33.0 was already on the runner, so the fallback download did not run. kubectl client v1.37.3 |
| Create the cluster | `kind create cluster --name number-quest --wait 120s` makes a temporary Kubernetes cluster inside Docker on the runner | Passed. One control-plane node (image `kindest/node:v1.37.0`) became Ready |
| Load the image | `kind load docker-image number-quest:latest --name number-quest` copies the image built earlier in the same job into the cluster. Nothing is published | Passed |
| Deploy | `kubectl apply -f k8s/` creates the Deployment (1 replica, port 3000, `HOST=0.0.0.0`, readiness probe on `/healthz`) and the Service (port 3000) | Passed. `deployment.apps/number-quest` and `service/number-quest` were created |
| Deployment and Pod ready | `kubectl rollout status deployment/number-quest --timeout=120s` | Passed. The log first shows "0 of 1 updated replicas are available", then "successfully rolled out" |
| Service checks | `kubectl port-forward service/number-quest 8080:3000`, then `curl --fail` on `/healthz`, `/` and `/api/game-config` | Passed. `/healthz` returned `{"status":"ok"}`, `/` returned the game page (12,404 bytes) and `/api/game-config` returned the game settings (1 to 30, five attempts, three hints). The step ended with "Kubernetes checks passed" |
| Logs on failure | Shows Pod details and logs only when a check fails | Skipped, because nothing failed |
| Clean up | Deletes the kind cluster, whatever the result of the run | Ran. The node `number-quest-control-plane` was deleted |

Earlier steps in the same run also passed: `npm ci` (50 packages, 0 vulnerabilities), the TypeScript build, Vitest (393 tests in 9 files), the Docker image build and the three container requests. The container log shows the server listening on `0.0.0.0:3000`.

**Temporary environment.** A GitHub-hosted runner: `ubuntu-latest`, which was Ubuntu 26.04.1 in this run. The one-node kind cluster existed only for the run, and the image was built on the runner and loaded into the cluster. The Deployment uses `imagePullPolicy: Never`, so the Number Quest image is never pulled from a registry, and the workflow has no step that pushes it. No secrets, BP infrastructure or classroom cluster were used. After the job, the runner and the cluster are gone.

**What the Service check shows.** `kubectl port-forward service/number-quest` used the Service's selector and port 3000 to reach the ready Pod, and the three requests were answered. The port-forward connects to the Pod directly through the Kubernetes API, so traffic through the Service's cluster IP (for example from another Pod), a NodePort, a LoadBalancer or an Ingress was not tested.

**Not recorded or not verified.**

- The Pod's own log was not printed, because that step only runs when a check fails. The container log mentioned above is from the container started directly on the runner, not from the Pod.
- No gameplay, browser tests or persistence check were run in the cluster. Only the three requests above were made.
- **Incomplete: Argo CD / GitOps.** Nothing was set up.
- **Incomplete: Kubernetes persistent storage and recovery.** No volume is defined, so data is written inside the Pod's container and is lost if the Pod is deleted or recreated. No restart or recovery test was run.
- **Incomplete: .NET browser integration.** The .NET server was not put in the cluster, and the full game through .NET in a browser is still unverified because Windows Application Control blocks the .NET executable.
- This is a temporary test cluster on a GitHub runner, not a real or shared Kubernetes environment.

## Screenshots

All are real screenshots of the running game, taken by `node scripts/capture-evidence.mjs`. A test server with a fixed secret (14) was used so that winning and losing could be shown; the normal-server picture uses a random secret. Test data was in memory or in a temporary folder, never in `data/`.

| File | Shows |
| --- | --- |
| [01-welcome.png](docs/screenshots/01-welcome.png) | Welcome screen, rules and name form |
| [02-gameplay.png](docs/screenshots/02-gameplay.png) | Main play interface at the start of a round |
| [03-higher-lower-feedback.png](docs/screenshots/03-higher-lower-feedback.png) | "Too low" and "Too high" feedback, narrowed range |
| [04-hints.png](docs/screenshots/04-hints.png) | All three maths hints used |
| [05-suggest-next-guess.png](docs/screenshots/05-suggest-next-guess.png) | A suggestion ("Suggested guess: 15") |
| [06-win.png](docs/screenshots/06-win.png) | Winning screen |
| [07-lose.png](docs/screenshots/07-lose.png) | Losing screen (Game Over, number revealed) |
| [08-player-history.png](docs/screenshots/08-player-history.png) | Player game history with totals and win rate |
| [09-test-results.png](docs/screenshots/09-test-results.png) | The Playwright report: 139 passed, 0 failed, 20 skipped |
| [10-application-running.png](docs/screenshots/10-application-running.png) | The game served by the normal server (`node dist/server/main.js`) on 127.0.0.1 |
| [11-mobile-play.png](docs/screenshots/11-mobile-play.png), [12-mobile-hints-and-suggestion.png](docs/screenshots/12-mobile-hints-and-suggestion.png), [13-mobile-history.png](docs/screenshots/13-mobile-history.png) | The three tabs on a phone-sized screen (Pixel 7) |

The server's own start-up lines for picture 10 are in [docs/logs/server-start.txt](docs/logs/server-start.txt). Terminal windows were not photographed; the text logs in `docs/logs/` are the record of command output, and picture 09 is the only rendering of a test result.

## Defects found and fixed

Each was found by a test or a check and fixed. Details are in [docs/testing.md](docs/testing.md).

1. Config error message lost for non-JSON error bodies, and "progress kept" shown when no round existed.
2. Focus did not move to the guess box after Start (focus was called on a disabled element).
3. A test expected the wrong range ("14" instead of "14–18"); the test was corrected, not the code.
4. A test race hidden by placeholder text in the HTML.
5. A Vitest pool problem on Node 26.13.1, fixed with `pool: 'vmThreads'`.
6. The brief's page text contained the word "secret", which a security test caught; the text was changed, not the test.
7. Six layout problems found by the layout check (for example a finished round overflowing the play panel).
8. The first Suggest Next Guess button made the 768 × 1024 layout scroll; it was moved into the Hints title row.
9. During final review, the documents still said P3–P5 were "not started" and that the folder was not a git repository. They were corrected.
10. Windows sometimes reported `EBUSY` when Playwright deleted trace files after a passing test (one earlier run). It did not appear in the final run.

The restart-persistence check is `scripts/persistence-check.mjs`.

## Academy criteria status

Number Quest is a **proposed alternative game**. No facilitator approval has been sought or recorded, and no academy fixture or adapter was available. Nothing below should be read as academy completion.

| Project | Status | Notes |
| --- | --- | --- |
| P1 foundation | **Not verified / needs approval** | The page, API and `/healthz` work locally, with a local release and checksums. A Docker image builds and passes a basic container check in GitHub Actions, and a minimal Kubernetes Deployment and Service pass a check on a temporary kind cluster. Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete. |
| W2.10 planning | **Proposed / not verified** | The game contract, invalid-action examples and acceptance path are in `docs/game-design.md` and `docs/testing.md`. Not reviewed by a facilitator. |
| P2 TypeScript | **Proposed / not verified** | Typed models, pure rules, browser lifecycle, API errors, regression tests, events and a local release are built and tested. The treasure/range fixtures were not available and do not validate this game. |
| P3 contextual hints | **Partly built / not approved** | Suggest Next Guess is built and tested, with validation, a fallback, a timeout and outdated-answer handling. It uses a local service, not an academy adapter. The three maths hints are core features, not P3. |
| P4 C# engine | **Built / not verified against academy fixtures** | The C# engine passes the project's shared test cases with the same results as TypeScript (219 xUnit tests). |
| P5 integrated game | **Incomplete** | The .NET API and SQLite connection are built and tested in process. The full game through .NET in a browser is unverified because the executable is blocked. |

## Known limitations

- The Node.js application works locally. It has not been deployed.
- The C# engine and .NET API are implemented and unit-tested. Windows Application Control blocks the .NET API executable, so full browser integration through .NET is unverified.
- Firefox was not tested.
- The Docker image and a minimal Kubernetes Deployment were checked in GitHub Actions only, on a temporary kind cluster. Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete, and keeping data across container restarts is not verified.
- Sessions are in one JSON file, never expire, and suit one local process. The event log is in memory only.
- There are no accounts. A name is a display name only.
- Suggest Next Guess has no external service. Its timeout and failure handling are tested with stand-in services.

## Missing evidence and open submission items

- The real learner ID (this file has a placeholder).
- The learner's own assessment answers (a separate document). The reflection is in [reflection.md](reflection.md).
- Facilitator approval for the alternative game, and any academy fixtures or adapter.
- The game running through the .NET server in a browser (blocked by Windows Application Control).
- Testing in Firefox.
- Screenshots of terminal windows (only text logs and the Playwright report picture exist).
- Argo CD / GitOps deployment evidence, and Kubernetes persistent storage and recovery evidence (P1). The Docker and Kubernetes check evidence is in the sections above.
