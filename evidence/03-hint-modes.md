# 03 GAP-2: hint modes

"Suggest next guess" asks an advisory service for a number. The server checks the answer and uses a fallback (the lowest number still possible) when the service fails, answers badly or is too slow. `NQ_HINT_MODE` makes the service misbehave on demand, so each path can be shown. The rules are in [../docs/observability.md](../docs/observability.md#2-hint-modes).

| Mode | What the service does | What the route answers |
| --- | --- | --- |
| `success` (default) | The built-in advice | `source: "service"` |
| `validation` | Advises a number the server must refuse (the last guess again, or `max + 1`) | `source: "fallback", reason: "invalid"` |
| `timeout` | Answers one second after the timeout | `source: "fallback", reason: "timeout"` after about the timeout |

## Tests, written first

- [raw/baseline/node-server-before.txt](raw/baseline/node-server-before.txt): failing run, 50 failed | 19 passed. [raw/after/node-server-after.txt](raw/after/node-server-after.txt): 69 passed. The test file is `tests/unit/hint-modes.test.ts`; its SHA-256 is the same in both runs.
- The existing suggestion tests were made stricter (they now also assert the reason): [raw/baseline/test-changes.md](raw/baseline/test-changes.md).

## Run against the real server

`node scripts/evidence.mjs` started the built server three times, once per mode, with a fixed secret (`NODE_ENV=test`, `NQ_TEST_SECRET=14`) and `NQ_SUGGEST_TIMEOUT_MS=500`, made one guess (10), asked for a suggestion with its own request ID, and then played on. Full output: [raw/hints/report.md](raw/hints/report.md), every request in [raw/hints/requests.json](raw/hints/requests.json), the server output in `raw/hints/server-<mode>.log`. Console run: [raw/after/evidence-run.txt](raw/after/evidence-run.txt).

| Mode | HTTP | Time | Answer | Events before / after | Server log line |
| --- | --- | --- | --- | --- | --- |
| success | 200 | 2 ms | `{"value":20,"source":"service"}` | 2 / 2 | `GET …/suggestion 200 1ms requestId=evidence-hint-success hint=service` |
| validation | 200 | 1 ms | `{"value":11,"source":"fallback","reason":"invalid"}` | 2 / 2 | `GET …/suggestion 200 0ms requestId=evidence-hint-validation hint=fallback:invalid` |
| timeout | 200 | 504 ms | `{"value":11,"source":"fallback","reason":"timeout"}` | 2 / 2 | `GET …/suggestion 200 502ms requestId=evidence-hint-timeout hint=fallback:timeout` |

In every mode the script also checked, and all passed: the value is inside the interval left and was not guessed before; the stored round is identical before and after (apart from the request ID); no event was added; a guess afterwards is accepted; the log line ends with `hint=…`.

## What this shows and what it does not

- It shows that the three paths exist, are told apart in the answer, in the log and in the tests, and cost the player nothing.
- The advisory service is a **simulation** inside the server process. There is no separate network service that is being made to fail, so this says nothing about a real remote service.
- In the browser the suggestion button already showed a fallback like any other suggestion; the page was not changed for this gap and no browser test was added for the modes.
- Only the Node server has hint modes. Hint modes on the .NET server are **Yet to Finish**.

## Try it

```text
npm run build
NQ_HINT_MODE=validation npm start        # or timeout; add NQ_SUGGEST_TIMEOUT_MS=1000 to wait less
                                         # PowerShell: $env:NQ_HINT_MODE = 'validation'; npm start
curl -s -H "X-Request-Id: try-001" http://localhost:3000/api/games/<sessionId>/suggestion
```

The session ID is the `sessionId` in the answer of `POST /api/games` (which needs a `playerId` from `POST /api/players`). The browser's network tools show it too, in the address of every request of a round.

A wrong value stops the server at start-up: `NQ_HINT_MODE must be one of: success, validation, timeout.`
