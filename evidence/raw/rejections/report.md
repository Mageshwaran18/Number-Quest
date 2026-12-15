# Evidence: rejected requests leave state unchanged

Generated: 2026-12-15T05:50:44.385Z

Scenario: rejected requests leave stored state unchanged.

**Test mode:** the server was started with `NODE_ENV=test` and `NQ_TEST_SECRET=14` so the secret is known. Session `c0bab6b8-0525-4f89-88c2-78464383a170`.

| Request | Status | code | X-Request-Id |
| --- | --- | --- | --- |
| malformed JSON body | 400 | MALFORMED_REQUEST | fe80f03a-1e5d-418a-abd7-7ce72550104c |
| body without "guess" | 400 | MALFORMED_REQUEST | 48497d27-4fb7-43c9-9b55-f53fccb76c7a |
| wrong Content-Type | 400 | MALFORMED_REQUEST | a55cf2e5-af3f-442b-b6ef-38335292f53f |
| guess "abc" | 400 | NOT_A_NUMBER | 7482a342-9844-4bc7-b7a0-2bc2b0135234 |
| guess "" (empty) | 400 | EMPTY_GUESS | da5a9139-460d-4d6b-b6d3-c5f7d07f612d |
| guess 0 | 400 | OUT_OF_RANGE | 8691ff3b-9064-4340-baf4-c1dc61d76d0a |
| guess 31 | 400 | OUT_OF_RANGE | 9ef81a07-ce7e-4849-b30a-51c5f1cf4734 |
| duplicate guess 10 | 409 | DUPLICATE_GUESS | 67f75cf9-2d58-493b-a23f-f68a7ae0829f |

## Final state (after the round was won, after restart)

```json
{
  "accepted": true,
  "sessionId": "c0bab6b8-0525-4f89-88c2-78464383a170",
  "state": {
    "status": "won",
    "secret": 14,
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 2,
    "hintsRemaining": 0,
    "availableHints": [],
    "interval": {
      "low": 14,
      "high": 14
    },
    "guesses": [
      {
        "value": 10,
        "feedback": "higher"
      },
      {
        "value": 20,
        "feedback": "lower"
      },
      {
        "value": 14,
        "feedback": "correct"
      }
    ],
    "hints": []
  },
  "message": "",
  "requestId": "867fe9ac-11d3-4f18-a5b7-e436c3506cf3"
}
```

## Checks

| Result | Check | Detail |
| --- | --- | --- |
| PASS | first valid guess 10 accepted (200) | status 200 |
| PASS | malformed JSON body: status 400 and code MALFORMED_REQUEST | got 400 MALFORMED_REQUEST |
| PASS | malformed JSON body: stored state unchanged |  |
| PASS | body without "guess": status 400 and code MALFORMED_REQUEST | got 400 MALFORMED_REQUEST |
| PASS | body without "guess": stored state unchanged |  |
| PASS | wrong Content-Type: status 400 and code MALFORMED_REQUEST | got 400 MALFORMED_REQUEST |
| PASS | wrong Content-Type: stored state unchanged |  |
| PASS | guess "abc": status 400 and code NOT_A_NUMBER | got 400 NOT_A_NUMBER |
| PASS | guess "abc": stored state unchanged |  |
| PASS | guess "" (empty): status 400 and code EMPTY_GUESS | got 400 EMPTY_GUESS |
| PASS | guess "" (empty): stored state unchanged |  |
| PASS | guess 0: status 400 and code OUT_OF_RANGE | got 400 OUT_OF_RANGE |
| PASS | guess 0: stored state unchanged |  |
| PASS | guess 31: status 400 and code OUT_OF_RANGE | got 400 OUT_OF_RANGE |
| PASS | guess 31: stored state unchanged |  |
| PASS | duplicate guess 10: status 409 and code DUPLICATE_GUESS | got 409 DUPLICATE_GUESS |
| PASS | duplicate guess 10: stored state unchanged |  |
| PASS | valid guess 20 still works after the invalid ones | status 200 |
| PASS | guess 14 wins the round | status won |
| PASS | guess after completion: 409 GAME_OVER | got 409 GAME_OVER |
| PASS | guess after completion: state unchanged |  |
| PASS | guess after completion: history games count unchanged | 0 -> 1 -> 1 |
| PASS | finished round unchanged after server restart |  |

Raw data: `requests.json` (every request and response), `server-*.log` (server output).
