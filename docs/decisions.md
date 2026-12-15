# Decisions

Short records of choices that shaped the code. Each one gives the decision, why it was made, and what else was considered.

The page was rebuilt as a multi-screen game (D27 to D45). That reversed or replaced four earlier decisions. Their text is kept as history and each one is marked: **D19** (Play Again reloads the page), **D20** (Sumi Ink look), **D21** (header New Game) and **D22** (three fixed panels). D4 and D10 have a short update note.

## D1. Standalone repository, academy mapping marked "proposed"

The working folder contained only the build instructions. No academy starter, fixtures or adapters were present, so there was nothing to reuse and nothing to preserve. Number Quest was built as a standalone project. No claim is made that it satisfies the treasure-hunt or target-range assessments.

*Alternative:* scaffolding a copy of the academy starter from memory. Rejected, because that would invent "supplied" code.

## D2. Server-owned secret from the first version

The instructions allowed a client-only prototype if it was clearly labelled. Building the server boundary from the start avoided a second rewrite and means the secrecy tests check real behaviour.

## D3. Node's built-in `http` module, no web framework

The API has eight routes. A framework would add dependencies and audit surface for little benefit. The cost is hand-written routing and body parsing in `app.ts`, about 250 lines with tests.

## D4. Plain HTML, CSS and TypeScript in the browser

The page has one screen and a handful of controls. `tsc` compiles the client to ES modules that the server serves directly, with no bundler. This keeps the build to one command (`tsc`).

*Update:* the page now has three screens built from about 40 small modules (D27, D29). The rule itself is unchanged: no framework, no bundler, no runtime dependency, one `tsc` build.

## D5. Pure rules with an injectable secret provider

`rules.ts` never reads randomness or the clock and never mutates its input. `GameService` takes a `SecretProvider`. Tests pass `fixedSecretProvider(14)` or `sequenceSecretProvider([4, 17])` instead of retrying random runs. The browser test server gets a fixed secret through `NQ_TEST_SECRET`, which `main.ts` refuses unless `NODE_ENV=test`.

## D6. Rejections return the same object

A rejected decision returns the original `Round` reference, so "state unchanged" holds by construction and can be checked with `toBe`.

## D7. Validation errors are 400, state conflicts are 409

An empty, decimal or out-of-range guess is bad input whatever the game state, so it gets 400. A duplicate guess, a repeated hint or a move after the round ends is well-formed but conflicts with the current state, so it gets 409. Both kinds still return the full envelope with the unchanged state, so the client handles them the same way.

## D8. Restart issues a new session ID

Each round is its own run in telemetry, which keeps events attributable and sequence numbers simple. Restarting an old ID a second time returns the same replacement, so a double-clicked **Play Again** does not create two rounds. *Alternative:* reuse the ID and reset its state. That would mix two rounds' events under one run ID.

## D9. One JSON file for persistence

The game is played locally by one person at a time. A whole-file atomic rewrite (temp file, then rename) is simple to inspect and recover. A database or append-only log would be the next step for multi-user use, which is out of scope.

## D10. Text input with `inputmode="numeric"` instead of `type="number"`

Browsers sanitise `type="number"` fields, so `10abc` reaches the script as an empty string and the player sees the wrong message. A text input sends exactly what was typed and lets the server give an accurate reason. `inputmode` still shows a numeric keypad on phones.

*Update:* the page no longer has a guess field. A guess is a tile on the board or digits typed on the keyboard (D30), so only a number from 1 to 30 is ever sent. The reasoning still holds for the API, which keeps validating the raw value for every other client.

## D11. Client checks the exact configuration

The page's wording and layout assume 1–30, five attempts and three specific hints. If the server reports anything else, the page reports "settings were not what this page expects" instead of rendering misleading text.

## D12. Vitest `vmThreads` pool

On Node 26.13.1, Vitest 4.1.12 and 5.1.2 failed every file containing more than one test when using the default `forks` or `threads` pool. The error was `TypeError: Cannot read properties of undefined (reading 'config')`. The `vmThreads` pool works, so `vitest.config.ts` sets it. Vitest is pinned to 4.1.12, which `npm audit` reports clean. Revisit this when upgrading Node or Vitest.

