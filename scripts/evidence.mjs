// Evidence runner: starts the real server (dist/server/main.js) per scenario and records
// requests, responses and log lines. Usage (after `npm run build`):
//   node scripts/evidence.mjs [--out <dir>] [--only restart,rejections,hints,trace]
// Plain ESM, no dependencies. Exits non-zero if any check fails.

import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { isAbsolute, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const OUT = resolve(opt('--out', 'evidence/raw'));
// The scenario folders inside --out are deleted and written again, so --out has to be a folder inside this project.
const outside = relative(resolve('.'), OUT);
if (outside.startsWith('..') || isAbsolute(outside)) {
  console.error(`--out must be a folder inside the project (${resolve('.')}); got ${OUT}`);
  process.exit(2);
}
const ONLY = opt('--only', 'restart,rejections,hints,trace').split(',').map((s) => s.trim());
const WS_ROOT = resolve('test-results/evidence-workspaces');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

if (!existsSync('dist/server/main.js')) {
  console.error('dist/server/main.js is missing. Run `npm run build` first.');
  process.exit(2);
}

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

async function startServer(ws, extraEnv, logFile, append = false) {
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', NQ_DATA_FILE: `${ws}/sessions.json`, NQ_DB_FILE: `${ws}/number-quest.db`, ...extraEnv };
  delete env.NQ_QUIET;
  for (const [k, v] of Object.entries(extraEnv)) if (v === undefined) delete env[k];
  const child = spawn(process.execPath, ['dist/server/main.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  const file = createWriteStream(logFile, { flags: append ? 'a' : 'w' });
  let exited = false;
  child.once('exit', () => (exited = true));
  let partial = '';
  const onData = (chunk) => {
    file.write(chunk);
    partial += chunk.toString();
    const parts = partial.split(/\r?\n/);
    partial = parts.pop();
    lines.push(...parts);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  const base = `http://127.0.0.1:${port}`;
  let ok = false;
  for (let i = 0; i < 80 && !exited; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) { ok = true; break; }
    } catch {}
    await sleep(100);
  }
  const srv = {
    base, port, lines, pid: child.pid,
    async stop() {
      if (!exited) await new Promise((r) => { child.once('exit', r); child.kill(); setTimeout(() => { try { child.kill('SIGKILL'); } catch {} r(); }, 3000); });
      await new Promise((r) => file.end(r));
    },
  };
  if (!ok) { await srv.stop(); throw new Error(`server did not start; output: ${lines.join(' | ')}`); }
  return srv;
}

async function waitLine(srv, pred, ms = 1500) {
  const end = Date.now() + ms;
  for (;;) {
    const l = srv.lines.find(pred);
    if (l || Date.now() > end) return l;
    await sleep(25);
  }
}

// One recorded HTTP call.
async function call(srv, rec, method, path, { headers = {}, json, raw } = {}) {
  const h = { ...headers };
  let body;
  if (json !== undefined) { body = JSON.stringify(json); h['Content-Type'] ??= 'application/json'; }
  if (raw !== undefined) body = raw;
  const t0 = performance.now();
  const r = await fetch(srv.base + path, { method, headers: h, body });
  const text = await r.text();
  const ms = Math.round(performance.now() - t0);
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  const out = { method, path, requestHeaders: h, requestBody: body ?? null, status: r.status, requestIdHeader: r.headers.get('x-request-id'), body: parsed ?? text, ms };
  rec.push(out);
  return out;
}

const strip = (b) => {
  if (b && typeof b === 'object' && !Array.isArray(b)) { const { requestId, ...rest } = b; return JSON.stringify(rest); }
  return JSON.stringify(b);
};
const same = (a, b) => strip(a) === strip(b);
const mid = (state) => Math.floor((state.interval.low + state.interval.high) / 2);

function makeScenario(name) {
  const dir = join(OUT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const ws = join(WS_ROOT, name);
  rmSync(ws, { recursive: true, force: true });
  mkdirSync(ws, { recursive: true });
  const checks = [];
  const md = [];
  const rec = [];
  return {
    name, dir, ws, rec, md, checks,
    check(label, ok, detail = '') {
      checks.push({ label, ok: !!ok, detail });
      console.log(`${ok ? 'PASS' : 'FAIL'} [${name}] ${label}${ok ? '' : detail ? ' -- ' + detail : ''}`);
    },
    note(s) { md.push(s); },
    finish(title) {
      writeFileSync(join(dir, 'requests.json'), JSON.stringify(rec, null, 2));
      const rows = checks.map((c) => `| ${c.ok ? 'PASS' : 'FAIL'} | ${c.label} | ${c.detail.replace(/\|/g, '/')} |`);
      writeFileSync(join(dir, 'report.md'), [`# ${title}`, '', `Generated: ${new Date().toISOString()}`, '', ...md, '', '## Checks', '', '| Result | Check | Detail |', '| --- | --- | --- |', ...rows, '', 'Raw data: `requests.json` (every request and response), `server-*.log` (server output).', ''].join('\n'));
    },
  };
}

const fence = (o) => '```json\n' + (typeof o === 'string' ? o : JSON.stringify(o, null, 2)) + '\n```';
const hasId = (r) => typeof r.requestIdHeader === 'string' && r.requestIdHeader.length > 0;

// ---------------------------------------------------------------- 1. restart
async function restart() {
  const s = makeScenario('restart');
  const env = {};
  const db = `${s.ws}/number-quest.db`;
  let srv;
  try {
    srv = await startServer(s.ws, env, join(s.dir, 'server-1.log'));
    const p = await call(srv, s.rec, 'POST', '/api/players', { json: { username: 'Evidence Restart' } });
    const playerId = p.body.player?.id;
    const g = await call(srv, s.rec, 'POST', '/api/games', { json: { playerId } });
    const sid = g.body.sessionId;
    await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: 10 } });
    await call(srv, s.rec, 'POST', `/api/games/${sid}/hints`, { json: { type: 'parity' } });
    const before = await call(srv, s.rec, 'GET', `/api/games/${sid}`);
    const histBefore = await call(srv, s.rec, 'GET', `/api/players/${playerId}/history`);
    const st1 = statSync(db);
    const id1 = { ino: st1.ino, birthtimeMs: st1.birthtimeMs, size: st1.size };
    console.log(`session ID: ${sid}`);
    await srv.stop();
    srv = await startServer(s.ws, env, join(s.dir, 'server-2.log'));
    const after = await call(srv, s.rec, 'GET', `/api/games/${sid}`);
    const histAfter = await call(srv, s.rec, 'GET', `/api/players/${playerId}/history`);
    const st2 = statSync(db);
    const id2 = { ino: st2.ino, birthtimeMs: st2.birthtimeMs, size: st2.size };
    s.check('state before restart is a playing round with one guess and one hint', before.status === 200 && before.body.state?.guesses?.length === 1 && before.body.state?.hints?.length === 1, `status ${before.status}`);
    s.check('same session ID returns 200 after restart', after.status === 200, `status ${after.status}`);
    s.check('state after restart equals state before (apart from requestId)', same(before.body, after.body));
    s.check('history after restart equals history before', same(histBefore.body, histAfter.body));
    const recreated = !(id1.ino === id2.ino && id1.birthtimeMs === id2.birthtimeMs);
    s.check('database file was not recreated (same ino and birthtimeMs)', !recreated, JSON.stringify({ id1, id2 }));
    // finish after restart
    let cur = after.body, n = 0;
    while (cur.state?.status === 'playing' && n++ < 40) {
      const r = await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: mid(cur.state) } });
      cur = r.body;
    }
    // The secret is random in this scenario, so five guesses can end in a loss; either is a finished round.
    s.check('round finished (won or lost) after restart', ['won', 'lost'].includes(cur.state?.status), `status ${cur.state?.status}`);
    const histFinal = await call(srv, s.rec, 'GET', `/api/players/${playerId}/history`);
    const games = histFinal.body.games ?? [];
    const times = games.filter((x) => x.id === sid || x.sessionId === sid).length;
    s.check('history lists the finished session exactly once', times === 1 || (times === 0 && histFinal.body.stats?.gamesPlayed === (histBefore.body.stats?.gamesPlayed ?? 0) + 1), `matching rows ${times}, gamesPlayed ${histBefore.body.stats?.gamesPlayed} -> ${histFinal.body.stats?.gamesPlayed}`);
    s.note(`Scenario: retained database and original session ID survive a server restart.\n\nSession ID: \`${sid}\`. Player ID: \`${playerId}\`. Server was stopped by PID and started again with the same command and workspace (\`${s.ws}\`), new port.\n\n## Database file identity\n\n${fence({ before: id1, after: id2 })}\n\nThe file was ${recreated ? '**RECREATED** (ino or birthtimeMs differ)' : 'not recreated (ino and birthtimeMs are equal)'}.\n\n## State before restart\n\n${fence(before.body)}\n\n## State after restart\n\n${fence(after.body)}\n\n## History before / after\n\n${fence({ before: histBefore.body, after: histAfter.body })}\n\n## History after finishing the round\n\n${fence(histFinal.body)}`);
  } catch (e) {
    s.check('scenario ran without error', false, String(e.message ?? e));
  } finally {
    if (srv) await srv.stop();
    s.finish('Evidence: restart with retained database');
  }
  return s;
}

