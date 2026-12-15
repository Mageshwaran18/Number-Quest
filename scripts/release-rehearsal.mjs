// LOCAL release rehearsal: "known-good" versus "candidate", select and restore without touching the data.
// This is a local rehearsal, not the classroom GitOps pipeline.
// Usage: node scripts/release-rehearsal.mjs [--out <dir>] [--skip-tests]

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const skipTests = args.includes('--skip-tests');
const outIdx = args.indexOf('--out');
const outDir = resolve(outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : 'evidence/raw/rehearsal');
const root = process.cwd();
const releaseDir = resolve('release');
const work = join(releaseDir, '.work');
const workspace = resolve('test-results/rehearsal-workspace');
const TSC = resolve('node_modules/typescript/bin/tsc');
const NOTE = 'LOCAL REHEARSAL: not the classroom GitOps pipeline.';

const checks = [];
const record = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (...a) => spawnSync('git', a, { encoding: 'utf8' }).stdout.trim();
const sha7 = git('rev-parse', '--short=7', 'HEAD');
const dirty = git('status', '--porcelain') !== '';

console.log(NOTE);
mkdirSync(outDir, { recursive: true });

function run(cmd, cmdArgs, opts = {}) {
  const t = Date.now();
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', shell: opts.shell ?? false, ...opts });
  return { status: r.status ?? 1, ms: Date.now() - t, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// 1. pipeline record
const pipeline = [];
{
  const c = `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`;
  const r = run(process.execPath, [TSC, '-p', 'tsconfig.json', '--noEmit']);
  pipeline.push({ command: c, exitCode: r.status, durationMs: r.ms });
  record('pipeline: typecheck', r.status === 0, `exit ${r.status}, ${r.ms} ms`);
  if (!skipTests) {
    const r2 = run('npx vitest run', [], { shell: true });
    pipeline.push({ command: 'npx vitest run', exitCode: r2.status, durationMs: r2.ms });
    record('pipeline: unit tests', r2.status === 0, `exit ${r2.status}, ${r2.ms} ms`);
  }
}

// packaging, same layout as scripts/release.mjs
function walk(dir) {
  return readdirSync(dir).flatMap((e) => {
    const f = join(dir, e);
    return statSync(f).isDirectory() ? walk(f) : [f];
  });
}
function pkgRelease(srcRoot, distDir, outPath, title) {
  rmSync(outPath, { recursive: true, force: true });
  mkdirSync(outPath, { recursive: true });
  for (const d of ['client', 'shared', 'server']) {
    cpSync(join(distDir, d), join(outPath, 'dist', d), { recursive: true, filter: (s) => !s.endsWith('.map') });
  }
  cpSync(join(srcRoot, 'public'), join(outPath, 'public'), { recursive: true });
  const pkg = JSON.parse(readFileSync(join(srcRoot, 'package.json'), 'utf8'));
  writeFileSync(
    join(outPath, 'package.json'),
    JSON.stringify({ name: pkg.name, version: pkg.version, private: true, type: 'module', engines: pkg.engines, scripts: { start: 'node dist/server/main.js' } }, null, 2) + '\n',
  );
  const lines = walk(outPath)
    .map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${relative(outPath, f).replaceAll('\\', '/')}`)
    .sort((a, b) => a.slice(66).localeCompare(b.slice(66)));
  // No timestamp inside, so the manifest hash identifies content only.
  const text = `${title}\n\n${lines.join('\n')}\n`;
  writeFileSync(join(outPath, 'MANIFEST.txt'), text);
  return createHash('sha256').update(text).digest('hex');
}

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const releases = [];
const writeJson = (f, o) => writeFileSync(f, JSON.stringify(o, null, 2) + '\n');
const now = () => new Date().toISOString();

// 2. known-good (recorded before the candidate is built)
const kgSrc = join(work, 'known-good-src');
mkdirSync(kgSrc, { recursive: true });
const tarFile = join(work, 'known-good.tar');
const a1 = spawnSync('git', ['archive', '--format=tar', '-o', tarFile, 'HEAD'], { encoding: 'utf8' });
const arch = a1.status === 0 ? spawnSync('tar', ['-xf', '../known-good.tar'], { encoding: 'utf8', cwd: kgSrc }) : a1;
record('known-good: git archive HEAD extracted', arch.status === 0 && existsSync(join(kgSrc, 'tsconfig.json')));
const kgTsc = run(process.execPath, [TSC, '-p', join(kgSrc, 'tsconfig.json'), '--outDir', join(kgSrc, 'dist')]);
record('known-good: compiled', kgTsc.status === 0, `exit ${kgTsc.status}`);
const kgLabel = `known-good-${sha7}`;
const kgPath = join(releaseDir, kgLabel);
const kgHash = pkgRelease(kgSrc, join(kgSrc, 'dist'), kgPath, kgLabel);
releases.push({ label: kgLabel, role: 'known-good', revision: sha7, manifestSha256: kgHash, path: relative(root, kgPath).replaceAll('\\', '/'), builtAt: now() });
writeJson(join(releaseDir, 'RELEASES.json'), { note: NOTE, knownGood: kgLabel, releases });
record('known-good: packaged', true, `${kgLabel}, manifest ${kgHash.slice(0, 12)}`);
// The last commit may or may not already contain request IDs and the release identity. While it does not (the new work is
// still uncommitted), going back must give a build without them. Once the work is committed, the known-good build has them too.
const kgHasRequestIds = existsSync(join(kgSrc, 'src', 'server', 'request-id.ts'));
const kgHasReleaseId = existsSync(join(kgSrc, 'src', 'server', 'release-id.ts'));

// 3. candidate (working tree)
const cDist = join(work, 'candidate-dist');
const cTsc = run(process.execPath, [TSC, '-p', 'tsconfig.json', '--outDir', cDist]);
record('candidate: compiled', cTsc.status === 0, `exit ${cTsc.status}`);
const cTmp = join(releaseDir, '.work', 'candidate-pkg');
const cHash = pkgRelease(root, cDist, cTmp, 'candidate');
const cLabel = `candidate-${sha7}-${cHash.slice(0, 8)}`;
const cPath = join(releaseDir, cLabel);
rmSync(cPath, { recursive: true, force: true });
cpSync(cTmp, cPath, { recursive: true });
rmSync(cTmp, { recursive: true, force: true });
const cRevision = dirty ? `${sha7}+uncommitted changes` : sha7;
releases.push({ label: cLabel, role: 'candidate', revision: cRevision, manifestSha256: cHash, path: relative(root, cPath).replaceAll('\\', '/'), builtAt: now() });
writeJson(join(releaseDir, 'RELEASES.json'), { note: NOTE, knownGood: kgLabel, releases });
record('candidate: packaged', true, `${cLabel}, revision ${cRevision}`);

// 4. selection
let selection = { selected: null, previous: null, at: null };
function select(label) {
  selection = { selected: label, previous: selection.selected, at: now() };
  writeJson(join(releaseDir, 'SELECTED.json'), selection);
}
const byLabel = (l) => releases.find((r) => r.label === l);

// 5. serve
rmSync(workspace, { recursive: true, force: true });
mkdirSync(workspace, { recursive: true });
const dbFile = join(workspace, 'number-quest.db');
const dataFile = join(workspace, 'sessions.json');
const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
    s.on('error', rej);
  });
async function serve(label) {
  const rel = byLabel(label);
  const port = await freePort();
  const id = `${label}:${rel.manifestSha256.slice(0, 12)}`;
  const child = spawn(process.execPath, [join(root, rel.path, 'dist/server/main.js')], {
    cwd: join(root, rel.path),
    env: { ...process.env, PORT: String(port), NQ_DATA_FILE: dataFile, NQ_DB_FILE: dbFile, NQ_RELEASE_ID: id, NQ_QUIET: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {}
    await sleep(100);
  }
  return { base, id, stop: async () => { child.kill(); await sleep(500); } };
}
const J = { 'Content-Type': 'application/json' };
const post = async (url, body) => (await fetch(url, { method: 'POST', headers: J, body: JSON.stringify(body) })).json();
const dbIdentity = () => {
  const s = statSync(dbFile);
  return { ino: s.ino, birthtimeMs: s.birthtimeMs, size: s.size };
};
const getState = async (base, sid) => {
  const r = await fetch(`${base}/api/games/${sid}`);
  return r.ok ? r.json() : { httpStatus: r.status };
};
const mid = (iv) => {
  const lo = iv.low ?? iv.min ?? iv.from ?? iv[0];
  const hi = iv.high ?? iv.max ?? iv.to ?? iv[1];
  return Math.floor((lo + hi) / 2);
};

let observed = {};
try {
  // 6. candidate phase
  select(cLabel);
  const srv = await serve(cLabel);
  try {
    const hr = await fetch(`${srv.base}/healthz`);
    const health = await hr.json();
    const rid = hr.headers.get('x-request-id');
    record('candidate: /healthz status ok', health.status === 'ok');
    record('candidate: /healthz release id', health.release === srv.id,
      health.release === undefined ? 'FAIL reason: NQ_RELEASE_ID not yet supported by the server' : `got ${health.release}`);
    record('candidate: X-Request-Id header', !!rid, rid ?? 'missing');
    const entered = await post(`${srv.base}/api/players`, { username: 'Rehearsal Player' });
    const playerId = entered.player?.id;
    record('candidate: player created', typeof playerId === 'string');
    const g1 = await post(`${srv.base}/api/games`, { playerId });
    let state = g1.state;
    for (let i = 0; i < 8 && state?.status === 'playing'; i++) {
      const r = await post(`${srv.base}/api/games/${g1.sessionId}/guesses`, { guess: mid(state.interval) });
      state = r.state ?? state;
    }
    record('candidate: first game finished as won', state?.status === 'won', `status ${state?.status}`);
    // A lucky first guess can win the round; start another so one round stays open.
    let g2, r2, openBefore;
    for (let i = 0; i < 5; i++) {
      g2 = await post(`${srv.base}/api/games`, { playerId });
      r2 = await post(`${srv.base}/api/games/${g2.sessionId}/guesses`, { guess: mid(g2.state.interval) });
      openBefore = await getState(srv.base, g2.sessionId);
      if (r2.state?.status === 'playing') break;
    }
    record('candidate: second round open after one guess', openBefore.state?.status === 'playing');
    const historyBefore = await (await fetch(`${srv.base}/api/players/${playerId}/history`)).json();
    observed = { playerId, finishedSessionId: g1.sessionId, openSessionId: g2.sessionId, openBefore, historyBefore, dbBefore: dbIdentity(),
      candidateHealth: health, candidateRequestId: rid };
  } finally {
    await srv.stop();
  }

  // 7. restore phase
  select(kgLabel);
  const kg = await serve(kgLabel);
  try {
    const hr = await fetch(`${kg.base}/healthz`);
    const health = await hr.json();
    const rid = hr.headers.get('x-request-id');
    if (kgHasReleaseId) record('known-good: /healthz names its own release', health.release === kg.id, `healthz ${JSON.stringify(health)}`);
    else record('known-good: /healthz has no release field (predates NQ_RELEASE_ID)', health.release === undefined, `healthz ${JSON.stringify(health)}`);
    if (kgHasRequestIds) record('known-good: answers carry X-Request-Id', !!rid, rid ?? 'absent');
    else record('known-good: no X-Request-Id header (predates request IDs)', !rid, rid ?? 'absent');
    const openAfter = await getState(kg.base, observed.openSessionId);
    record('restore: open round session state identical', openAfter.sessionId === observed.openSessionId && JSON.stringify(openAfter.state) === JSON.stringify(observed.openBefore.state), 'compared sessionId and state; per-response requestId excluded');
    const historyAfter = await (await fetch(`${kg.base}/api/players/${observed.playerId}/history`)).json();
    const count = (JSON.stringify(historyAfter).split(observed.finishedSessionId).length - 1);
    const listed = Array.isArray(historyAfter.games) ? historyAfter.games.length : null;
    record('restore: history lists finished game exactly once', count === 1 || (listed === 1 && count === 0),
      `session id occurrences ${count}, games listed ${listed}`);
    record('restore: history unchanged', JSON.stringify({ ...historyAfter, requestId: 0 }) === JSON.stringify({ ...observed.historyBefore, requestId: 0 }), 'per-response requestId excluded');
    const dbAfter = dbIdentity();
    record('restore: database ino unchanged', dbAfter.ino === observed.dbBefore.ino, `${observed.dbBefore.ino} -> ${dbAfter.ino}`);
    record('restore: database birthtimeMs unchanged', dbAfter.birthtimeMs === observed.dbBefore.birthtimeMs, `${observed.dbBefore.birthtimeMs} -> ${dbAfter.birthtimeMs}`);
    observed.knownGoodHealth = health;
    observed.knownGoodRequestId = rid;
    observed.dbAfter = dbAfter;
  } finally {
    await kg.stop();
  }
} catch (e) {
  record('rehearsal ran without error', false, String(e?.message ?? e));
}

// 8. report
const failed = checks.filter((c) => !c.ok);
const identity = (r) => `${r.label}: revision ${r.revision}, manifestSha256 ${r.manifestSha256}`;
const kgRel = byLabel(kgLabel);
const cRel = byLabel(cLabel);
const report = {
  note: NOTE,
  generatedAt: now(),
  pipeline,
  releases,
  selection,
  finalSelected: selection.selected,
  observed,
  checks,
  result: failed.length ? 'FAIL' : 'PASS',
};
writeJson(join(outDir, 'rehearsal.json'), report);
const md = `# Release rehearsal

${NOTE}

## Local pipeline record
${pipeline.map((p) => `- \`${p.command}\`: exit ${p.exitCode}, ${p.durationMs} ms`).join('\n') || '- none'}
${skipTests ? '- tests skipped (--skip-tests)\n' : ''}
## Checks
${checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? ` (${c.detail})` : ''}`).join('\n')}

## Identities (revision + manifestSha256)
- ${identity(kgRel)}
- ${identity(cRel)}

## Selection
- previous: ${selection.previous}
- selected: ${selection.selected}

final selected release: ${kgLabel}

Restoring a release is not restoring data: the database and session file in the workspace were not touched by selecting a release; they stay as they were.

## Limits
- local only
- no container image
- no registry
- no GitOps / Argo CD
- no Service
- no review decision recorded by the script
`;
writeFileSync(join(outDir, 'rehearsal.md'), md);
console.log(`${failed.length ? 'FAIL' : 'PASS'}: ${checks.length - failed.length}/${checks.length} checks. Report in ${outDir}`);
process.exit(failed.length ? 1 : 0);
