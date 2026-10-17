import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * 「我的文件」页的真浏览器用例（预览版面与 HTML 隔离；jsdom 没有布局）。用例自己起 vite 与 Chromium，
 * 与 App 的浏览器用例同一套做法。
 */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['test/**/*.browser.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
