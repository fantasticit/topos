import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['./test/surface-setup.ts'],
    environmentMatchGlobs: [['test/surface/**/*.test.tsx', 'jsdom']],
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
