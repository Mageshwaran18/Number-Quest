# Game design

This document is the game contract. The code in `src/shared/rules.ts` implements it, and `tests/fixtures/shared-cases.json` pins it down with literal expected values.

The range and attempt count were changed on 2026-12-11 at the learner's request, from 1–20 with six attempts (as in the original brief) to 1–30 with five attempts. See decision D13.

## Rules

| Setting | Behaviour |
| --- | --- |
| Hidden number | One integer from 1 to 30 inclusive, chosen when a round starts |
| Attempts | Five valid, distinct guesses |
| Feedback | `correct`, `higher` (secret is higher than the guess), `lower` |
| Hints | `parity`, `prime`, `divisibility`; each once per round; never costs an attempt |
| Win | A correct guess, including on the fifth (last) attempt |
| Loss | The fifth valid guess is wrong |
| Restart | New session ID, new secret, five attempts, three hints, empty history |

## Player workflow

1. The player types a name and chooses **Start Game**. The name finds the existing player or creates a new one.
2. The server picks a secret from 1 to 30 and starts a round with five attempts.
3. The player guesses. Each valid guess spends an attempt and gets "too low" or "too high". The possible range narrows.
4. At any time the player can use each of the three hints once, or ask for a suggested next guess. Neither costs an attempt.
5. The round ends with a win (correct guess, even on the fifth attempt) or a loss (five wrong guesses). The number is shown.
6. The finished game is saved to the player's history in SQLite. **Play Again** reloads the page and asks for the next player's name.

## State

The server keeps a private `Round`:

```ts
{ status: 'playing' | 'won' | 'lost', config, secret, attemptsRemaining,
  guesses: { value, feedback }[], hints: HintResult[], interval: { low, high } }
```

The browser sees a `PublicView`. It has the same fields without `config`, adds `hintsRemaining` and `availableHints`, and carries `secret` only when `status` is `won` or `lost`. The client adds one phase of its own, `ready`, for the welcome screen before a round exists.

## Actions

### Guess

Input can be a JSON number or a string. Strings are trimmed and must then match `^[+-]?\d+$`. That rule makes `" 7 "` legal while rejecting `"10abc"`, `"1e1"` and `"0x10"`, even though JavaScript's `Number()` or `parseInt()` would accept some of them.

Checks run in this order, and the first failure wins:

1. Round is over: `GAME_OVER`
2. Empty or missing: `EMPTY_GUESS`
3. Decimal such as `7.5` or `.5`: `NOT_INTEGER`
4. Anything else non-integer: `NOT_A_NUMBER`
5. Outside 1–30: `OUT_OF_RANGE`
6. Already guessed: `DUPLICATE_GUESS`

A valid guess is appended to history and spends one attempt. If it is correct, the status becomes `won` immediately. Otherwise the interval narrows, and if no attempts remain the status becomes `lost`.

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

### Suggest Next Guess

An extra, separate from the three hints. It suggests a number to try next, using only what the player can already see: the range that is left and the earlier guesses. It never uses the secret.

- The suggestion is the unguessed number closest to the middle of the range that is left (the lower one if two are equally close). A new game suggests 15; after guessing 10 against a higher secret, the range is 11–30 and it suggests 20.
- It never costs an attempt, changes the round or adds an event, however often it is used.
- The server checks every suggestion before sending it. If the service fails, takes longer than two seconds, or gives a number that is not allowed (already guessed, outside the range left), the server sends a simple fallback instead: the lowest number still possible.
- The page checks the answer again and ignores one that arrives after the game has moved on (a guess, a new round). If the request fails it shows "Suggestions are not available right now."
- Once the round is over it is not available.

## Invariants

- A rejected action returns the *same* round object: no counter, history, hint or interval changes.
- `low <= secret <= high` at all times.
- For every past guess with feedback `higher`, `low > guess`; for `lower`, `high < guess`.
- The interval never widens. Guessing 4 after the range is already 11–30 is legal, spends an attempt, and leaves the range at 11–30. The update uses `max`/`min` for this reason.
- `attemptsRemaining = 5 - guesses.length`.
- A playing view never contains the secret. `parseView` in the client rejects one that does, treating it as a broken server.
- Once a round is over, `availableHints` is empty and both guesses and hints return `GAME_OVER`. Results of hints already used stay visible.

## Example (secret 14)

| Step | Attempts | Range | Shown |
| --- | --- | --- | --- |
| Start | 5 | 1–30 | |
| Guess 10 | 4 | 11–30 | Try higher |
| Even/odd hint | 4 | 11–30 | Even |
| Guess 16 | 3 | 11–15 | Try lower |
| Prime hint | 3 | 11–15 | Not prime |
| Guess 14 | 2 | 14 | Won, number revealed |
| Guess 15 | 2 | 14 | Rejected: `GAME_OVER` |

## Edge cases

- Correct on the fifth guess wins with `attemptsRemaining = 0`.
- Five guesses always suffice with perfect play: halving 1–30 each time leaves at most 15, 7, 3, 1 candidates before the fifth guess.
- Secret 1: the prime hint says "Neither prime nor composite". Guessing 2 narrows the range to exactly 1.
- Secret 30: guessing 29 narrows the range to exactly 30. Values 21–30 are ordinary legal guesses.
- `"  12  "` is accepted as 12; `"07"` as 7; `"+3"` as 3; `"-3"` is out of range.
- JSON `7.0` arrives as the number 7 and is accepted. The string `"7.0"` is rejected as a decimal.
