# Game design

This document is the game contract. The code in `src/shared/rules.ts` and `src/shared/points.ts` implements it, and `tests/fixtures/shared-cases.json` pins it down with literal expected values.

The range and attempt count were changed on 2026-12-11, from 1–20 with six attempts (as in the original brief) to 1–30 with five attempts. See decision D13. The page calls attempts **lives**: a guess that is accepted costs one life.

## Rules

| Setting | Behaviour |
| --- | --- |
| Hidden number | One integer from 1 to 30 inclusive, chosen when a round starts |
| Lives (attempts) | Five accepted, distinct guesses |
| Feedback | `correct`, `higher` (the secret is higher than the guess), `lower` |
| Missed clue | A valid, new guess that the earlier clues had already ruled out. It is **accepted**, costs a life and leaves the range as it was. The answer says which earlier guess it contradicts |
| Close | A wrong guess within 3 of the secret is marked `close`, and the page shows a "Warm: within 3!" chip beside the reaction's headline (just "Warm" on a phone, to keep the card one height). Nothing else changes |
| Hints | `parity`, `prime`, `divisibility`; each once per round; never costs a life |
| Win | A correct guess, including on the fifth (last) life |
| Loss | The fifth accepted guess is wrong |
| Points | Win: 50 + 20 × lives left + 10 × unused hints − 10 × missed clues (never below 10). Loss: 5 |
| Streak | Wins in a row, counted from the newest finished game |
| Play again | A new round for the same player starts at once: new session ID, new secret, five lives, three hints, empty history of guesses |

## Player workflow

1. **Welcome** (`#/`). The player types a name, picks an avatar (or keeps the neutral one) and chooses **Let's play**. The name finds the existing player or creates a new one, with any capitalisation. A short 3-2-1-GO countdown follows (a tap or Enter skips it, and reduced motion removes it), greeting new players with "Nice to meet you" and returning ones with "Welcome back".
2. **Home** (`#/home`). A new player sees an invitation to play. A returning player sees six numbers (points, games, wins, win rate, current and best streak), a points-per-game chart for the last 15 games, a win/loss ring and a paged list of recent games. **Play** starts a round.
3. **Play** (`#/play`). The server picks a secret from 1 to 30 and starts a round with five lives. The player taps a tile (or types the number) and confirms with **Guess** or by tapping the tile again. Each accepted guess costs a life and gets "too low", "too high" or the missed-clue message, and the possible range narrows. The player may flip each of the three hint cards once, or ask for a suggested next guess, whenever they like. Neither costs a life.
4. **Result.** The round ends with a win (correct guess, even on the fifth life) or a loss (five wrong guesses). A win shows the number, a short confetti burst, the points with their breakdown and the streak. A loss reveals the number gently and shows what would have been needed. Either way the finished game is saved to the player's history in SQLite.
5. **Play again** starts the next round for the same player straight away. **Back to home** returns to the dashboard.
6. **Leaving.** Going Home, using the browser's Back button or logging out while a round has at least one guess asks first ("Your current round won't be saved."). An unfinished round is never written to the history. A refresh keeps the round: the page asks the server for it again.
7. **Log out** forgets the player in this tab. The last name and avatar are remembered in the browser for next time.

Routes are checked: `#/home` and `#/play` without a signed-in player go to `#/`, `#/play` without a round in progress goes to `#/home`, and an unknown address goes to `#/`.

## State

The server keeps a private `Round`:

```ts
{ status: 'playing' | 'won' | 'lost', config, secret, attemptsRemaining,
  guesses: { value, feedback, missedClue?: { contradicts }, close?: true }[],
  hints: HintResult[], interval: { low, high } }
```

The browser sees a `PublicView`. It has the same fields without `config`, adds `hintsRemaining` and `availableHints`, and carries `secret` only when `status` is `won` or `lost`. The page keeps its own state around it (who is signed in, the avatar, the history, the open round, a busy flag, a banner), described in [architecture.md](architecture.md).

