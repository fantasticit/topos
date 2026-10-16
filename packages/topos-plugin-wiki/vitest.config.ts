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
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@topos/plugin-wiki/browser': path.resolve(__dirname, './src/browser.ts'),
      '@topos/plugin-wiki/surface': path.resolve(__dirname, './src/surface'),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      // 斜杠命令声明那一批（`src/commands.ts` 与它的用例走这条窄入口，理由见该文件头）。
      '@topos/core/plugin-commands': path.resolve(
        __dirname,
        '../topos-core/src/plugin/commands.ts',
      ),
      '@topos/core/testing': path.resolve(__dirname, '../topos-core/src/testing/index.ts'),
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
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/surface-setup.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        // core 的源码经别名进来了，但它不是本包该测的代码——算进来只会让尺子说假话。
        '../topos-core/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        /*
         * **桶文件**：只有 `export ... from`，一行可执行代码都没有，而 v8 会把它
         * 算成一个 0/0 的文件，把函数覆盖率整体拖下来。与 `@topos/doctor` 排掉
         * 自己那两个桶是同一条理由。
         */
        'src/index.ts',
        // 浏览器界面有自己的纯模型用例与宿主集成用例，不混进 Node 运行时的覆盖率棘轮。
        'src/surface/**',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
