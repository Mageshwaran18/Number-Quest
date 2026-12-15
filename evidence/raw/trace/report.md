# Evidence: tracing a failed request

Generated: 2026-12-15T05:50:46.516Z

Scenario: a failed request found by its ID in the response, the server log and the event.

**Test mode:** `NODE_ENV=test`, `NQ_TEST_SECRET=14`. Session `7cb46912-a30d-43ab-a410-68acc6471988`.

**Grafana was NOT used.** No log system or Grafana instance was involved: the log lines are the server's own standard output, captured in `server.log` and searched here by string match.

## Trace table

| Request | Status | requestId | Log line | Event found |
| --- | --- | --- | --- | --- |
| guess to unknown session | 404 | `evidence-trace-001` | `POST /api/games/00000000-0000-4000-8000-000000000000/guesses 404 1ms requestId=evidence-trace-001 code=SESSION_NOT_FOUND` | n/a (no event for this request) |
| malformed JSON to real session | 400 | `evidence-trace-002` | `POST /api/games/7cb46912-a30d-43ab-a410-68acc6471988/guesses 400 1ms requestId=evidence-trace-002 code=MALFORMED_REQUEST` | n/a (no event for this request) |
| guess after the round was won | 409 | `evidence-trace-003` | `POST /api/games/7cb46912-a30d-43ab-a410-68acc6471988/guesses 409 4ms requestId=evidence-trace-003 code=GAME_OVER` | yes |
| guess after win, no own X-Request-Id | 409 | `a64abc7f-1787-4602-8dd3-c042c9b00013` | `POST /api/games/7cb46912-a30d-43ab-a410-68acc6471988/guesses 409 4ms requestId=a64abc7f-1787-4602-8dd3-c042c9b00013 code=GAME_OVER` | yes |

### guess to unknown session

- Response header: `X-Request-Id: evidence-trace-001`
- body.requestId: `evidence-trace-001`
- Log line: `POST /api/games/00000000-0000-4000-8000-000000000000/guesses 404 1ms requestId=evidence-trace-001 code=SESSION_NOT_FOUND`
- Event: none expected (request never reached a game action)

### malformed JSON to real session

- Response header: `X-Request-Id: evidence-trace-002`
- body.requestId: `evidence-trace-002`
- Log line: `POST /api/games/7cb46912-a30d-43ab-a410-68acc6471988/guesses 400 1ms requestId=evidence-trace-002 code=MALFORMED_REQUEST`
- Event: none expected (request never reached a game action)

### guess after the round was won

- Response header: `X-Request-Id: evidence-trace-003`
- body.requestId: `evidence-trace-003`
- Log line: `POST /api/games/7cb46912-a30d-43ab-a410-68acc6471988/guesses 409 4ms requestId=evidence-trace-003 code=GAME_OVER`
- Event: 
```json
{
  "runId": "7cb46912-a30d-43ab-a410-68acc6471988",
  "sequence": 3,
  "timestamp": "2026-12-15T05:50:46.454Z",
  "action": "guess",
  "input": "15",
  "accepted": false,
  "code": "GAME_OVER",
  "before": {
    "status": "won",
    "secret": 14,
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 4,
    "hintsRemaining": 0,
    "availableHints": [],
    "interval": {
      "low": 14,
      "high": 14
    },
    "guesses": [
      {
        "value": 14,
        "feedback": "correct"
      }
    ],
    "hints": []
  },
  "after": {
    "status": "won",
    "secret": 14,
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 4,
    "hintsRemaining": 0,
    "availableHints": [],
    "interval": {
      "low": 14,
      "high": 14
    },
    "guesses": [
      {
        "value": 14,
        "feedback": "correct"
      }
    ],
    "hints": []
  },
  "requestId": "evidence-trace-003"
}
```

### guess after win, no own X-Request-Id

