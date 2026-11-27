import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@topos/plugin-assistant-channels/transport': path.resolve(
        __dirname,
        '../topos-plugin-assistant-channels/src/transport.ts',
      ),
      '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@topos/plugin-assistant-channels': path.resolve(
        __dirname,
        '../topos-plugin-assistant-channels/src/index.ts',
      ),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
