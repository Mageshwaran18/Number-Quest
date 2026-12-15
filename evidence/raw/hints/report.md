# Evidence: hint modes

Generated: 2026-12-15T05:50:45.980Z

Scenario: the advisory suggestion service in three modes.

**Test mode:** every server was started with `NODE_ENV=test`, `NQ_TEST_SECRET=14`, `NQ_SUGGEST_TIMEOUT_MS=500` and `NQ_HINT_MODE=<mode>`.

| Mode | Status | Time | suggestion | Events before / after | Log line |
| --- | --- | --- | --- | --- | --- |
| success | 200 | 2 ms | `{"value":20,"source":"service"}` | 2 / 2 | `GET /api/games/67f4345d-3b51-467b-b87a-01323ad59018/suggestion 200 1ms requestId=evidence-hint-success hint=service` |
| validation | 200 | 1 ms | `{"value":11,"source":"fallback","reason":"invalid"}` | 2 / 2 | `GET /api/games/afca9610-8c4e-4040-b96e-9d5780e7453b/suggestion 200 0ms requestId=evidence-hint-validation hint=fallback:invalid` |
| timeout | 200 | 504 ms | `{"value":11,"source":"fallback","reason":"timeout"}` | 2 / 2 | `GET /api/games/744ad989-2d3a-49d3-8923-10beeb10af7a/suggestion 200 502ms requestId=evidence-hint-timeout hint=fallback:timeout` |

## Checks

| Result | Check | Detail |
| --- | --- | --- |
| PASS | success: source "service" | got {"value":20,"source":"service"} |
| PASS | success: no reason field | got {"value":20,"source":"service"} |
| PASS | success: value inside interval and not guessed | value 20, interval {"low":11,"high":30} |
| PASS | success: state unchanged |  |
| PASS | success: event count unchanged | 2 -> 2 |
| PASS | success: guess afterwards accepted | status 200 |
| PASS | success: log line ends with hint=... | line: GET /api/games/67f4345d-3b51-467b-b87a-01323ad59018/suggestion 200 1ms requestId=evidence-hint-success hint=service |
| PASS | validation: source "fallback" | got {"value":11,"source":"fallback","reason":"invalid"} |
| PASS | validation: reason "invalid" | got {"value":11,"source":"fallback","reason":"invalid"} |
| PASS | validation: value inside interval and not guessed | value 11, interval {"low":11,"high":30} |
| PASS | validation: state unchanged |  |
| PASS | validation: event count unchanged | 2 -> 2 |
| PASS | validation: guess afterwards accepted | status 200 |
| PASS | validation: log line ends with hint=... | line: GET /api/games/afca9610-8c4e-4040-b96e-9d5780e7453b/suggestion 200 0ms requestId=evidence-hint-validation hint=fallback:invalid |
| PASS | timeout: source "fallback" | got {"value":11,"source":"fallback","reason":"timeout"} |
| PASS | timeout: reason "timeout" | got {"value":11,"source":"fallback","reason":"timeout"} |
| PASS | timeout: answer after about 500 ms (450-1500) | took 504 ms |
| PASS | timeout: value inside interval and not guessed | value 11, interval {"low":11,"high":30} |
| PASS | timeout: state unchanged |  |
| PASS | timeout: event count unchanged | 2 -> 2 |
| PASS | timeout: guess afterwards accepted | status 200 |
| PASS | timeout: log line ends with hint=... | line: GET /api/games/744ad989-2d3a-49d3-8923-10beeb10af7a/suggestion 200 502ms requestId=evidence-hint-timeout hint=fallback:timeout |

Raw data: `requests.json` (every request and response), `server-*.log` (server output).
