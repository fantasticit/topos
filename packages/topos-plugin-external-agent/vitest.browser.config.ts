import { defineConfig } from 'vitest/config';
import config from './vitest.config.js';

export default defineConfig({
  ...config,
  test: {
    ...config.test,
    environment: 'node',
    environmentMatchGlobs: [],
    include: ['test/**/*.browser.test.ts'],
    exclude: [],
    fileParallelism: false,
    hookTimeout: 60_000,
  },
});
