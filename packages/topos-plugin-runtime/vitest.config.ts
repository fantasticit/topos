import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/plugin-runtime': path.resolve(__dirname, '../topos-plugin-runtime/src/index.ts'),
      '@topos/core/observability': path.resolve(
        __dirname,
        '../topos-core/src/observability/index.ts',
      ),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: { globals: false, environment: 'node', include: ['test/**/*.test.ts'] },
});
