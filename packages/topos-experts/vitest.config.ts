import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    /*
     * **`@topos/core` 指到它的 `src`，不是 `dist`**（与 `@topos/doctor` 同一条，
     * 那边写了长的理由）：指到产物的话，core 的 `src` 改坏了本包的用例还是全绿，
     * 整个测试面可以建立在一个过期的构建上，而本仓没有 CI。
     *
     * **子路径必须排在前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
     * 会把 `@topos/core/protocol` 一并吃掉。
     */
    alias: {
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
      /*
       * **仅供用例**：core 的包内路径。
       *
       * 搬过来的用例要真的存储、真的会话日志、真的事件总线才立得住
       * （`createLocalEventStore` / `openSessionLog` / `createRegistry` / `dispatchToolCalls`），
       * 而这些**刻意不在 `@topos/core` 的公开面上**——"运行时入口不导出具体工厂"
       * 是那边的一道闸，不该为了让用例好写而松掉。于是用例走这条别名直接引包内路径，
       * 而 `src/` 一个字节都不许用它：产线代码只认公开面，
       * `test/package/public-surface.test.ts` 扫源码钉住这条。
       */
      '@core': path.resolve(__dirname, '../topos-core/src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        // core 的源码经别名进来了，但它不是本包该测的代码——算进来只会让尺子说假话。
        '../topos-core/**',
        /*
         * **照抄进来的第三方脚本不算本包的覆盖率**，与上面那条同一个理由。
         *
         * `assets/` 下有 21 份 `.js`（`html2pptx_official.js` 一份就 1759 行），
         * 它们是专家自带技能的一部分——**由模型经 `Bash` 跑，不由本包的代码调用**，
         * 因此本包的用例一行都不会执行到它们。算进来的实测后果：`src/index.ts`
         * 本身 100/100/100/100，而整包被稀释成 0.27% / 16.66%，pre-push 的覆盖率
         * 门禁当场拦下——**而那个数字与本包代码的质量毫无关系**。
         *
         * 这不是把阈值调松（阈值一格没动，仍是 95/90/95/95）：改的是**量什么**。
         * 给第三方资产补用例既不可能也没有意义——我们不改它们，也不为它们的行为负责，
         * 那份责任在上游。
         */
        'assets/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        /*
         * **本包没有桶文件可排**：`src/index.ts` 就是那一个读取函数本身，
         * 排掉它等于这个包的覆盖率不测任何东西。
         */
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
