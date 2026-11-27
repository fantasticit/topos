import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
});