// ---------------------------------------------------------------- 2. rejections
async function rejections() {
  const s = makeScenario('rejections');
  const env = { NODE_ENV: 'test', NQ_TEST_SECRET: '14' };
  let srv;
  try {
    srv = await startServer(s.ws, env, join(s.dir, 'server-1.log'));
    const p = await call(srv, s.rec, 'POST', '/api/players', { json: { username: 'Evidence Reject' } });
    const playerId = p.body.player?.id;
    const g = await call(srv, s.rec, 'POST', '/api/games', { json: { playerId } });
    const sid = g.body.sessionId;
    const url = `/api/games/${sid}/guesses`;
    const getState = () => call(srv, s.rec, 'GET', `/api/games/${sid}`);
    const cases = [
      ['malformed JSON body', { raw: '{"guess": ', headers: { 'Content-Type': 'application/json' } }, 400, 'MALFORMED_REQUEST'],
      ['body without "guess"', { json: { nope: 1 } }, 400, 'MALFORMED_REQUEST'],
      ['wrong Content-Type', { raw: '{"guess": 5}', headers: { 'Content-Type': 'text/plain' } }, 400, 'MALFORMED_REQUEST'],
      ['guess "abc"', { json: { guess: 'abc' } }, 400, 'NOT_A_NUMBER'],
      ['guess "" (empty)', { json: { guess: '' } }, 400, 'EMPTY_GUESS'],
      ['guess 0', { json: { guess: 0 } }, 400, 'OUT_OF_RANGE'],
      ['guess 31', { json: { guess: 31 } }, 400, 'OUT_OF_RANGE'],
    ];
    let prev = await getState();
    const ok10 = await call(srv, s.rec, 'POST', url, { json: { guess: 10 } });
    s.check('first valid guess 10 accepted (200)', ok10.status === 200 && ok10.body.accepted === true, `status ${ok10.status}`);
    const table = [];
    const runCase = async (label, init, status, code) => {
      const before = await getState();
      const r = await call(srv, s.rec, 'POST', url, init);
      const after = await getState();
      s.check(`${label}: status ${status} and code ${code}`, r.status === status && r.body?.code === code, `got ${r.status} ${r.body?.code}`);
      s.check(`${label}: stored state unchanged`, same(before.body, after.body));
      table.push(`| ${label} | ${r.status} | ${r.body?.code ?? ''} | ${r.requestIdHeader ?? ''} |`);
    };
    for (const c of cases) await runCase(...c);
    await runCase('duplicate guess 10', { json: { guess: 10 } }, 409, 'DUPLICATE_GUESS');
    const valid = await call(srv, s.rec, 'POST', url, { json: { guess: 20 } });
    s.check('valid guess 20 still works after the invalid ones', valid.status === 200 && valid.body.accepted === true, `status ${valid.status}`);
    const histBefore = await call(srv, s.rec, 'GET', `/api/players/${playerId}/history`);
    const win = await call(srv, s.rec, 'POST', url, { json: { guess: 14 } });
    s.check('guess 14 wins the round', win.body.state?.status === 'won', `status ${win.body.state?.status}`);
    const histWon = await call(srv, s.rec, 'GET', `/api/players/${playerId}/history`);
    const doneBefore = await getState();
    const late = await call(srv, s.rec, 'POST', url, { json: { guess: 15 } });
    const doneAfter = await getState();
    const histAfter = await call(srv, s.rec, 'GET', `/api/players/${playerId}/history`);
    s.check('guess after completion: 409 GAME_OVER', late.status === 409 && late.body?.code === 'GAME_OVER', `got ${late.status} ${late.body?.code}`);
    s.check('guess after completion: state unchanged', same(doneBefore.body, doneAfter.body));
    s.check('guess after completion: history games count unchanged', histWon.body.stats?.gamesPlayed === histAfter.body.stats?.gamesPlayed && histAfter.body.stats?.gamesPlayed === (histBefore.body.stats?.gamesPlayed ?? 0) + 1, `${histBefore.body.stats?.gamesPlayed} -> ${histWon.body.stats?.gamesPlayed} -> ${histAfter.body.stats?.gamesPlayed}`);
    await srv.stop();
    srv = await startServer(s.ws, env, join(s.dir, 'server-2.log'));
    const restarted = await getState();
    s.check('finished round unchanged after server restart', same(doneAfter.body, restarted.body));
    s.note(`Scenario: rejected requests leave stored state unchanged.\n\n**Test mode:** the server was started with \`NODE_ENV=test\` and \`NQ_TEST_SECRET=14\` so the secret is known. Session \`${sid}\`.\n\n| Request | Status | code | X-Request-Id |\n| --- | --- | --- | --- |\n${table.join('\n')}\n\n## Final state (after the round was won, after restart)\n\n${fence(restarted.body)}`);
  } catch (e) {
    s.check('scenario ran without error', false, String(e.message ?? e));
  } finally {
    if (srv) await srv.stop();
    s.finish('Evidence: rejected requests leave state unchanged');
  }
  return s;
}

