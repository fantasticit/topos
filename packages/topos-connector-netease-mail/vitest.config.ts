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
    setupFiles: ['./test/surface-setup.ts'],
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
