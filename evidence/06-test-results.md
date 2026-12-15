# 06 Test results

Run on 2026-12-15 on Windows 11 Enterprise with Node 26.13.1, npm 11.20.0, .NET SDK 10.0.405 and Playwright 1.66.0 (Chromium and Microsoft Edge). Every row names the saved output in [raw/after/](raw/after/) (or [raw/baseline/](raw/baseline/) for a run taken before the code). The runs were made on the last commit (`d87690d`) **plus the uncommitted working tree**: nothing is committed yet.

**Status key:** Passed = ran and succeeded. Passed on re-run = failed in a crowded run on a time limit, then passed when run again alone (both outputs are kept). Failed first = failed, was understood, changed and run again (both outputs are kept). **Yet to Finish** = not complete.

| # | Check | Command | Result | Status | Output |
| --- | --- | --- | --- | --- | --- |
| 1 | Type check | `npm run typecheck` | exit 0 | Passed | [typecheck-after.txt](raw/after/typecheck-after.txt) |
| 2 | Build | `npm run build` | exit 0 | Passed | [build-after.txt](raw/after/build-after.txt) |
| 3 | Whole unit suite | `npx vitest run` | 2,493 passed in 20 files, 0 failed (2,412 in 16 files before this work) | Passed | [unit-all-after.txt](raw/after/unit-all-after.txt) |
| 4 | New server tests (request IDs, hint modes, release identity) | `npx vitest run tests/unit/request-id.test.ts tests/unit/hint-modes.test.ts tests/unit/release-id.test.ts` | Before the code: **50 failed, 19 passed**. After: **69 passed** (32 + 26 + 11) | Passed | [before](raw/baseline/node-server-before.txt), [after](raw/after/node-server-after.txt) |
| 5 | New page tests (reference on banners) | `npx vitest run tests/unit/client-reference.test.ts` | Before the code: **9 failed, 3 passed**. After: **12 passed** | Passed | [before](raw/baseline/client-before.txt), [after](raw/after/client-after.txt) |
| 6 | Reference line in a real browser | `npx playwright test tests/e2e/reference.spec.ts` | 12 passed (6 scenarios on the desktop and the phone profile) | Passed | [e2e-reference-after.txt](raw/after/e2e-reference-after.txt) |
| 7 | Whole browser suite, desktop Chromium | `NQ_PORT=4173 NQ_TAG=desktop npx playwright test --project=desktop-chromium` | 289 tests: **285 passed, 4 failed** (a page set-up timeout, an aborted page load and two countdown timing errors; see "What the runs found") | Passed on re-run | [e2e-full-desktop.txt](raw/after/e2e-full-desktop.txt); the 4 again alone, **4 passed**: [e2e-rerun-desktop.txt](raw/after/e2e-rerun-desktop.txt) |
| 8 | Whole browser suite, Pixel 7 phone profile | `NQ_PORT=4174 NQ_TAG=mobile npx playwright test --project=mobile-chromium` | 289 tests: **286 passed, 2 skipped by design, 1 failed** (a page that was not ready in time) | Passed on re-run | [e2e-full-mobile.txt](raw/after/e2e-full-mobile.txt); the 1 again alone, **passed**: [e2e-rerun-mobile.txt](raw/after/e2e-rerun-mobile.txt) |
| 9 | Whole browser suite, Microsoft Edge | `NQ_EDGE=1 NQ_PORT=4175 NQ_TAG=edge npx playwright test --project=desktop-edge` | 289 tests: **287 passed, 2 failed** (a hint sheet still closing when the limit ran out, a browser context that did not close in time) | Passed on re-run | [e2e-full-edge.txt](raw/after/e2e-full-edge.txt); the 2 again alone, **2 passed**: [e2e-rerun-edge.txt](raw/after/e2e-rerun-edge.txt) |
| 10 | Whole browser suite, all three profiles in one uninterrupted run | `NQ_EDGE=1 npx playwright test` (one worker, the profiles one after the other, no other test or build running) | 867 tests: **865 passed, 2 skipped by design, 0 failed**, in 52.2 minutes. Desktop Chromium 289 passed; Pixel 7 phone 287 passed and 2 skipped; Edge 289 passed. No retries are set, so every test ran once | Passed | [e2e-clean.txt](raw/after/e2e-clean.txt) |
| 11 | Banners, history errors, interaction and suggestions in a real browser (an earlier run, before rows 7 to 10) | `npx playwright test --project=desktop-chromium tests/e2e/shell.spec.ts tests/e2e/history.spec.ts tests/e2e/interaction.spec.ts tests/e2e/suggestion.spec.ts` | 105 passed (4.2 minutes), desktop profile only | Passed | [e2e-subset-after.txt](raw/after/e2e-subset-after.txt) |
| 12 | Real-server scenarios: restart, rejected requests, hint modes, request IDs | `node scripts/evidence.mjs` | Second run: **70 checks passed**. First run: 69 passed, 1 failed | Failed first, then passed | [evidence-run.txt](raw/after/evidence-run.txt), [first run](raw/after/evidence-run-attempt-1.txt) and its [note](raw/after/evidence-run-attempt-1.NOTE.txt) |
| 13 | Local release rehearsal | `node scripts/release-rehearsal.mjs` | **20 of 20** checks passed | Passed (a rehearsal on one computer) | [rehearsal-run.txt](raw/after/rehearsal-run.txt), [raw/rehearsal/rehearsal.md](raw/rehearsal/rehearsal.md) |
| 14 | Colour contrast, WCAG AA | `npm run check:contrast` | 48 token pairs per theme; lowest text ratio 5.09:1 (dark) and 4.61:1 (light); 2,406 pieces of text measured in 32 states per theme, **0 failing** | Passed | [check-contrast.txt](raw/after/check-contrast.txt) |
| 15 | Layout, Chromium: no sideways scroll, 44 px targets | `npm run check:layout` | **All 224 layout checks passed** (7 sizes, 2 themes, 16 states) | Passed | [check-layout.txt](raw/after/check-layout.txt) |
| 16 | Layout, Edge | `NQ_BROWSER=edge npm run check:layout` | **All 224 layout checks passed** | Passed | [check-layout-edge.txt](raw/after/check-layout-edge.txt) |
| 17 | Container file layout and a server stopped mid-round | `npm run check:runtime` | **All runtime checks passed** (34 lines marked PASS, none FAIL) | Passed | [check-runtime.txt](raw/after/check-runtime.txt) |
| 18 | Game and history survive a real restart | `node scripts/persistence-check.mjs` | Second run: **7 of 7** passed. First run: 5 passed, 2 failed | Failed first, then passed | [persistence-check.txt](raw/after/persistence-check.txt), [first run](raw/after/persistence-check-attempt-1.txt) and its [note](raw/after/persistence-check-attempt-1.NOTE.txt) |
| 19 | Packaged release, smoke test | `npm run release` | Packaged and smoke-tested, 8 checks passed | Passed | [release.txt](raw/after/release.txt) |
| 20 | C# engine and API tests (xUnit) | `dotnet test dotnet/NumberQuest.slnx` | 221 passed, 0 failed. Nothing under `dotnet/` was changed | Passed | [dotnet-test-after.txt](raw/after/dotnet-test-after.txt) |

