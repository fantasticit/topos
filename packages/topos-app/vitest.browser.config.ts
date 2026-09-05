import { defineConfig } from 'vitest/config';

// 滚轮接力由浏览器实现，jsdom 没有布局和原生滚动，必须单独运行这组行为用例。
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.browser.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
