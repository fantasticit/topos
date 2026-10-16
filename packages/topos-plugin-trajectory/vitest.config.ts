import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@topos/core/observability': path.resolve(
        __dirname,
        '../topos-core/src/observability/index.ts',
      ),
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    // 真浏览器那一组走 `vitest.browser.config.ts`（`pnpm test:browser`）。
    exclude: ['test/**/*.browser.test.ts'],
  },
});
