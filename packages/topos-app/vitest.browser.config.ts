import { defineConfig } from 'vitest/config';
import { TEST_ALIAS } from './vitest.alias.js';

/** 真实像素断言需要浏览器绘制，不能由 jsdom 的节点存在性代替。 */
export default defineConfig({
  resolve: { alias: { ...TEST_ALIAS } },
  test: {
    environment: 'node',
    include: ['test/**/*.browser.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
