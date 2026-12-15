import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      LOG_LEVEL: 'error',
    },
    testTimeout: 120_000,
  },
});
