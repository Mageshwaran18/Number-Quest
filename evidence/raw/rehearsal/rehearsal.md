# Release rehearsal

LOCAL REHEARSAL: not the classroom GitOps pipeline.

## Local pipeline record
- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`: exit 0, 1114 ms
- `npx vitest run`: exit 0, 7059 ms

## Checks
- PASS  pipeline: typecheck (exit 0, 1114 ms)
- PASS  pipeline: unit tests (exit 0, 7059 ms)
- PASS  known-good: git archive HEAD extracted
- PASS  known-good: compiled (exit 0)
- PASS  known-good: packaged (known-good-d87690d, manifest f1891becc89c)
- PASS  candidate: compiled (exit 0)
- PASS  candidate: packaged (candidate-d87690d-f1312794, revision d87690d+uncommitted changes)
- PASS  candidate: /healthz status ok
- PASS  candidate: /healthz release id (got candidate-d87690d-f1312794:f131279469c4)
- PASS  candidate: X-Request-Id header (82448df5-12bb-4fa6-85b0-6ccfd2e892b0)
- PASS  candidate: player created
- PASS  candidate: first game finished as won (status won)
- PASS  candidate: second round open after one guess
- PASS  known-good: /healthz has no release field (predates NQ_RELEASE_ID) (healthz {"status":"ok"})
- PASS  known-good: no X-Request-Id header (predates request IDs) (absent)
- PASS  restore: open round session state identical (compared sessionId and state; per-response requestId excluded)
- PASS  restore: history lists finished game exactly once (session id occurrences 1, games listed 1)
- PASS  restore: history unchanged (per-response requestId excluded)
- PASS  restore: database ino unchanged (19140298416381670 -> 19140298416381670)
- PASS  restore: database birthtimeMs unchanged (1797319232283.732 -> 1797319232283.732)

## Identities (revision + manifestSha256)
- known-good-d87690d: revision d87690d, manifestSha256 f1891becc89c8fc22d0e397a54cd24380efc698d58cd07b2ecb3ce22b393c41e
- candidate-d87690d-f1312794: revision d87690d+uncommitted changes, manifestSha256 f131279469c4d367a01b9fe0de09c82adca652f08af7544608c4726c26088787

## Selection
- previous: candidate-d87690d-f1312794
- selected: known-good-d87690d

final selected release: known-good-d87690d

Restoring a release is not restoring data: the database and session file in the workspace were not touched by selecting a release; they stay as they were.

## Limits
- local only
- no container image
- no registry
- no GitOps / Argo CD
- no Service
- no review decision recorded by the script