Totals for rows 7 to 9 (the three profiles run side by side): 867 tests (3 profiles × 289). **858 passed, 2 skipped by design** (the two tests that hover with a mouse skip themselves on the phone profile), **7 failed**, and all 7 **passed when run again alone**.

Row 10 is the same 867 tests in one uninterrupted run, and it is the result to quote: **865 passed, 2 skipped by design, 0 failed**.

## What the runs found

Running the existing checks against the new behaviour found four things. None was a game bug, and each is explained in the file named; the checks that changed were made **no weaker**:

1. **16 existing unit tests** in `tests/unit/suggestion-server.test.ts` failed, because the fallback answer now says why (`reason`) and two answers to the same question now differ by their request ID. They were made stricter (each now asserts the exact reason). Listed in [raw/baseline/test-changes.md](raw/baseline/test-changes.md).
2. **`scripts/persistence-check.mjs`** failed 2 of its 7 checks for the same second reason: it compared the raw text of two round answers. It now removes the one `requestId` field and compares everything else exactly. The first run is kept.
3. **One scenario of the new `scripts/evidence.mjs`** (restart) expected the round to be *won* after the restart, but its secret is random, so a loss is possible and equally valid. It now accepts won or lost. The first run is kept.
4. **The first browser scenario of `tests/e2e/reference.spec.ts`** failed on its first run against the finished server (10 passed, 2 failed). The test compared the banner with the first of two history answers at start-up, but only the newest answer raises the banner. The test was fixed; the code was not changed. That first failing output was **not saved**.