## D13. Range 1–30 with five attempts (changed from 1–20 with six)

On 2026-12-11 the possible range was changed to 1 to 30 and a round was given five moves. The original game contract specified 1–20 and six attempts. This is a deliberate change to the game contract, not test drift.

What changed: `DEFAULT_CONFIG` in `src/shared/rules.ts`, the client's `EXPECTED_CONTRACT`, the page text, the `NQ_TEST_SECRET` range check (now derived from `DEFAULT_CONFIG`), the shared fixture (version 2, every expected value reworked by hand), all unit and browser test expectations, and these docs.

The game stays fair: with perfect halving, five guesses always find a number from 1 to 30 (2^5 = 32 ≥ 30). It is harder than before, since 1–20 with six guesses left a spare attempt.

Any academy reviewer should know the contract differs from the brief, which already had Number Quest as a proposed alternative.

## D14. SQLite via Node's built-in `node:sqlite`

Players and completed games are stored in SQLite, as requested. Node 22.13+ includes SQLite as `node:sqlite`, so the server still has no runtime dependencies and nothing native to compile on Windows. *Alternatives:* `better-sqlite3` (mature, but a native build step) and `sqlite3` (callback API, also native). Both would add install friction for no gain at this size.

## D15. History records only completed games; rounds in progress stay in the session file

The secret is written to SQLite only once it is public, and the gameplay code path that already works is not rewritten. *Alternative:* move sessions into SQLite as well, so that the session update and the game record could share one transaction. That is cleaner in theory, but it is a larger change to working code. The ordering below gives the same safety for this use.

## D16. Write the game record before saving the session, and make the insert duplicate-proof

If the history write fails, the finishing guess is not committed: 503, round unchanged, safe to retry. If the session save fails after the history write, the retry's insert hits the same primary key (the game ID) and does nothing. The game is therefore recorded exactly once in every failure order. Both cases are tested.

## D17. A name is required to start, and names match case-insensitively

The brief asks for player ID and username on *every* completed game, so a round cannot start without a player. Matching on a normalised, lower-cased key means "Alice" and "alice" are one person, which is what a returning player expects. There is no password, as the brief said not to add authentication. The page says plainly that anyone who types a name sees its history.

## D18. Random UUIDs for player IDs

An integer sequence would let anyone list every player by counting. UUIDs cost nothing extra here and match how session IDs already work.

## D19. Play Again reloads the page and asks for the next player's name

**Superseded by D31.** The page no longer reloads: Play again starts a new round for the same player at once, and logging out is how another person takes over.

On 2026-12-11 starting a new game was changed to reload the page and ask for a name again, because a different person may be playing next. **Play Again** now forgets this tab's player and round in `sessionStorage`, sets a one-time "ask for the name" flag, and calls `window.location.reload()`. The reloaded page shows an empty name field with the prompt "Who's playing next? Enter your name to start a new game.", focus in the name box, and no history. The next person therefore never sees the previous player's results. Nothing is lost: the finished game was already written to SQLite before the result appeared.

A plain browser refresh in the middle of a round still resumes that round. Only Play Again (and the header New Game, D21) forgets the player. The `POST /api/games/{id}/restart` endpoint remains, and is tested, but the page no longer uses it: a new round always starts with a name, through `POST /api/games {playerId}`. *Alternative considered:* reset the page in place without a reload. That works, but the user asked for a reload, and a real reload is the surest way to drop every piece of the previous player's state.

## D20. Sumi Ink redesign as a restyle of the existing page

**Superseded by D28.** The Sumi Ink look was replaced by the dark and light game theme; [ui-design.md](ui-design.md) now describes only the new one.

On 2026-12-11 the page was given a Sumi Ink (Japanese minimalist) redesign that keeps every feature. It was done by restructuring `index.html`, replacing `styles.css` and extending the existing render code. No framework was added, and the API, rules and storage were not touched. Details, contrast ratios and deviations from the brief are in [ui-design.md](ui-design.md). In short:

