import path from 'node:path';

import { defineConfig, mergeConfig } from 'vitest/config';

import hostConfig from '../topos-host/vitest.config.js';

export default mergeConfig(
  hostConfig,
  defineConfig({
    resolve: {
      alias: {
        '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
        '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
        '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
        '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
        '@topos/plugin-runtime': path.resolve(__dirname, '../topos-plugin-runtime/src/index.ts'),
        '@topos/plugin-app-theme': path.resolve(
          __dirname,
          '../topos-plugin-app-theme/src/index.ts',
        ),
        '@topos/plugin-image-understanding': path.resolve(
          __dirname,
          '../topos-plugin-image-understanding/src/index.ts',
        ),
        '@topos/plugin-image-generation': path.resolve(
          __dirname,
          '../topos-plugin-image-generation/src/index.ts',
        ),
        '@host-test': path.resolve(__dirname, '../topos-host/test'),
      },
    },
    test: {
      include: ['test/**/*.test.ts'],
      coverage: { enabled: false },
    },
  }),
);