`feedback` is still only `correct`, `higher` or `lower`. `missedClue` and `close` are optional extras on a guess, so everything that only reads `feedback` (the .NET engine, older clients) keeps working. The shared test fixture (`tests/fixtures/shared-cases.json`, version 4) holds the new fields in separate blocks that only the TypeScript tests read.

## Actions

### Guess

Input can be a JSON number or a string. Strings are trimmed and must then match `^[+-]?\d+$`. That rule makes `" 7 "` legal while rejecting `"10abc"`, `"1e1"` and `"0x10"`, even though JavaScript's `Number()` or `parseInt()` would accept some of them. The page only ever sends a tile or typed number from 1 to 30; the checks stay on the server for every other client.

Checks run in this order, and the first failure wins:

1. Round is over: `GAME_OVER`
2. Empty or missing: `EMPTY_GUESS`
3. Decimal such as `7.5` or `.5`: `NOT_INTEGER`
4. Anything else non-integer: `NOT_A_NUMBER`
5. Outside 1–30: `OUT_OF_RANGE`
6. Already guessed: `DUPLICATE_GUESS` (free: no life is spent, and the page says "Already tried!")

A valid guess is appended to the guess list and costs one life. If it is correct, the status becomes `won` immediately. Otherwise the interval narrows, and if no lives remain the status becomes `lost`.

### Missed clue

A guess is a **missed clue** when it is valid and new but lies outside the range the earlier clues allow (`guess < low` or `guess > high`). It is not refused. It costs a life like any other guess, the range stays exactly as it was, and the record gets `missedClue: { contradicts }`, where `contradicts` is the earlier guess that set the nearest edge of the range (the edge is always one past that guess).

| Step | Lives | Range | Answer |
| --- | --- | --- | --- |
| Start | 5 | 1–30 | |
| Guess 10 (secret 14) | 4 | 11–30 | Too low |
| Guess 3 | 3 | 11–30 | Missed clue: "You already learned it's higher than 10 — 3 can't be it. That one cost a heart." |

The server's message for the same guess reads "Missed clue: you already knew it is higher than 10, so 3 can't be it. That cost an attempt." A missed clue on the last life ends the round as a loss. The earlier rule accepted such guesses too; what changed is that the answer now names the clue that was ignored, and that they cost points.

### Hint

1. Round is over: `GAME_OVER`
2. Type not one of `parity`, `prime`, `divisibility`: `UNKNOWN_HINT`
3. Already used this round: `HINT_ALREADY_USED`

A valid hint appends its result and changes nothing else.

| Hint | Result |
| --- | --- |
| parity | `Even` or `Odd` |
| prime | `Prime`, `Not prime`, or for 1, `Neither prime nor composite` |
| divisibility | Two separate facts, for example 15: `Divisible by 3; divisible by 5`, 14: `Not divisible by 3; not divisible by 5` |

### Suggest next guess

An extra, separate from the three hints, found at the bottom of the hint sheet. It suggests a number to try next, using only what the player can already see: the range that is left and the earlier guesses. It never uses the secret.

- The suggestion is the unguessed number closest to the middle of the range that is left (the lower one if two are equally close). A new game suggests 15; after guessing 10 against a higher secret, the range is 11–30 and it suggests 20.
- It never costs a life, changes the round or adds an event, however often it is used.
- The server checks every suggestion before sending it. If the service fails, takes longer than two seconds, or gives a number that is not allowed (already guessed, outside the range left), the server sends a simple fallback instead: the lowest number still possible.
- The page checks the answer again and ignores one that arrives after the game has moved on (a guess, a new round). If the request fails it shows "Suggestions are not available right now." When a suggestion arrives the sheet closes and a "Try 20" chip appears at the end of the "Your guess" strip (above the board on a phone, beside it from 900 px wide); tapping the chip selects that tile, and the tile is outlined.
- Once the round is over it is not available.

## Points and streaks

| Result | Points |
| --- | --- |
| Win | 50 + 20 × lives left + 10 × hints not used − 10 × missed clues, but never below 10 |
| Loss | 5 |