- The description and attempt dots come from the game config (1–30, five attempts, D13), not the brief's 1–20/six.
- Stone Grey is used only for non-text elements, because it fails the text contrast ratio; secondary text uses a darker derived tone (`#5E615E`).
- A muted moss green was added for success, because the brief asks for an accessible success colour and the palette has none.
- Inter is in the font stack but not downloaded (same-origin CSP, offline use).
- The description says "hidden number" rather than "secret number", so the existing "secret not in the page" test keeps working unchanged.

Feedback and result wording now follow the brief. The client builds these texts from the public view (`present.ts`), because the brief specifies the exact wording. Server messages are still shown for invalid input and for the start of a round.

## D21. Header New Game asks before abandoning a round with guesses

**Superseded by D31.** There is no header New Game button any more. The same question is asked when leaving a round that has guesses (Home, the browser's Back button, logout), with a styled dialog instead of the browser's `confirm()`.

The brief asks for a clearly accessible New Game option in the header. It does the same thing as Play Again (D19). Unfinished rounds are not completed games and were never written to history (D15), so leaving one loses it. When at least one guess has been made, the page asks first with the browser's own `confirm()` dialog, which is keyboard and screen-reader accessible without extra code. With no guesses yet there is nothing to lose, so it does not ask.

## D22. Three fixed panels with no scrolling, following the user's drawing

**Superseded by D27.** The three panels became three screens (welcome, home, play). The history list now shows five games per page, the page scrolls when it must, and a layout check (`npm run check:layout`) makes sure nothing runs off the sides.

On 2026-12-11 the layout became the one of a hand-drawn sketch and a brief: the header unchanged, then section 1 (play) on the left, with section 2 (hints) above section 3 (history) on the right, all visible at once, and no scrolling anywhere. Details are in [ui-design.md](ui-design.md#layout). The choices that were not dictated by the brief:

- **History rows per page are measured, not fixed.** A fixed number would be too many at 1280 × 720 and wastefully few at 1920 × 1080. After rendering, the client removes rows until the panel no longer overflows (1 to 10), and repeats this when the panel is resized. *Alternative:* a fixed 3 per page, which is simpler but leaves most of a large screen empty.
- **The result replaces the guess form when the round ends.** Showing both did not fit at 1280 × 720 (91–139px over). The form is disabled at that point anyway. Three browser assertions now locate the form by id and check that it is hidden **and** disabled; they used to find it by role, which skips hidden elements.
- **The event log became a paged dialog.** It grows with every action, including rejected guesses, so no fixed slot could hold it without scrolling.
- **Tabs below 700px wide.** The brief allows tabs when three panels cannot fit at a readable size. On a 390 × 844 phone, the play area alone needs most of the height.
- **No `overflow: hidden` on the page.** The brief rules it out as a way of hiding content. The body can still scroll as a last resort below the tested sizes, rather than cutting controls off.

The game rules, the API, the SQLite database and the five-attempt limit were not touched.

## D23. Add a .NET backend next to the Node one instead of replacing it

The brief asks for an ASP.NET Core API that replaces the Node backend, but also says not to remove Node until the .NET version is fully tested. The .NET server is written and tested in process, but running it as a real server in a browser is **Yet to Finish** (see [testing.md](testing.md#earlier-run-net-backend)). So both backends stay. They use the same files and routes. *Alternative:* delete the Node server now, which would leave the project with an untested backend.

## D24. Hand-matched routes in the .NET API

ASP.NET routing ignores letter case and allows a trailing slash. The Node server does neither, and the browser tests and error messages depend on that. The .NET handler therefore matches paths itself, in one file, with the same patterns as Node. It is a little longer than minimal-API `MapGet` calls but behaves identically.

## D25. Suggest Next Guess is a read-only server call with a validated fallback

The suggestion is computed on the server from the public view only, so it cannot leak the secret. It is checked before use, falls back to a simple rule when the service fails, times out or answers badly, and never changes the game or counts as an event. The browser checks the answer again and drops one that is out of date. The button sits in the Hints title row and the result replaces the helper line below it, because a separate row made the 768 × 1024 layout scroll (found by the layout test).

## D26. The Node server gets the same suggestion route

The first version of Suggest Next Guess was written for the .NET server only, so on the Node server the button always said "not available". The Node server is the one that has been tested in a browser, so it now has the same `GET /api/games/{id}/suggestion` route. The logic lives in `src/shared/suggestion.ts` (pure functions, also used by the browser to check an answer) and `src/server/suggestion.ts` (service, timeout and fallback). The numbers it gives match the C# tests (for example 15 on a new game, 20 after a guess of 10). The C# code was not changed. *Alternative:* leave the feature .NET-only, which would make the default server look broken.

## D27. Three screens with hash routes and route guards, no router library

The brief asks for a welcome screen, a home dashboard and a play screen. Their addresses are `#/`, `#/home` and `#/play`. A hash address never reaches the server, so a refresh or a pasted link always loads `index.html` and the static file allowlist, the Node server and the .NET server stay as they were. `core/router.ts` checks every address against what is true right now: `#/home` and `#/play` without a signed-in player go to `#/`, `#/play` without a round in progress goes to `#/home`, and an unknown address goes to `#/`. The browser's Back button is guarded too. Leaving a round that has guesses asks first, and the old address is put back while the question is open.

*Alternative:* History API paths such as `/play`. They need the server to answer every unknown path with the page, which undoes the strict allowlist and its 404 tests.

## D28. Dark and light themes from CSS custom properties; Sumi Ink dropped

The brief gives one palette for each theme. Both are tokens in `styles.css`. The theme starts from the system setting, a toggle in the header saves the player's choice, and a small script applies it before the first paint (D34). Some of the brief's colours miss WCAG AA where this page uses them, so there are derived tokens next to them (the full list is in [ui-design.md](ui-design.md#palette)). The main ones:

- `--primary-fill` for filled buttons. White on the brief's `#7C5CFF` is 4.35:1, below 4.5:1, so the fill is slightly darker. The brief's `#7C5CFF` (`--primary`) still draws borders, glows and the spinner; violet text and links use `--primary-text`, and the focus ring has its own token.
- `--accent-edge` for outlines in the light theme. The amber `#E08A00` is only 2.5:1 on the page background as a border, so the outline uses `#A85F00`, and amber text uses `--accent-text` (`#8F5200`).
- `--danger-fill` for the destructive button in the light theme, where dark text on `#D64545` was about 4:1.

`npm run check:contrast` measures every colour pair the page uses and every piece of text it paints, in both themes. The tables are in [ui-design.md](ui-design.md#contrast). *Alternative:* use the brief's values exactly and accept the failures. Rejected, because AA was part of the brief.

## D29. Small modules, pure logic kept apart from the DOM, one controller

The client grew from three files to about 40 modules in four folders: `core/` (storage, router, theme, controller), `game/` (digits, tiles, wording, chart maths), `components/` (one file per widget) and `screens/`. Everything in `game/` and most of `core/` touches no DOM, so Vitest tests it directly in Node. Components build elements through one small helper (`h()`), and screens put components together from the controller's state. `GameController` owns the state and every server request; screens only draw it and call it.

*Alternatives:* a UI framework, ruled out by the brief; jsdom for component tests, which adds a dev dependency and a second DOM implementation when Playwright already drives the real one.

## D30. A tile board and typed digits instead of a guess field

The board has tiles 1 to 30, in six columns by five rows on desktop and five by six on phones. Tapping a tile selects it. Tapping it again, pressing **Guess** or pressing Enter sends it. On a keyboard, digits build the number (`game/digits.ts`): a digit that would make 31 or more starts the number again, and a lone zero is ignored, so what the screen shows is always something Enter could send. Backspace deletes, Escape clears. Tiles ruled out by earlier clues are faded and struck through but still work, because a missed clue (D32) is a legal move and the board must not hide that. Every tile is a real button with a label that says what state it is in.

## D31. Play again keeps the player; leaving a round asks first (reverses D19 and D21)

The brief reverses D19. **Play again** now starts the next round for the same player at once, through the restart route from D8, and falls back to a plain new game if the old session is gone. Another person takes over by logging out. Leaving a round with at least one guess (the Home button, the browser's Back button, logout) asks "Your current round won't be saved" in a styled dialog with **Leave round** and **Keep playing**. Escape or Keep playing cancels. A round with no guesses can be left freely, because nothing would be lost and an unfinished round is never written to the history (D15). *Alternative:* the browser's `confirm()`, which D21 used. The dialog replaces it so it matches the rest of the page and can be driven and checked in the same way as everything else.

## D32. A missed clue is accepted, costs a life and is named

A valid, new guess outside the range the earlier clues allow is a **missed clue**. The earlier rules already accepted such a guess as an ordinary wrong guess. What changed is that the record now says so and names the earlier guess it contradicts, the answer teaches the player, and it costs points (D33). It is stored as optional fields on the guess record (`missedClue: { contradicts }`, and `close: true` for a wrong guess within three). `feedback` stays `correct`, `higher` or `lower`, so the .NET engine, the old fixture cases and older clients keep working.

*Alternatives:* refusing the guess without cost, which the brief rejects because it hides the lesson; or a fourth `feedback` value, which would change every consumer of that field, the .NET engine included.

## D33. Points and streaks are worked out when read, not stored

The brief rules out a database migration. A finished game row already holds the secret, the guesses in order, the hints used and the result, which is all `src/shared/points.ts` needs. The server works out points and streaks each time it builds a player's history, and the page does the same for the round that just ended, replaying its guesses instead of trusting the markers the server may have put on them, so the result panel and the history cannot disagree (and a server that sends no markers, such as the .NET one, gets the same totals). The history reply gains `stats.totalPoints`, `stats.currentStreak`, `stats.bestStreak` and `points` on each game, and the page works them out itself when a server does not send them (the .NET one). The formula can change later without rewriting old rows. The cost is a replay of at most five guesses per game on each read, which is negligible next to the query.

## D34. The theme is set before the first paint by a blocking script from the same origin

The Content-Security-Policy forbids inline scripts, so the page loads `/js/client/theme-init.js` from `<head>` before the stylesheet paints. It sets `data-theme` from the saved choice or the system setting, so there is no flash of the wrong theme. `theme-init.ts` is compiled with `moduleDetection: "legacy"` so that `tsc` emits a plain script rather than a module with an `export {}`. Without scripts, a `prefers-color-scheme` rule in the CSS still follows the system setting. *Alternatives:* applying the theme after the page loads, which flashes; or using `@media (prefers-color-scheme)` alone, which cannot remember a manual choice.

## D35. Styling through classes and the CSSOM; no `innerHTML`

`style-src 'self'` blocks `style=""` attributes and `<style>` blocks, and the CSP stays as it was. Elements get classes, and the few values that depend on layout (the chart tooltip position, the range bar fill, the hint popover anchor) are set with `element.style` and CSS custom properties, which the policy allows. Text always goes in as text, and the SVG for avatars, hearts, icons and charts is built with `createElementNS`. The page therefore has no route by which a player's name could be read as markup.

## D36. One request at a time, late answers dropped, the round stays on screen when the server is gone

`GameController` runs one server request at a time, so a double tap or a second Enter sends one guess. Each request carries a token, and an answer for an older token is dropped (a suggestion that arrives after a new round has started, for example). When the server cannot be reached or answers 503, the page shows a banner with **Retry** and leaves everything else as it was, because the round is still safe on the server. When a tab gets the focus back, or the page is restored from the browser's cache, it asks the server for the round again, so a second tab catches up. A screen that started a request is told when the banner's **Retry** finishes it (`afterRetry`), so Retry on a failed sign-in or a failed **Play** carries on to the countdown or the board and does not stop at repeating the request. The hint sheet is modal and hides the banner, so while it is open it repeats the message with its own **Retry**.

## D37. What the browser remembers

Per tab (`sessionStorage`): the signed-in player, the round's session ID and its last view, so a refresh resumes the round and two tabs can be two different people. Per browser (`localStorage`): the last name and avatar, which avatar each name used (the 20 most recent), and the theme. The avatar and the theme are never sent to the server, so nothing new is stored there and there is nothing to migrate. When the browser refuses storage, the page keeps what it needs in memory and carries on.

## D38. A two-stage, non-root image whose runtime holds only `package.json`, `dist/` and `public/`

The first stage runs `npm ci` and `npm run build`. The second starts from the same slim Node image and copies in `package.json` (Node reads it to know the code is ES modules), `dist/` and `public/`. There is no `node_modules`, because the server has no runtime dependencies, and no sources, tests or docs. It runs as the unprivileged `node` user, with `/app/data` owned by that user, and sets `HOST=0.0.0.0` so the published port works. `docker-compose.yml` publishes port 3000, keeps `/app/data` on the named volume `number-quest-data` so the history survives rebuilds, and checks `/healthz` with Node, since the slim image has no `curl`. `scripts/runtime-check.mjs` rehearses the same layout without Docker: it copies only those files to a temporary folder and runs the checks against the server started there. Docker is not installed on the machine this was written on, so building the new image and compose file is **Yet to Finish** (see [testing.md](testing.md)).

## D39. The .NET backend and the Kubernetes check are left alone

The brief keeps `dotnet/` and `k8s/` as they are. The new page is written to work against the .NET server (running it in a browser through it is **Yet to Finish**), but missed-clue markers, the `close` flag and the points fields are Node-only: the page works points out itself from the finished game, and browser tests that need the Node-only behaviour skip themselves when `NQ_BACKEND=dotnet`. The list of what is missing is in [dotnet.md](dotnet.md#what-the-net-backend-does-not-have). The manual GitHub Actions workflow builds the Dockerfile and checks `/healthz`, `/` and `/api/game-config` on port 3000, and the new image still serves all three. The manifests set no user or volume, so a non-root image with a writable `/app/data` fits them. The workflow itself has not been run against the new image.

## D40. Tests: pure code in Node, behaviour in a real browser, measurements as scripts

There is no jsdom. Pure modules (rules, points, router decisions, controller flows with a fake API and storage, chart maths, wording) are unit-tested with Vitest. What needs a real page (focus, keyboard, layout, theme before first paint, reduced motion, storage blocked, server stopped) is covered by Playwright on a desktop and a phone profile. Three scripts measure what a test cannot assert cleanly and fail when a limit is crossed: `check:contrast` (AA in both themes), `check:layout` (no sideways scroll, touch targets of at least 44 pixels, the play screen fitting a phone, result buttons on screen) and `check:runtime` (the container file layout and a server stopped mid-round). Counts and results are in [testing.md](testing.md).

## D41. Reaction wording varies but is never sarcastic, and the random source is injected

Each answer (too low, too high, missed clue, win and so on) has several wordings, and the game never mocks a miss. A wrong guess within three of the secret also shows a "warm" chip. The controller takes the random number generator as a dependency, so tests choose a wording and the browser tests check roles and states rather than exact sentences.

## D42. A player or round the server has lost ends calmly: sign out, or forget quietly

If the database is replaced while a tab is open, the server no longer knows the player. It answers `PLAYER_NOT_FOUND` (404) to starting a round, to **Play again**, to the history and to the guess that would finish a round. The last one used to be a 503 "try again", which could never work, and it now leaves the round untouched. The page signs the player out, shows the welcome screen and says "That player could not be found. Enter your name again.", because the name is all that is needed to carry on. A round the server no longer has is different: after a reload the page forgets it quietly and lands on Home, and during play it drops the round with a short message. *Alternatives:* creating the player again behind the scenes, which would hide that the history is gone; or a generic error banner, which would leave the player stuck on a button that can never work.

## D43. Every request has a time limit

A request that never answers (a dropped connection with no error) would leave the page busy for ever, because the controller sends one request at a time (D36). Every call to the API now gives up after 15 seconds and the suggestion after 4, and the result is the same Retry banner as for a refused connection. A caller that brings its own limit keeps it. *Alternative:* no limit, which is what a plain `fetch` does.

## D44. "Home" on Play steps back when Play was opened from Home

Home, Play and then the in-app **Home** button used to push a third entry, with a Play entry in the middle that can never be shown again, so the browser's Back button seemed to do nothing for a press or two. When the app itself pushed Play on top of Home, the Home button now goes back one entry instead. After a reload, a typed address or the browser's own Back and Forward the router does not know what is behind the current entry, and pushes as before. The step takes a moment, during which the router still says Play, and the app asks for Home on every change of its state when the server no longer has the round; so the router lets one step finish before it looks at another request. Without that, each request went back one more entry and the page left the game for a blank page. Three smaller rules keep the router honest about what is on screen. The answer to a question that arrives after the app has moved on (the round was lost while it was open) is ignored. After the browser's Back button was answered with Keep playing, the router knows again what is behind Play, because it put the entry back itself. And Back or Forward onto an entry that the guards send to the screen already showing only puts the address right, so that screen keeps what the player typed or selected. *Alternative:* replacing the Play entry with Home, which leaves two Home entries in a row.

## D45. On a phone nothing moves between guesses

A board that shifts after each answer makes a thumb miss its tile. The reaction card has a fixed minimum height, the "Warm" chip sits beside the headline instead of on a line of its own, the suggestion chip sits in the strip that shows the current pick, and on phones the chip says only "Warm" (the card's words already say how close the guess is). On a phone 740 pixels high or more the whole Play screen fits without scrolling in every state, and the layout check measures that (shorter phones scroll). A lost round also marks the number on the board, as a dashed green tile with a star, so a loss shows where it was (a win already shows it as the correct tile).

## D46. Every request has an ID, and the page shows it when a server answer went wrong

A player who sees "Something went wrong" gives the person helping them nothing to search for. Every response now carries `X-Request-Id` (the caller's own, if it is 1 to 64 characters of `A-Z a-z 0-9 . _ -`, otherwise a new UUID), every game answer repeats it as `requestId`, the server's log line for the request ends with `requestId=<id>`, and the game events the request caused carry it. A banner caused by a server answer shows **Reference: `<id>`** under its text; the offline banner and a network failure show none, because nobody answered. The ID is a label, not a secret and not an access key, which is why a caller may choose it. It is optional in the types (`requestId?`), so an older server still works with the new page. The rules are in [observability.md](observability.md); the evidence is in [../evidence/02-request-id-and-trace.md](../evidence/02-request-id-and-trace.md).

## D47. The advisory service can be made to fail on demand, inside the server

"Suggest next guess" already had a fallback for a service that fails, answers badly or is slow, but no way to show it. `NQ_HINT_MODE` (`success`, `validation`, `timeout`) swaps the built-in advice for a simulated one that advises a number the server must refuse, or answers one second after the timeout. The route now says why it fell back (`reason`: `invalid`, `timeout` or `error`) and the log line ends with `hint=…`. The simulation lives in the server process, not in a second service, so it shows the paths and not a real network failure. A wrong value stops the server at start-up, so a typo cannot silently leave the normal mode on. Evidence: [../evidence/03-hint-modes.md](../evidence/03-hint-modes.md).

## D48. The release rehearsal is local and says so; the new features are Node-only

The rehearsal builds a known-good and a candidate release, names each in `/healthz` (`NQ_RELEASE_ID`), and shows that going back keeps the database file and an open round. It does not deploy, does not use a registry or Argo CD, and "known-good" only means "the last commit" ([../evidence/04-release-rehearsal.md](../evidence/04-release-rehearsal.md)). Request IDs, hint modes and the release identity were **not** added to the .NET server, to keep the work small. D39 still holds: `dotnet/` and `k8s/` are untouched, and the .NET server still cannot be run on the development machine.
