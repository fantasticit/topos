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
    testTimeout: 30_000,
    hookTimeout: 10_000,
    teardownTimeout: 5_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        'dist/**',
        'bin/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        'src/main.ts',
        'src/index.ts',
        'src/ws.ts',
        'src/run-driver.ts',
        /*
         * 自带的样板插件。**它是资产不是源码**：宿主从不 import 它，插件进程在沙箱里
         * 把它当独立程序起起来，契约是 stdio 上的协议而不是函数签名。
         *
         * 与 `topos-core` 排掉 `assets/**` 同一条理由——157 行 0% 的插件正文进来，
         * 本包从 90% 掉到 85%，跌掉的点里没有一行是本包该测的代码。
         *
         * 它并非没被测：`test/plugin-vision-e2e.test.ts` 真把它起起来跑通一次。
         * 只是那是**另一个进程**，v8 的插桩落在本进程里，天然看不见——排掉它是让尺子
         * 说实话，不是把没测的说成测了。
         */
        'plugins/**',
      ],
      // 棘轮：本次补测后基线是 94.90 / 89.00 / 98.52，门槛设在下方留 1~3 个点冗余。
      // 只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 93, branches: 87, functions: 95, lines: 93 },
    },
  },
});
