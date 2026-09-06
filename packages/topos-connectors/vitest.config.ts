import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@topos/plugin-connectors': path.resolve(__dirname, '../topos-connectors/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