// ---------------------------------------------------------------- 3. hints
async function hints() {
  const s = makeScenario('hints');
  const expect = { success: { source: 'service', reason: undefined }, validation: { source: 'fallback', reason: 'invalid' }, timeout: { source: 'fallback', reason: 'timeout' } };
  const table = [];
  s.note('Scenario: the advisory suggestion service in three modes.\n\n**Test mode:** every server was started with `NODE_ENV=test`, `NQ_TEST_SECRET=14`, `NQ_SUGGEST_TIMEOUT_MS=500` and `NQ_HINT_MODE=<mode>`.\n');
  for (const mode of Object.keys(expect)) {
    let srv;
    const label = (t) => `${mode}: ${t}`;
    try {
      const ws = join(s.ws, mode);
      mkdirSync(ws, { recursive: true });
      srv = await startServer(ws, { NODE_ENV: 'test', NQ_TEST_SECRET: '14', NQ_SUGGEST_TIMEOUT_MS: '500', NQ_HINT_MODE: mode }, join(s.dir, `server-${mode}.log`));
      const pl = await call(srv, s.rec, 'POST', '/api/players', { json: { username: 'Evidence Hints' } });
      const g = await call(srv, s.rec, 'POST', '/api/games', { json: { playerId: pl.body.player?.id } });
      const sid = g.body.sessionId;
      await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: 10 } });
      const before = await call(srv, s.rec, 'GET', `/api/games/${sid}`);
      const evBefore = await call(srv, s.rec, 'GET', `/api/games/${sid}/events`);
      const id = `evidence-hint-${mode}`;
      const r = await call(srv, s.rec, 'GET', `/api/games/${sid}/suggestion`, { headers: { 'X-Request-Id': id } });
      const after = await call(srv, s.rec, 'GET', `/api/games/${sid}`);
      const evAfter = await call(srv, s.rec, 'GET', `/api/games/${sid}/events`);
      const sug = r.body?.suggestion ?? {};
      const e = expect[mode];
      const st = before.body.state;
      s.check(label(`source "${e.source}"`), sug.source === e.source, `got ${JSON.stringify(sug)}`);
      s.check(label(e.reason ? `reason "${e.reason}"` : 'no reason field'), sug.reason === e.reason && (e.reason || !('reason' in sug)), `got ${JSON.stringify(sug)}`);
      if (mode === 'timeout') s.check(label('answer after about 500 ms (450-1500)'), r.ms >= 450 && r.ms <= 1500, `took ${r.ms} ms`);
      s.check(label('value inside interval and not guessed'), Number.isInteger(sug.value) && sug.value >= st.interval.low && sug.value <= st.interval.high && !st.guesses.some((x) => x.value === sug.value), `value ${sug.value}, interval ${JSON.stringify(st.interval)}`);
      s.check(label('state unchanged'), same(before.body, after.body));
      s.check(label('event count unchanged'), evBefore.body.events?.length === evAfter.body.events?.length && Array.isArray(evBefore.body.events), `${evBefore.body.events?.length} -> ${evAfter.body.events?.length}`);
      const play = await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: 20 } });
      s.check(label('guess afterwards accepted'), play.status === 200 && play.body.accepted === true, `status ${play.status}`);
      const line = await waitLine(srv, (l) => l.includes('/suggestion') && l.includes(id));
      s.check(label('log line ends with hint=...'), !!line && /hint=\S+$/.test(line.trim()), `line: ${line ?? '(none)'}`);
      table.push(`| ${mode} | ${r.status} | ${r.ms} ms | \`${JSON.stringify(sug)}\` | ${evBefore.body.events?.length} / ${evAfter.body.events?.length} | \`${line ?? '(none)'}\` |`);
    } catch (err) {
      s.check(label('ran without error'), false, String(err.message ?? err));
    } finally {
      if (srv) await srv.stop();
    }
  }
  s.note(`| Mode | Status | Time | suggestion | Events before / after | Log line |\n| --- | --- | --- | --- | --- | --- |\n${table.join('\n')}`);
  s.finish('Evidence: hint modes');
  return s;
}

