import { defineConfig, devices } from '@playwright/test';

// NQ_PORT and NQ_TAG let two runs side by side use their own server port and output folders.
const PORT = Number(process.env.NQ_PORT ?? 4173);
const tag = process.env.NQ_TAG ? `-${process.env.NQ_TAG}` : '';

// By default the tests run against the Node server. Set NQ_BACKEND=dotnet
// (or use "npm run test:e2e:dotnet") to run the same tests against the .NET API.
const useDotnet = process.env.NQ_BACKEND === 'dotnet';

// Set NQ_EDGE=1 to run the tests in the installed Microsoft Edge as well.
const withEdge = process.env.NQ_EDGE === '1';

const testEnv = {
  PORT: String(PORT),
  NQ_TEST_SECRET: '14',
  NQ_DATA_FILE: 'memory',
  NQ_DB_FILE: 'memory',
  NQ_QUIET: '1',
};

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: `test-results/playwright-report${tag}` }]],
  outputDir: `test-results/playwright-artifacts${tag}`,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
    ...(withEdge ? [{ name: 'desktop-edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } }] : []),
  ],
  webServer: {
    // The fixed secret (14) is only honoured in test mode (NODE_ENV=test for Node,
    // ASPNETCORE_ENVIRONMENT=Testing for .NET).
    command: useDotnet
      ? 'dotnet run --no-build --no-launch-profile --project dotnet/NumberQuest.Api'
      : 'node dist/server/main.js',
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    env: useDotnet ? { ...testEnv, ASPNETCORE_ENVIRONMENT: 'Testing' } : { ...testEnv, NODE_ENV: 'test' },
  },
});
