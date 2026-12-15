# 05 Yet to Finish

Everything in this evidence that is not complete is listed here under one label: **Yet to Finish**. "Done" in the other files means a test or a script shows it, and its saved output is in `raw/`. Nothing in this list has been done or claimed.

## People still have to do these

| Item | Status | Note |
| --- | --- | --- |
| Real learner ID | **Yet to Finish** | `LEARNER-SYNTHETIC-001` is still the placeholder in [../evidence.md](../evidence.md) and in [01](01-scope-and-baseline.md) |
| Learner name, owner and timebox of each gap | **Yet to Finish** | Left empty in [01](01-scope-and-baseline.md); nothing was timed |
| Review decision on this change | **Yet to Finish** | See "Review decision" below. No one has reviewed the diff |
| Peer replay (a second person repeats the steps from the README and the evidence only) | **Yet to Finish** | See "Peer replay" below |
| Demo or walkthrough | **Yet to Finish** | |
| Facilitator approval of Number Quest as the project | **Yet to Finish** | The brief's game (score 10, wall actions) is not what this repository builds. The project is a proposed alternative until the facilitator approves it |
| Reading the change and being able to explain it | **Yet to Finish** | The brief expects the improvement to be the learner's own. The learner should read the diff (`git diff`, plus the new files in [../docs/observability.md](../docs/observability.md)) and be able to explain it |

### Review decision (template; to be filled in by a person)

```text
Reviewer:
Date:
Change reviewed (commit or diff):
Evidence read (file names):
Decision (accept / accept with changes / reject):
Reason:
Follow-ups:
```

### Peer replay (checklist for the second person)

1. Clone or copy the repository; run `npm install`, `npm run build`, `npm test` and write down the result.
2. Start the server with `NQ_HINT_MODE=timeout NQ_SUGGEST_TIMEOUT_MS=1000 npm start`. Start a round, ask for a suggestion with `curl -H "X-Request-Id: replay-001" …/suggestion`, and find `requestId=replay-001` in the server output.
3. Run `npm run evidence` and `npm run rehearse:release`; compare the result with [raw/after/evidence-run.txt](raw/after/evidence-run.txt) and [raw/after/rehearsal-run.txt](raw/after/rehearsal-run.txt).
4. Write down every step that was unclear or failed. That list is the evidence.

## Not possible here, or left out

| Item | Status | Why |
| --- | --- | --- |
| Grafana (FR-05) | **Yet to Finish** | No Grafana or Loki is available in this project. Tracing uses the server's output ([02](02-request-id-and-trace.md)). The query in [../docs/observability.md](../docs/observability.md#tracing-a-failed-request) is a template and was not run |
| Release identity and known-good restore on a real pipeline (REL-02, REL-03) | **Yet to Finish** | The local rehearsal is done ([04](04-release-rehearsal.md)). A deployment and GitOps are not |
| GitOps, Argo CD, a pipeline, a registry | **Yet to Finish** | Needs the classroom environment |
| Kubernetes volume and recovery | **Yet to Finish** | See proposal 3 |
| Docker image build, data kept across container restarts | **Yet to Finish** | Docker is not installed on this computer. The files were not changed by this work |
| The same three features on the .NET server | **Yet to Finish** | Left out on purpose to keep the work small ([../docs/observability.md](../docs/observability.md#5-what-is-not-covered)). The .NET server also cannot be run on this computer because Windows Application Control blocks it; its 221 tests were last run at the start of this work and are unchanged |
| In-progress rounds in SQLite | **Yet to Finish** | They live in `data/sessions.json`, not in the database. See proposal 1 |

## Proposals waiting for approval

These change deployment, CI or stored data, so none was started. Each says what would change and how it would be undone.

| | 1. Rounds in SQLite | 2. CI runs the new checks | 3. Kubernetes volume |
| --- | --- | --- | --- |
| What | A migration adds a table for rounds in progress; the server reads and writes it instead of `data/sessions.json` | A GitHub Actions job runs `npm run evidence` and `npm run rehearse:release` and keeps the reports | A PersistentVolumeClaim mounted at `/app/data` in the Deployment in `k8s/`, so the database survives pod restarts |
| Target | `src/server/session.ts`, `src/server/db/*`, tests | `.github/workflows/` | `k8s/` |
| Environment | Local first; any deployed copy later | GitHub Actions on this repository | The throw-away kind cluster in CI first; a classroom cluster only with approval |
| Blast radius | Every open round of every player; the schema of the database file | CI minutes and the status of pull requests | Storage of the pod; a wrong claim can leave the pod pending |
| Reversible? | Yes if the old file is kept and the migration is additive; a migration that is already applied to a real database is not undone by reverting code | Yes | The manifests, yes. **Deleting a claim deletes the data in it**, so that step is not reversible |
| Rollback | Revert the code; keep `sessions.json` untouched until the new path has run for a while; restore the database file from the backup taken before the migration | Revert the commit | Revert the manifests; keep a copy of the data before removing any claim |
| Status | **Yet to Finish** (waiting for approval) | **Yet to Finish** (waiting for approval) | **Yet to Finish** (waiting for approval) |
