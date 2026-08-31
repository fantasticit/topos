import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/ui-extension/antd': path.resolve(__dirname, '../topos-ui-extension/src/antd.ts'),
      '@topos/ui-extension/react': path.resolve(__dirname, '../topos-ui-extension/src/react.ts'),
      '@topos/ui-extension': path.resolve(__dirname, '../topos-ui-extension/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    environmentMatchGlobs: [['test/ui/**', 'jsdom']],
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/index.ts', 'src/plugin-entry.ts'],
      reporter: ['text', 'lcov'],
      thresholds: { statements: 80, branches: 75, functions: 80, lines: 80 },
    },
  },
});