// ---------------------------------------------------------------- 4. trace
async function trace() {
  const s = makeScenario('trace');
  let srv;
  const rows = [];
  try {
    srv = await startServer(s.ws, { NODE_ENV: 'test', NQ_TEST_SECRET: '14' }, join(s.dir, 'server.log'));
    const pl = await call(srv, s.rec, 'POST', '/api/players', { json: { username: 'Evidence Trace' } });
    const g = await call(srv, s.rec, 'POST', '/api/games', { json: { playerId: pl.body.player?.id } });
    const sid = g.body.sessionId;
    const unknown = '00000000-0000-4000-8000-000000000000';
    const h = (id) => ({ 'X-Request-Id': id });
    const steps = [
      ['evidence-trace-001', `guess to unknown session`, () => call(srv, s.rec, 'POST', `/api/games/${unknown}/guesses`, { json: { guess: 5 }, headers: h('evidence-trace-001') }), 404, 'SESSION_NOT_FOUND', false],
      ['evidence-trace-002', `malformed JSON to real session`, () => call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { raw: '{"guess":', headers: { ...h('evidence-trace-002'), 'Content-Type': 'application/json' } }), 400, 'MALFORMED_REQUEST', false],
    ];
    for (const [id, label, run, status, code, ev] of steps) {
      const r = await run();
      rows.push({ id, label, r, status, code, ev });
    }
    await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: 14 } });
    const late = await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: 15 }, headers: h('evidence-trace-003') });
    rows.push({ id: 'evidence-trace-003', label: 'guess after the round was won', r: late, status: 409, code: 'GAME_OVER', ev: true });
    const gen = await call(srv, s.rec, 'POST', `/api/games/${sid}/guesses`, { json: { guess: 16 } });
    rows.push({ id: null, label: 'guess after win, no own X-Request-Id', r: gen, status: 409, code: 'GAME_OVER', ev: true });
    const events = (await call(srv, s.rec, 'GET', `/api/games/${sid}/events`)).body.events ?? [];
    const table = [];
    const detail = [];
    for (const row of rows) {
      const { r } = row;
      const expectId = row.id ?? r.requestIdHeader;
      const name = row.id ?? '(generated)';
      s.check(`${name}: status ${row.status} and code ${row.code}`, r.status === row.status && r.body?.code === row.code, `got ${r.status} ${r.body?.code}`);
      s.check(`${name}: X-Request-Id header present${row.id ? ' and equals the sent ID' : ' and is a generated UUID'}`, hasId(r) && (row.id ? r.requestIdHeader === row.id : UUID.test(r.requestIdHeader)), `header ${r.requestIdHeader}`);
      s.check(`${name}: body.requestId equals header`, !!r.requestIdHeader && r.body?.requestId === r.requestIdHeader, `body ${r.body?.requestId}, header ${r.requestIdHeader}`);
      const line = expectId ? await waitLine(srv, (l) => l.includes(`requestId=${expectId}`)) : undefined;
      s.check(`${name}: server log line contains requestId=<id>`, !!line, 'no log line');
      const evFound = expectId ? events.find((e) => e.requestId === expectId) : undefined;
      if (row.ev) s.check(`${name}: event with the same requestId found`, !!evFound, `events carry ${JSON.stringify(events.map((e) => e.requestId))}`);
      table.push(`| ${row.label} | ${r.status} | \`${expectId ?? ''}\` | \`${line ?? '(not found)'}\` | ${row.ev ? (evFound ? 'yes' : 'no') : 'n/a (no event for this request)'} |`);
      detail.push(`### ${row.label}\n\n- Response header: \`X-Request-Id: ${r.requestIdHeader}\`\n- body.requestId: \`${r.body?.requestId}\`\n- Log line: \`${line ?? '(not found)'}\`\n- Event: ${evFound ? '\n' + fence(evFound) : row.ev ? 'not found' : 'none expected (request never reached a game action)'}\n`);
    }
    s.note(`Scenario: a failed request found by its ID in the response, the server log and the event.\n\n**Test mode:** \`NODE_ENV=test\`, \`NQ_TEST_SECRET=14\`. Session \`${sid}\`.\n\n**Grafana was NOT used.** No log system or Grafana instance was involved: the log lines are the server's own standard output, captured in \`server.log\` and searched here by string match.\n\n## Trace table\n\n| Request | Status | requestId | Log line | Event found |\n| --- | --- | --- | --- | --- |\n${table.join('\n')}\n\n${detail.join('\n')}\n## How to search this ID in a log system\n\nFilter the log stream for the exact text \`requestId=<id>\` (here: \`grep "requestId=evidence-trace-003" server.log\`). In a Loki-style system that is a line filter of the form \`{<app labels>} |= "evidence-trace-003"\`. This is a template only; it was not run against any log system. Then call \`GET /api/games/{sessionId}/events\` and look for the event with the same \`requestId\`.`);
  } catch (e) {
    s.check('scenario ran without error', false, String(e.message ?? e));
  } finally {
    if (srv) await srv.stop();
    s.finish('Evidence: tracing a failed request');
  }
  return s;
}

const all = { restart, rejections, hints, trace };
mkdirSync(OUT, { recursive: true });
const done = [];
for (const name of ONLY) {
  if (!all[name]) { console.error(`unknown scenario: ${name}`); process.exitCode = 2; continue; }
  try { done.push(await all[name]()); } catch (e) { console.error(`scenario ${name} crashed: ${e.stack}`); process.exitCode = 1; }
}
const lines = ['# Evidence summary', '', `Generated: ${new Date().toISOString()}`, '', '| Scenario | Check | Result |', '| --- | --- | --- |'];
let failed = 0;
for (const s of done) for (const c of s.checks) { if (!c.ok) failed++; lines.push(`| ${s.name} | ${c.label.replace(/\|/g, '/')} | ${c.ok ? 'PASS' : 'FAIL'} |`); }
lines.push('', `${failed === 0 ? 'All checks passed.' : failed + ' check(s) failed.'}`, '');
writeFileSync(join(OUT, 'SUMMARY.md'), lines.join('\n'));
console.log(failed === 0 ? 'ALL PASS' : `${failed} check(s) FAILED`);
if (failed || process.exitCode) process.exit(1);
