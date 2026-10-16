import path from 'node:path';
import { defineConfig } from 'vitest/config';

// 明暗对比度由浏览器实际渲染决定，jsdom 量不到，这一组单独跑（playwright 驱动真页面）。
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['test/**/*.browser.test.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
