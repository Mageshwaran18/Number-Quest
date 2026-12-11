// Packages a named local release and smoke-tests it.
// Usage (from the repository root): npm run release
//
// Output: release/number-quest-<version>/ with compiled code, static files,
// a minimal package.json and a MANIFEST.txt of SHA-256 checksums. The server
// has no runtime dependencies, so the folder runs with `node dist/server/main.js`.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const name = `number-quest-${pkg.version}`;
const out = join('release', name);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const dir of ['client', 'shared', 'server']) {
  cpSync(join('dist', dir), join(out, 'dist', dir), {
    recursive: true,
    filter: (src) => !src.endsWith('.map'),
  });
}
cpSync('public', join(out, 'public'), { recursive: true });
cpSync('README.md', join(out, 'README.md'));

writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      version: pkg.version,
      private: true,
      type: 'module',
      engines: pkg.engines,
      scripts: { start: 'node dist/server/main.js' },
    },
    null,
    2,
  ) + '\n',
);

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const manifest = walk(out)
  .map((file) => {
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
    return `${hash}  ${relative(out, file).replaceAll('\\', '/')}`;
  })
  .sort((a, b) => a.slice(66).localeCompare(b.slice(66)));
writeFileSync(join(out, 'MANIFEST.txt'), `${name}\nbuilt ${new Date().toISOString()}\n\n${manifest.join('\n')}\n`);

// Smoke test: start the packaged server and check health, config, page, a player, one round and history.
const PORT = 4175;
const server = spawn(process.execPath, ['dist/server/main.js'], {
  cwd: out,
  env: { ...process.env, PORT: String(PORT), NQ_DATA_FILE: 'memory', NQ_DB_FILE: 'memory', NQ_QUIET: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
});

const base = `http://127.0.0.1:${PORT}`;
const checks = [];
try {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const health = await (await fetch(`${base}/healthz`)).json();
  checks.push(['GET /healthz', health.status === 'ok']);
  const config = await (await fetch(`${base}/api/game-config`)).json();
  checks.push(['GET /api/game-config', config.min === 1 && config.max === 30 && config.maxAttempts === 5]);
  const page = await (await fetch(`${base}/`)).text();
  checks.push(['GET / serves page', page.includes('<h1>Number Quest</h1>')]);
  const script = await fetch(`${base}/js/client/main.js`);
  checks.push(['GET /js/client/main.js', script.ok]);
  const json = { 'Content-Type': 'application/json' };
  const entered = await (
    await fetch(`${base}/api/players`, { method: 'POST', headers: json, body: JSON.stringify({ username: 'Smoke Test' }) })
  ).json();
  checks.push(['POST /api/players creates player (SQLite migrated)', typeof entered.player?.id === 'string']);
  const started = await (
    await fetch(`${base}/api/games`, { method: 'POST', headers: json, body: JSON.stringify({ playerId: entered.player.id }) })
  ).json();
  checks.push(['POST /api/games hides secret', started.accepted && !('secret' in started.state)]);
  const guessed = await (
    await fetch(`${base}/api/games/${started.sessionId}/guesses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guess: 10 }),
    })
  ).json();
  checks.push(['POST guess accepted', guessed.accepted && guessed.state.attemptsRemaining === 4]);
  const history = await (await fetch(`${base}/api/players/${entered.player.id}/history`)).json();
  checks.push(['GET history (active game not listed)', history.stats?.gamesPlayed === 0 && history.games.length === 0]);
} finally {
  server.kill();
}

for (const [label, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
if (checks.length < 8 || checks.some(([, ok]) => !ok)) {
  console.error(`Release ${name} failed its smoke test.`);
  process.exit(1);
}
console.log(`Release ${name} packaged in ${out} and smoke-tested.`);
