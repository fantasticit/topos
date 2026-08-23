import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    /*
     * **`@topos/core` 指到它的 `src`，不是 `dist`。**
     *
     * 不指的话，`@topos/core` 经 `node_modules` 的软链解析到包的 `exports`，也就是
     * 编译产物。后果实测过：在 core 的 `src` 里把一处判定改坏，本包的用例**全绿**
     * ——整个测试面可以建立在一个过期的 core 构建上，而本仓没有 CI，本地钩子是唯一门禁。
     *
     * **子路径必须排在前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
     * 会把 `@topos/core/protocol` 一并吃掉，于是那几个子入口会解析到 `src/index.ts`。
     */
    alias: {
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/skills': path.resolve(__dirname, '../topos-core/src/node/skill-install-tool.ts'),
      '@topos/core/deploy': path.resolve(__dirname, '../topos-core/src/node/deploy.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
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
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        /*
         * 两个子路径的**桶文件**。它们只有 `export ... from`，一行可执行代码都没有，
         * 而 v8 会把它们各算成一个 0/0 的文件，把函数覆盖率整体拖下来——
         * 尺子说的话与"这个包测没测到"从此不再是一回事。
         *
         * 它们并非没被检验：`test/package/no-node-dependency.test.ts` 扫的就是它们
         * 转出了什么、从哪儿引的。与 `@topos/host` 排掉 `src/index.ts` 同一条理由。
         */
        'src/index.ts',
        'src/node/index.ts',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
