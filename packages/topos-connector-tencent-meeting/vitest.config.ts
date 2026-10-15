import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@topos/plugin-mcp/connectors': path.resolve(
        __dirname,
        '../topos-plugin-mcp/src/connectors/index.ts',
      ),
      '@topos/plugin-mcp': path.resolve(__dirname, '../topos-plugin-mcp/src/index.ts'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      exclude: ['dist/**', 'test/**', '**/*.config.ts', 'src/index.ts'],
    },
  },
});
