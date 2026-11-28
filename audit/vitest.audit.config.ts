import { defineConfig } from 'vitest/config';

/**
 * AUDIT-ONLY test suite (audit/v1 branch). Isolated from the product's vitest.config.ts so audit tests that
 * intentionally document defects never change the product's own CI result.
 * Run: npx vitest run --config audit/vitest.audit.config.ts
 * No test here opens a network connection: Neon Pool / createNeonDatabase are mocked, data tests use PGlite.
 */
export default defineConfig({
  test: {
    root: new URL('..', import.meta.url).pathname,
    include: ['audit/tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 180_000,
    pool: 'forks',
  },
});
