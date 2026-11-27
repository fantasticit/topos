import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@topos/plugin-ui-api': path.resolve(__dirname, '../topos-plugin-ui-api/src/index.ts'),
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@topos/plugin-assistant-channels': path.resolve(
        __dirname,
        '../topos-plugin-assistant-channels/src/index.ts',
      ),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environmentMatchGlobs: [['test/surface/**/*.test.tsx', 'jsdom']],
    setupFiles: ['./test/setup.ts'],
  },
});
