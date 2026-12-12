# Decisions

Short records of choices that shaped the code. Each one gives the decision, why it was made, and what else was considered.

## D1. Standalone repository, academy mapping marked "proposed"

The working folder contained only the build instructions. No academy starter, fixtures or adapters were present, so there was nothing to reuse and nothing to preserve. Number Quest was built as a standalone project. No claim is made that it satisfies the treasure-hunt or target-range assessments.

*Alternative:* scaffolding a copy of the academy starter from memory. Rejected, because that would invent "supplied" code.

## D2. Server-owned secret from the first version

The instructions allowed a client-only prototype if it was clearly labelled. Building the server boundary from the start avoided a second rewrite and means the secrecy tests check real behaviour.

## D3. Node's built-in `http` module, no web framework

The API has eight routes. A framework would add dependencies and audit surface for little benefit. The cost is hand-written routing and body parsing in `app.ts`, about 250 lines with tests.

## D4. Plain HTML, CSS and TypeScript in the browser

The page has one screen and a handful of controls. `tsc` compiles the client to ES modules that the server serves directly, with no bundler. This keeps the build to one command (`tsc`).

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

## D11. Client checks the exact configuration

The page's wording and layout assume 1–30, five attempts and three specific hints. If the server reports anything else, the page reports "settings were not what this page expects" instead of rendering misleading text.

## D12. Vitest `vmThreads` pool

On Node 26.13.1, Vitest 4.1.12 and 5.1.2 failed every file containing more than one test when using the default `forks` or `threads` pool. The error was `TypeError: Cannot read properties of undefined (reading 'config')`. The `vmThreads` pool works, so `vitest.config.ts` sets it. Vitest is pinned to 4.1.12, which `npm audit` reports clean. Revisit this when upgrading Node or Vitest.

## D13. Range 1–30 with five attempts (changed from 1–20 with six)

On 2026-12-11 the user asked for the possible range to be 1 to 30 and for a round to start with five moves. The original game contract specified 1–20 and six attempts. This is a deliberate change to the game contract, not test drift.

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

On 2026-12-11 the user asked that starting a new game reload the page and ask for a name again, because a different person may be playing next. **Play Again** now forgets this tab's player and round in `sessionStorage`, sets a one-time "ask for the name" flag, and calls `window.location.reload()`. The reloaded page shows an empty name field with the prompt "Who's playing next? Enter your name to start a new game.", focus in the name box, and no history. The next person therefore never sees the previous player's results. Nothing is lost: the finished game was already written to SQLite before the result appeared.

A plain browser refresh in the middle of a round still resumes that round. Only Play Again (and the header New Game, D21) forgets the player. The `POST /api/games/{id}/restart` endpoint remains, and is tested, but the page no longer uses it: a new round always starts with a name, through `POST /api/games {playerId}`. *Alternative considered:* reset the page in place without a reload. That works, but the user asked for a reload, and a real reload is the surest way to drop every piece of the previous player's state.

## D20. Sumi Ink redesign as a restyle of the existing page

On 2026-12-11 the user asked for a Sumi Ink (Japanese minimalist) redesign that keeps every feature. It was done by restructuring `index.html`, replacing `styles.css` and extending the existing render code. No framework was added, and the API, rules and storage were not touched. Details, contrast ratios and deviations from the brief are in [ui-design.md](ui-design.md). In short:

- The description and attempt dots come from the game config (1–30, five attempts, D13), not the brief's 1–20/six.
- Stone Grey is used only for non-text elements, because it fails the text contrast ratio; secondary text uses a darker derived tone (`#5E615E`).
- A muted moss green was added for success, because the brief asks for an accessible success colour and the palette has none.
- Inter is in the font stack but not downloaded (same-origin CSP, offline use).
- The description says "hidden number" rather than "secret number", so the existing "secret not in the page" test keeps working unchanged.

Feedback and result wording now follow the brief. The client builds these texts from the public view (`present.ts`), because the brief specifies the exact wording. Server messages are still shown for invalid input and for the start of a round.

## D21. Header New Game asks before abandoning a round with guesses

The brief asks for a clearly accessible New Game option in the header. It does the same thing as Play Again (D19). Unfinished rounds are not completed games and were never written to history (D15), so leaving one loses it. When at least one guess has been made, the page asks first with the browser's own `confirm()` dialog, which is keyboard and screen-reader accessible without extra code. With no guesses yet there is nothing to lose, so it does not ask.

## D22. Three fixed panels with no scrolling, following the user's drawing

On 2026-12-11 the user supplied a hand-drawn layout and a brief: the header unchanged, then section 1 (play) on the left, with section 2 (hints) above section 3 (history) on the right, all visible at once, and no scrolling anywhere. Details are in [ui-design.md](ui-design.md#layout). The choices that were not dictated by the brief:

- **History rows per page are measured, not fixed.** A fixed number would be too many at 1280 × 720 and wastefully few at 1920 × 1080. After rendering, the client removes rows until the panel no longer overflows (1 to 10), and repeats this when the panel is resized. *Alternative:* a fixed 3 per page, which is simpler but leaves most of a large screen empty.
- **The result replaces the guess form when the round ends.** Showing both did not fit at 1280 × 720 (91–139px over). The form is disabled at that point anyway. Three browser assertions now locate the form by id and check that it is hidden **and** disabled; they used to find it by role, which skips hidden elements.
- **The event log became a paged dialog.** It grows with every action, including rejected guesses, so no fixed slot could hold it without scrolling.
- **Tabs below 700px wide.** The brief allows tabs when three panels cannot fit at a readable size. On a 390 × 844 phone, the play area alone needs most of the height.
- **No `overflow: hidden` on the page.** The brief rules it out as a way of hiding content. The body can still scroll as a last resort below the tested sizes, rather than cutting controls off.

The game rules, the API, the SQLite database and the five-attempt limit were not touched.

## D23. Add a .NET backend next to the Node one instead of replacing it

The brief asks for an ASP.NET Core API that replaces the Node backend, but also says not to remove Node until the .NET version is fully tested. The .NET server is written and tested in process, but it has not yet been run as a real server in a browser here (see [testing.md](testing.md#earlier-run-net-backend)). So both backends stay. They use the same files and routes. *Alternative:* delete the Node server now, which would leave the project with an untested backend.

## D24. Hand-matched routes in the .NET API

ASP.NET routing ignores letter case and allows a trailing slash. The Node server does neither, and the browser tests and error messages depend on that. The .NET handler therefore matches paths itself, in one file, with the same patterns as Node. It is a little longer than minimal-API `MapGet` calls but behaves identically.

## D25. Suggest Next Guess is a read-only server call with a validated fallback

The suggestion is computed on the server from the public view only, so it cannot leak the secret. It is checked before use, falls back to a simple rule when the service fails, times out or answers badly, and never changes the game or counts as an event. The browser checks the answer again and drops one that is out of date. The button sits in the Hints title row and the result replaces the helper line below it, because a separate row made the 768 × 1024 layout scroll (found by the layout test).

## D26. The Node server gets the same suggestion route

The first version of Suggest Next Guess was written for the .NET server only, so on the Node server the button always said "not available". The Node server is the one that has been tested in a browser, so it now has the same `GET /api/games/{id}/suggestion` route. The logic lives in `src/shared/suggestion.ts` (pure functions, also used by the browser to check an answer) and `src/server/suggestion.ts` (service, timeout and fallback). The numbers it gives match the C# tests (for example 15 on a new game, 20 after a guess of 10). The C# code was not changed. *Alternative:* leave the feature .NET-only, which would make the default server look broken.