"Lives left" is the lives remaining after the winning guess. The result panel lists each line, for example a win on the fourth guess with one hint used and one missed clue: 50 + 20 × 1 + 10 × 2 − 10 × 1 = 80. With five lives and three hints the best possible round is 50 + 80 + 30 = 160 (a win on the first guess without hints). With the default settings a win cannot fall below 20: the winning guess is never a missed clue and neither is the first guess, so at most three of the five guesses are, and the worst case is 50 + 0 + 0 − 30. The floor of 10 only guards other settings.

Nothing about points is stored. `src/shared/points.ts` works them out from the rows the history table already has (the secret, the guesses in order, how many hints were used and the result), which is why no database migration was needed. The server does this when it builds a player's history, and the page does the same for the round that has just ended. The history reply carries `stats.totalPoints`, `stats.currentStreak`, `stats.bestStreak` and `points` on each game. A server that does not send them (the .NET one) is handled: the page works them out itself.

A **streak** is a run of wins counted from the newest finished game backwards (`computeStreaks`); the best streak is the longest run anywhere in the history. A loss resets the current streak to zero.

## Invariants

- A rejected action returns the *same* round object: no counter, history, hint or interval changes.
- `low <= secret <= high` at all times.
- For every past guess with feedback `higher`, `low > guess`; for `lower`, `high < guess`.
- The interval never widens. A missed clue leaves it exactly as it was. The update uses `max`/`min` for this reason.
- `attemptsRemaining = 5 - guesses.length`.
- A guess has `missedClue` exactly when it was outside the interval at that moment, and `contradicts` is then `low - 1` (guess too low) or `high + 1` (guess too high).
- A playing view never contains the secret. `parseView` in the client rejects one that does, treating it as a broken server.
- Once a round is over, `availableHints` is empty and both guesses and hints return `GAME_OVER`. Results of hints already used stay visible.

## Example (secret 14)

| Step | Lives | Range | Shown |
| --- | --- | --- | --- |
| Start | 5 | 1–30 | |
| Guess 10 | 4 | 11–30 | Too low |
| Even/odd hint | 4 | 11–30 | Even |
| Guess 16 | 3 | 11–15 | Too high |
| Prime hint | 3 | 11–15 | Not prime |
| Guess 14 | 2 | 14 | Won, number revealed: 50 + 40 + 10 = 100 points |
| Guess 15 | 2 | 14 | Rejected: `GAME_OVER` |

## Edge cases

- Correct on the fifth guess wins with `attemptsRemaining = 0`.
- Five guesses always suffice with perfect play: halving 1–30 each time leaves at most 15, 7, 3, 1 candidates before the fifth guess.
- Secret 1: the prime hint says "Neither prime nor composite". Guessing 2 narrows the range to exactly 1.
- Secret 30: guessing 29 narrows the range to exactly 30. Values 21–30 are ordinary legal guesses.
- When only one number is left the range line says "It must be 14!" and that tile pulses.
- `"  12  "` is accepted as 12; `"07"` as 7; `"+3"` as 3; `"-3"` is out of range.
- JSON `7.0` arrives as the number 7 and is accepted. The string `"7.0"` is rejected as a decimal.
- A guess or hint sent after the round is over is refused with `GAME_OVER`, whichever tab it came from. A second tab that still shows the old round catches up when it gets the focus again.
- Double-clicking Guess, or pressing Enter twice, sends one guess: the page does one thing at a time and drops a late answer for an older request.
- Names: 2 to 20 characters, letters and digits from any script with single spaces and `- _ . '` inside, starting and ending with a letter or digit. Capitalisation does not matter ("aiko" and "Aiko" are the same player). An emoji (or a keycap, a digit drawn inside a square), a name that is too short or too long, or an empty one is refused under the field with a friendly message, before anything is sent (see `src/shared/username.ts`). Accents and other combining marks are fine, and three kinds of invisible mark (the combining grapheme joiner and the variation selectors) are dropped before the name is checked, so a name pasted with one is the same player as the same name typed by hand.
