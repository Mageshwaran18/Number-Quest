# 04 GAP-3: local release rehearsal

**This is a rehearsal on one computer. It is not a deployment, it is not the classroom GitOps pipeline, and no review decision is recorded by it.**

## What it does

`node scripts/release-rehearsal.mjs` (also `npm run rehearse:release`):

1. Records a local pipeline: typecheck and the unit tests.
2. Builds the **known-good** release from the last commit (`git archive HEAD`, compiled in a scratch folder, so `dist/` is not touched) and packages it under `release/` with a checksum manifest.
3. Builds the **candidate** from the working tree the same way. Its label carries the SHA-256 of its manifest.
4. Writes `release/RELEASES.json` (both builds, revision and manifest hash) and `release/SELECTED.json` (what was selected, what was selected before).
5. Selects the candidate and starts it on its own port with `NQ_RELEASE_ID=<label>:<hash>`, on one shared workspace (`test-results/rehearsal-workspace`). It creates a player, finishes one game and leaves a second round open.
6. Stops the candidate, **selects the known-good again**, starts it on the same workspace and compares what it sees with what the candidate left.

Result of the run saved in [raw/rehearsal/rehearsal.md](raw/rehearsal/rehearsal.md) ([rehearsal.json](raw/rehearsal/rehearsal.json); console output in [raw/after/rehearsal-run.txt](raw/after/rehearsal-run.txt)): **20 of 20 checks passed**, run on 2026-12-15.

| Check | Result |
| --- | --- |
| Typecheck and all unit tests | passed |
| Known-good and candidate built and packaged | passed. Known-good `known-good-d87690d`, candidate `candidate-d87690d-f1312794` (revision `d87690d+uncommitted changes`) |
| Candidate `/healthz` says which build it is | `release` = `candidate-d87690d-f1312794:f131279469c4`, and it sends `X-Request-Id` |
| Known-good tells itself apart from the candidate | `/healthz` is `{"status":"ok"}` (no `release`), and no `X-Request-Id` (it predates both). The script looks at the last commit: once the work is committed, the known-good build has both, and the script expects both |
| After the restore, the open round is identical | passed (session ID and state; the per-response `requestId` is left out of the comparison, and the report says so) |
| After the restore, the finished game is listed exactly once and the history is unchanged | passed |
| After the restore, the database file is the same file | passed: same inode (`19140298416381670`) and same creation time (`1797319232283.732`) before and after |

A side result: the older build read, without change, what the newer one had written (events with a `requestId`), so going back did not need a data change.

## What this proves, and what it does not

- It proves that two named builds can be produced from known inputs, that each says which build it is, and that going back to the earlier one on the same data keeps the database file, the history and an open round as they were.
- **Restoring a release is not restoring data.** Selecting a release never touches the database. If the data is damaged, the way back is a backup copy of the SQLite file ([../docs/database.md](../docs/database.md)). No backup or data restore was exercised here.
- "Known-good" here means "the last commit". Nobody has judged it good in a deployment. The candidate is the working tree with **uncommitted changes**, so the revision cannot be rebuilt from a commit until the work is committed; its manifest hash identifies the exact content.
- `SELECTED.json` records a choice for this script. Nothing else reads it; there is no running service that follows it.
- No container image, no registry, no Argo CD or other GitOps, no Kubernetes Service and no rollout happened (all of these are **Yet to Finish**). The container path of the project is unchanged and was not built here ([../evidence.md](../evidence.md)).
- The classroom's requirements for a release identity (REL-02, REL-03) are therefore **Yet to Finish**: they were only rehearsed locally.

## Before

[raw/baseline/release-before.txt](raw/baseline/release-before.txt): no known-good or restore tooling, no `NQ_RELEASE_ID`, and `/healthz` answered `{"status":"ok"}`.

## Repeat it

```text
npm run rehearse:release                     # full run, about half a minute
node scripts/release-rehearsal.mjs --skip-tests --out test-results/rehearsal-dev
```

`release/` and `test-results/` are not tracked by git.
