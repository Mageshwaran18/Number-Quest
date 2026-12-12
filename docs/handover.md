# Handover

This file is for the next person who needs to run, fix or extend Number Quest. The project overview is in [../README.md](../README.md).

## What you need

- Node.js 22.13 or later (built and tested on 26.13.1) and npm
- For the browser tests: `npx playwright install chromium`. Microsoft Edge is used too if it is installed (`NQ_EDGE=1`)
- For the C# part only: the .NET 10 SDK

## Build and run

```sh
cd <repository root>
npm install
npm run build        # tsc -> dist/
npm start            # http://127.0.0.1:3000
```

Development loop: `npm run dev` builds and starts. There is no watch mode. Rebuild after editing `src/`. Files in `public/` are read from disk on each request.

## Release

`npm run release` produces `release/number-quest-0.1.0/` containing `dist/` (without source maps), `public/`, `README.md`, a minimal `package.json` and `MANIFEST.txt` with SHA-256 checksums. It then starts the packaged server on port 4175 and runs eight checks: health, config, the page, a script, creating a player, starting a game (secret hidden), one guess and the history list. Anything other than eight PASS lines makes the script exit non-zero.

To run a release: `cd release/number-quest-0.1.0 && node dist/server/main.js`. It needs no `npm install`, because the server has no runtime dependencies.

Only a local release has been made. No container image, GitOps manifest or classroom deployment exists.

## Data and recovery

- Sessions live in `data/sessions.json` by default (`NQ_DATA_FILE` overrides). The file is rewritten through a temp file and rename, so a crash mid-write leaves the previous version intact. A stray `sessions.json.<pid>.tmp` can be deleted.
- **Corrupt or unreadable file:** the server refuses to start and reports `Unrecognised session file format` or a JSON parse error. Move the file aside and restart. Players then get "round could not be found" and start a new game. Back the file up first if its contents matter.
- **Lost file:** same effect. Rounds cannot be rebuilt, because the secrets were only in that file.
- **Players and history** are in `data/number-quest.db` (`NQ_DB_FILE` overrides), with `-wal`/`-shm` files beside it while the server runs. Back up by stopping the server and copying the `.db` file. See [database.md](database.md) for backup, inspection and reset.
- **Database will not open** (corrupt file, or `schema is version N, but this build only knows up to M`): the server refuses to start. Restore a backup, or use a newer build for the newer schema. Moving the file aside starts a fresh, empty history.
- **Database fails while running:** history calls answer 503 `DATABASE_UNAVAILABLE`. Play continues, but a finishing guess is refused until the database works again, so no result is silently lost.
- **Event log:** in memory only, so it is lost on restart. Set `NQ_LOG_EVENTS=1` to also write events to stdout, where they can be captured.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `EADDRINUSE` on start | Port 3000 is taken; set `PORT` |
| `No such built-in module: node:sqlite` | Node is older than 22.13; upgrade Node |
| "Game history could not be saved or loaded right now" | Database file locked, read-only or on a full disk; check the server log line starting `[database]` |
| Page loads but shows "Could not load the game settings" | Server stopped or unreachable; check `GET /healthz` |
| "settings were not what this page expects" | Server config differs from 1–30 / 5 attempts / three hints |
| `NQ_TEST_SECRET is only allowed when NODE_ENV=test` | Test variable left set in a normal environment; unset it |
| Vitest fails every file with `reading 'config'` | Default pool on Node 26; make sure `vitest.config.ts` still sets `pool: 'vmThreads'` |
| Playwright says the browser is missing | Run `npx playwright install chromium` |
| `NQ_EDGE=1` fails to launch Edge | Edge is not installed; run without `NQ_EDGE=1` |
| Suggest Next Guess says "Suggestions are not available right now." | The request failed or took over 4 seconds, or the server answered an error. Play is not affected. Check the server log and `GET /api/games/{id}/suggestion` |
| `dotnet run` or `npm run test:e2e:dotnet` stops with "An Application Control policy has blocked this file" | A Windows security policy blocks the .NET executable on that machine. This is a limit of the machine, not of the code. See [dotnet.md](dotnet.md) |
| .NET server answers 404 for `/js/...` | The browser scripts have not been built; run `npm run build` |
| e2e `webServer` fails to start | Port 4173 in use, or `npm run build` was skipped (`test:e2e` builds first) |

## Maintaining the project

| To do this | Do this |
| --- | --- |
| Change a game rule | Edit `src/shared/rules.ts` and the contract in [game-design.md](game-design.md). Work the new expected values out by hand in `tests/fixtures/shared-cases.json` and the unit tests. The C# port in `dotnet/NumberQuest.Engine/Rules.cs` must be changed to match, and `dotnet test` shows if they differ |
| Change the database | Append a new migration to `MIGRATIONS` in `src/server/database.ts` (and `Database.cs` for .NET). Never edit one that has shipped. See [database.md](database.md) |
| Change the page | Edit `public/` and `src/client/`, then run `node scripts/layout-check.mjs`. The page must not scroll at any of the five sizes |
| Check everything | `npm run typecheck`, `npm test`, `npm run test:e2e`, `node scripts/layout-check.mjs`, `node scripts/persistence-check.mjs`, `npm run release`, `npm run test:dotnet` |
| Retake the evidence screenshots | `npm run build`, run the browser tests (for the report picture), then `node scripts/capture-evidence.mjs`. They go to `docs/screenshots/` |

Generated folders (`dist/`, `release/`, `test-results/`, `node_modules/`, `bin/`, `obj/`) and the `data/` folder are not in git. Delete and rebuild them freely. Do not delete `data/` unless you mean to remove all players and history.

## Remaining work

| Item | Status |
| --- | --- |
| Run the .NET server and the browser tests through it (`npm run test:e2e:dotnet`) | **Not done.** Blocked by Windows Application Control on the development machine. Needs a machine where the executable may run |
| Compare Node and .NET responses side by side | Not done (needs the .NET server running) |
| Test in Firefox | Not done; Firefox is not installed on the development machine |
| Contextual "Suggest next guess" (P3) with an academy adapter | A local version is built and tested (see [decisions D25 and D26](decisions.md)). It is not an academy adapter and has not been approved |
| C# rules and xUnit parity (P4) | Built and passing against the shared test cases, not checked against academy fixtures |
| Integrated .NET game (P5) | API built and tested in process; not verified in a browser |
| Container image, health probes in a cluster, GitOps deployment (P1) | **Not implemented.** Docker, Kubernetes and GitOps were not used. Needs authorised classroom infrastructure |
| Session expiry and clean-up | Not implemented |
| Durable event log | Not implemented |
| Git remote | `origin` is <https://github.com/Mageshwaran18/Number-Quest.git> (branch `main`) |
