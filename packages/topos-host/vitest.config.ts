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
      '@topos/plugin-trajectory': path.resolve(
        __dirname,
        '../topos-plugin-trajectory/src/index.ts',
      ),
      '@topos/plugin-automation/node/diagnostics': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/diagnostics',
      ),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/plugin-wiki/control': path.resolve(__dirname, '../topos-plugin-wiki/src/control.ts'),
      '@topos/plugin-wiki/image': path.resolve(__dirname, '../topos-plugin-wiki/src/image.ts'),
      '@topos/plugin-automation/node/control': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/control.ts',
      ),
      '@topos/plugin-automation/node/dispatch': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/dispatch.ts',
      ),
      '@topos/plugin-automation/node/manual-run': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/manual-run.ts',
      ),
      '@topos/plugin-automation/node/delivery': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/delivery.ts',
      ),
      '@topos/plugin-automation/node/outcome': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/outcome.ts',
      ),
      '@topos/plugin-automation/node/host-state': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/host-state.ts',
      ),
      '@topos/plugin-assistant-channels': path.resolve(
        __dirname,
        '../topos-plugin-assistant-channels/src/index.ts',
      ),
      '@topos/assistant-channel-weixin': path.resolve(
        __dirname,
        '../topos-assistant-channel-weixin/src/index.ts',
      ),
      '@topos/assistant-channel-wecom': path.resolve(
        __dirname,
        '../topos-assistant-channel-wecom/src/index.ts',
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
       * 守卫**刻意不从根入口 `.` 转出**，理由与折叠器那条一字不差：`src/index.ts`
       * 已经顶到 `max-lines` 的 500 行上限（实测加一行即 501，当场红）。
       *
       * 开的是 `tools/guard.ts` 这一个文件而不是整个 `tools/` 桶：桶里连内置工具的
       * 工厂一起转出，而那些工厂要沙箱接缝与两个子进程端口才装得起来——把它们摆到
       * 宿主面前，第一个绕开组合根的人就出现了。守卫只会收窄，不会放宽。
       */
      /*
       * 斜杠命令那一批**同样刻意不从根入口转出**（它要在 webview 里引得动，而
       * `plugin/index.ts` 一路带出读盘路径）。漏登记这一条不会报错——它会落回
       * `node_modules` 里那份 `dist`，而那份可以是旧的。
       */
      '@topos/core/plugin-commands': path.resolve(
        __dirname,
        '../topos-core/src/plugin/commands.ts',
      ),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      /*
       * 扩展入口。**本包自己不引它**，是三个能力块插件引的——而插件的源码经下面
       * 那几条别名进了本包的模块图，于是它们的依赖也得在这里解析得开。
       * 漏一条的现象是整个 suite 加载失败，与用例本身无关。
       */
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/deploy': path.resolve(__dirname, '../topos-core/src/node/deploy.ts'),
      '@topos/core/rate-limit': path.resolve(__dirname, '../topos-core/src/model/rate-limit.ts'),
      /*
       * 后台服务的健康判据。**两个组合根共用的那一份**，因此它住在 core 而不是本包
       * （`topos-plugin-automation` design §4）；本包留下的是心跳的写方、排障日志，
       * 以及把三档翻成「定时任务」四档的那一层。
       *
       * 漏登记这一条不会报错——它会落回 `node_modules` 里那份 `dist`，而那份可以是旧的
       * （见本文件开头那段）。这一块尤其经不起：判据漂了的后果是一句"后台服务运行正常"，
       * 而定时任务一条都没在跑。
       */
      '@topos/core/health': path.resolve(__dirname, '../topos-core/src/health/index.ts'),
      /*
       * 折叠器**刻意不从根入口 `.` 转出**：`src/index.ts` 已经顶到 `max-lines` 的
       * 500 行上限。走窄入口的代价是这里必须单独登记一条，而漏登记不会报错——
       * 它会落回 `node_modules` 里那份 `dist`（见上面那段）。
       */
      '@topos/core/observability': path.resolve(
        __dirname,
        '../topos-core/src/observability/index.ts',
      ),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      // 同一条规矩、同一个陷阱：`@topos/doctor/node` 必须排在 `@topos/doctor` 前面。
      '@topos/doctor/node': path.resolve(__dirname, '../topos-doctor/src/node/index.ts'),
      '@topos/doctor': path.resolve(__dirname, '../topos-doctor/src/index.ts'),
      // 随仓预制的专家包：它是资产 + 一个读取函数，同样指到 src（理由与上面一条同）。
      '@topos/experts': path.resolve(__dirname, '../topos-experts/src/index.ts'),
      // 三个能力块插件同理，且同一个陷阱：`/node` 子入口必须排在裸包名前面。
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
      /*
       * **`@topos/plugin-mcp` 此前漏在这张表外**，于是本包的用例读的是它的 `dist`
       * ——正是本文件开头那段注释点名的那个病：「漏登记这一条不会报错，它会落回
       * `node_modules` 里那份 `dist`，而那份可以是旧的」。
       *
       * 实测形态：改了 `plugin-mcp/src` 里一处判定、本包用例照绿，而变异检验因此
       * 得出一个假的结论（"这条用例杀不死它"）。
       */
      '@topos/plugin-mcp/connectors': path.resolve(
        __dirname,
        '../topos-plugin-mcp/src/connectors/index.ts',
      ),
      '@topos/connector-feishu/install': path.resolve(
        __dirname,
        '../topos-connector-feishu/src/install.ts',
      ),
      '@topos/connector-feishu/process': path.resolve(
        __dirname,
        '../topos-connector-feishu/src/process.ts',
      ),
      '@topos/connector-feishu/client': path.resolve(
        __dirname,
        '../topos-connector-feishu/src/client.ts',
      ),
      '@topos/connector-feishu': path.resolve(__dirname, '../topos-connector-feishu/src/index.ts'),
      '@topos/connector-notion/install': path.resolve(
        __dirname,
        '../topos-connector-notion/src/install.ts',
      ),
      '@topos/connector-notion/process': path.resolve(
        __dirname,
        '../topos-connector-notion/src/process.ts',
      ),
      '@topos/connector-notion': path.resolve(__dirname, '../topos-connector-notion/src/index.ts'),
      '@topos/connector-canva/install': path.resolve(
        __dirname,
        '../topos-connector-canva/src/install.ts',
      ),
      '@topos/connector-canva/process': path.resolve(
        __dirname,
        '../topos-connector-canva/src/process.ts',
      ),
      '@topos/connector-canva': path.resolve(__dirname, '../topos-connector-canva/src/index.ts'),
      '@topos/connector-tencent-meeting/install': path.resolve(
        __dirname,
        '../topos-connector-tencent-meeting/src/install.ts',
      ),
      '@topos/connector-tencent-meeting/process': path.resolve(
        __dirname,
        '../topos-connector-tencent-meeting/src/process.ts',
      ),
      '@topos/connector-tencent-meeting': path.resolve(
        __dirname,
        '../topos-connector-tencent-meeting/src/index.ts',
      ),
      '@topos/plugin-mcp': path.resolve(__dirname, '../topos-plugin-mcp/src/index.ts'),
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
      '@topos/plugin-app-theme': path.resolve(__dirname, '../topos-plugin-app-theme/src/index.ts'),
      '@topos/plugin-desktop-pet': path.resolve(
        __dirname,
        '../topos-plugin-desktop-pet/src/index.ts',
      ),
      '@topos/plugin-wiki/browser': path.resolve(__dirname, '../topos-plugin-wiki/src/browser.ts'),
      '@topos/plugin-wiki': path.resolve(__dirname, '../topos-plugin-wiki/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: false,
    setupFiles: ['test/setup-audit-cleanup.ts'],
    sequence: { hooks: 'list' },
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 10_000,
    teardownTimeout: 5_000,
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
        'src/main.ts',
        'src/index.ts',
        'src/ws.ts',
        'src/run-driver.ts',
      ],
      // 棘轮：只允许上调，不允许为了让新代码过关而下调。
      //
      // **这几个数不是定值，别拿它去钉一个精确基线。** 2026-09-10 两人各跑数轮，
      // 实测下界 93.13 / 88.83，上界未见超过 93.15 / 88.86。**别把这两端当区间用**——
      // 它只是十几轮的观测，不是边界。
      //
      // 抖的是逐文件的执行路径，不是取整：`work-ownership.ts` 两轮分别 96.49 与 92.98
      //（后者多出未覆盖的 183-184 行），`run-dispatch.ts` 连分支**分母**都在变
      //（lcov 的 `BRF` 在 19 与 20 之间跳）。机制在 `work-executors.ts` 那句
      // `void rollbackStalled({...})`：它是 fire-and-forget，其 `catch`（`work-ownership.ts`
      // 的 183-184）覆不覆盖得到，取决于用例收尾与那次盘上写入谁先到。
      //
      // 于是语句与行距门槛的余量在 **0.1 个点量级**（实测最小 0.13），而这个量级本身
      // 就是噪声。原注释写的 94.90 / 89.00 / 98.52 和"留 1~3 个点冗余"两句都与实测不符，
      // 已删。**真实处境是：这道门禁随时可能因为一次不走运的调度而假红。** 要根治得先把
      // 那些时序相关的路径变成确定的，不是把门槛往下挪。
      thresholds: { statements: 93, branches: 87, functions: 95, lines: 93 },
    },
  },
});
