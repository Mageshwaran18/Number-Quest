// Release identity (docs/observability.md, section 3). Written before the code:
// the failing run is kept in evidence/raw/baseline/node-server-before.txt.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { MemoryRepository } from '../../src/server/repository.js';
import { fixedSecretProvider, GameService } from '../../src/server/session.js';
import { MemoryCollector, Telemetry } from '../../src/server/telemetry.js';

describe('NQ_RELEASE_ID values', () => {
  it.each([[undefined], ['']])('%j means no release identity', async (value) => {
    const { parseReleaseId } = await import('../../src/server/release-id.js');
    expect(parseReleaseId(value)).toBeUndefined();
  });

  it.each([['abc'], ['sha256:ab12.CD+3_x-y'], ['r'.repeat(80)]])('accepts %s unchanged', async (value) => {
    const { parseReleaseId } = await import('../../src/server/release-id.js');
    expect(parseReleaseId(value)).toBe(value);
  });

  it.each([['r'.repeat(81)], ['has space'], ['a/b'], ['new\nline']])('refuses %j', async (value) => {
    const { parseReleaseId } = await import('../../src/server/release-id.js');
    expect(() => parseReleaseId(value)).toThrow();
  });
});

describe('GET /healthz', () => {
  async function health(releaseId?: string) {
    const events = new MemoryCollector();
    const service = new GameService({ repository: new MemoryRepository(), telemetry: new Telemetry([events]), secretProvider: fixedSecretProvider(14) });
    const handler = createApp({ service, events, publicDir: resolve('public'), distDir: resolve('dist'), ...(releaseId ? { releaseId } : {}) });
    const server: Server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/healthz`);
      return { status: res.status, json: await res.json() };
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }

  it('names the release when one is set', async () => {
    expect(await health('rel-1')).toEqual({ status: 200, json: { status: 'ok', release: 'rel-1' } });
  });

  it('stays exactly {"status":"ok"} when none is set', async () => {
    expect(await health()).toEqual({ status: 200, json: { status: 'ok' } });
  });
});
