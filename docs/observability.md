# Observability, hint modes and release identity

This document is the contract for three small additions to Number Quest: **request IDs** that tie a failed request to the server's log, **hint modes** that make the advisory "Suggest next guess" service fail on purpose, and a **release identity** that shows which build answered. These rules are built into the **Node** server, which is the server the game runs on. The .NET server in `dotnet/` was **not** changed (section 5). The contract was written before the code, so that each rule has a test that failed first (see [../evidence/](../evidence/)).

Nothing here changes the game rules, the database schema or the page's screens.

## 1. Request IDs

Every HTTP request gets an ID. The ID is returned to the caller, written to the server's log, stored on the game events the request caused, and shown to the player when a server answer made something go wrong. That lets someone who sees "Reference: abc123" on screen find the log line and the event of the same request.

### Rules

| Rule | Detail |
| --- | --- |
| Header | `X-Request-Id`, on the request (optional) and on **every response the application sends**: JSON, static files, 4xx and 5xx, `/healthz`. The one exception is a reply that Node itself sends before the application sees the request, for example 400 for a request line that cannot be read or 431 for oversized headers: it has no ID, and nothing is logged for it. |
| Valid ID | 1 to 64 characters from `A-Z a-z 0-9 . _ -` (`^[A-Za-z0-9._-]{1,64}$`). |
| Incoming ID | A valid `X-Request-Id` on the request is reused, so a caller (or a test, or the HTTP runner) can choose an ID and then search for it. |
| Generated ID | A missing or invalid incoming ID is replaced by a new random UUID v4 in lower case. An invalid ID is never an error and is never echoed. More than one `X-Request-Id` header counts as invalid. |
| Envelope | Every JSON body that has `accepted` and `message` (game actions, `GET /api/games/{id}`, the suggestion route, and every error body) also has `"requestId": "<id>"`. `/healthz`, `/api/game-config`, the success bodies of `/api/players…` and `/api/games/{id}/events` carry the ID in the header only. |
| Events | Every game event caused by a request has `requestId` (the ID of that request). It is in the `/api/games/{id}/events` list and in the console JSON line printed with `NQ_LOG_EVENTS=1`. A restart records two events (the old round's `restart` and the new round's `start`); both carry the ID of the one request. |

### Log lines

Existing lines keep their text and get a suffix. `NQ_QUIET=1` still switches all of them off.

```text
<METHOD> <path> <status> <ms>ms requestId=<id>[ code=<CODE>][ hint=<source>[:<reason>]]
[database] <METHOD> <path>: <message>[ (<cause>)] requestId=<id>
[error] <METHOD> <path>: <message> requestId=<id>
```

- ` code=<CODE>` is added when the answer carries an error or rejection code (`SESSION_NOT_FOUND`, `GAME_OVER`, `MALFORMED_REQUEST`, `DUPLICATE_GUESS`, …).
- ` hint=…` is added only for `GET /api/games/{id}/suggestion` (see section 2).
- The `[database]` and `[error]` line is written when the failure is caught, before the request line of the same request.
- Example: `POST /api/games/3f9c…/guesses 409 2ms requestId=3a1b6f0e-… code=GAME_OVER`.

### In the page

