// Process entry point. Reads environment settings and starts the HTTP server.

import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../shared/rules.js';
import { createApp } from './app.js';
import { openDatabase } from './database.js';
import { HistoryStore } from './history.js';
import { parseReleaseId } from './release-id.js';
import { DEFAULT_SUGGESTION_TIMEOUT_MS, parseHintMode, simulatedSuggestionService } from './suggestion.js';
import { FileRepository, MemoryRepository, type SessionRepository } from './repository.js';
import { fixedSecretProvider, GameService, randomSecretProvider, type SecretProvider } from './session.js';
import { ConsoleCollector, type EventCollector, MemoryCollector, Telemetry } from './telemetry.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const dataFile = process.env.NQ_DATA_FILE ?? resolve(root, 'data', 'sessions.json');
const dbFile = process.env.NQ_DB_FILE ?? resolve(root, 'data', 'number-quest.db');

function chooseSecretProvider(): SecretProvider {
  const fixed = process.env.NQ_TEST_SECRET;
  if (fixed === undefined) return randomSecretProvider;
  // A fixed secret makes browser tests deterministic. It is refused outside
  // NODE_ENV=test so a stray variable cannot make a real deployment predictable.
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('NQ_TEST_SECRET is only allowed when NODE_ENV=test.');
  }
  const value = Number(fixed);
  const { min, max } = DEFAULT_CONFIG;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`NQ_TEST_SECRET must be an integer from ${min} to ${max}.`);
  }
  console.warn('[startup] test mode: using a fixed secret provider');
  return fixedSecretProvider(value);
}

/** How long to wait for a suggestion before using the fallback (default 2 seconds). */
function suggestionTimeout(): number {
  const ms = Number(process.env.NQ_SUGGEST_TIMEOUT_MS);
  return Number.isInteger(ms) && ms > 0 ? ms : DEFAULT_SUGGESTION_TIMEOUT_MS;
}

const repository: SessionRepository = dataFile === 'memory' ? new MemoryRepository() : new FileRepository(dataFile);
const events = new MemoryCollector();
const collectors: EventCollector[] = [events];
if (process.env.NQ_LOG_EVENTS === '1') collectors.push(new ConsoleCollector());

// Players and completed-game history live in SQLite. Migrations run here, at startup.
const database = openDatabase(dbFile === 'memory' ? ':memory:' : dbFile);
const history = new HistoryStore(database);

const service = new GameService({
  repository,
  telemetry: new Telemetry(collectors),
  secretProvider: chooseSecretProvider(),
  history,
});

// Hint modes make the advice service fail on purpose (docs/observability.md, section 2); an unknown value stops the start-up.
const hintMode = parseHintMode(process.env.NQ_HINT_MODE);
if (hintMode !== 'success') console.warn(`[startup] hint mode: ${hintMode} (simulated advice service)`);
const releaseId = parseReleaseId(process.env.NQ_RELEASE_ID);

const handler = createApp({
  service,
  events,
  history,
  suggestionService: simulatedSuggestionService(hintMode, suggestionTimeout()),
  suggestionTimeoutMs: suggestionTimeout(),
  ...(releaseId ? { releaseId } : {}),
  publicDir: resolve(root, 'public'),
  distDir: resolve(root, 'dist'),
  log: process.env.NQ_QUIET === '1' ? () => {} : (line) => console.log(line),
});

const server = createServer((req, res) => {
  // The handler answers every error it knows about. This is the last resort, so that
  // one unexpected failure ends one request and never the whole server.
  handler(req, res).catch((error: unknown) => {
    console.error(`[error] unhandled: ${error instanceof Error ? error.message : String(error)}`);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end();
  });
});

server.listen(port, host, () => {
  console.log(`Number Quest listening on http://${host}:${port}`);
  console.log(`Sessions: ${dataFile === 'memory' ? 'in memory only' : dataFile}`);
  console.log(`History database: ${dbFile === 'memory' ? 'in memory only' : dbFile}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () =>
    server.close(() => {
      database.close();
      process.exit(0);
    }),
  );
}