The full browser runs then showed a fifth thing, which is about the machine and not the game:

5. **Seven tests failed in the full runs and passed when run again alone.** To save time the three profiles were run at the same time (three browsers and three servers on one computer, on ports 4173, 4174 and 4175). The errors were all about time, not about what the game shows:
   - desktop `journeys.spec.ts:676`: `Test timeout of 30000ms exceeded while setting up "page"`, and `journeys.spec.ts:719` (the next test): `page.goto: net::ERR_ABORTED`;
   - desktop `shell.spec.ts:520` and `:538` (the two countdown tests): `clock.pauseAt: Cannot fast-forward to the past`, which Playwright raises when the machine is too slow between two timing calls;
   - phone `journeys.spec.ts:676`: the Play screen was not found within the time limit;
   - Edge `a11y.spec.ts:1012`: the hint sheet was still in its closing animation when the 30-second limit ran out; Edge `history.spec.ts:576`: `Tearing down "context" exceeded the test timeout`.

   Three of these show a duration of 5.7 to 5.8 minutes in the output; the cause of that long wait was not found. No code or test was changed because of them. Each was run again on its own port (rows 7 to 9) and passed, the slowest of the desktop ones in 8.8 seconds instead of the 30-second limit. This is evidence that those seven are sensitive to load. The uninterrupted run in row 10, where nothing else was running, passed all of them. That fits the explanation but does not prove it, and the cause of the 5.7 to 5.8 minute waits is still not known.

**The uninterrupted run (row 10).** After the side-by-side runs the whole suite was run once, in a single command with one worker, so the three profiles ran one after the other and only one browser was open at a time. It started at 12:52 and ended at 13:45 (UTC+5:30), 52.2 minutes. No other test, build or script was started while it ran; the only commands issued were reads of its output file. The code under test had not changed since rows 7 to 9: no file under `src/`, `public/` or `tests/` was edited after 11:18 and rows 7 to 9 began at 11:52, so rows 7 to 10 all ran against the same source; `dist/` was rebuilt from that source in between. Result: **867 tests, 865 passed, 2 skipped by design, 0 failed**, exit code 0. Each of the seven tests that timed out in rows 7 to 9 passed in it. The slowest file was `layout.spec.ts` on Edge, 5.5 minutes in all. The run shows that the suite passes on a quiet machine; it does not show why the seven timed out earlier.

An earlier attempt to run the whole suite with one worker was stopped by hand after 94 passed tests, because it would have taken about an hour. Its output also shows 20 failures, none of them an assertion about the game: a browser that crashed (`browserContext.newPage: Target crashed`) at the 95th test, and 19 worker processes that exited within milliseconds (code 3221225794, the Windows code for a process that could not start) in the tests that followed, until the run was stopped. See [raw/after/e2e-after.txt](raw/after/e2e-after.txt) with its [note](raw/after/e2e-partial.NOTE.txt). It is kept for the record and is superseded by rows 7 to 10.

Two scripts were changed after their recorded runs. `scripts/release-rehearsal.mjs` now follows the last commit when it checks the known-good build (so it also passes once the new work is committed) and no longer fails on a bare `--out`; the rehearsal was run again and row 13 is that run. `scripts/evidence.mjs` now refuses an `--out` folder outside the project; it was run again into a scratch folder (70 of 70 passed) and its recorded output in `evidence/raw/` was left as it was.

## Yet to Finish

- **Firefox, Safari, a real phone and a real screen reader.**
- **The .NET server** in a browser, or at all: Windows Application Control blocks it on this computer ([../docs/dotnet.md](../docs/dotnet.md)). Only the 221 unit tests above ran.
- **A browser test of the hint modes.** The page was not changed for them; they were tested on the server (rows 4 and 12).
- **A browser test of "start a round" for a player the server no longer knows.** It is covered by a unit test only.
- **Docker, the container, Kubernetes, GitOps and Grafana**: see [05-yet-to-finish.md](05-yet-to-finish.md).