The page reads the ID from the `X-Request-Id` response header (checked against the same pattern; the body's `requestId` is the fallback). A banner that was caused by a server answer shows a second line, **Reference: `<id>`**, under its text (`data-testid="banner-reference"`). The text of the banner (`data-testid="banner-text"`) is unchanged. There is no reference on the offline banner or on a network failure, because nothing answered and so no ID exists.

### Tracing a failed request

1. Note the reference on the banner (or the `X-Request-Id` header, or `requestId` in the JSON).
2. Find the server's line: `grep "requestId=<id>"` on the process output, or in a log system a line filter on the same text. In Grafana with a Loki data source that is a query of the form ``{<your app labels>} |= `<id>` `` (a template: the label names of the classroom set-up are not known here and the query was **not run** against a Grafana in this project: **Yet to Finish**).
3. For a game action, `GET /api/games/{sessionId}/events` lists the event with the same `requestId`, with `accepted`, `code` and the view before and after. A rejected action shows `before` equal to `after`.

## 2. Hint modes

"Suggest next guess" is advice. It never changes the round. The server asks an advisory service for a number, checks the answer, and falls back to the lowest number still possible when the service fails, answers badly or is too slow. Hint modes let an operator make the service misbehave, so those paths can be shown on demand.

| Setting | Values | Default |
| --- | --- | --- |
| `NQ_HINT_MODE` | `success`, `validation`, `timeout` (not case sensitive, spaces around it are ignored) | `success` |
| `NQ_SUGGEST_TIMEOUT_MS` | whole milliseconds (unchanged) | `2000` |

Any other value stops the server at start-up with `NQ_HINT_MODE must be one of: success, validation, timeout.`. A mode other than `success` prints `[startup] hint mode: <mode> (simulated advice service)` once.

| Mode | The advisory service | Answer of the route |
| --- | --- | --- |
| `success` | The built-in service: the unguessed number closest to the middle of the range left | `suggestion: { value, source: "service" }` |
| `validation` | Gives advice the server must refuse: the player's **most recent guess** again (already guessed), or `max + 1` (outside the game) when there are no guesses yet | `suggestion: { value, source: "fallback", reason: "invalid" }` |
| `timeout` | Answers only after the timeout plus one second | `suggestion: { value, source: "fallback", reason: "timeout" }`, after about `NQ_SUGGEST_TIMEOUT_MS` |

- `reason` exists only when `source` is `"fallback"`. Its values are `invalid` (the answer was not a possible next guess), `timeout` (no answer in time) and `error` (the service threw or was rejected; no mode produces it, tests do).
- The fallback `value` is always legal (inside the range left, not guessed before).
- The request log line ends with ` hint=service`, or ` hint=fallback:<reason>`.
- Invariants, in every mode: the route never changes the round, never adds an event, never costs a life; `GET /api/games/{id}` is identical before and after; the round can still be played and won; a finished round answers `409 GAME_OVER` as before.
- The page needs no change. It already shows a fallback like any other suggestion and drops an answer that arrives after the round moved on.

## 3. Release identity

| Setting | Values | Default |
| --- | --- | --- |
| `NQ_RELEASE_ID` | 1 to 80 characters from `A-Z a-z 0-9 . _ : + -` | unset |

When set, `GET /healthz` answers `{"status":"ok","release":"<id>"}`. When unset the body stays `{"status":"ok"}`. An invalid value stops the server at start-up. The release rehearsal sets it to the identity of the build it starts, so `/healthz` can say which build answered. A build from a commit that predates this setting ignores it and answers `{"status":"ok"}`: that is the case for the rehearsal's known-good build until the new work is committed.

## 4. Code-level contract

These names are what the first tests are written against.

### Node (TypeScript)

| Where | Name | Meaning |
| --- | --- | --- |
| `src/shared/request-id.ts` | `REQUEST_ID_PATTERN`, `isValidRequestId(value: unknown): value is string` | The rule above, shared with the page |
| `src/server/request-id.ts` | `resolveRequestId(incoming: string \| string[] \| undefined): string` | A valid incoming ID, or a new UUID |
| `src/shared/models.ts` | `ApiEnvelope.requestId?`, `GameEvent.requestId?` | Optional strings |
| `src/server/session.ts` | `GameService.start/guess/hint/restart(…, requestId?)` | A last, optional parameter stored on the events |
| `src/server/suggestion.ts` | `HINT_MODES`, `type HintMode`, `parseHintMode(value: string \| undefined): HintMode`, `simulatedSuggestionService(mode: HintMode, timeoutMs: number): SuggestionService`; `Suggestion.reason?` | Hint modes |
| `src/server/release-id.ts` | `parseReleaseId(value: string \| undefined): string \| undefined` | Release identity |
| `src/server/app.ts` | `AppOptions.releaseId?: string`, existing `AppOptions.log` | Used by `/healthz` and by the log lines |
| `src/client/api.ts` | `ApiError(kind, message, status?, code?, requestId?)` (the ID is a new fifth, optional parameter, readable as `error.requestId`), `EnvelopeResult.requestId?`, failed `PlayerResult.requestId?`, `parseEnvelope` keeping a valid `requestId` | What the page keeps from a response |
| `src/client/core/controller.ts` | `Banner.reference?: string` | The reference shown on a banner |

## 5. What is not covered

- **The .NET server has none of this.** It has no request ID, no `reason` on a fallback, no `NQ_HINT_MODE` and no `NQ_RELEASE_ID`. Its 221 xUnit tests still pass and are untouched. Bringing it level is **Yet to Finish**: it would be a separate piece of work with its own tests written first (it was left out on purpose to keep this work small). [dotnet.md](dotnet.md) says the same.
- **No dashboard (Yet to Finish).** Nothing here sends logs to Grafana or Loki. The trace in section 1 uses the process output, which is the only place the lines exist in this project. The Loki query above is a template and was not run.
- **The release identity says which build answered; it is not a deployment.** The local release rehearsal (see [../README.md](../README.md)) selects between a known-good and a candidate build on one machine. It is not GitOps, and it does not touch the classroom environment; a deployment and GitOps are **Yet to Finish**.
