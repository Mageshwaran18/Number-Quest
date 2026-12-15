# Evidence summary

Generated: 2026-12-15T05:50:46.525Z

| Scenario | Check | Result |
| --- | --- | --- |
| restart | state before restart is a playing round with one guess and one hint | PASS |
| restart | same session ID returns 200 after restart | PASS |
| restart | state after restart equals state before (apart from requestId) | PASS |
| restart | history after restart equals history before | PASS |
| restart | database file was not recreated (same ino and birthtimeMs) | PASS |
| restart | round finished (won or lost) after restart | PASS |
| restart | history lists the finished session exactly once | PASS |
| rejections | first valid guess 10 accepted (200) | PASS |
| rejections | malformed JSON body: status 400 and code MALFORMED_REQUEST | PASS |
| rejections | malformed JSON body: stored state unchanged | PASS |
| rejections | body without "guess": status 400 and code MALFORMED_REQUEST | PASS |
| rejections | body without "guess": stored state unchanged | PASS |
| rejections | wrong Content-Type: status 400 and code MALFORMED_REQUEST | PASS |
| rejections | wrong Content-Type: stored state unchanged | PASS |
| rejections | guess "abc": status 400 and code NOT_A_NUMBER | PASS |
| rejections | guess "abc": stored state unchanged | PASS |
| rejections | guess "" (empty): status 400 and code EMPTY_GUESS | PASS |
| rejections | guess "" (empty): stored state unchanged | PASS |
| rejections | guess 0: status 400 and code OUT_OF_RANGE | PASS |
| rejections | guess 0: stored state unchanged | PASS |
| rejections | guess 31: status 400 and code OUT_OF_RANGE | PASS |
| rejections | guess 31: stored state unchanged | PASS |
| rejections | duplicate guess 10: status 409 and code DUPLICATE_GUESS | PASS |
| rejections | duplicate guess 10: stored state unchanged | PASS |
| rejections | valid guess 20 still works after the invalid ones | PASS |
| rejections | guess 14 wins the round | PASS |
| rejections | guess after completion: 409 GAME_OVER | PASS |
| rejections | guess after completion: state unchanged | PASS |
| rejections | guess after completion: history games count unchanged | PASS |
| rejections | finished round unchanged after server restart | PASS |
| hints | success: source "service" | PASS |
| hints | success: no reason field | PASS |
| hints | success: value inside interval and not guessed | PASS |
| hints | success: state unchanged | PASS |
| hints | success: event count unchanged | PASS |
| hints | success: guess afterwards accepted | PASS |
| hints | success: log line ends with hint=... | PASS |
| hints | validation: source "fallback" | PASS |
| hints | validation: reason "invalid" | PASS |
| hints | validation: value inside interval and not guessed | PASS |
| hints | validation: state unchanged | PASS |
| hints | validation: event count unchanged | PASS |
| hints | validation: guess afterwards accepted | PASS |
| hints | validation: log line ends with hint=... | PASS |
| hints | timeout: source "fallback" | PASS |
| hints | timeout: reason "timeout" | PASS |
| hints | timeout: answer after about 500 ms (450-1500) | PASS |
| hints | timeout: value inside interval and not guessed | PASS |
| hints | timeout: state unchanged | PASS |
| hints | timeout: event count unchanged | PASS |
| hints | timeout: guess afterwards accepted | PASS |
| hints | timeout: log line ends with hint=... | PASS |
| trace | evidence-trace-001: status 404 and code SESSION_NOT_FOUND | PASS |
| trace | evidence-trace-001: X-Request-Id header present and equals the sent ID | PASS |
| trace | evidence-trace-001: body.requestId equals header | PASS |
| trace | evidence-trace-001: server log line contains requestId=<id> | PASS |
| trace | evidence-trace-002: status 400 and code MALFORMED_REQUEST | PASS |
| trace | evidence-trace-002: X-Request-Id header present and equals the sent ID | PASS |
| trace | evidence-trace-002: body.requestId equals header | PASS |
| trace | evidence-trace-002: server log line contains requestId=<id> | PASS |
| trace | evidence-trace-003: status 409 and code GAME_OVER | PASS |
| trace | evidence-trace-003: X-Request-Id header present and equals the sent ID | PASS |
| trace | evidence-trace-003: body.requestId equals header | PASS |
| trace | evidence-trace-003: server log line contains requestId=<id> | PASS |
| trace | evidence-trace-003: event with the same requestId found | PASS |
| trace | (generated): status 409 and code GAME_OVER | PASS |
| trace | (generated): X-Request-Id header present and is a generated UUID | PASS |
| trace | (generated): body.requestId equals header | PASS |
| trace | (generated): server log line contains requestId=<id> | PASS |
| trace | (generated): event with the same requestId found | PASS |

All checks passed.
