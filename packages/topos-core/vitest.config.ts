import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        /*
         * 外部内容资产随正文附带的脚本。**它们是资产不是源码**：没有一处 import 它们，
         * 模型按资产正文把它们当命令跑，其中还有带自己 LICENSE 的第三方件。
         *
         * 不排掉的后果是覆盖率这把尺子失准而不是变严：一个 2887 行的第三方
         * `svg2gif.js` 进来，本包立刻从 96% 掉到 82%，跌的那 14 个点里没有一行是
         * 我们该测的代码——真正的欠账反而被这团噪音盖住了。同一条判据的 lint 侧在
         * `tools/lint-scope.mjs`。
         */
        'assets/**',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余，随后续阶段补测逐步上调。
      // 只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
