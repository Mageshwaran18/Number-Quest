import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // On Node 26.13.1 the default "forks" and "threads" pools failed any file with
    // more than one test ("Cannot read properties of undefined (reading 'config')").
    // "vmThreads" runs correctly. See docs/testing.md.
    pool: 'vmThreads',
  },
});
