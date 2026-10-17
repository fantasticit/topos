import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    /*
     * **跨包一律指到对方的 `src`，不是 `dist`**（与 `@topos/doctor` 同一条，
     * 那边写了长的理由）：指到产物的话，被依赖那一侧的 `src` 改坏了本包的用例还是
     * 全绿，整个测试面可以建立在一个过期的构建上，而本仓没有 CI。
     *
     * **子路径必须排在前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
     * 会把 `@topos/core/protocol` 一并吃掉。
     */
    alias: {
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
      '@topos/plugin-ui-api': path.resolve(__dirname, '../topos-plugin-ui-api/src/index.ts'),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/testing': path.resolve(__dirname, '../topos-core/src/testing/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
      /*
       * **仅供用例**：core 的包内路径。
       *
       * 搬过来的用例要真的存储、真的会话日志、真的事件总线才立得住
       * （`createLocalEventStore` / `openSessionLog` / `createRegistry`），而这些
       * **刻意不在 `@topos/core` 的公开面上**——"运行时入口不导出具体工厂"是那边的
       * 一道闸，不该为了让用例好写而松掉。于是用例走这条别名直接引包内路径，
       * 而 `src/` 一个字节都不许用它（`test/package/public-surface.test.ts` 钉住这条）。
       */
      '@core': path.resolve(__dirname, '../topos-core/src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
    // 真浏览器那一组走 `vitest.browser.config.ts`（`pnpm test:browser`）。
    exclude: ['test/**/*.browser.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        // 别的包的源码经别名进来了，但它不是本包该测的代码——算进来只会让尺子说假话。
        '../topos-core/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        // **桶文件**：只有 `export ... from`，一行可执行代码都没有，而 v8 会把它
        // 算成一个 0/0 的文件，把函数覆盖率整体拖下来。
        'src/index.ts',
        // 浏览器界面有自己的纯模型用例与宿主集成用例，不混进 Node 运行时的覆盖率棘轮。
        'src/surface/**',
        /*
         * **包自带的技能资产不是本包的代码。**
         *
         * `assets/skills/fireworks-tech-graph/scripts/` 下有两份原样收进来的脚本
         * （`svg2gif.js` 一个文件就 2887 行的打包产物）。它们是**发给模型照着跑的
         * 技能内容**，不经本包的任何 import——算进来的结果是行覆盖率从 86.78%
         * 一路掉到 16.06%，而**函数覆盖率仍是 91.37%**，两个数字打架正是尺子在说假话。
         *
         * 与上面那条"别的包的源码经别名进来"同一条理由：棘轮量的是本包的实现，
         * 不是它随包发布的资产。
         */
        'assets/**',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调。
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
