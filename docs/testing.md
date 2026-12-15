# Testing

The newest work (request IDs, hint modes and a local release rehearsal) is verified in [../evidence/06-test-results.md](../evidence/06-test-results.md); the whole unit suite now has 2,493 tests in 20 files and the browser suite has 289 tests per profile. The whole browser suite (867 tests: 3 profiles × 289) passed in one uninterrupted run, with 2 tests skipped by design. An earlier run of the three profiles side by side had 7 tests that timed out while the machine was busy; they passed when run again alone. The results of the multi-page rebuild are in [Verification of the multi-page rebuild](#verification-of-the-multi-page-rebuild) (taken before that work, when the unit suite had 2,412 tests in 16 files), followed by what each test file covers, how the tests the brief asked for are met, the defects that were found, and what was not run. [Docker build and container check](#docker-build-and-container-check) and [Kubernetes check](#kubernetes-check) hold the GitHub Actions results. Sections titled "Earlier run" describe the single-page version of the game. Their numbers differ from the newest run because the game and its tests have changed since. They are kept as a record.

## Verification of the multi-page rebuild

Run on 2026-12-15, Windows 11 Enterprise, Node 26.13.1, npm 11.20.0, .NET SDK 10.0.405, Playwright 1.66 (Chromium, and the installed Microsoft Edge where stated). The output of each command is saved in [logs/](logs/).

**Status key:** Passed = ran and succeeded. Failed = ran and failed. Skipped = deliberately not run by the test itself. Yet to Finish = not complete: it could not be run (for example because of the machine), was not run, or needs a step that has not happened yet.

| Check | Command | Result | Status | Log |
| --- | --- | --- | --- | --- |
| Build | `npm run build` | exit 0 | Passed | [build.txt](logs/build.txt) |
| Type check | `npm run typecheck` | exit 0 | Passed | [typecheck.txt](logs/typecheck.txt) |
| Unit and API tests | `npm test` | 2,412 passed in 16 files, 0 failed | Passed | [vitest.txt](logs/vitest.txt) |
| C# tests | `npm run test:dotnet` | 221 passed, 0 failed | Passed | [dotnet-test.txt](logs/dotnet-test.txt) |
| Browser tests | `NQ_EDGE=1 npx playwright test` | 847 passed, 2 skipped, 0 failed (3 profiles × 283 tests) | Passed | [playwright.txt](logs/playwright.txt) |
| Layout, Chromium | `npm run check:layout` | 224 of 224 PASS (7 window sizes × 2 themes × 16 states) | Passed | [layout-check.txt](logs/layout-check.txt) |
| Layout, Edge | `NQ_BROWSER=edge npm run check:layout` | 224 of 224 PASS (the same 7 window sizes × 2 themes × 16 states) | Passed | [layout-check-edge.txt](logs/layout-check-edge.txt) |
| Colour contrast | `npm run check:contrast` | 48 colour pairs per theme meet their limit; 1,203 pieces of painted text per theme in the final run, in 32 screen states, none below its limit (4.5:1, or 3:1 for large text) | Passed | [contrast-check.txt](logs/contrast-check.txt) |
| Slim layout and a stopped server | `npm run check:runtime` | 34 of 34 PASS | Passed | [runtime-check.txt](logs/runtime-check.txt) |
| Persistence across a restart | `node scripts/persistence-check.mjs` | 7 of 7 PASS | Passed | [persistence-check.txt](logs/persistence-check.txt) |
| Release smoke test | `npm run release` | 8 of 8 PASS | Passed | [release.txt](logs/release.txt) |
| Screenshots | `node scripts/screenshots.mjs --format jpeg` | 112 pictures: 8 screens at 5 sizes and 8 more states at 2 sizes, each in both themes; none scrolls sideways | Passed | [screenshots/matrix/](screenshots/matrix/) |
| Screenshots, reduced motion | same script with `--reduced-motion` | 60 pictures (2 sizes, both themes, 15 states), looked through; not committed | Passed | |
| `docker compose up --build` | | Docker is not installed on this machine | **Yet to Finish** | |
| GitHub Actions on the new image | **Run workflow** | The workflow starts only by hand | **Yet to Finish** | |
| Browser tests through .NET | `npm run test:e2e:dotnet` | Windows Application Control blocks the .NET server | **Yet to Finish** | see below |
| Firefox, Safari, a real phone, a real screen reader | | Not available here | **Yet to Finish** | |
| `npm audit`, `npm ci` | | No dependency was added or changed, and both need the network | **Yet to Finish** | [audit.txt](logs/audit.txt) and [rebuild-check.txt](logs/rebuild-check.txt) are from 2026-12-11 |

**Type check.** `npm run typecheck` covers `src/`. The test files are run by Vitest and Playwright, which do not check types, so they are outside it. A one-off check of `src/` and `tests/` together, with a scratch configuration, found no problems in the browser tests and a few complaints about the shape of the rows given to the `cases()` helper in two unit-test files (`client-core.test.ts` and `shared-fixtures.test.ts`). They do not change how those tests run and were left as they are.

**Browser tests.** One serial run of all 283 tests in each of three profiles: desktop Chromium, Pixel 7 (Chromium with a phone screen, touch and a phone user agent) and the installed Microsoft Edge. Two tests skip themselves on the Pixel 7 profile because they hover with a mouse, which a touch device does not have: the hover on a chart bar or arc, and the hover on the logout button. They ran, and passed, on desktop Chromium and Edge. Before the final review fixes the same specs were also run as four groups at the same time on different ports (520 passed, 2 skipped, 0 failed in the two Chromium profiles), which shows that the groups do not disturb each other through the server (each group still ran its files in the usual order, and the log of that run is not kept). The first full run after the final review fixes had 7 failures in three tests and the second had 2 failures in two tests, all of them in Edge (items 29, 30 and 33 below); each time the causes were fixed and the whole run was repeated from the start, and the result in the table is from the third run. A last read of the code, the tests and the documents between the second and the third run found the items 34 to 41 below, which were fixed as well.

**Layout check.** `scripts/layout-check.mjs` walks a new player and then a returning player through every screen and state at 320×568, 360×740, 390×844, 768×1024, 1280×720, 1366×768 and 1920×1080, in both themes. At each state it fails on sideways scrolling, anything painted past the screen edge, any control smaller than 44×44 pixels, a phone play screen that does not fit the window, and end-of-round buttons that are off the screen on a laptop.

**Contrast check.** `scripts/contrast-check.mjs` has two parts. It first computes the contrast ratio of every colour pair the design uses, from the real CSS custom properties, in both themes (text pairs against 4.5:1, controls and focus rings against 3:1). It then opens 16 screen states at 390×844 and at 1366×768 in each theme, and measures the colour actually painted behind and on every piece of text: 1,203 pieces per theme, 2,406 in all, none failing. The values are in [ui-design.md](ui-design.md#contrast).

**Slim layout and a stopped server.** `scripts/runtime-check.mjs` copies only `package.json`, `dist/` and `public/` into a new folder, which is what the Dockerfile's runtime stage holds, and starts the server from it. It checks that the page is served with the security policy and that the style sheet and scripts are served, that source files, tests and `package.json` are not served (404), that a real browser can play and the answer is saved under `data/`, and that the saved round and history survive a restart. It also stops a second server in the middle of a round: the page keeps the round on screen with a Retry banner, and Retry carries on when the server returns. It is a stand-in for `docker compose up --build`. It does not test the image, the container user or the volume.

**Why the .NET server is Yet to Finish.** Starting the .NET server stops with a message from Windows: "An Application Control policy has blocked this file." The policy was not changed or worked around. The C# code is tested inside the xUnit process (221 tests), including the shared cases from `tests/fixtures/shared-cases.json`. The new features (missed clues, points, streaks, the Warm chip) exist only in the Node backend. The shared fixture file keeps their expectations in `v2` blocks that only the TypeScript tests read, so `npm run test:dotnet` does not fail because of them. See [dotnet.md](dotnet.md).

## What the unit tests cover

20 files in `tests/unit/`, 2,493 tests, no browser (2,412 in 16 files at the time of the multi-page rebuild; the new files are `request-id`, `hint-modes`, `release-id` and `client-reference`, written before the code they test, see [../evidence/01-scope-and-baseline.md](../evidence/01-scope-and-baseline.md)). Expected values are literals worked out by hand from the game contract (the comments show the arithmetic), not computed by calling the code under test. Random numbers are removed by injecting the secret (and, for the reaction wording, the random source).

| File | Tests | What it covers |
| --- | ---: | --- |
| `rules.test.ts` | 86 | `createRound`, `parseGuess`, `applyGuess` including the missed clue and the Warm flag, the hint mathematics, `applyHint`, `toPublicView` |
| `points.test.ts` | 34 | `scoreRound`, `countMissedClues` (replays the guesses against the secret), `scoreGame`, `scoreFinishedView`, `computeStreaks` |
| `shared-fixtures.test.ts` | 125 | The language-neutral fixture file, also run by the C# tests: hints, played rounds with a message at every step, guess inputs, usernames, plus the `v2` expectations only this engine meets |
| `session.test.ts` | 18 | The secret provider, `GameService`, telemetry (including the cap on the in-memory event log), the JSON file repository |
| `http-api.test.ts` | 20 | Every route over a real `node:http` server: statuses, envelopes, rejections, static files, path traversal, request addresses the URL parser refuses |
| `history.test.ts` | 56 | The SQLite layer: migrations, players, game records, statistics, persistence, failures, rounds that finish in the same millisecond, names with invisible marks (dropped before the name is composed) |
| `history-integration.test.ts` | 15 | Game service, store and HTTP together: a finished round recorded once, never while active, database failures, a player removed from the database |
| `suggestion-server.test.ts` | 42 | Suggest next guess on the server: valid answers, the fallback, timeouts, the route |
| `suggestion.test.ts` | 34 | The same in the browser: answers are checked before they are shown, old ones are dropped |
| `client-api.test.ts` | 28 | The API client against a fake `fetch`: transport failures, malformed data, unexpected settings |
| `client-api-v2.test.ts` | 304 | What the first client suite predates: guess extras (missed clue, Warm), points and streaks passed through or worked out locally (a backend that does not send them), `scoreFinishedView` with and without markers, the 15-second request limit, the error code of a failed history call |
| `client-controller.test.ts` | 279 | The controller with a fake API: sign-in, rounds, guesses, hints, one request at a time, late answers dropped, resync, banners, Retry, offline, a player the server no longer knows |
| `client-core.test.ts` | 506 | Storage that is missing, throws or is full; remembered player and avatars; the theme controller; the motion helpers; points, time and streak wording |
| `client-game.test.ts` | 417 | Typing digits, the tile states, range and lives text, every reaction (including that none is sarcastic) |
| `client-router.test.ts` | 172 | Hash routes, the guards, replace versus push, Back and Forward, stepping back to the Home the app came from (once, however often Home is asked for before the browser answers, and again after Keep playing), a question answered after the round was lost, Back or Forward onto the screen that is already showing, a browser that never answers |
| `client-chart.test.ts` | 276 | The geometry of the two charts and the sentences read to people who cannot see them |
| `request-id.test.ts` | 32 | The request ID rule (which values are accepted), reading or making an ID for each request, the `X-Request-Id` header and the `requestId` field on every kind of answer, the log line, the events |
| `hint-modes.test.ts` | 26 | `NQ_HINT_MODE` (`success`, `validation`, `timeout`): which values are accepted, the reason the route gives for each fallback, and what each simulated service answers |
| `release-id.test.ts` | 11 | `NQ_RELEASE_ID`: which values are accepted and what `/healthz` answers with and without one |
| `client-reference.test.ts` | 12 | The page: the API client keeps the request ID from the header or the body, the envelope parser reads it, and the controller puts it on the banner only when a server answered |

The router tests use a hand-written window that delivers `hashchange` in a microtask, where a browser delivers it in a later task, so the races between the browser and the page are covered by the browser tests (`shell.spec.ts`, `interaction.spec.ts`) and not by these.

The shared fixture file makes the two engines agree case by case: the C# tests read the same file.

## What the browser tests cover

289 tests in 11 files in `tests/e2e/`, each run in every profile. They use real clicks, keys, reloads, a second tab and stubbed network answers, against a server started with the secret fixed to 14.

| File | Tests | What it covers |
| --- | ---: | --- |
| `smoke.spec.ts` | 1 | A new player signs in, starts a round and wins |
| `journeys.spec.ts` | 32 | Welcome, countdown, Home and a first round; the win and loss journeys; points and a streak over three rounds; guesses on the board; refused input; the secret never exposed while playing; the round log; keyboard only; failures (settings, guess, hint, reload, a round the server lost, start, sign-in); resuming and leaving |
| `rules.spec.ts` | 38 | The missed clue; the repeated guess; refusals straight from the server; points on the result panel; streaks; one number left; tiles 1 and 30; secret 1 and secret 30; double taps and rapid submits; the end of a round; two tabs; reduced motion and normal motion |
| `shell.spec.ts` | 46 | The name field and its messages; avatars; greeting, pre-fill and countdown; routes and guards; logging out (and the Back and Forward buttons afterwards, which keep a half-typed name); the theme; storage that is unavailable; server and network problems |
| `history.spec.ts` | 30 | Names; history after real rounds; sessions (a tab, logging out, two players); history that fails or is slow; the Home dashboard (tiles, streaks, both charts, paging, the 50-game limit, hover and tap) |
| `ui.spec.ts` | 23 | The header; lives, range and board; marks on tiles; the announcements; the round log; explanations for bad input; win and loss panels; leaving a round; the hint sheet; sizes, focus rings and reduced motion |
| `suggestion.spec.ts` | 12 | Suggest next guess with the real server and with stubbed failures, timeouts and outdated answers |
| `layout.spec.ts` | 50 | No sideways scrolling at five sizes; 320 px windows; the play screen height; the board grid; touch targets; the hint popover and bottom sheet; the error banner; the header; long, wide and stacked-mark (Thai, Vietnamese) names; the welcome card in short windows; recent games and the round log; the board staying where it is between guesses (the reaction card keeps its height, with or without the Warm chip or a suggestion) |
| `interaction.spec.ts` | 17 | Small things a player feels without being able to name: where the focus goes when the banner's Retry or Dismiss, or a pager button, switches itself off; the "Pick a number first" nudge giving way; a lost heart keeping its break animation; Alt, Ctrl, Shift and Meta with the arrow keys left to the browser; the Home numbers counting up; the browser's Back button after the in-app Home button (also after the player kept playing); hint answers spoken from inside the sheet; the welcome backdrop repainted after a theme switch and one picture from the moment it appears; a server that no longer knows the player |
| `reference.spec.ts` | 6 | The request reference on banners: a real server failure shows the answer's ID; a stubbed 503 shows its header; an aborted request and going offline show none; dismissing hides it; no sideways overflow at 390 px |
| `a11y.spec.ts` | 34 | Landmarks, one `h1` per screen, accessible names, dialogs that take and give back focus, live regions that speak each message once, keyboard order and a whole game by keyboard, reduced motion, normal motion, focus rings (also with forced colours), a strict Content-Security-Policy and a clean console in both themes |

The layout check, the contrast check and the screenshot script share two helpers in `scripts/lib/`: `flows.mjs` (the walk through every state) and `seed.mjs` (creating a returning player with real rounds).

## The brief's list of tests

| The brief asks for | Where it is covered |
| --- | --- |
| A missed clue | `rules.test.ts` "missed clues"; `points.test.ts` `countMissedClues`; `client-game.test.ts` "missed clues" and "a missed clue"; `rules.spec.ts` "a missed clue" (3 tests); `journeys.spec.ts` "a guess the clues had already ruled out is accepted, costs a life and does not move the range"; `a11y.spec.ts` "a missed clue is named on its tile…" |
| Points | `points.test.ts`; `rules.spec.ts` "points on the result panel" (7 tests: 160, 80, a missed clue, hints, the floor, a loss, panel = history = Home total); `history.spec.ts` "points from real rounds add up on Home, and a missed clue costs 10" |
| Streaks | `points.test.ts` `computeStreaks`; `rules.spec.ts` "streaks" (2); `history.spec.ts` "the current streak counts wins since the last loss…", "a loss as the newest game ends the current streak but not the best one" |
| Routing guards | `client-router.test.ts` (172); `shell.spec.ts` "routes and guards" (10) |
| Logout | `shell.spec.ts` "logging out" (6); `history.spec.ts` "logging out hands the screen to the next player…" |
| Theme toggle | `client-core.test.ts` "theme: …"; `shell.spec.ts` "theme" (4, including that it is set before the first paint) |
| Keyboard input | `client-game.test.ts` `reduceDigits` and the typing sequences; `journeys.spec.ts` "keyboard only" (3); `a11y.spec.ts` "focus and keyboard" (8, including a whole game by keyboard) |
| Double taps | `rules.spec.ts` "double taps and rapid submits" (6) |
| Server down, offline, 503 | `shell.spec.ts` "server and network problems" (8); `journeys.spec.ts` "failure handling" (13); `client-controller.test.ts`; `check:runtime` (a real server stopped mid-round) |
| Deep links and guards | `shell.spec.ts` "routes and guards" |
| Two tabs resync | `rules.spec.ts` "two tabs on one round" (6) |
| Storage unavailable | `client-core.test.ts` "storage: …"; `shell.spec.ts` "storage that is not available" (2) |
| Long names, stacked marks, emoji, case | `layout.spec.ts` "names" (4); `shell.spec.ts` name tests (emoji names are refused); `history.spec.ts` "a name typed in another capitalisation finds the same player and history" |
| Hints and guesses after the game is over | `rules.spec.ts` "once the round is over…" and "after the round is over the server refuses guesses and hints with 409 GAME_OVER…"; `ui.spec.ts` "once the round is over the lightbulb is off…" |
| A win on the fifth life; secret 1 and 30 | `rules.spec.ts` "a win on the fifth and last life…" and "the secret at the very edges (1 and 30)" (3) |
| A range of one number | `journeys.spec.ts` "when the clues leave a single number…"; `rules.spec.ts` "with one number left…" |
| Keyboard and screen-reader play | `a11y.spec.ts` (34). A real screen reader is **Yet to Finish** |
| Reduced motion | `a11y.spec.ts` (3), `rules.spec.ts` (3), `shell.spec.ts` (1), `ui.spec.ts` (1); the reduced-motion screenshot pass |
| Colour contrast in both themes | `npm run check:contrast` |
| Layout from 320 to 1920 pixels | `layout.spec.ts` (50); `npm run check:layout` (224 checks) |

## Defects found while building and testing

Each was found by a test, a check, a screenshot or a read-through of the code, and fixed in the code, not in the test. The test stays as a regression test. The decisions behind the larger ones are in [decisions.md](decisions.md).

1. **A theme listener that unsubscribed itself while the theme was being announced made the next listener miss it.** Found by a new unit test in `client-core.test.ts`. The dispatch now walks a copy of the list.
2. **Retry after a failed sign-in or a failed start of a round did not carry on.** It repeated the call but left the player on the same screen. The controller now continues to Home or to the board after a successful retry (D36).
3. **A failed hint request showed its banner behind the open hint sheet.** The banner could not be seen. The sheet now shows the message and Retry inside itself.
4. **With a button focused, Enter pressed that button instead of sending a typed number.** This happened with the lightbulb after the hint sheet closed, and with a tile that had just been tapped. A digit now takes the focus off a button first, so Enter plays the number.
5. **A late "selected, press Guess" announcement followed a guess that had already been sent.** The pending announcement is now cancelled when the guess is sent.
6. **After another tab had played, the reaction card still talked about an old guess.** A catch-up now words the reaction from the newest guess.
7. **The "too long" message stayed on screen after the name was shortened.**
8. **Focus fell to the page body after sending a guess with the Guess button, and after Play again.** It now stays on a control, and goes to the "Play" heading after Play again.
9. **The result said "No lives left" after a win on the fifth life.** It now says "Won on the last life".
10. **A backend that sends no markers (the .NET one) would have shown a different point total on the result panel than in the history.** The page now replays the guesses for both.
11. **The Warm chip made the play screen too tall at 360×740, the welcome card too tall at 1366×768, a 20-letter wide name overflowed the countdown and the header, and the theme button sat on the title in short windows.** Found by `layout.spec.ts` and `check:layout`, and fixed in the style sheet.
12. **The layout check measured `window.innerWidth`, which stretches under phone emulation, so a page that was too wide could pass.** It measures `clientWidth` now. `layout.spec.ts` has a test that proves the measurement sees a page that is too wide.

Found by a final review of the code, the tests and the documents. Each was fixed and has a test; for the browser tests of items 15 and 18 to 26 it was checked that the test fails when the fix is taken out again:

13. **A request address such as `//`, `///`, `//[` or `//?x=1` stopped the server.** Node passes these on unchanged, the URL parser throws, and the error escaped the handler. They are now answered with 400 `MALFORMED_REQUEST`, and anything else that escapes ends one request with a 500, not the process. `http-api.test.ts` ("odd request targets", four addresses) and `check:runtime` (the four addresses, then a health check).
14. **Two rounds that finished in the same millisecond could be listed, and counted into a streak, in the wrong order.** The history query now breaks the tie with `rowid DESC`. `history.test.ts`.
15. **The guess that would finish a round whose player was no longer in the database was answered "try again" (503), which could never work.** It is now 404 `PLAYER_NOT_FOUND` and the round is left as it was; the page signs the player out and asks for the name again (D42). `history-integration.test.ts` (service and HTTP), `client-controller.test.ts` (five tests), `interaction.spec.ts`.
16. **The in-memory event log kept every round for ever.** It keeps the newest 200 events of a round and the 1,000 rounds used most recently. `session.test.ts`.
17. **A name pasted with an invisible mark (a variation selector, the combining grapheme joiner) was a different player from the same name typed by hand, and a keycap (a digit in a square) passed the name check.** The marks are dropped before the check and enclosing marks are refused. `history.test.ts`.
18. **Retry and Dismiss on the banner left the focus on a button that had just disappeared**, so it fell to the page. It moves to the main area. `interaction.spec.ts` (two tests).
19. **The paging buttons (Newer and Older on Home, Previous and Next in the round log) did the same on the last page.** The focus now passes to the other button. `interaction.spec.ts` (two tests).
20. **"Pick a number first" stayed on the card after a number was picked.** The card goes back to what the last guess said. `interaction.spec.ts` (two tests).
21. **A lost heart's break animation was cancelled by the next redraw**, so it never showed. `interaction.spec.ts`.
22. **Alt, Ctrl, Shift or Meta with an arrow key moved the focus on the board**, which took away the browser's own shortcuts (Alt+Left is Back). `interaction.spec.ts`.
23. **The numbers on Home were cut short by a second redraw a moment after they appeared**, so they jumped to their final value instead of counting up. The charts had the same flaw and the same fix; only the numbers have a test (`interaction.spec.ts`).
24. **The in-app Home button after Home, Play left a dead Play entry in the browser's history**, so the Back button seemed to do nothing (D44). `client-router.test.ts` (seven tests), `interaction.spec.ts` (three tests).
25. **A hint answer might not be spoken while the hint sheet was open**, because the sheet is modal and the page's announcement area is behind it. The sheet now has its own status line. `interaction.spec.ts`.
26. **The still welcome backdrop kept the colours of the old theme after the theme button was pressed.** `interaction.spec.ts`.
27. **A request that never got an answer left the page busy for ever.** Every request now gives up after 15 seconds (D43). `client-api-v2.test.ts` (three tests).
28. **Leaving a round while a guess or hint was still on its way reported a failure instead of ignoring the late answer**, and a 404 on the history lost its error code. `client-controller.test.ts`, `client-api-v2.test.ts`.

Found by the first full run of the browser tests after those fixes, which had 7 failures in three tests (the same tests in several profiles). Each was fixed and the whole run was then repeated from the start; for the tests of items 29 to 31 it was checked that they fail when the fix, or the guard they protect, is taken out again:

29. **When the server had lost the round during a guess, the page asked the router for Home several times in a row, and every request stepped the browser back one more entry.** The second step left the game for a blank page, so neither the message nor Home appeared (a mistake in item 24's fix, D44). The router now lets one step back finish before it looks at another request. `client-router.test.ts` (four tests); `journeys.spec.ts` "a guess for a round the server lost…" had failed in all three profiles.
30. **The browser test for the Back button after logging out was written for the history before item 24**, with Play and Home both left behind, and expected two presses of Back to stay in the game. The page was right and the test was wrong. It is now two tests: Back after logging out from Play, and Forward after logging out from Home (`shell.spec.ts`).
31. **The still welcome backdrop was laid out twice when it appeared**, once when it was made and once when the size observer first reported, so the picture changed a frame or two later. It was found while the Edge failure of the reduced-motion test was being looked into; that failure had another cause (item 33). It is laid out again only when its size changes. `interaction.spec.ts` looks at the picture in the frames after it appears.
32. **A layout test that tried an emoji name skipped itself in every profile**, because the name rules refuse emoji (item 17), so it tested nothing. It now tries names with stacked marks (Thai, Vietnamese), which the rules allow and which are taller than Latin text (`layout.spec.ts`).

The Edge failure of the reduced-motion test in the first full run was first put down to item 31. The second full run, which had 2 failures, both in Edge, showed the real cause:

33. **The backdrop tests read the picture in a way that Edge answers differently the first time.** Edge paints canvases on the graphics card. Its first `getImageData` call returned one picture and every later call a slightly different, steady one, so a backdrop that never changed looked like two pictures: the reduced-motion test failed in this way in the first full run and again in the second, and so did the test added for item 31. Read with `toDataURL`, or photographed in a screenshot, the picture was the same every time, and the page paints the backdrop only once. Both tests now read it with `toDataURL`. They were checked against two broken copies of the page: with the numbers laid out again the test for item 31 fails, and with the backdrop drifting under reduced motion both tests fail, in all three profiles (`a11y.spec.ts`, `interaction.spec.ts`).

Found by a last read of the code, the tests and the documents, made between the second and the third full run. The tests of items 34 to 37 and 39 were checked to fail when the fix is taken out again:

34. **A question about leaving a round could outlive the round.** If the server lost the round while "Leave this round?" was open, the app had already moved on to Home (or to the welcome screen), and the answer was then applied to a screen that was no longer there: **Keep playing** wrote `#/play` into the address bar over Home, and **Leave round** built the screen a second time. The router now ignores an answer once the app has moved on. `client-router.test.ts` (six tests).
35. **After the browser's Back button was answered with Keep playing, the in-app Home button no longer stepped back**, so leaving the app took three presses of Back instead of one (the problem of D44 again). The router now remembers what is behind the Play entry when the history is as it was before the press. `client-router.test.ts` (two tests), `interaction.spec.ts`.
36. **Back or Forward onto an entry the guards turn away rebuilt the screen that was already showing.** A name half typed on the welcome screen was lost, the tile selected in a round was dropped, and Home loaded its history again. Only the address is put right now. `client-router.test.ts` (four tests), `shell.spec.ts`.
37. **A name with an accent that an invisible mark kept apart from its letter was cleaned in the wrong order.** The mark was dropped after the name was composed, so "e", joiner, acute accent stayed two characters, could push a name of 20 characters over the limit, and was not the same player as "é". `history.test.ts` (two tests).
38. **The violet discs of the welcome backdrop were never drawn**: the choice between the two colours always came out amber. It is a matter of looks, so there is no test; the screenshots were taken again afterwards.
39. **Two browser tests could pass without testing anything.** The tests of the Forward button after logging out, and after leaving a round, did not check that there was an entry to go forward to, so a different history would have passed them all the same. They check it now (`canGoForward` in `helpers.ts`), and the one for logging out from Home was checked to fail when the Home button pushes an entry instead of stepping back.
40. **The contrast check could have failed by chance.** It read the countdown numeral at whatever moment the clock gave, which could be near the end of the numeral's fade. It now looks at the middle of the stretch in which the numeral is fully shown (`contrast-check.mjs`).
41. **About twenty sentences in the documents did not match the code or the runs**: a button called Back that is called Home, 9 specs for 10, a Retry button that is called Try again, the colours of two text tokens, the Docker volume and the page on .NET described as working when neither has been tried, a check said to test more than it does, and a few more. All were corrected.

## Yet to Finish

- **`docker compose up --build`** is **Yet to Finish**: Docker is not installed on this machine. The Dockerfile (two stages, non-root `node` user, only `package.json`, `dist/` and `public/` in the runtime stage) and `docker-compose.yml` (port 3000, a named volume on `/app/data`, a health check on `/healthz`) were checked by reading them and by `check:runtime`, which stands in for the runtime layout. The image, the container user, the volume and the compose health check are **Yet to Finish**.
- **The GitHub Actions workflow on the new image** is **Yet to Finish**. It starts only by hand, and its steps have not changed (see the next two sections for the earlier run).
- **Browser tests through the .NET server** are **Yet to Finish** (above). The .NET server does not have the new features, and its own page is the new one, so some of the shared tests would not apply to it.
- **Firefox and Safari**, **a real phone** and **a real screen reader** (NVDA, VoiceOver, TalkBack) are **Yet to Finish**. The phone tests use Chromium's Pixel 7 profile, and the accessibility tests check names, roles, live regions and focus, not what a reader says.
- **Several people at the same time** and a **very slow network** are **Yet to Finish**. The tests stub slow and failing answers instead.

## Docker build and container check

Run in GitHub Actions on commit `1503816` ("Fixed container access"). Evidence: [workflow run](https://github.com/Mageshwaran18/Number-Quest/actions/runs/48958421635/job/150581751273). The workflow file is `.github/workflows/docker-build.yml`. It runs only when started by hand (see [How to run the tests](#how-to-run-the-tests)).

| Check | What was run | Status |
| --- | --- | --- |
| Install, build, unit tests | `npm ci`, `npm run build`, `npx vitest run` on the runner | Passed |
| Docker image | `docker build -t number-quest:latest .` | Passed |
| Container health | `GET http://127.0.0.1:3000/healthz` | Passed |
| Game page | `GET http://127.0.0.1:3000/` | Passed |
| Game settings | `GET http://127.0.0.1:3000/api/game-config` | Passed |

The status comes from the run succeeding. Each request uses `curl --fail`, so an error response would have failed the job. The response bodies, the run date and the number of Vitest tests of that run were not copied here, so they are not recorded in this repository (**Yet to Finish**); the run page is the record. Run #5 (next section) repeated the same Docker steps and passed again, and its results are recorded there.

**Earlier failure.** An earlier run failed the container check because the server inside the container listened only on `127.0.0.1`. Commit `1503816` adds `ENV HOST=0.0.0.0` to the `Dockerfile`; the server code and the local default (`127.0.0.1`) did not change. The link to the failed run was not recorded.

**Not covered.** No gameplay, browser tests or restart check were run inside the container, so keeping data across container restarts is **Yet to Finish**. Kubernetes is covered in the next section. Argo CD / GitOps are **Yet to Finish**.

**Since this run.** The rebuild replaced the single-stage `Dockerfile` that this run built with a two-stage one (the runtime stage holds only `package.json`, `dist/` and `public/`, and runs as the `node` user) and added `docker-compose.yml`. Neither has been built or run: `docker compose up --build` is **Yet to Finish** (no Docker on the development machine) and so is the workflow on the new image. `npm run check:runtime` covers the runtime layout without Docker. See [Yet to Finish](#yet-to-finish).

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

**Yet to Finish.** Argo CD / GitOps. Kubernetes persistent storage and recovery: no volume is defined, so data is lost if the Pod is deleted, and no recovery test was run. .NET browser integration: the .NET server was not put in the cluster, and its browser tests are blocked by Windows Application Control. No gameplay or browser tests were run in the cluster.

**Since this run.** The files in `k8s/` have not changed. This run used the earlier image. The new image has not been through the cluster check (**Yet to Finish**).

## How to run the tests

All commands run from the repository root. The browser tests, the layout and contrast checks and the screenshot script start their own servers in test mode (a fixed secret, data in memory) on ports that do not collide with `npm start` (3000); the runtime and persistence checks start theirs the way a real run would, with data on disk, because they stop and start the server. `NQ_PORT` and `NQ_TAG` change the port and the report folder of a Playwright run, so several runs can go at once.

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` over `src/` |
| `npm test` | Vitest: 20 files in `tests/unit/` (the request IDs, hint modes and release identity, the rules, points, shared cases, session, HTTP, history, suggestions, and the browser modules: API client, controller, core, game, router, charts) |
| `npm run test:e2e` | Builds, then runs Playwright: 10 specs in `tests/e2e/`, on a desktop Chromium profile and a Pixel 7 profile |
| `NQ_EDGE=1 npx playwright test` | Adds a third profile that uses the installed Microsoft Edge. Run `npm run build` first |
| `npm run test:all` | Type check, unit tests and browser tests, in turn |
| `npm run test:dotnet` | xUnit tests for the C# engine and API (`dotnet test dotnet/NumberQuest.slnx`). The API is run inside the test process, so no server is started |
| `npm run test:e2e:dotnet` | The Playwright tests against the .NET server. **Yet to Finish: blocked on the development machine**, and the .NET server does not have the new features (see [dotnet.md](dotnet.md)) |
| `npm run check:layout` | Every screen and state at 7 window sizes in both themes: no sideways scrolling, controls of at least 44×44 pixels, the phone play screen fitting the window. `NQ_BROWSER=edge` uses Microsoft Edge |
| `npm run check:contrast` | The contrast of every colour pair in both themes, then of the colour actually painted behind every piece of text in 32 screen states. Exit code 1 if any is below its limit. `--markdown` prints the tables used in [ui-design.md](ui-design.md#contrast) |
| `npm run check:runtime` | The server run from a folder that holds only `package.json`, `dist/` and `public/` (the Docker runtime layout), then stopped in the middle of a round. A stand-in for `docker compose up --build` |
| `node scripts/persistence-check.mjs` | Starts the real server on temporary files, plays, restarts the process, and compares the active round and the SQLite history |
| `npm run release` | Builds, packages `release/number-quest-<version>/`, smoke-tests the packaged server |
| `node scripts/screenshots.mjs` | Every screen and state at 5 sizes in both themes, to `docs/screenshots/matrix/` (options: `--out`, `--sizes`, `--themes`, `--extras`, `--reduced-motion`, `--format jpeg`) |
| `node scripts/capture-evidence.mjs` | The numbered pictures in `docs/screenshots/` that the documents point to. The test-results picture needs the HTML report of a default `npx playwright test` run |
| `docker compose up --build` | Builds the two-stage image and runs it on http://localhost:3000 with a named volume on `/app/data`. **Yet to Finish** on the development machine |
| GitHub Actions: **Number Quest Docker Build** > **Run workflow** | Installs, builds, runs Vitest, builds the Docker image, starts the container and checks `/healthz`, `/` and `/api/game-config`. Then creates a temporary kind cluster, deploys `k8s/`, and checks the same three URLs through `kubectl port-forward` to the Service |

Expected values in tests are literals worked out from the game contract by hand, not computed by calling the implementation. Randomness is removed by injecting the secret: `fixedSecretProvider`/`sequenceSecretProvider` in unit tests, and `NQ_TEST_SECRET=14` with `NODE_ENV=test` for the browser test server.

## Coverage of the acceptance list

| # | Criterion | Where |
| --- | --- | --- |
| 1 | Secret always 1–30; boundary providers 1 and 30 | `session.test.ts` "random provider…" (5000 draws, all 30 values seen), "the service draws secrets from the configured range 1–30", "boundary provider 1/30", "refuses a provider that returns 0/31/3.5" |
| 2 | Fresh start state | `rules.test.ts` createRound; `journeys.spec.ts` "goes from the welcome screen through the countdown and Home to a fresh round" |
| 3 | Lower guess: try higher, interval tightens | `rules.test.ts`; fixture; `journeys.spec.ts` win journey |
| 4 | Higher guess: try lower, interval tightens | same |
| 5 | Correct guess wins and reveals | `rules.test.ts`; HTTP flow; `journeys.spec.ts` win journey |
| 6 | Correct last (fifth) guess wins | `rules.test.ts`; fixture "correct guess on the last (fifth) attempt wins" |
| 7 | Fifth wrong guess loses and reveals | `rules.test.ts`; fixture; `journeys.spec.ts` loss journey |
| 8 | Empty, decimal, text, out-of-range, repeated: rejected, state unchanged | `rules.test.ts` parseGuess (22 rejected inputs, 9 accepted including 21 and 30) and applyGuess; fixture; HTTP status tests; `ui.spec.ts` "input that cannot be a guess is explained in plain words and costs nothing"; `journeys.spec.ts` "input the server refuses never costs a life…"; `rules.spec.ts` "a repeated guess is refused for free with \"Already tried!\"" |
| 9 | Hints correct for 1, 2, 3, 5, 14, 15, 20, 21, 25, 29, 30 | `rules.test.ts` hint table; fixture adds 9 and 17 |
| 10 | Hint costs no attempt; repeated or terminal hint rejected | `rules.test.ts` applyHint; fixture; HTTP 409 test |
| 11 | Completed games reject guesses unchanged | `rules.test.ts`; HTTP flow (409 `GAME_OVER`, identical state) |
| 12 | Restart resets everything with a new secret | `session.test.ts` restart (sequence provider 4 then 17); HTTP flow; `history.spec.ts` "Play again starts a fresh round for the same player, without reloading the page" |
| 13 | Browser journeys to a win and to a loss | `journeys.spec.ts` "win journey…", "loss journey…" |
| 14 | Loading, HTTP failure, malformed JSON, unexpected config, failed reload | `client-api.test.ts`; `journeys.spec.ts` "failure handling" group |
| 15 | Events have run ID, sequence, action, acceptance, safe before/after | `session.test.ts` telemetry; HTTP "records events…"; `ui.spec.ts` "the round log numbers every action the server recorded, accepted or not"; `journeys.spec.ts` "the round log" |
| 16 | Collector failure does not undo an accepted guess | `session.test.ts` sync throw and async rejection |
| 17 | State after backend restart matches | `session.test.ts` FileRepository; `scripts/persistence-check.mjs` |
| 18 | TypeScript/C# fixture parity | Both test suites read `tests/fixtures/shared-cases.json`: `shared-fixtures.test.ts` (Vitest) and `FixtureTests.cs` (xUnit). Both pass with no rule changes |

Other checks: the secret is absent from playing responses, page HTML and `sessionStorage` (HTTP and e2e); the client ignores extra body fields; path traversal attempts against static files get 404; keyboard-only play works (`a11y.spec.ts`, `journeys.spec.ts` "keyboard only").

## SQLite history: what is tested

| Requirement | Where |
| --- | --- |
| Migrations create the schema, run once, roll back on failure, refuse a newer schema | `history.test.ts` "migrations" |
| Foreign keys and CHECK constraints enforced | `history.test.ts` "enforce foreign keys and CHECK constraints" |
| Username validation (11 accepted incl. `José` with a combining accent, `O'Brien`, `李雷`; 13 rejected incl. SQL-like input) | `history.test.ts` "validateUsername"; HTTP "validates usernames" |
| Player creation and retrieval; case-insensitive returning player | `history.test.ts` "HistoryStore players"; HTTP "creates a player, then recognises the returning player"; `history.spec.ts` "a returning player in a new browser session is welcomed back with their history" |
| Parameterised SQL (quotes stored exactly) | `history.test.ts` "stores names containing quotes exactly" |
| Completed game stored with every field; nothing stored while active | `history.test.ts` "stores and returns every field"; integration "records a win…", "records a loss"; HTTP "a full game appears in history…" |
| Statistics and ordering (66.7%, null before any game, limit) | `history.test.ts` "computes totals…", "reports a null win percentage…", "limits the listed games…" |
| Duplicate submissions | `history.test.ts` "ignores a duplicate submission"; integration "does not record a game twice…", "if saving the session fails after the history insert…" |
| Database errors | `history.test.ts` "turns driver failures into DatabaseError"; integration "a database failure on the finishing guess…"; HTTP "answers 503 when the database is down…"; `history.spec.ts` "a history request that fails is reported on Home and does not stop play" |
| Persistence after restart | `history.test.ts` "persistence"; HTTP "history is still there after the server restarts…"; `scripts/persistence-check.mjs` (real process) |
| History UI: stats, rows, Win/Loss in words, name required | `history.spec.ts` (the Home dashboard and names groups) |

A mutation check removed `ON CONFLICT (id) DO NOTHING` from the insert. The two duplicate-submission tests failed, and restoring the line brought them back to passing.

## Earlier run: submission run of the single-page version

This is the run of 2026-12-11, before the multi-page rebuild. Its numbers (393 unit tests, 139 browser tests, 56 layout checks) describe the single-page game. The rebuild is verified at the top of this file.

Run on 2026-12-11, Windows 11 Enterprise, Node 26.13.1, npm 11.20.0, .NET SDK 10.0.405, Playwright 1.66 (Chromium and the installed Microsoft Edge). The output of each command was saved in [logs/](logs/). The newer run replaced those files; only [audit.txt](logs/audit.txt) and [rebuild-check.txt](logs/rebuild-check.txt) are still from this one.

**Status key:** Passed = ran and succeeded. Failed = ran and failed. Skipped = deliberately not run by the test itself. **Yet to Finish** = could not be run because of the machine, or no run was made.

| Check | Command | Result | Status |
| --- | --- | --- | --- |
| Build | `npm run build` | exit 0 | Passed |
| Type check | `npm run typecheck` | exit 0 | Passed |
| Unit and API tests | `npx vitest run` | 9 files, 393 tests passed, 0 failed | Passed |
| C# tests | `dotnet test dotnet/NumberQuest.slnx` | 219 passed, 0 failed, 0 skipped | Passed |
| Browser tests | `NQ_EDGE=1 npx playwright test` | 139 passed, 0 failed, 0 flaky | Passed |
| Browser tests, skipped part | same run | 20 skipped | Skipped by design |
| Layout, Chromium | `node scripts/layout-check.mjs` | 56 of 56 PASS at 5 sizes | Passed |
| Layout, Edge | `NQ_BROWSER=edge node scripts/layout-check.mjs` | 56 of 56 PASS | Passed |
| Persistence across a restart | `node scripts/persistence-check.mjs` | 7 of 7 PASS | Passed |
| Release smoke test | `npm run release` | 8 of 8 PASS | Passed |
| Dependency audit | `npm audit` | 0 vulnerabilities ([audit.txt](logs/audit.txt)) | Passed |
| Rebuild from the submission files | Files copied to a new empty folder, then `npm ci`, build, typecheck, Vitest, `dotnet test`, Playwright (Chromium and Pixel 7), persistence check, release | `npm ci` exit 0 (0 vulnerabilities); build and typecheck exit 0; Vitest 393 passed; xUnit 219 passed; Playwright 96 passed, 10 skipped by design, 0 failed; persistence 7 of 7; release 8 of 8 ([rebuild-check.txt](logs/rebuild-check.txt)) | Passed |
| Browser tests through .NET | `npm run test:e2e:dotnet` | Stopped before any test ran | **Yet to Finish** (blocked) |
| Real .NET server | `dotnet run --project dotnet/NumberQuest.Api` | Could not start | **Yet to Finish** (blocked) |
| Node vs .NET response comparison | (script not written) | Needs the .NET server | **Yet to Finish** |
| Firefox | | Not installed on this machine | **Yet to Finish** |

**The 20 skipped tests.** `layout.spec.ts` has 10 tests. They set their own screen sizes, so they run only in the desktop Chromium project and are skipped in the Pixel 7 and Edge projects (10 × 2 = 20).

**What the browser tests cover.** Starting a game, wrong and right guesses, winning (including on the last attempt), losing and seeing the number, Play Again and New Game, all three hints, rejected input costing no attempt, usernames (matching ignores case, invalid names refused), saved history with statistics and paging, the event log, failure handling, Suggest Next Guess (real answers, failures, timeouts, outdated answers), and the layouts without scrolling or clipping.

**Another run, earlier the same day.** `npx playwright test --repeat-each=2` gave 192 passed, 0 failed, 20 skipped, with the same source code. It was not repeated for the final run.

**Why these are Yet to Finish (blocked).** Starting the .NET server stopped with this message from Windows (paths shortened):

```text
An error occurred trying to start process '...\dotnet\NumberQuest.Api\bin\Debug\net10.0\NumberQuest.Api.exe' ...
An Application Control policy has blocked this file.
```

The policy was not changed or worked around. The C# API is tested inside the xUnit test process instead (219 tests), but that is not the same as running the server and using it from the browser. The full game through .NET is **Yet to Finish**, and so is .NET browser integration.

**Screenshots.** The pictures of that run showed the single-page game. The rebuild replaced them; see [../evidence.md](../evidence.md#screenshots).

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

## Earlier run: problems found while testing the single-page version

These came up during development and were kept as regression tests. Some of those tests were rewritten for the new screens.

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

- **Running the browser tests against the .NET server is Yet to Finish.** `npm run test:e2e:dotnet` stopped because Windows Application Control on this machine blocked `NumberQuest.Api.exe` ("An Application Control policy has blocked this file"). It was not worked around. The six suggestion tests that need .NET therefore have not run, and the real-endpoint behaviour is covered only by the in-process xUnit tests.
- `scripts/api-parity.mjs` (comparing Node and .NET responses side by side) was not written, because it also needs the .NET server running.
- A restart-persistence check with the real .NET process is **Yet to Finish**. The xUnit restart test starts the app twice in process instead.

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

**Note on the earlier skips.** The 6 suggestion tests that were limited to .NET at first now run on the Node server too, so they are no longer skipped there. Running them against the .NET server is **Yet to Finish** (see "Remaining" above).

**Remaining limitations**

- Firefox was not tested.
- Running the .NET server in a browser is still **Yet to Finish**.
- The suggestion service is local, so its timeout and failure handling are exercised only with stand-in services.
- `EBUSY` errors while Playwright deletes trace files happened once in an earlier run on this Windows machine. They did not reappear in the runs listed here.