- Response header: `X-Request-Id: a64abc7f-1787-4602-8dd3-c042c9b00013`
- body.requestId: `a64abc7f-1787-4602-8dd3-c042c9b00013`
- Log line: `POST /api/games/7cb46912-a30d-43ab-a410-68acc6471988/guesses 409 4ms requestId=a64abc7f-1787-4602-8dd3-c042c9b00013 code=GAME_OVER`
- Event: 
```json
{
  "runId": "7cb46912-a30d-43ab-a410-68acc6471988",
  "sequence": 4,
  "timestamp": "2026-12-15T05:50:46.461Z",
  "action": "guess",
  "input": "16",
  "accepted": false,
  "code": "GAME_OVER",
  "before": {
    "status": "won",
    "secret": 14,
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 4,
    "hintsRemaining": 0,
    "availableHints": [],
    "interval": {
      "low": 14,
      "high": 14
    },
    "guesses": [
      {
        "value": 14,
        "feedback": "correct"
      }
    ],
    "hints": []
  },
  "after": {
    "status": "won",
    "secret": 14,
    "min": 1,
    "max": 30,
    "maxAttempts": 5,
    "attemptsRemaining": 4,
    "hintsRemaining": 0,
    "availableHints": [],
    "interval": {
      "low": 14,
      "high": 14
    },
    "guesses": [
      {
        "value": 14,
        "feedback": "correct"
      }
    ],
    "hints": []
  },
  "requestId": "a64abc7f-1787-4602-8dd3-c042c9b00013"
}
```

## How to search this ID in a log system

Filter the log stream for the exact text `requestId=<id>` (here: `grep "requestId=evidence-trace-003" server.log`). In a Loki-style system that is a line filter of the form `{<app labels>} |= "evidence-trace-003"`. This is a template only; it was not run against any log system. Then call `GET /api/games/{sessionId}/events` and look for the event with the same `requestId`.

## Checks

| Result | Check | Detail |
| --- | --- | --- |
| PASS | evidence-trace-001: status 404 and code SESSION_NOT_FOUND | got 404 SESSION_NOT_FOUND |
| PASS | evidence-trace-001: X-Request-Id header present and equals the sent ID | header evidence-trace-001 |
| PASS | evidence-trace-001: body.requestId equals header | body evidence-trace-001, header evidence-trace-001 |
| PASS | evidence-trace-001: server log line contains requestId=<id> | no log line |
| PASS | evidence-trace-002: status 400 and code MALFORMED_REQUEST | got 400 MALFORMED_REQUEST |
| PASS | evidence-trace-002: X-Request-Id header present and equals the sent ID | header evidence-trace-002 |
| PASS | evidence-trace-002: body.requestId equals header | body evidence-trace-002, header evidence-trace-002 |
| PASS | evidence-trace-002: server log line contains requestId=<id> | no log line |
| PASS | evidence-trace-003: status 409 and code GAME_OVER | got 409 GAME_OVER |
| PASS | evidence-trace-003: X-Request-Id header present and equals the sent ID | header evidence-trace-003 |
| PASS | evidence-trace-003: body.requestId equals header | body evidence-trace-003, header evidence-trace-003 |
| PASS | evidence-trace-003: server log line contains requestId=<id> | no log line |
| PASS | evidence-trace-003: event with the same requestId found | events carry ["377af8db-893e-4c2a-ad26-3bc455d9430b","2637959b-30ae-4f34-be84-a2fe7d9de4a3","evidence-trace-003","a64abc7f-1787-4602-8dd3-c042c9b00013"] |
| PASS | (generated): status 409 and code GAME_OVER | got 409 GAME_OVER |
| PASS | (generated): X-Request-Id header present and is a generated UUID | header a64abc7f-1787-4602-8dd3-c042c9b00013 |
| PASS | (generated): body.requestId equals header | body a64abc7f-1787-4602-8dd3-c042c9b00013, header a64abc7f-1787-4602-8dd3-c042c9b00013 |
| PASS | (generated): server log line contains requestId=<id> | no log line |
| PASS | (generated): event with the same requestId found | events carry ["377af8db-893e-4c2a-ad26-3bc455d9430b","2637959b-30ae-4f34-be84-a2fe7d9de4a3","evidence-trace-003","a64abc7f-1787-4602-8dd3-c042c9b00013"] |

Raw data: `requests.json` (every request and response), `server-*.log` (server output).
