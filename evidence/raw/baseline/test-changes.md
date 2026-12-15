# Changes to tests that existed before this work

The acceptance tests of this work (`tests/unit/request-id.test.ts`, `hint-modes.test.ts`, `release-id.test.ts`) were written first and are **not** changed after their failing run (`node-server-before.txt`, with the SHA-256 of each file in `node-server-tests.sha256`).

Existing tests had to change in one file, because the contract (docs/observability.md) deliberately extends two answers. Every change makes a test **stricter**, not weaker: nothing was removed or loosened.

| File | Change | Why |
| --- | --- | --- |
| `tests/unit/suggestion-server.test.ts` (6 assertions on a fallback answer) | `{ value, source: 'fallback' }` became `{ value, source: 'fallback', reason: 'invalid' }`, `reason: 'error'` or `reason: 'timeout'`, one per cause | The fallback answer now says why it was used (section 2). Each test now also asserts the right reason |
| same file, "gives the fallback when the service times out" | added `expect(r.json.suggestion.reason).toBe('timeout')` | same |
| same file, "uses no attempt, changes nothing and adds no event" | the two raw `GET /api/games/{id}` bodies are compared **without** their `requestId` | Two requests have two different IDs by design (section 1); everything else in the body must still be identical |

Before the change 16 existing tests failed after the server change, all in that file, for exactly these reasons; after it, the whole suite passes (see `evidence/raw/after/`).

## Changes to existing scripts

| File | Change | Why |
| --- | --- | --- |
| `scripts/persistence-check.mjs` | The three comparisons of the round (`GET /api/games/{id}`) before and after a restart and after a rejected request now remove the top-level `requestId` first. The history comparisons are unchanged and still compare the raw text | Every answer to a game request now carries the ID of that one request, so raw text of two answers can no longer be equal. The first run after the server change failed 2 of 7 checks for exactly this reason (`raw/after/persistence-check-attempt-1.txt` and its `.NOTE.txt`); after the change all 7 pass. Everything except that one field is still compared exactly |
| `scripts/evidence.mjs` (new in this work) | The restart scenario's last round check accepts "won" or "lost" | The secret is random there, so a lost round is as good a finished round as a won one. The first run failed that one check (`raw/after/evidence-run-attempt-1.txt`) |
