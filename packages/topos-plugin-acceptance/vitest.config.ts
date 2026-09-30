import path from 'node:path';

import { defineConfig, mergeConfig } from 'vitest/config';

import hostConfig from '../topos-host/vitest.config.js';

export default mergeConfig(
  hostConfig,
  defineConfig({
    resolve: {
      alias: {
        '@host-test': path.resolve(__dirname, '../topos-host/test'),
      },
    },
    test: {
      include: ['test/**/*.test.ts'],
      coverage: { enabled: false },
    },
  }),
);
