// Checks that an active round and the SQLite game history survive a server
// process restart.
// Usage (from the repository root, after `npm run build`):
//   node scripts/persistence-check.mjs
// Uses its own data files under test-results/persist-check/ and port 4180.

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const PORT = 4180;
const DIR = 'test-results/persist-check';
const base = `http://127.0.0.1:${PORT}`;
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });

async function startServer() {
  const child = spawn(process.execPath, ['dist/server/main.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NQ_DATA_FILE: `${DIR}/sessions.json`,
      NQ_DB_FILE: `${DIR}/number-quest.db`,
      NQ_QUIET: '1',
      // Fixed secret so the script can finish a round deterministically.
      NODE_ENV: 'test',
      NQ_TEST_SECRET: '14',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error('server did not start');
}

async function stopServer(child) {
  await new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill();
  });
}

const post = (path, body) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
const get = async (path) => (await fetch(`${base}${path}`)).text();
// Every answer to a game request carries the ID of that one request (docs/observability.md), so two answers to the
// same question differ in that field by design. A round is compared without it; everything else must be identical.
const round = async (path) => JSON.stringify({ ...JSON.parse(await get(path)), requestId: undefined });

let server = await startServer();
const { player } = await (await post('/api/players', { username: 'Persist Check' })).json();

// One finished game (goes into SQLite) and one active round (stays in sessions.json).
const finished = await (await post('/api/games', { playerId: player.id })).json();
await post(`/api/games/${finished.sessionId}/guesses`, { guess: 10 });
await post(`/api/games/${finished.sessionId}/guesses`, { guess: 14 });
const active = await (await post('/api/games', { playerId: player.id })).json();
await post(`/api/games/${active.sessionId}/guesses`, { guess: 10 });
await post(`/api/games/${active.sessionId}/hints`, { type: 'parity' });

const roundBefore = await round(`/api/games/${active.sessionId}`);
const historyBefore = await get(`/api/players/${player.id}/history`);
await stopServer(server);

server = await startServer();
const roundAfter = await round(`/api/games/${active.sessionId}`);
const historyAfter = await get(`/api/players/${player.id}/history`);
const returning = await (await post('/api/players', { username: 'persist check' })).json();
const duplicate = await post(`/api/games/${active.sessionId}/guesses`, { guess: 10 });
const roundAfterRejection = await round(`/api/games/${active.sessionId}`);
// Finish the active round after the restart; it must be recorded exactly once.
await post(`/api/games/${active.sessionId}/guesses`, { guess: 14 });
await post(`/api/games/${active.sessionId}/guesses`, { guess: 14 });
const historyFinal = JSON.parse(await get(`/api/players/${player.id}/history`));
await stopServer(server);

const results = [
  ['active round identical after process restart', roundBefore === roundAfter],
  ['game history identical after process restart', historyBefore === historyAfter],
  ['history contains the finished game with its secret', JSON.parse(historyAfter).games[0]?.secret === 14],
  ['returning player recognised by name after restart', returning.returning === true && returning.player.id === player.id],
  ['duplicate guess after restart rejected with 409', duplicate.status === 409],
  ['rejected request left stored state unchanged', roundAfter === roundAfterRejection],
  ['round finished after restart recorded once (2 games total)', historyFinal.stats.gamesPlayed === 2],
];
console.log(`history before restart: ${historyBefore}`);
console.log(`history after restart:  ${historyAfter}`);
for (const [label, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
