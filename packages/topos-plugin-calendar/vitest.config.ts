import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
    },
  },
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    setupFiles: ['./test/surface-setup.ts'],
    environmentMatchGlobs: [['test/surface/**/*.test.tsx', 'jsdom']],
    coverage: { provider: 'v8', include: ['src/**/*.{ts,tsx}'] },
  },
});
