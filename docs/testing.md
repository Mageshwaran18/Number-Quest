# Testing

The latest verified results are in [Final verification](#final-verification-submission-run), [Docker build and container check](#docker-build-and-container-check) and [Kubernetes check](#kubernetes-check), straight below. Sections titled "Earlier run" are older results from during development. Their numbers can differ from the final run because tests were added over time. They are kept as a record and are replaced by the final run.

## Final verification (submission run)

Run on 2026-12-11, Windows 11 Enterprise, Node 26.13.1, npm 11.20.0, .NET SDK 10.0.405, Playwright 1.66 (Chromium and the installed Microsoft Edge). The output of each command is saved in [logs/](logs/).

**Status key:** Passed = ran and succeeded. Failed = ran and failed. Skipped = deliberately not run by the test itself. Blocked = could not be run because of the machine. Not run = no run was made.

| Check | Command | Result | Status | Log |
| --- | --- | --- | --- | --- |
| Build | `npm run build` | exit 0 | Passed | [build.txt](logs/build.txt) |
| Type check | `npm run typecheck` | exit 0 | Passed | [typecheck.txt](logs/typecheck.txt) |
| Unit and API tests | `npx vitest run` | 9 files, 393 tests passed, 0 failed | Passed | [vitest.txt](logs/vitest.txt) |
| C# tests | `dotnet test dotnet/NumberQuest.slnx` | 219 passed, 0 failed, 0 skipped | Passed | [dotnet-test.txt](logs/dotnet-test.txt) |
| Browser tests | `NQ_EDGE=1 npx playwright test` | 139 passed, 0 failed, 0 flaky | Passed | [playwright.txt](logs/playwright.txt) |
| Browser tests, skipped part | same run | 20 skipped | Skipped by design | same |
| Layout, Chromium | `node scripts/layout-check.mjs` | 56 of 56 PASS at 5 sizes | Passed | [layout-check.txt](logs/layout-check.txt) |
| Layout, Edge | `NQ_BROWSER=edge node scripts/layout-check.mjs` | 56 of 56 PASS | Passed | [layout-check-edge.txt](logs/layout-check-edge.txt) |
| Persistence across a restart | `node scripts/persistence-check.mjs` | 7 of 7 PASS | Passed | [persistence-check.txt](logs/persistence-check.txt) |
| Release smoke test | `npm run release` | 8 of 8 PASS | Passed | [release.txt](logs/release.txt) |
| Dependency audit | `npm audit` | 0 vulnerabilities | Passed | [audit.txt](logs/audit.txt) |
| Rebuild from the submission files | Files copied to a new empty folder, then `npm ci`, build, typecheck, Vitest, `dotnet test`, Playwright (Chromium and Pixel 7), persistence check, release | `npm ci` exit 0 (0 vulnerabilities); build and typecheck exit 0; Vitest 393 passed; xUnit 219 passed; Playwright 96 passed, 10 skipped by design, 0 failed; persistence 7 of 7; release 8 of 8 | Passed | [rebuild-check.txt](logs/rebuild-check.txt) |
| Browser tests through .NET | `npm run test:e2e:dotnet` | Stopped before any test ran | **Blocked** | see below |
| Real .NET server | `dotnet run --project dotnet/NumberQuest.Api` | Could not start | **Blocked** | see below |
| Node vs .NET response comparison | (script not written) | Needs the .NET server | **Not run** | |
| Firefox | | Not installed on this machine | **Not run** | |

**The 20 skipped tests.** `layout.spec.ts` has 10 tests. They set their own screen sizes, so they run only in the desktop Chromium project and are skipped in the Pixel 7 and Edge projects (10 × 2 = 20).

**What the browser tests cover.** Starting a game, wrong and right guesses, winning (including on the last attempt), losing and seeing the number, Play Again and New Game, all three hints, rejected input costing no attempt, usernames (matching ignores case, invalid names refused), saved history with statistics and paging, the event log, failure handling, Suggest Next Guess (real answers, failures, timeouts, outdated answers), and the layouts without scrolling or clipping.

**Another run, earlier the same day.** `npx playwright test --repeat-each=2` gave 192 passed, 0 failed, 20 skipped, with the same source code. It was not repeated for the final run.

**What "Blocked" means here.** Starting the .NET server stopped with this message from Windows (paths shortened):

```text
An error occurred trying to start process '...\dotnet\NumberQuest.Api\bin\Debug\net10.0\NumberQuest.Api.exe' ...
An Application Control policy has blocked this file.
```

The policy was not changed or worked around. The C# API is tested inside the xUnit test process instead (219 tests), but that is not the same as running the server and using it from the browser. The full game through .NET is **unverified**, so .NET browser integration is **incomplete**.

**Screenshots.** The screenshots in [screenshots/](screenshots/) are real captures of the game, taken by `scripts/capture-evidence.mjs`. `09-test-results.png` is the Playwright report from the run above (139 passed, 0 failed, 20 skipped). See [../evidence.md](../evidence.md#screenshots).

## Docker build and container check

Run in GitHub Actions on commit `1503816` ("Fixed container access"). Evidence: [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273). The workflow file is `.github/workflows/docker-build.yml`. It runs only when started by hand (see [How to run the tests](#how-to-run-the-tests)).

| Check | What was run | Status |
| --- | --- | --- |
| Install, build, unit tests | `npm ci`, `npm run build`, `npx vitest run` on the runner | Passed |
| Docker image | `docker build -t number-quest:latest .` | Passed |
| Container health | `GET http://127.0.0.1:3000/healthz` | Passed |
| Game page | `GET http://127.0.0.1:3000/` | Passed |
| Game settings | `GET http://127.0.0.1:3000/api/game-config` | Passed |

The status comes from the run succeeding. Each request uses `curl --fail`, so an error response would have failed the job. The response bodies, the run date and the number of Vitest tests of that run were not copied here, so they are **unverified** in this repository; the run page is the record. Run #5 (next section) repeated the same Docker steps and passed again, and its results are recorded there.

**Earlier failure.** An earlier run failed the container check because the server inside the container listened only on `127.0.0.1`. Commit `1503816` adds `ENV HOST=0.0.0.0` to the `Dockerfile`; the server code and the local default (`127.0.0.1`) did not change. The link to the failed run was not recorded.

**Not covered.** No gameplay, browser tests or restart check were run inside the container, so keeping data across container restarts is **not verified**. Kubernetes is covered in the next section. Argo CD / GitOps are incomplete.

## Kubernetes check

Run in GitHub Actions: run #5, started by hand, on commit `817f86d` ("Added Kubernetes checks"). Evidence: [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/49273382157). It is the same workflow file, `.github/workflows/docker-build.yml`, which runs the Kubernetes steps after the Docker checks. The Kubernetes files are `k8s/deployment.yaml` and `k8s/service.yaml`. The results below come from the step logs of that run.

| Check | What was run | Result in run #5 |
| --- | --- | --- |
| Tools | `kind version`, `kubectl version --client` | kind v0.33.0 (already on the runner, so nothing was downloaded), kubectl client v1.37.3 |
| Temporary cluster | `kind create cluster --name number-quest --wait 120s` | Passed. One control-plane node (image `kindest/node:v1.37.0`) became Ready |
| Image into the cluster | `kind load docker-image number-quest:latest --name number-quest` | Passed |
| Deploy | `kubectl apply -f k8s/` (1 replica, port 3000, `HOST=0.0.0.0`) | Passed. The Deployment and the Service were created |
| Deployment and Pod ready | `kubectl rollout status deployment/number-quest --timeout=120s` | Passed. The log first shows "0 of 1 updated replicas are available", then "successfully rolled out" |
| Service: health | `GET /healthz` through `kubectl port-forward service/number-quest 8080:3000` | Passed. Returned `{"status":"ok"}` |
| Service: game page | `GET /` through the same port-forward | Passed. Returned the page (12,404 bytes) |
| Service: game settings | `GET /api/game-config` through the same port-forward | Passed. Returned the settings (1 to 30, five attempts, three hints) |
| Pod logs on failure | Runs only if a check fails | Skipped, because nothing failed |
| Clean up | `kind delete cluster --name number-quest`, whatever the result | Ran. The node `number-quest-control-plane` was deleted |

**Environment.** A GitHub-hosted `ubuntu-latest` runner, which was Ubuntu 26.04.1 in this run. The cluster was temporary: it was created on the runner for this run, the image was never pushed to a registry, and nothing was deployed to BP infrastructure. The earlier steps of the same run passed too: `npm ci`, the build, Vitest (393 tests in 9 files), the Docker image and the three container requests.

The Pod's own log was not printed, because that step only runs when a check fails.

**What the Service check shows.** `kubectl port-forward` used the Service's selector and port 3000 to reach the ready Pod, and the three requests were answered. It connects to the Pod directly through the Kubernetes API, so traffic through the Service's cluster IP (for example from another Pod), a NodePort, a LoadBalancer or an Ingress was not tested.

**Incomplete.** Argo CD / GitOps. Kubernetes persistent storage and recovery: no volume is defined, so data is lost if the Pod is deleted, and no recovery test was run. .NET browser integration: the .NET server was not put in the cluster, and its browser tests are blocked by Windows Application Control. No gameplay or browser tests were run in the cluster.

## How to run the tests

All commands run from the repository root.

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` over `src/` |
| `npm test` | Vitest: `tests/unit/**/*.test.ts` (rules, shared fixture, session/telemetry/persistence, HTTP, client API, SQLite history) |
| `npm run test:e2e` | Builds, then runs Playwright: `journeys`, `history`, `ui` and `layout` specs in `tests/e2e/`, on desktop Chrome and Pixel 7 profiles (`layout.spec.ts` sets its own viewport sizes and runs in the desktop project only) |
| `npm run test:dotnet` | xUnit tests for the C# engine and API (`dotnet test dotnet/NumberQuest.slnx`). The API is run inside the test process, so no server is started |
| `npm run test:e2e:dotnet` | The Playwright tests against the .NET server. **Blocked on the development machine** (see the Final verification section above) |
| `NQ_EDGE=1 npx playwright test` | Adds a third browser project that uses the installed Microsoft Edge |
| `npm run release` | Builds, packages `release/number-quest-<version>/`, smoke-tests the packaged server |
| GitHub Actions: **Number Quest Docker Build** > **Run workflow** | Installs, builds, runs Vitest, builds the Docker image, starts the container and checks `/healthz`, `/` and `/api/game-config`. Then creates a temporary kind cluster, deploys `k8s/`, and checks the same three URLs through `kubectl port-forward` to the Service |
| `node scripts/persistence-check.mjs` | Starts the real server on temporary files, plays, restarts the process, and compares the active round and the SQLite history |
| `node scripts/screenshots.mjs` | Desktop and mobile screenshots for visual review, to `test-results/screenshots/` |
| `node scripts/capture-evidence.mjs` | The named screenshots in `docs/screenshots/` that are used as evidence |
| `node scripts/layout-check.mjs` | The no-scrolling layout at 1920×1080, 1366×768, 1280×720, 768×1024 and 390×844, in every game state (including a suggestion on screen), with a screenshot of each to `test-results/screenshots/layout/`. `NQ_BROWSER=edge` uses Microsoft Edge |

Expected values in tests are literals worked out from the game contract by hand, not computed by calling the implementation. Randomness is removed by injecting the secret: `fixedSecretProvider`/`sequenceSecretProvider` in unit tests, and `NQ_TEST_SECRET=14` with `NODE_ENV=test` for the browser test server.

## Coverage of the acceptance list

| # | Criterion | Where |
| --- | --- | --- |
| 1 | Secret always 1–30; boundary providers 1 and 30 | `session.test.ts` "random provider…" (5000 draws, all 30 values seen), "the service draws secrets from the configured range 1–30", "boundary provider 1/30", "refuses a provider that returns 0/31/3.5" |
| 2 | Fresh start state | `rules.test.ts` createRound; e2e "welcome screen…" |
| 3 | Lower guess: try higher, interval tightens | `rules.test.ts`; fixture; e2e win journey |
| 4 | Higher guess: try lower, interval tightens | same |
| 5 | Correct guess wins and reveals | `rules.test.ts`; HTTP flow; e2e win journey |
| 6 | Correct last (fifth) guess wins | `rules.test.ts`; fixture "correct guess on the last (fifth) attempt wins" |
| 7 | Fifth wrong guess loses and reveals | `rules.test.ts`; fixture; e2e loss journey |
| 8 | Empty, decimal, text, out-of-range, repeated: rejected, state unchanged | `rules.test.ts` parseGuess (22 rejected inputs, 9 accepted including 21 and 30) and applyGuess; fixture; HTTP status tests; e2e "invalid guesses…" |
| 9 | Hints correct for 1, 2, 3, 5, 14, 15, 20, 21, 25, 29, 30 | `rules.test.ts` hint table; fixture adds 9 and 17 |
| 10 | Hint costs no attempt; repeated or terminal hint rejected | `rules.test.ts` applyHint; fixture; HTTP 409 test |
| 11 | Completed games reject guesses unchanged | `rules.test.ts`; HTTP flow (409 `GAME_OVER`, identical state) |
| 12 | Restart resets everything with a new secret | `session.test.ts` restart (sequence provider 4 then 17); HTTP flow; e2e Play Again |
| 13 | Browser journeys to a win and to a loss | e2e "win journey…", "loss journey…" |
| 14 | Loading, HTTP failure, malformed JSON, unexpected config, failed reload | `client-api.test.ts`; e2e "failure handling" group |
| 15 | Events have run ID, sequence, action, acceptance, safe before/after | `session.test.ts` telemetry; HTTP "records events…"; e2e "event log matches the visible state" |
| 16 | Collector failure does not undo an accepted guess | `session.test.ts` sync throw and async rejection |
| 17 | State after backend restart matches | `session.test.ts` FileRepository; `scripts/persistence-check.mjs` |
| 18 | TypeScript/C# fixture parity | Both test suites read `tests/fixtures/shared-cases.json`: `shared-fixtures.test.ts` (Vitest) and `FixtureTests.cs` (xUnit). Both pass with no rule changes |

Other checks: the secret is absent from playing responses, page HTML and `sessionStorage` (HTTP and e2e); the client ignores extra body fields; path traversal attempts against static files get 404; keyboard-only play works.

## SQLite history: what is tested

| Requirement | Where |
| --- | --- |
| Migrations create the schema, run once, roll back on failure, refuse a newer schema | `history.test.ts` "migrations" |
| Foreign keys and CHECK constraints enforced | `history.test.ts` "enforce foreign keys and CHECK constraints" |
| Username validation (11 accepted incl. `José` with a combining accent, `O'Brien`, `李雷`; 13 rejected incl. SQL-like input) | `history.test.ts` "validateUsername"; HTTP "validates usernames" |
| Player creation and retrieval; case-insensitive returning player | `history.test.ts` "HistoryStore players"; HTTP "creates a player, then recognises the returning player"; e2e "a returning player…" |
| Parameterised SQL (quotes stored exactly) | `history.test.ts` "stores names containing quotes exactly" |
| Completed game stored with every field; nothing stored while active | `history.test.ts` "stores and returns every field"; integration "records a win…", "records a loss"; HTTP "a full game appears in history…" |
| Statistics and ordering (66.7%, null before any game, limit) | `history.test.ts` "computes totals…", "reports a null win percentage…", "limits the listed games…" |
| Duplicate submissions | `history.test.ts` "ignores a duplicate submission"; integration "does not record a game twice…", "if saving the session fails after the history insert…" |
| Database errors | `history.test.ts` "turns driver failures into DatabaseError"; integration "a database failure on the finishing guess…"; HTTP "answers 503 when the database is down…"; e2e "a history failure is reported in the panel…" |
| Persistence after restart | `history.test.ts` "persistence"; HTTP "history is still there after the server restarts…"; `scripts/persistence-check.mjs` (real process) |
| History UI: stats, rows, Win/Loss in words, name required | e2e `history.spec.ts` |

A mutation check removed `ON CONFLICT (id) DO NOTHING` from the insert. The two duplicate-submission tests failed, and restoring the line brought them back to passing.

## Earlier run: SQLite history integration

An earlier run, 2026-12-11, after the SQLite integration (the final run is at the top of this file). Windows 11, Node 26.13.1 (SQLite 3.54.1), Chromium from Playwright 1.66. Logs are in `test-results/logs/`, which is not committed and is regenerated by the commands above.

**Before the integration** (logs in `test-results/logs/pre-sqlite/`): 149 unit tests passed and 28 browser tests passed.

**After the integration:**

| Check | Result | Log |
| --- | --- | --- |
| Typecheck | exit 0 | `typecheck.txt` |
| Unit/HTTP (Vitest 4.1.12) | 7 files, 212 tests passed: the 149 earlier tests, unchanged, plus 63 new | `unit.txt` |
| Browser (Playwright) | 40 passed (20 tests × 2 viewports) | `e2e.txt` |
| Browser, stability | 120 of 120 passed with `--repeat-each=3` | `e2e-repeat.txt` |
| Release smoke test | 8 of 8 PASS (now creates a player and reads history) | `release.txt` |
| Persistence across a real process restart | 7 of 7 PASS | `persistence-check.txt` |
| Database written by the real server | migration 1 applied, `journal_mode = wal`, rows as expected | `db-inspect.txt` |
| `npm audit` | 0 vulnerabilities | `audit.txt` |

The existing browser journeys needed one change: they now type a name before **Start Game**, because a name is required. Their gameplay assertions are unchanged.

## Earlier run: Play Again reload (D19)

Two browser tests were added in `history.spec.ts`. "Play Again reloads the page and asks the next player for their name" marks the `window` object and checks that the mark is gone, so it proves a real reload. It then checks the prompt, the empty and focused name field, the hidden history, that `sessionStorage` no longer holds the old name, and that a second player sees only their own empty history. "reloading the page in the middle of a round still resumes it" checks that only Play Again forgets the player. The win journey and the history test now type a name again after Play Again; their gameplay assertions are unchanged.

Results after that change: typecheck exit 0, 212 unit tests, 44 browser tests (22 × 2 viewports), 132 of 132 with `--repeat-each=3`, release 8 of 8, persistence check 7 of 7.

## Earlier run: Sumi Ink redesign (D20, D21)

The baseline before any redesign change was the result above (logs in `test-results/logs/pre-redesign/`).

**Test expectations changed, and why.** Each is a wording change the UI brief asks for. No gameplay assertion (attempts, range, hints, history rows, statistics) was changed. Each changed line has a comment pointing to [ui-design.md](ui-design.md).

| Test | Old expectation | New expectation | Source in the brief |
| --- | --- | --- | --- |
| `journeys.spec.ts` win journey and invalid-guess test (`#feedback`) | "↑ Try higher", "↓ Try lower" | "↑ Too Low: Try a higher number.", "↓ Too High: Try a lower number." | Feedback examples |
| `journeys.spec.ts` loss journey, `history.spec.ts` history test (heading) | "Out of attempts" | "Game Over" | Losing screen title |
| `client-api.test.ts` `describeView` | "↑ Try higher" | "↑ Too Low: Try a higher number." | Feedback examples |
| `client-api.test.ts` `resultSummary` | title "You won!" / "Out of attempts", no details | "Congratulations! You Won!" / "Game Over", plus attempts used and hints used | Winning and losing screens |

Tests that look for the heading "You won!" still pass unchanged: Playwright matches accessible names case-insensitively as substrings, and "Congratulations! You Won!" contains it. `#result-text` keeps its earlier wording, so those assertions are unchanged too.

**Tests added:** 3 unit tests (all headline texts; server message only before the first guess; description and number words derived from config) and `tests/e2e/ui.spec.ts` with 13 browser tests:
- header contents, and the Game History link scrolling to the history section
- attempt dots following the config
- hint card parts and accessible names
- guess badges
- invalid-input notice under the field
- win screen details and focus
- lose screen
- New Game cancel and accept, and no dialog when there are no guesses
- no horizontal scroll and labelled history cells
- 44px controls
- visible focus ring
- reduced motion

**Problems found during the redesign:**

1. **The existing "secret not exposed" test caught new copy.** The brief's description "Find the secret number…" put the word "secret" into the page, and the test that guards against the secret leaking into the DOM failed. The copy was changed to "hidden number"; the test was not touched.
2. **Hint button accessible name.** A visually hidden span produced "Use Hint : Even or odd", because Chrome adds a space around the absolutely positioned span. It was replaced with an explicit `aria-label` that starts with the visible text. The test that found it was new in this change.
3. **Result card focus ring looked like an error.** Focus moves to the result card so it is announced, and Chrome drew the full vermilion ring around it. The ring was removed from the two non-interactive sections only; this was found by reviewing the screenshots.
4. **Header took three rows on a phone.** Found in the screenshots. It now uses two rows, and the "Playing as" prefix is visually hidden but still read out.
5. **Intermittent `EBUSY` when Playwright cleans up trace files (environment).** In some runs, one to three random tests were reported as failed with `browserContext.close: EBUSY: resource busy or locked, unlink …\traces\screencast\….jpeg`, after all their assertions had passed. A different test hit it each time. With `--trace=off` on the command line, 210 of 210 passed, so it is a Windows file lock on `test-results/` (possibly antivirus or an editor watcher), not an app fault. The config (`trace: 'retain-on-failure'`) was not changed. Logs: `e2e-repeat.txt` (207 passed, 3 EBUSY) and `e2e-repeat-trace-off.txt`.

**Results after the redesign** (2026-12-11):

| Check | Result | Log |
| --- | --- | --- |
| Typecheck | exit 0 | `typecheck.txt` |
| Unit/HTTP | 7 files, 215 passed (212 before, plus 3 new; the expectation changes are listed above) | `unit.txt` |
| Browser (default config) | 70 passed (35 tests × 2 viewports) | `e2e.txt` |
| Browser, `--repeat-each=3` | 207 passed, 3 reported failed by the `EBUSY` trace cleanup only | `e2e-repeat.txt` |
| Browser, `--repeat-each=3 --trace=off` | 210 of 210 passed | `e2e-repeat-trace-off.txt` |
| Release smoke test | 8 of 8 PASS | `release.txt` |
| Persistence across a real restart | 7 of 7 PASS | `persistence-check.txt` |
| Screenshots | 10 written, reviewed on desktop and Pixel 7 | `test-results/screenshots/` |

## Earlier run: three-panel, no-scrolling layout (D22)

Baseline before the change: 215 unit tests and 70 browser tests passing (logs in `test-results/logs/pre-layout/`, screenshots in `test-results/screenshots/pre-layout/`).

**How "no scrolling" is checked.** `tests/e2e/layout.spec.ts` and `scripts/layout-check.mjs` measure three things in the real browser: the document is no taller or wider than the viewport; each visible panel's content fits inside it (`scrollHeight <= clientHeight`, the same sideways); and no element with `overflow: auto`/`scroll` actually scrolls. They do this at the five sizes from the brief. The states checked are:
- welcome
- a round with four guesses, all three hints used and a rejected-guess notice
- a win with eight stored games
- history page 2 (script)
- a loss
- the event log open

On 390 × 844 every tab is checked. The arrangement test checks the drawing's geometry: play left and spanning both rows, hints directly above history, all three panels fully in the viewport.

**New browser tests (`layout.spec.ts`, 10):**
- one per size for every state (5)
- the arrangement at the three-panel sizes
- tabs on a phone: roles, arrow keys, the header link opening History, and tab semantics removed on a wide screen
- history paging: every one of 9 games appears exactly once across the pages, with no overflow on any page
- the event-log dialog: paging, opening on the latest page, Escape closes it
- the error banner floats without moving the panels

**Existing tests changed, and why.** No expected value changed.

| Change | Tests | Reason |
| --- | --- | --- |
| `getByRole('button', { name: 'Submit Guess' })).toBeDisabled()` → `locator('#guess-submit')` is hidden **and** disabled; the input is located by id | `journeys.spec.ts` win and loss journeys (3 lines) | The result now takes the guess form's place when the round ends. `getByRole` skips hidden elements, so the old locator found nothing. The assertion still proves you cannot guess after the round. |
| `await openTab(page, 'Hints' / 'History' / 'Play')` before using that panel | `journeys`, `history` and `ui` specs | On phones the panels are tabs, so a player must open the tab first, and so must the test. `openTab` does nothing on desktop. The privacy checks ("history is hidden for the next person") open the History tab first, so on phones they still check the history region itself, not just a closed tab. |
| Keyboard-only test reaches the Hints tab with the arrow key on phones | `journeys.spec.ts` | Still keyboard only |
| `.play-card` → `.panel-play`; 44px check split across tabs | `ui.spec.ts` (written in the previous change) | Class renamed; the hint button is on another tab on phones |

**Problems found and fixed during the layout work** (all found by `layout-check.mjs` or the screenshots):

1. A finished round overflowed the play panel by 91–139px at 1366×768, 1280×720 and 768×1024, with both the disabled form and the result showing. Fixed by letting the result replace the form and the duplicate feedback line.
2. A six-column history table was cramped in the right column (headers broken mid-word, one row per page). It became two-line labelled entries below 48rem panel width, with compact stat tiles.
3. At 768×1024 the history stats wrapped one letter per line. They go 2×2 below 30rem panel width.
4. On a phone the result title wrapped and the guess badges took three rows (156px over). Fixed with a smaller title, a one-line Play Again note and narrower badges.
5. The ↑ arrow rendered as an orange colour emoji on Windows. Segoe UI Symbol was added to the font stack.
6. The arrangement test measured 1px off while the 220ms entry slide was still running. The test now waits for it.

**Results** (2026-12-11, after the layout change):

| Check | Result | Log |
| --- | --- | --- |
| Typecheck | exit 0 | `typecheck.txt` |
| Unit/HTTP | 215 passed (unchanged) | `unit.txt` |
| Browser | 80 passed, 10 skipped (`layout.spec.ts` runs once, in the desktop project) | `e2e.txt` |
| Browser, `--repeat-each=3` | 240 passed, 30 skipped, 0 failed (no `EBUSY` this time) | `e2e-repeat.txt` |
| Layout check, 5 sizes | 42 of 42 PASS | `layout-check.txt`, `test-results/screenshots/layout/` |
| Release smoke test | 8 of 8 PASS | `release.txt` |
| Persistence across a real restart | 7 of 7 PASS | `persistence-check.txt` |

## Problems found while testing

These came up during development and are kept as regression tests.

1. **Config error message lost on non-JSON bodies.** A 503 with a plain-text body showed the generic "server returned an error" text instead of "Could not load the game settings", and wrongly said "your progress has been kept" before any round existed. The e2e test failed first. Fixed in `api.ts` and `main.ts`. Regression tests: `client-api.test.ts` "reports an HTTP failure with its status" and the e2e config test.
2. **Focus did not move to the guess box after Start.** `focus()` was called while the input was still disabled for the in-flight request. The keyboard e2e test failed first. Fixed by deferring focus until controls are re-enabled (`focusWhenReady`).
3. **Wrong expected value in a test.** The loss journey expected the final range "14". Working through 1, 20, 2, 19, 3, 13 by hand gives 14–18, which is what the app showed. The test was corrected, not the code.
4. **Test race hidden by placeholder text.** The HTML shipped with "6" in the attempts box, so the e2e `startGame` helper could continue before the server answered. One run failed intermittently. The placeholders are now "–", and the helper waits for the game section to become visible.
5. **Vitest default pools fail on Node 26.13.1.** With Vitest 4.1.12 and 5.1.2, any file with more than one test failed during collection with `Cannot read properties of undefined (reading 'config')`. A two-test file reproduces it. `pool: 'vmThreads'` works, and `vitest.config.ts` sets it.

A deliberate mutation (changing `guess + 1` to `guess` in the interval update) made 9 tests fail. Reverting it brought all tests back to passing, which shows the suite can detect a real rule change.

## Contract change to 1–30 and five attempts

When the contract changed (decision D13), every expected value was worked out again by hand rather than copied from the new output. For example, with secret 14 the loss journey 1, 30, 2, 29, 13 ends with range 14–28, and the example win ends with 2 attempts left. Values such as 21 and 25 had been out-of-range test inputs and are now legal, so those tests use 31 instead. New cases cover 21–30 as legal guesses, boundary secret 30, hints for 21, 25, 29 and 30, the old 1–20 configuration being refused by the client, and the service asking the secret provider for exactly 1–30. The problems listed above were found under the original 1–20/six-attempt contract.

## Earlier run: .NET backend

What was run for the C# / .NET work (Windows 11, .NET SDK 10.0.405, Node 26.13.1):

| Check | Result |
| --- | --- |
| `dotnet test dotnet/NumberQuest.slnx` | 219 passed, 0 failed (engine, shared cases, API, SQLite, suggestions) |
| `npx vitest run` (at that point) | 351 passed in 8 files (317 before the suggestion tests; 215 before the shared cases were extended). The final run has 393 |
| Shared cases | The same `tests/fixtures/shared-cases.json` is read by both test projects: 30 hint rows, 8 played rounds with a message at every step, 50 guess inputs, 34 usernames. Both pass without any rule change. |
| Mutation check | Changing `guess + 1` to `guess` in the C# range narrowing made 8 tests fail; restored, all passed. |
| `npx playwright test` (Node backend, at that point) | 88 passed, 16 skipped (10 earlier by-design skips, plus 6 suggestion tests that were limited to .NET then) |
| `node scripts/layout-check.mjs` | 42 of 42 PASS |
| `node scripts/persistence-check.mjs`, `npm run release` | All PASS on the Node backend |
| Real database | A copy of `data/number-quest.db` (made by the Node server) was opened by the C# code: players and 4 games read correctly, migration table unchanged. The original file was not opened. |

The API tests include: every route and error message, security headers, static files and path traversal, restart persistence of history and an unfinished round (real temporary files), a broken database giving 503 with the guess retryable, duplicate game recording, migrations and a newer database being refused, the session file shape, reading a session file written by Node, and the suggestion service failing, timing out and answering with invalid numbers.

One layout problem was found: the first version of the suggestion button made the 768 × 1024 layout scroll (page 1076px tall in 1024px). The button moved into the Hints title row and the result replaced the helper line; the layout tests then passed.

### Remaining

- **The browser tests have not been run against the running .NET server.** `npm run test:e2e:dotnet` stopped because Windows Application Control on this machine blocked `NumberQuest.Api.exe` ("An Application Control policy has blocked this file"). It was not worked around. The six suggestion tests that need .NET therefore have not run, and the real-endpoint behaviour is covered only by the in-process xUnit tests.
- `scripts/api-parity.mjs` (comparing Node and .NET responses side by side) was not written, because it also needs the .NET server running.
- A restart-persistence check with the real .NET process was not run. The xUnit restart test starts the app twice in process instead.

## Earlier run: Suggest Next Guess on the Node server

Results from this machine (Windows 11, Node 26.13.1) after adding the route to the Node server:

| Check | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npx vitest run` | 393 passed in 9 files (351 before; the new file is `tests/unit/suggestion-server.test.ts`, 42 tests) |
| `npx playwright test --repeat-each=2` | 192 passed, 0 failed, 20 skipped (by design). Chromium desktop and Pixel 7 sizes |
| `NQ_EDGE=1 npx playwright test` | 139 passed, 0 failed, 20 skipped (by design). Chromium, Pixel 7 and Microsoft Edge |
| `node scripts/layout-check.mjs` | All PASS at 1920×1080, 1366×768, 1280×720, 768×1024 and 390×844, including a suggestion and the "not available" message on screen |
| `NQ_BROWSER=edge node scripts/layout-check.mjs` | All PASS in Microsoft Edge |
| `node scripts/persistence-check.mjs` | 7 of 7 PASS |
| `npm run release` | Packaged and smoke-tested |

What the new tests cover:

- **Valid suggestions:** the middle of the range left (15 on a new game, 20 after guessing 10, 17 after 10 and 25), one number left, and numbers already guessed being skipped.
- **Invalid suggestions:** a number already guessed, ruled out by feedback, outside 1–30, zero, negative, a decimal, NaN, text and nothing. Each one is replaced by the fallback (the lowest number still possible).
- **Timeouts and unavailable services:** a service that rejects, one that throws straight away, one that never answers (the route answers within the timeout), and a late answer that arrives after the timeout. In the browser: a request that is aborted, one that returns 500, and one that never answers (the page gives up after 4 seconds and the button works again).
- **Outdated suggestions:** an answer that arrives after the player has guessed is ignored (browser test), and the client checks any answer against the game on screen (Vitest).
- **No effect on the game:** asking three times leaves the game response and the event log byte-for-byte the same, and the attempts do not change. The service is given the public view, which has no secret. After the round is over the route answers 409.
- A mutation check: removing the validation made 10 tests fail.

**Edge and Firefox.** Microsoft Edge was available and is used by the optional `desktop-edge` project. Firefox is not installed on this machine and was not downloaded, so nothing was tested in Firefox.

**Gameplay checked by the existing browser tests** (all passed in the runs above): starting a game, wrong and right guesses, winning (including on the last attempt), losing and seeing the number, restarting with Play Again and New Game, all three hints, rejected input costing no attempt, usernames (case-insensitive match, invalid names), saved history with statistics and paging, and the layouts without scrolling or clipping.

**Note on the earlier skips.** The 6 suggestion tests that were limited to .NET at first now run on the Node server too, so they are no longer skipped there. They have not run against the .NET server (see "Remaining" above).

**Remaining limitations**

- Firefox was not tested.
- The .NET server still has not been run in a browser here.
- The suggestion service is local, so its timeout and failure handling are exercised only with stand-in services.
- `EBUSY` errors while Playwright deletes trace files happened once in an earlier run on this Windows machine. They did not reappear in the runs listed here.
