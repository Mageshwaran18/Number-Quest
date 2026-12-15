# 02 GAP-1: request IDs, from the screen to the log

Before: a failed request left nothing to search for. After: the ID the server gave the request is in the response header, in the JSON, in the server's log line, on the game event, and, when a server answer made a banner appear, on the screen as **Reference: `<id>`**. The rules are in [../docs/observability.md](../docs/observability.md#1-request-ids).

## What changed

| Where | Change |
| --- | --- |
| `src/server/app.ts` | Reads or makes the ID first thing, sets `X-Request-Id` on every response, adds `requestId` to every JSON answer that has `accepted` and `message`, and ends the request, `[database]` and `[error]` log lines with `requestId=<id>` (and ` code=<CODE>` for a rejection) |
| `src/server/request-id.ts`, `src/shared/request-id.ts` | A valid incoming ID (1 to 64 characters of `A-Z a-z 0-9 . _ -`) is reused; anything else is replaced by a new UUID, never echoed and never an error |
| `src/server/session.ts`, `telemetry.ts`, `src/shared/models.ts` | The ID is stored on the events the request caused (a restart's two events share it) and printed with `NQ_LOG_EVENTS=1` |
| `src/client/api.ts`, `core/controller.ts`, `components/banner.ts`, `public/styles.css` | The page keeps a valid ID from the header (or the body), and a banner caused by a server answer shows a second line, **Reference: `<id>`**. No answer, no ID, no line (offline banner, network failure) |

## Tests, written first

| Layer | Failing run (before) | Passing run (after) | File |
| --- | --- | --- | --- |
| Server: ID rules, header, body, log, events | [node-server-before.txt](raw/baseline/node-server-before.txt): 50 failed, 19 passed | [node-server-after.txt](raw/after/node-server-after.txt): 69 passed | `tests/unit/request-id.test.ts` (with the hint and release tests) |
| Page: parsing, banner reference | [client-before.txt](raw/baseline/client-before.txt): 9 failed, 3 passed | [client-after.txt](raw/after/client-after.txt): 12 passed | `tests/unit/client-reference.test.ts` |
| Page in a real browser | **no failing run was saved** for this spec, so it is not a failing-before and passing-after pair | 12 passed (6 scenarios on a desktop and a phone profile), see [06](06-test-results.md) | `tests/e2e/reference.spec.ts` |

The unit-test files have the same SHA-256 in the before and after runs ([node-server-tests.sha256](raw/baseline/node-server-tests.sha256), [client-tests.sha256](raw/baseline/client-tests.sha256)).

The browser spec has six scenarios: (1) **a real server failure**: a saved player the server has never seen makes the page ask for the history, the server answers 404 `PLAYER_NOT_FOUND`, and the banner "That player could not be found. Enter your name again." shows the ID the server sent; (2) a stubbed 503 with `x-request-id: stub-503-ref` shows that reference; (3) an aborted request shows none; (4) going offline shows none; (5) dismissing the banner removes the line; (6) at 390 pixels wide the line causes no sideways scroll.

Two honest notes about that spec:

- Its first scenario was first written to start from the "start a round" request. The page asks for the history first when it opens with a saved player, so the scenario was moved to the history request. The "start a round" path for a missing player is covered by a unit test but **not** by a browser test.
- On its first run against the finished server, scenario 1 failed on both profiles. The cause was the test: at start-up the page asks for the history twice and only the newest answer may raise the banner, but the test compared the banner with the **first** answer. The test now collects all answers and compares with the last one; the code was not changed. The failing output was not saved.

## Run against the real server

`node scripts/evidence.mjs` ([raw/after/evidence-run.txt](raw/after/evidence-run.txt): **70 checks, all passed**) starts the built server and sends four requests in the `trace` scenario, with its own IDs for three of them. The server's own output ([raw/trace/server.log](raw/trace/server.log)) is the only log there is; the checks search it by text. Full report: [raw/trace/report.md](raw/trace/report.md), every request and answer: [raw/trace/requests.json](raw/trace/requests.json).

| Request | Status and code | ID in the header and in the JSON | Log line | Event |
| --- | --- | --- | --- | --- |
| a guess to a session that does not exist | 404 `SESSION_NOT_FOUND` | `evidence-trace-001` | `POST /api/games/0000…/guesses 404 1ms requestId=evidence-trace-001 code=SESSION_NOT_FOUND` | none (no game action happened) |
| a malformed body to a real session | 400 `MALFORMED_REQUEST` | `evidence-trace-002` | `POST /api/games/7cb4…/guesses 400 1ms requestId=evidence-trace-002 code=MALFORMED_REQUEST` | none |
| a guess after the round was won | 409 `GAME_OVER` | `evidence-trace-003` | `POST /api/games/7cb4…/guesses 409 4ms requestId=evidence-trace-003 code=GAME_OVER` | found, with `accepted: false` and the same `requestId` |
| the same, with no ID sent | 409 `GAME_OVER` | `a64abc7f-1787-4602-8dd3-c042c9b00013` (made by the server, a UUID) | `… 409 4ms requestId=a64abc7f-1787-4602-8dd3-c042c9b00013 code=GAME_OVER` | found |

To follow one request: take the ID (`evidence-trace-003`), search the server output for `requestId=evidence-trace-003`, then look in `GET /api/games/<sessionId>/events` for the event with that `requestId`; it shows what was asked, that it was refused and why, and that the round looked the same before and after.

The other scenarios in the same run (restart, rejections, hint modes; [03](03-hint-modes.md)) also read the ID from every answer and strip it before comparing two answers for equality.

## What this does not show

- **Grafana was not used (Yet to Finish).** There is no Grafana or Loki here. The search is a text search of the server's output, which is also what "tracing" means in this evidence. A log-system query is given in the docs only as a template that was not run.
- No ID exists when no server answered, so the offline banner and a network failure have no reference. That is intended.
- A request ID is a label for finding a request. It is not a secret and not a login, and a caller may choose it. Anything that must not be guessed uses other values.
- Only the Node server has request IDs. Request IDs on the .NET server are **Yet to Finish** ([../docs/observability.md](../docs/observability.md#5-what-is-not-covered)).
- Tracing a failure from a **real classroom environment** (a deployed copy) is **Yet to Finish**.
