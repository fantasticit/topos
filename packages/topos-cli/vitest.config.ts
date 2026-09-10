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
     * 这与桌面端"选不到团队"是同一个病根的两个面：那边是应用起了一份旧的铺包，
     * 这边是用例读了一份旧的 `dist`。两处都不报错。
     *
     * **子路径必须排在前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
     * 会把 `@topos/core/protocol` 一并吃掉，于是那几个子入口会解析到 `src/index.ts`。
     */
    alias: {
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/plugin-automation/node/cli-command': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/cli-command.ts',
      ),
      '@topos/plugin-automation/node/cli-format': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/cli-format.ts',
      ),
      '@topos/plugin-automation/node/cli-hints': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/cli-hints.ts',
      ),

      '@test': path.resolve(__dirname, './test'),
      '@topos/plugin-external-agent/node': path.resolve(
        __dirname,
        '../topos-plugin-external-agent/src/node/index.ts',
      ),
      '@topos/plugin-external-agent': path.resolve(
        __dirname,
        '../topos-plugin-external-agent/src/index.ts',
      ),
      '@topos/core/thinking': path.resolve(__dirname, '../topos-core/src/model/thinking.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      /*
       * 扩展入口。**本包自己不引它**，是 `@topos/plugin-workflow` 引的——而插件的源码
       * 经下面那条别名进了本包的模块图，于是它的依赖也得在这里解析得开。
       * 漏一条的现象是整个 suite 加载失败，与用例本身无关。
       */
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      /*
       * 斜杠命令。**两个宿主走同一个窄入口**：桌面端引不动 core 的根入口（它一路带出
       * `loader.ts` / `trust.ts` 的读盘路径），而"同一份 `{args}` 展开与三条重名裁决"
       * 不能靠巧合维持——不共用的后果是同一个插件在两台机器上生效与否不一样，
       * 且两边都不报错。
       */
      '@topos/core/plugin-commands': path.resolve(
        __dirname,
        '../topos-core/src/plugin/commands.ts',
      ),
      '@topos/core/deploy': path.resolve(__dirname, '../topos-core/src/node/deploy.ts'),
      /*
       * 后台服务的健康判据。**本包自己引它**——`topos daemon status` 要答"跑没跑、
       * 健不健康"，走的必须是桌面宿主那一侧同一份判定，否则命令行会长出第二份读法
       * （`topos-plugin-automation` design §4）。
       *
       * 漏登记这一条不会报错，它会落回 `node_modules` 里那份可能过期的 `dist`。
       */
      '@topos/core/health': path.resolve(__dirname, '../topos-core/src/health/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      // 同一条规矩、同一个陷阱：`@topos/doctor/node` 必须排在 `@topos/doctor` 前面。
      '@topos/doctor/node': path.resolve(__dirname, '../topos-doctor/src/node/index.ts'),
      '@topos/doctor': path.resolve(__dirname, '../topos-doctor/src/index.ts'),
      // 随仓预制的专家包：资产 + 一个读取函数，同样指到 src（理由与上面一条同）。
      '@topos/experts': path.resolve(__dirname, '../topos-experts/src/index.ts'),
      // 插件同理，且同一个陷阱：`/node` 子入口必须排在裸包名前面。
      '@topos/plugin-workflow/node': path.resolve(
        __dirname,
        '../topos-plugin-workflow/src/node/index.ts',
      ),
      '@topos/plugin-workflow': path.resolve(__dirname, '../topos-plugin-workflow/src/index.ts'),
      '@topos/plugin-automation/node': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/index.ts',
      ),
      '@topos/plugin-automation': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/index.ts',
      ),
      '@topos/plugin-memory/node': path.resolve(
        __dirname,
        '../topos-plugin-memory/src/node/index.ts',
      ),
      '@topos/plugin-memory': path.resolve(__dirname, '../topos-plugin-memory/src/index.ts'),
      '@topos/plugin-work': path.resolve(__dirname, '../topos-plugin-work/src/index.ts'),
      '@topos/plugin-subagent': path.resolve(__dirname, '../topos-plugin-subagent/src/index.ts'),
      '@topos/plugin-team/node': path.resolve(__dirname, '../topos-plugin-team/src/node/index.ts'),
      '@topos/plugin-team': path.resolve(__dirname, '../topos-plugin-team/src/index.ts'),
      '@topos/plugin-context': path.resolve(__dirname, '../topos-plugin-context/src/index.ts'),
      '@topos/plugin-artifact': path.resolve(__dirname, '../topos-plugin-artifact/src/index.ts'),
      '@topos/plugin-skill': path.resolve(__dirname, '../topos-plugin-skill/src/index.ts'),
      '@topos/plugin-image-understanding': path.resolve(
        __dirname,
        '../topos-plugin-image-understanding/src/index.ts',
      ),
      '@topos/plugin-image-generation': path.resolve(
        __dirname,
        '../topos-plugin-image-generation/src/index.ts',
      ),
      '@topos/plugin-wiki': path.resolve(__dirname, '../topos-plugin-wiki/src/index.ts'),
      '@topos/plugin-mcp': path.resolve(__dirname, '../topos-plugin-mcp/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  esbuild: { jsx: 'automatic' },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    /**
     * 对真端点的冒烟**不进默认套件**（`vitest.live.config.ts` 专门跑它）。
     *
     * 它要花钱、要联网，而端点会不可达。混进来的下场是可预见的：迟早有人为了让
     * CI 变绿给它加一个"连不上就当过"的分支，从此它永远绿，也永远什么都没验证。
     */
    exclude: ['node_modules/**', 'dist/**', 'test/live/**'],
    // 跨进程集成测试要 spawn 子进程并等它启动，比纯内存用例慢一个量级。
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        // core 与 doctor 的源码经别名进来了，但它们不是本包该测的代码——
        // 算进来只会让尺子说假话（那两个包各有自己的棘轮）。
        '../topos-core/**',
        '../topos-doctor/**',
        'dist/**',
        'bin/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        // 进程入口：它的职责就是把 argv 交给命令层并 process.exit，
        // 在单测里跑它等于在测 Node 自己。命令面的验收在 tasks 第 5 节。
        'src/cli.ts',
      ],
      // 与 @topos/core 同一档棘轮。只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
