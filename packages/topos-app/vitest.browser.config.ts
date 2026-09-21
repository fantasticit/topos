import { defineConfig } from 'vitest/config';

// 别名表住在单独一份文件里，理由与机检见 `vitest.alias.ts` 的注释。
import { TEST_ALIAS } from './vitest.alias.js';

// 滚轮接力由浏览器实现，jsdom 没有布局和原生滚动，必须单独运行这组行为用例。
export default defineConfig({
  /*
   * **这一组也吃同一张别名表。** 它们跑在 node 里、由 playwright 驱动页面，本身
   * 只 import 少量模块；但「测试 import 一律走 `@/`，禁相对路径」是全仓的规矩，
   * 少这一格就得在这一组里破例写相对路径——而破例迟早会蔓延。
   */
  resolve: {
    alias: { ...TEST_ALIAS },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.browser.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
