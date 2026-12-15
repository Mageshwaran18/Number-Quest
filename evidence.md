# Evidence

Learner ID: `LEARNER-SYNTHETIC-001` (synthetic placeholder; replace with the real ID if the academy requires one)

This file records what was built, what was tested, what the results were, and what is still open. It is not the learner's own reflection or assessment answers, which belong in separate documents. The reflection is in [reflection.md](reflection.md).

## Summary

| Area | Status |
| --- | --- |
| Number Quest game (Node.js, TypeScript, SQLite) | Rebuilt as a three-screen game (Welcome, Home, Play). Built, tested and working locally |
| Missed-clue rule, points and streaks | Built on the Node server and in the browser; tested |
| Dark and light themes | Built. A script measures the painted text of 16 screen states in both themes against WCAG AA |
| Suggest Next Guess | Built on the Node server and in the browser; tested |
| C# game engine | Built; passes the shared test cases with the same results as TypeScript. It does not have the new rules |
| ASP.NET Core API | Built; tested inside the test process only. It does not have the new features. **Not run as a server: Windows Application Control blocks it** |
| Full game through .NET in a browser | **Incomplete** (not verified: Windows Application Control blocks the .NET server) |
| Firefox, Safari, a real phone, a real screen reader | **Not tested** |
| Docker: the earlier single-stage image | Built and verified using GitHub Actions on commit `1503816`. See [Docker build and container check](#docker-build-and-container-check) |
| Docker: the two-stage image and `docker-compose.yml` | Written, **not built** (Docker is not installed on this machine). The GitHub Actions workflow on the new image: **Pending** |
| Data kept across container restarts | **Not verified** |
| Kubernetes (minimal Deployment and Service on a temporary kind cluster) | Verified using GitHub Actions (run #5, commit `817f86d`). See [Kubernetes check](#kubernetes-check) |
| Argo CD / GitOps | **Incomplete** |
| Kubernetes persistent storage and recovery | **Incomplete** |
| Deployment | None. The container and the Kubernetes Deployment were only run as tests inside GitHub Actions |

## Starting point

There was no academy starter code, no treasure or target-range routes, no fixtures, no C# projects and no git repository. Nothing supplied was modified or replaced.

## What was built

- **Game:** a hidden number from 1 to 30, five lives, higher or lower feedback and three maths hints. The range and attempts were changed from the brief's 1–20 and six at the learner's request (D13). A guess that an earlier clue had already ruled out is a **missed clue**: it is accepted, costs a life and 10 points, and names the clue it contradicts (D32). A win scores 50 + 20 per life left + 10 per unused hint − 10 per missed clue (at least 10), a loss scores 5, and a streak counts wins in a row (D33).
- **Backend:** a Node `http` server in TypeScript that owns the secret, validates every request and keeps rounds in progress in a JSON file. The history reply now carries points and streaks.
- **Database:** players and finished games in SQLite (`node:sqlite`), with migrations. The rebuild added no column and no migration: points and streaks are worked out from the rows that were already there. See [docs/database.md](docs/database.md).
- **Frontend:** three screens at `#/` (Welcome), `#/home` and `#/play`, built from small TypeScript modules without a framework, bundler or library (D27, D29). A dark and a light theme come from CSS custom properties (D28). Avatars, icons, hearts, charts and confetti are inline SVG, CSS and one small canvas, so the Content-Security-Policy is unchanged (D35). See [docs/ui-design.md](docs/ui-design.md).
- **Suggest Next Guess:** a read-only route and a button. The server checks the answer and uses a fallback if the service fails, is slow or answers badly.
- **C# / .NET:** an engine, an ASP.NET Core API using the same SQLite file, and xUnit tests. They were left as they were and do not include the new features (D39). See [docs/dotnet.md](docs/dotnet.md).
- **Container:** a two-stage Dockerfile whose runtime stage holds only `dist/` and `public/` and runs as a non-root user, and a `docker-compose.yml` with port 3000, a named volume on `/app/data` and a health check (D38).
- **Tests and checks:** Vitest, Playwright, xUnit, a shared test-case file used by both TypeScript and C#, and scripts for contrast, layout, the container's file layout, persistence, release and screenshots.

## How it was developed

The first eight steps happened on 2026-12-11 and built the single-page game. The rebuild followed on 2026-12-15.

1. The Node/TypeScript game.
2. Range 1–30 and five attempts (D13). Every expected test value was worked out again by hand.
3. SQLite players and game history (D14–D18). Baseline before: 149 unit and 28 browser tests; the 149 passed unchanged afterwards.
4. Play Again reloads the page and asks for the next player's name (D19, since reversed by D31).
5. The Sumi Ink redesign from the learner's brief (D20, D21, since replaced by D28).
6. The three-panel, no-scrolling layout from the learner's hand drawing (D22, since replaced).
7. The C# engine and .NET API, SQLite for .NET, and Suggest Next Guess (D23–D25).
8. Suggest Next Guess for the Node server (D26), Edge testing, and the first documentation.
9. The multi-page rebuild from the learner's brief (D27 to D45). The rules came first (missed clue, points, streaks) with their tests, then the client was split into modules, then the three screens and both themes, then the browser tests and the contrast, layout and runtime scripts.
10. Screenshots at five sizes in both themes were taken for every screen and for the win and loss states, and each was looked at. The problems that showed up (a reaction card that moved the board between guesses, a Warm chip that made the phone screen too tall) were fixed and the pictures taken again.
11. A last review of the code, the tests and the documents found the problems listed as items 13 to 28 in [docs/testing.md](docs/testing.md#defects-found-while-building-and-testing). Each was fixed and has a test.
12. The first full run of the browser tests after those fixes had 7 failures in three tests: a step back that was taken more than once, an outdated test (items 29 and 30 in docs/testing.md) and a test of the backdrop picture in Edge. The second run had 2 failures, both in Edge, and showed that the backdrop tests read the picture in a way Edge answers differently the first time (item 33). Each time the causes were fixed and the whole run was repeated from the start; the results below are from the third run.
13. A last read of the code, the tests and the documents, between the second and the third run, found the items 34 to 41 in [docs/testing.md](docs/testing.md#defects-found-while-building-and-testing): a question about leaving a round that could outlive the round, two cases in which the Back and Forward buttons did less than they should, a name cleaned in the wrong order, a missing colour on the welcome backdrop, two tests that could pass without testing anything, a measurement that could fail by chance and about twenty sentences in the documents that did not match the code. Each was corrected.

## Final verification results

Run on 2026-12-15 on Windows 11 Enterprise, Node 26.13.1, npm 11.20.0, .NET SDK 10.0.405, Playwright 1.66. The output of each command is saved in [docs/logs/](docs/logs/). Details are in [docs/testing.md](docs/testing.md#verification-of-the-multi-page-rebuild).

| Check | Result | Status |
| --- | --- | --- |
| `npm run build` | exit 0 | Passed |
| `npm run typecheck` | exit 0 | Passed |
| `npm test` (Vitest) | 2,412 passed in 16 files, 0 failed | Passed |
| `npm run test:dotnet` | 221 passed, 0 failed | Passed |
| `NQ_EDGE=1 npx playwright test` (Chromium, Pixel 7, Edge) | 847 passed, 2 skipped, 0 failed (3 profiles × 283 tests) | Passed |
| same run | 2 skipped | Skipped by design (two tests hover with a mouse, which the Pixel 7 profile does not have) |
| `npm run check:layout` | 224 of 224 PASS | Passed |
| `NQ_BROWSER=edge npm run check:layout` | 224 of 224 PASS | Passed |
| `npm run check:contrast` | 48 colour pairs per theme meet their limit; 1,203 pieces of painted text per theme in 32 screen states, none failing | Passed |
| `npm run check:runtime` | 34 of 34 PASS | Passed |
| `node scripts/persistence-check.mjs` | 7 of 7 PASS | Passed |
| `npm run release` | 8 of 8 PASS | Passed |
| `node scripts/screenshots.mjs` | 112 pictures, none scrolls sideways | Passed |
| `docker compose up --build` | Docker is not installed on this machine | **Not run** |
| The GitHub Actions workflow on the two-stage image | It starts only by hand | **Pending** |
| Vitest on Node 22 (the version the workflow uses) | This machine has Node 26.13.1 | **Not run** |
| `npm audit`, `npm ci` | No dependency was added or changed, and both need the network. [audit.txt](docs/logs/audit.txt) and [rebuild-check.txt](docs/logs/rebuild-check.txt) are from the single-page run of 2026-12-11 | **Not run** |
| `npm run test:e2e:dotnet` | Stopped before any test ran: "An Application Control policy has blocked this file" | **Blocked** |
| `dotnet run --project dotnet/NumberQuest.Api` | Could not start, same reason | **Blocked** |
| Node vs .NET response comparison | Script not written; needs the .NET server | **Not run** |
| Firefox, Safari, a real phone, a real screen reader | Not available here | **Not run** |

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

All are real screenshots of the running game, taken by `node scripts/capture-evidence.mjs`. A test server with a fixed secret (14) was used so that winning and losing could be shown; the normal-server picture uses a random secret. Test data was in memory or in a temporary folder, never in `data/`. The pictures are 1366 × 768 on a dark theme unless the name says otherwise, except the Home pictures 12, 15 and 19, which show the whole page and are taller, and the test report 09, which was opened in a light browser window.

| File | Shows |
| --- | --- |
| [01-welcome.png](docs/screenshots/01-welcome.png) | Welcome: title, name field, the avatar picker and **Let's play** |
| [02-home-new-player.png](docs/screenshots/02-home-new-player.png) | Home for a new player: "Your story starts with one guess" and the highlighted **Play** |
| [03-play-start.png](docs/screenshots/03-play-start.png) | A fresh round: five hearts, the full range, the tile board |
| [04-higher-lower-feedback.png](docs/screenshots/04-higher-lower-feedback.png) | After two guesses: the reaction, the narrowed range bar, ruled-out tiles struck through, ↑ and ↓ markers |
| [05-missed-clue.png](docs/screenshots/05-missed-clue.png) | A missed clue: it names the clue it contradicts and says it cost a heart |
| [06-hints.png](docs/screenshots/06-hints.png) | The hint sheet with the three cards, one of them flipped |
| [07-suggestion.png](docs/screenshots/07-suggestion.png) | A suggested tile with its amber outline and the "Try" chip |
| [08-win.png](docs/screenshots/08-win.png) | A win: the number, the points with their breakdown and the streak |
| [09-test-results.png](docs/screenshots/09-test-results.png) | The Playwright report of the final run |
| [10-application-running.png](docs/screenshots/10-application-running.png) | The game served by the normal server (`node dist/server/main.js`) on 127.0.0.1 |
| [11-loss.png](docs/screenshots/11-loss.png) | A loss: the number revealed gently, "this is what you'd have needed", the number marked on the board |
| [12-home-dashboard.png](docs/screenshots/12-home-dashboard.png) | Home for a returning player: six stat tiles, the points chart, the win/loss ring and recent games |
| [13-light-welcome.png](docs/screenshots/13-light-welcome.png), [14-light-play.png](docs/screenshots/14-light-play.png), [15-light-home-dashboard.png](docs/screenshots/15-light-home-dashboard.png) | The same screens in the light theme |
| [16-mobile-play.png](docs/screenshots/16-mobile-play.png), [17-mobile-hints.png](docs/screenshots/17-mobile-hints.png), [18-mobile-win.png](docs/screenshots/18-mobile-win.png), [19-mobile-home.png](docs/screenshots/19-mobile-home.png) | A 390 × 844 phone: play, the hint sheet as a bottom sheet, a win and Home |
| [20-leave-round-question.png](docs/screenshots/20-leave-round-question.png) | "Your current round won't be saved" with **Leave round** and **Keep playing** |
| [21-connection-banner.png](docs/screenshots/21-connection-banner.png) | A lost connection: the banner with **Retry**, the round still on screen |
| [22-countdown.png](docs/screenshots/22-countdown.png) | The 3-2-1-GO countdown, caught on a numeral |
| [23-win-confetti.png](docs/screenshots/23-win-confetti.png) | A moment in the win: confetti in the air and the points still counting up |

[docs/screenshots/matrix/](docs/screenshots/matrix/) holds the full set, in both themes (112 pictures): eight screens and states at 360 × 740, 390 × 844, 768 × 1024, 1366 × 768 and 1920 × 1080, and eight more states (the countdown, a name error, a missed clue, a repeated guess, a Warm answer, a suggestion, the leave question, the offline banner) at 390 × 844 and 1366 × 768. The reduced-motion version of the set was looked through and is not committed.

The server's own start-up lines for picture 10 are in [docs/logs/server-start.txt](docs/logs/server-start.txt). Terminal windows were not photographed; the text logs in `docs/logs/` are the record of command output, and picture 09 is the only rendering of a test result.

## Defects found and fixed

Each was found by a test, a check, a screenshot or a read-through of the code, and fixed. Details are in [docs/testing.md](docs/testing.md#defects-found-while-building-and-testing).

**The single-page version (2026-12-11):**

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

**The multi-page rebuild (2026-12-15), 41 items in [docs/testing.md](docs/testing.md#defects-found-while-building-and-testing).** The ones a player or an operator would have felt:

- When the server had lost the round during a guess, the page could end on a blank page, because the router stepped back through the browser's history more than once.
- A question about leaving a round could be answered after the round had been lost, which left the address bar showing Play over the Home screen.
- Back and Forward rebuilt the screen that was already showing, so a half-typed name on the welcome screen was lost.
- A request address such as `//` or `//[` stopped the server. It is now a 400, and an error that nothing caught ends one request, not the process.
- After Home, Play and the in-app **Home** button, the browser's Back button seemed to do nothing, because of a dead history entry.
- The keyboard focus fell to the page when the banner's **Retry** or **Dismiss**, or a paging button, switched itself off.
- A heart's break animation was cancelled by the next redraw; the Home numbers jumped instead of counting up.
- A name pasted with an invisible mark was a different player from the same name typed by hand.
- A database that had been replaced under an open tab produced a "try again" that could never work; the page now signs out and asks for the name again.
- A request that never got an answer left the page busy for ever; every request now gives up after 15 seconds.
- Two rounds finished in the same millisecond could be listed in the wrong order.
- Layout problems found by the layout check and the screenshots: the Warm chip made the phone play screen too tall, and the reaction card moved the board between guesses.

The restart-persistence check is `scripts/persistence-check.mjs`.

## Academy criteria status

Number Quest is a **proposed alternative game**. No facilitator approval has been sought or recorded, and no academy fixture or adapter was available. Nothing below should be read as academy completion.

| Project | Status | Notes |
| --- | --- | --- |
| P1 foundation | **Not verified / needs approval** | The page, API and `/healthz` work locally, with a local release and checksums. The earlier single-stage Docker image builds and passes a basic container check in GitHub Actions, and a minimal Kubernetes Deployment and Service pass a check on a temporary kind cluster; the two-stage image has not been built. Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete. |
| W2.10 planning | **Proposed / not verified** | The game contract, invalid-action examples and acceptance path are in `docs/game-design.md` and `docs/testing.md`. Not reviewed by a facilitator. |
| P2 TypeScript | **Proposed / not verified** | Typed models, pure rules, browser lifecycle, API errors, regression tests, events and a local release are built and tested. The treasure/range fixtures were not available and do not validate this game. |
| P3 contextual hints | **Partly built / not approved** | Suggest Next Guess is built and tested, with validation, a fallback, a timeout and outdated-answer handling. It uses a local service, not an academy adapter. The three maths hints are core features, not P3. |
| P4 C# engine | **Built / not verified against academy fixtures** | The C# engine passes the project's shared test cases with the same results as TypeScript (221 xUnit tests). |
| P5 integrated game | **Incomplete** | The .NET API and SQLite connection are built and tested in process. The full game through .NET in a browser is unverified because the executable is blocked. |

## Known limitations

- The Node.js application works locally. It has not been deployed.
- The C# engine and .NET API are implemented and unit-tested. They do not include the missed-clue rule, points or streaks. Windows Application Control blocks the .NET API executable, so full browser integration through .NET is unverified.
- Firefox and Safari were not tested, nor was a real phone or a real screen reader. The phone tests use Chromium with a Pixel 7 profile.
- The earlier single-stage Docker image and a minimal Kubernetes Deployment were checked in GitHub Actions only, on a temporary kind cluster. The two-stage image and `docker-compose.yml` have not been built, because Docker is not installed on the development machine. Argo CD / GitOps and Kubernetes persistent storage and recovery are incomplete, and keeping data across container restarts is not verified.
- The workflow runs Vitest on Node 22; the tests were run here on Node 26.13.1 only.
- On a phone shorter than 740 pixels (for example 375 × 667) the Play screen scrolls. Phones show "Warm" without the "within 3" that wider screens add.
- The wording of each reaction is picked at random, so the browser tests check roles and states, not sentences.
- Sessions are in one JSON file, never expire and are never removed, and suit one local process. The event log is in memory only and capped.
- There are no accounts. A name is a display name only.
- Suggest Next Guess has no external service. Its timeout and failure handling are tested with stand-in services.

## Missing evidence and open submission items

- The real learner ID (this file has a placeholder).
- The learner's own assessment answers (a separate document). The reflection is in [reflection.md](reflection.md).
- Facilitator approval for the alternative game, and any academy fixtures or adapter.
- The game running through the .NET server in a browser (blocked by Windows Application Control).
- `docker compose up --build`, and the GitHub Actions workflow run on the two-stage image (the workflow starts only by hand).
- Testing in Firefox and Safari, on a real phone and with a real screen reader.
- Screenshots of terminal windows (only text logs and the Playwright report picture exist).
- Argo CD / GitOps deployment evidence, and Kubernetes persistent storage and recovery evidence (P1). The Docker and Kubernetes check evidence is in the sections above.

