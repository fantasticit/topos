import { defineConfig, type UserConfig } from 'vitest/config';

import standardConfig from './vitest.config.js';

const inherited = standardConfig as UserConfig;

export default defineConfig({
  ...inherited,
  test: {
    ...inherited.test,
    include: ['test/**/*.browser.test.ts'],
    exclude: [],
    // 构建属于测试进程的准备阶段，浏览器钩子仍使用原来的 60 秒上限。
    globalSetup: ['./test/prepare-trajectory-browser.ts'],
    fileParallelism: false,
  },
});
