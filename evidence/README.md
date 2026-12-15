# Evidence index

Learner ID: `LEARNER-SYNTHETIC-001` (placeholder; the real ID is **Yet to Finish**, see [05](05-yet-to-finish.md))

Evidence for three gaps in Number Quest, made on 2026-12-15 on the Node server and the browser page. Everything below was produced by running the tests and scripts named; the files in `raw/` are the saved output. Nothing was written from what was expected to happen. In the last column, **Done** means a test or script shows it, and **Yet to Finish** marks what is not complete.

| # | File | What it shows | Status |
| --- | --- | --- | --- |
| 01 | [01-scope-and-baseline.md](01-scope-and-baseline.md) | The three gaps, their pass conditions, and the failing runs taken before the code | Done. Learner ID, name, owner and timebox: **Yet to Finish** |
| 02 | [02-request-id-and-trace.md](02-request-id-and-trace.md) | GAP-1: a request ID from the screen to the response, the log line and the event | Done on Node. Grafana and .NET: **Yet to Finish** |
| 03 | [03-hint-modes.md](03-hint-modes.md) | GAP-2: the advisory service made to fail on demand, in three modes, on the real server | Done on Node (a simulation inside the server) |
| 04 | [04-release-rehearsal.md](04-release-rehearsal.md) | GAP-3: a known-good and a candidate build, selection, restore on the same data | Done on one computer. A deployment and GitOps: **Yet to Finish** |
| 05 | [05-yet-to-finish.md](05-yet-to-finish.md) | Everything that is not complete, what needs a person, and three proposals waiting for approval | **Yet to Finish** |
| 06 | [06-test-results.md](06-test-results.md) | Every check run for this work, with its result and what is Yet to Finish | Done |

## Raw output

| Folder | Content |
| --- | --- |
| `raw/baseline/` | The failing runs taken before the code (`node-server-before.txt`, `client-before.txt`), the SHA-256 of the test files, the baseline of the release tooling, and `test-changes.md` (changes to tests that existed before) |
| `raw/after/` | The passing runs of the same tests, the whole unit suite, the build and the type check, the whole browser suite in one uninterrupted run (`e2e-clean.txt`), the earlier run of the three profiles side by side (`e2e-full-*.txt`) and the re-runs of the tests that timed out in it (`e2e-rerun-*.txt`), the earlier stopped run (`e2e-after.txt`, with a note) and subset, the evidence script and the rehearsal as run, and the other checks |
| `raw/restart/`, `raw/rejections/`, `raw/hints/`, `raw/trace/` | Report, every request and answer, and the server's own output for each scenario of `scripts/evidence.mjs`; `raw/SUMMARY.md` has all its checks |
| `raw/rehearsal/` | The report and data of the release rehearsal |

## Repeat

```text
npm run build && npm test
npm run evidence                # restart, rejections, hint modes, request IDs: rewrites evidence/raw/<scenario>/
npm run rehearse:release        # rewrites evidence/raw/rehearsal/ and the folders under release/
npx playwright test tests/e2e/reference.spec.ts
```

The scripts overwrite the folders they own. The saved failing runs in `raw/baseline/` cannot be repeated against the finished code; they were taken before it existed.
