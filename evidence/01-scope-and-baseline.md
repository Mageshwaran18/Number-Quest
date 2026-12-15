# 01 Scope record and baseline

Learner ID: `LEARNER-SYNTHETIC-001` (still the placeholder; the real ID is **Yet to Finish**)
Learner name: **Yet to Finish** (to be filled in by the learner)

## Scope: three gaps

Three gaps were chosen. Each has a pass condition that a test or a script can check, and the evidence that shows the result.

| ID | Gap (what was missing) | Pass condition | Owner | Timebox | Evidence |
| --- | --- | --- | --- | --- | --- |
| GAP-1 | A failed request could not be traced: no request ID on responses, logs, events or banners | Every response has `X-Request-Id`; every envelope has the same `requestId`; every log line of the request ends with `requestId=<id>`; events caused by it carry it; a banner caused by a server answer shows `Reference: <id>`, and no banner shows one when no answer arrived | **Yet to Finish** | **Yet to Finish** | [02](02-request-id-and-trace.md) |
| GAP-2 | The advisory "Suggest next guess" service could not be made to fail on demand | `NQ_HINT_MODE` = `success`, `validation` or `timeout` makes the service answer well, answer badly or answer too late; the route says why it fell back; the round is never changed | **Yet to Finish** | **Yet to Finish** | [03](03-hint-modes.md) |
| GAP-3 | No way to put a known-good build back without touching the data | A local rehearsal builds a known-good and a candidate release, records both, selects one, restores the known-good, and shows that the database file and an open round did not change. `/healthz` says which build answered | **Yet to Finish** | **Yet to Finish** | [04](04-release-rehearsal.md) |

Owners and timeboxes are **Yet to Finish**: they are the learner's to set. Nothing was timed.

**Yet to Finish (left out of this work on purpose):** the .NET server (it gets none of the three gaps; see [../docs/observability.md](../docs/observability.md#5-what-is-not-covered)), Grafana, Argo CD or any classroom pipeline, a Kubernetes volume, the move of in-progress rounds from `data/sessions.json` into SQLite (see [05](05-yet-to-finish.md)).

## Baseline before any code

The tests for each gap were written first and run against code that did not have the behaviour. Each failing run was saved before the code was written, together with the SHA-256 of the test files. After the code was written the same files (checked by the same SHA-256 values) were run again.

| Gap | Failing run (before) | Passing run (after) | Test files unchanged between the two |
| --- | --- | --- | --- |
| GAP-1 and GAP-2, server | [raw/baseline/node-server-before.txt](raw/baseline/node-server-before.txt): **50 failed, 19 passed** (69 tests) | [raw/after/node-server-after.txt](raw/after/node-server-after.txt): **69 passed** | yes, [raw/baseline/node-server-tests.sha256](raw/baseline/node-server-tests.sha256) checked with `sha256sum -c` |
| GAP-1, page | [raw/baseline/client-before.txt](raw/baseline/client-before.txt): **9 failed, 3 passed** (12 tests; the 3 are the cases with no reference to show) | [raw/after/client-after.txt](raw/after/client-after.txt): **12 passed** | yes, [raw/baseline/client-tests.sha256](raw/baseline/client-tests.sha256) |
| GAP-3 | [raw/baseline/release-before.txt](raw/baseline/release-before.txt): no known-good or restore tooling, no `NQ_RELEASE_ID`, `/healthz` answers `{"status":"ok"}` | [04](04-release-rehearsal.md) | not a unit test: the script is the check |

The failing runs failed for the right reasons: `simulatedSuggestionService` and `parseHintMode` were not functions, the modules `request-id` and `release-id` did not exist, the response header was `null`, the fallback had no `reason`, and events had no `requestId`.

Honest notes on the baseline:

- Two small shared pieces existed before the baseline run, because both the server tests and the page tests import them: `src/shared/request-id.ts` (the ID pattern) and the optional `requestId` fields in `src/shared/models.ts`. They carry no behaviour. At the time of the failing server run nothing in `src/server` had changed.
- At the start of this work the existing suite was green: 2412 unit tests and 221 .NET tests. Those two runs were not saved to a file. After the work the unit suite has 2493 tests ([raw/after/unit-all-after.txt](raw/after/unit-all-after.txt)).
- Sixteen existing tests had to change because the contract deliberately extends two answers (the fallback now says why, and two answers to the same question now differ by their request ID). Every change makes a test stricter, and none was removed: see [raw/baseline/test-changes.md](raw/baseline/test-changes.md).

## Repeat it

```text
npx vitest run tests/unit/request-id.test.ts tests/unit/hint-modes.test.ts tests/unit/release-id.test.ts tests/unit/client-reference.test.ts
sha256sum -c evidence/raw/baseline/node-server-tests.sha256 evidence/raw/baseline/client-tests.sha256
```
