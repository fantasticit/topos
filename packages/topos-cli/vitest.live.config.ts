/**
 * 对真端点的冒烟套件（tasks 7.1）。
 *
 * 与默认套件分开，理由写在 `test/live/endpoint.test.ts` 的文件头：它要花钱、要联网，
 * 且端点会不可达。**不采集覆盖率**——覆盖率棘轮是默认套件的事，
 * 让一条会因为网络而缺席的用例参与棘轮，等于把门禁交给运气。
 */
import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  esbuild: { jsx: 'automatic' },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/live/**/*.test.ts', 'test/live/**/*.test.tsx'],
    // 真端点一次生成可能跑上几十秒；单条用例自己还另设了更紧的上限。
    testTimeout: 300_000,
    hookTimeout: 60_000,
    // 同一个临时 AGENT_HOME 与同一次运行标识贯穿三条用例，必须按序跑。
    fileParallelism: false,
  },
});
