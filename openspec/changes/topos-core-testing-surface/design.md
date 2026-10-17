# 设计

## 1. 盘点（脚本在 scratchpad，未提交；用 TypeScript AST 抽 `@core` 的 import/export 语句，不是正则）

范围：`packages/topos-*/test/**` 里所有 `from '@core...'`、`vi.mock('@core...')`、动态 `import('@core...')`。
`src/` 里零处（`public-surface.test.ts` 已钉住）。只有这 12 个插件包的测试在用；`topos-experts` 与
`plugin-app-theme` 的 vitest 配置/tsconfig 里还留着别名但无人使用。

### 1.1 规模

| 包                  | 文件数                                           | 其中需要新入口的文件数 |
| ------------------- | ------------------------------------------------ | ---------------------- |
| work                | 39                                               | 16                     |
| subagent            | 33                                               | 16                     |
| team                | 30                                               | 11                     |
| artifact            | 27                                               | 15                     |
| context             | 20                                               | 8                      |
| skill               | 12                                               | 4                      |
| memory              | 4                                                | 1                      |
| workflow            | 3                                                | 1                      |
| image-generation    | 3                                                | 1                      |
| wiki                | 2                                                | 2                      |
| automation          | 1                                                | 1                      |
| image-understanding | 1                                                | 1                      |
| 合计                | 175（其中 `test/support`/`fixture` 夹具文件 38） | 77                     |

共 573 条 import 语句、953 个符号出现、64 个被引的 core 内部模块；被引最多的是 `protocol/events`（47 文件）、
`session/types`（42）、`store/types`（40）、`store/local/event-store`（34）、`tools/types`（33）、`model/types`（30）。

### 1.2 按用途归类（按被引模块归类，import 语句数 / 涉及文件数 / 符号已在公开入口的占比）

| 用途                                                                                                        | import 数 | 文件数      | 符号已公开       |
| ----------------------------------------------------------------------------------------------------------- | --------- | ----------- | ---------------- |
| A. 构造 agent / 会话的夹具（`composition/*`、`exec`、`node/process-runner`）                                | 90        | 62          | 99%              |
| B. 内存或本地存储/接缝实现（`store/*`、`node/*`、`registry`、`session/log`）                                | 164       | 92          | 55%              |
| C. 协议类型、事件构造器、词汇（`protocol/*`、`session/types`、`model/types`、`tools/types`、`expert/*` 等） | 257       | 125         | 97%              |
| D. 被测的 core 运行时本体（`loop/*`、`session/derive`、`model/*`、`observability/*`、`tools/ledger`）       | 62        | 46          | 71%              |
| 合计                                                                                                        | 573       | 175（去重） | 86.3%（822/953） |

文件级：**98/175（56%）全部符号已有公开入口**，只需换 import 路径。其余 77 个文件缺的符号只有下面 20 个：

| 缺失符号                                                                            | 文件数                       | 性质                                            |
| ----------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------- |
| `createLocalEventStore`                                                             | 42 个出现（31 个文件只缺它） | 真实本地存储，夹具零件                          |
| `createNodePathResolver` / `createNodeWorkspaceFs`                                  | 15 / 12                      | 真实接缝，夹具零件                              |
| `createLocalBlobStore` / `createLocalDocStore`                                      | 13 / 1                       | 同上                                            |
| `createNodePromptFileSystem`                                                        | 9                            | 同上                                            |
| `createNodeProcessRunner`                                                           | 3（全在 work）               | 同上                                            |
| `createReadLedger`                                                                  | 10                           | 构造 `ToolContext` 的零件，全部在 `support/` 里 |
| `createModelClient` + 类型 `ModelEventSink`                                         | 7 / 7                        | 全在各包 `support/loop.ts` 副本里               |
| `dispatchToolCalls`                                                                 | 3                            | 驱动 core 工具流水线（D）                       |
| `runAgentLoop`                                                                      | 1                            | 驱动 core 循环（D）                             |
| `createCacheAssembler` / `CacheAssembler` / `ModelCallOptions` / `ModelCallOutcome` | 1                            | 驱动 core 模型客户端（D）                       |
| `classifyFailure` / `createEventBus`                                                | 1                            | 驱动 core 内部（D）                             |
| `validReplayEntryContent`（memory）/ `sealedFactProblemOf`（subagent）              | 1 / 1                        | 事件契约校验器                                  |

另有 1 处动态引用：`plugin-skill/test/degrade-without-skill.test.ts` 的 `import('@core/composition/index')`（该模块的符号公开）。

**38 个 `support`/`fixture` 夹具文件里有大量逐字节副本**：`model.ts` 6 份相同（artifact/skill/subagent/team/work/workflow）、
`loop.ts` 5 份相同、`composition.ts` 5 份相同、`agent-fixture.ts` 3 份相同（artifact/subagent/workflow）、
`image-*/support/context.ts` 2 份相同。

## 2. `@topos/core/testing` 收什么、不收什么

**原则：只收「插件测试需要、且属于稳定契约」的夹具与测试替身。不把 core 运行时整个当测试入口暴露出去。**
并且——**公开入口上已有的，不进 testing**，一律改用公开入口（这占 86%）。

### 2.1 收（v1 清单；括号内为来源，均取自现有的插件夹具副本，行为不变）

1. **脚本化模型替身**（`support/model.ts`、`support/loop.ts` 前半）：`createFakeTransport`、`ScriptedAttempt`、
   `textStep` / `toolStep` / `truncatedStep` / `completion` / `userInput`、`usage`、`messagesOf`、`collectEvents`、
   `collectTelemetry`、`recordingSleep`。
2. **工具替身**：`fakeTool` / `failingTool`（`FakeTool` 类型）。
3. **会话日志构造器**（`support/log-fixture.ts`）：`log` / `at` / `turnStarted` / `turnEnded` / `userMessage` /
   `assistantMessage` / `toolCall` / `toolResult` / `runModel` / `runSettled`。
4. **内存/桩存储**（`support/composition.ts`）：`memoryDocStore`、`stubBlobStore`、`stubEventStore`、`makeHome` / `dropHome`。
5. **接缝替身**：`fakeSandbox`、`fakeRunner`。
6. **高层夹具**：`makeAgentFixture`（**从组合根装起**，走 `createAgent`，是 `agent-fixture.ts` 的唯一正本）、
   `makeToolContext`（`support/tools.ts` 的 `makeFixture`，内部装真路径解析器 + 真工作区 FS + 读账本 + 真 blob 存储）、
   `makeLoopFixture`（`support/loop.ts` 后半）。**后三者的内部实现可以引 core 的任何内部模块，因为它们住在 core 里；
   对外只暴露夹具，不暴露零件**——这正是 `createReadLedger` / `createModelClient` / `ModelEventSink` 不必公开的原因。
7. **真实本地接缝实现，仅限测试入口再导出**：`createLocalEventStore` / `createLocalBlobStore` / `createLocalDocStore` /
   `createNodePathResolver` / `createNodeWorkspaceFs` / `createNodePromptFileSystem` / `createNodeProcessRunner`。
   名字保持不变，迁移就是改一行 import。这是**对公开入口刻意不转出这些工厂的口径的一次受控例外**：
   `src/index.ts` 的注释写明「接缝的具体化只发生在组合根」，这里是**测试里的组合根**——用例就是临时组合根。
   例外只开在 `./testing` 这一个子路径上，且由 §4 的门禁保证产线进不来。
8. **事件契约校验器**（待用户拍板，见 §6）：`validReplayEntryContent`、`sealedFactProblemOf`。它们回答的是
   「插件自己写的事件载荷是否满足 core 对回放条目/封存事实的要求」，是**契约符合性检查**而不是 core 内部行为，
   留在插件测试里更合适。

### 2.2 不收

- 一切**运行时装配函数**：`createModelClient`、`runAgentLoop`、`dispatchToolCalls`、`createCacheAssembler`、
  `createApprovalGate`、`createDefaultTools` 等（`src/index.ts` 注释写明刻意不转出，理由同样适用）。
- 出身戳相关（`PROVENANCE` / `mintMessage` / `sealRequest`）。
- `classifyFailure`、`createEventBus`、`createReadLedger`、`ModelCallOptions` 等 core 内部零件。
- 任何公开入口已有的符号（避免同一符号两个出口）。
- 任何依赖 `vitest` / `node:test` 的东西：testing 面**不得 import 测试框架**（`vi` / `expect` / `describe`），否则
  `@topos/core` 会凭空多一条对 vitest 的运行时依赖。需要断言的夹具返回数据，由用例自己断言。

### 2.3 实现约束

- 位置：`packages/topos-core/src/testing/index.ts`（+ 若干同目录文件）。必须在 `src/` 下：`tsconfig.build.json` 的
  `rootDir` 是 `./src`，放在 `test/` 构建不出来。
- **`src/testing/` 里只许用相对 import，不许用 `@/`**。这是硬约束：12 个插件的 vitest/tsc 把 `@topos/core/*`
  别名到 core 的 `src`（「跨包一律指到对方的 src，不是 dist」），core 源码目前零处 `@/`，所以能被别的包的 tsc
  直接吃进去；一旦出现 `@/` 就会重新撞上 `plugin-skill/test/support/agent-fixture.ts` 头注释写的那堵墙
  （「一个别名不可能同时指两个包」）。
- 各插件 `vitest.config.ts` 与 `tsconfig.json` 要在 `@topos/core` 之前加一条
  `'@topos/core/testing' -> ../topos-core/src/testing/index.ts`（子路径必须排前面，现有注释已写）。
  该路径落在门禁已放行的 `DEV_ALIAS_CONFIGS` 范围内。
- `package.json`：`exports["./testing"] = { types: "./dist/testing/index.d.ts", import: "./dist/testing/index.js" }`。
  产物随包发布（`files` 含 `dist`），不做 npm 层面的排除：monorepo 内按 `workspace:*` 引用，第三方插件作者
  也可能想要；是否对外承诺见 §5/§6。
- `ProcessContext`/`SessionContext` 的创建仍由用例经 `makeAgentFixture` 完成；core 自己的测试夹具
  （`test/**/support.ts`）不动、不引 `src/testing`（避免 core 自己的测试被自己的测试面拖着走）。

## 3. 「驱动 core 内部」的 9 个文件怎么处理

原则：插件测试验证**插件**行为；核心行为的用例属于 core。判据——这条用例的被测对象在改 core 时会不会变。

| 文件                                                                             | 驱动的 core 内部                       | 处置                                                                                |
| -------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------- |
| `plugin-context/test/pressure-current-step.test.ts`                              | `runAgentLoop`                         | 改写：经 `makeAgentFixture` 起真 agent 走 `createAgent`，断言本步输入计入估算       |
| `plugin-context/test/blob-read.test.ts`、`spill-policy.test.ts`                  | `dispatchToolCalls`                    | 改写为经 agent 夹具的工具调用；若难以改写则迁 `plugin-acceptance`                   |
| `plugin-context/test/compaction-cache-rebase.test.ts`                            | `createModelClient` + `CacheAssembler` | **迁 `plugin-acceptance`**（验证压缩后缓存基线，横跨 context 与 core 的模型客户端） |
| `plugin-context/test/pressure.test.ts`                                           | `classifyFailure`、`createEventBus`    | 拆：压力阈值/去抖留在 context（经夹具），失败分类那一小段迁 core `test/model/`      |
| `plugin-artifact/test/artifact-publish-dedup.test.ts`                            | `dispatchToolCalls`                    | 改写同上；不行则迁 `plugin-acceptance`                                              |
| `plugin-memory/test/replay-entry.test.ts`、`plugin-subagent/test/events.test.ts` | 契约校验器                             | 留在原包，改引 testing 的校验器（§2.1-8），待拍板                                   |

其余 D 类（`session/derive`、`observability/replay`、`session/model-visible`、`session/replay`、`model/rate-limit`、
`model/overflow`）**符号本来就在公开入口上**（`deriveMessages`、`foldSessionReplay`、`fabricatedStrings` 等），
只改路径，不在迁移清单里。这类「用 core 公开函数检验插件事件投影」的用例留在插件包是对的。

估计：**迁出 core / acceptance 的用例 3 个文件 + 拆分 1 个（pressure）；改写 5 个；共 9 个文件需要人动脑**，
其余 166 个文件是机械替换。

## 4. 防止 testing 面进产线（三道，缺一不可）

1. **core 侧结构门禁** `packages/topos-core/test/package/testing-surface.test.ts`：
   - `src/` 里 `src/testing/` 之外的任何文件都不得 import `testing`（相对路径或 `@topos/core/testing`）；
   - `src/index.ts` 及 `exports` 里**除 `./testing` 外**每个入口的传递闭包到不了 `src/testing/`
     （复用 `browser-safe-entries.test.ts` 的闭包遍历写法）；
   - `src/testing/` 不 import `vitest` / `node:test`，且不含 `@/` 别名 import；
   - `./testing` 导出的名字集合钉成快照（增删要改快照，是「看得见」的动作）；
   - `exports['./testing']` 存在且指向 `dist/testing/index.*`。
   - `test/composition/seam-construction.test.ts` 需给 `src/testing/` 加豁免（它扫的是 `createLocal*`/`createNode*`
     的**调用位置**；testing 里只有再导出与夹具内的调用，需实测后决定豁免范围，切片 1 里处理）。
2. **跨包门禁**（`plugin-acceptance`，验收层本就跨包）：新增 `plugin-no-testing-in-src.test.ts`，扫
   `packages/*/src/**`（含 host / app / cli / desktop / 全部插件），出现 `@topos/core/testing` 即红；
   允许出现的地方只有 `packages/*/test/**` 与 vitest/tsconfig 的别名行。附自检：被扫文件数大于 0、
   对一段合成含 `@topos/core/testing` 的 src 文本必红。
3. **ESLint**：共享 src 配置加 `no-restricted-imports`（`@topos/core/testing`）；对 `test/**` 关闭。
   （配置文件位置由切片 1 实现者定位，门禁 1/2 已经够硬，这条给编辑器里的即时反馈。）

另：7 个插件的 `test/public-surface.test.ts` 现在钉「`src/` 不得 `from '@core'`」，改写为钉「`src/` 不得引
`@topos/core/testing`」。

## 5. 版本与稳定性

- **testing 面不是协议的一部分。** 协议 v1 冻结的是线上事件与会话日志格式；testing 面是开发期夹具，
  不进协议版本号、不走「次版本照收、主版本拒收」。
- 它是 **monorepo 内部契约**：版本跟 `@topos/core` 包版本走；改动规则——
  1. 增删导出：改 `testing-surface.test.ts` 的快照，PR 里说明；
  2. 破坏性改动（改签名、改夹具行为）：**同一个 PR 里迁完所有消费者**（workspace 里没有外部消费者，原子可行），
     不留兼容层；
  3. 夹具行为变更必须伴随被替换的那些副本所在的包全量测试通过（见 §7）。
- 对外承诺（第三方插件作者能否依赖）：**默认不承诺**，在 `testing/index.ts` 头注释里写明。待用户拍板（§6）。

## 6. 需要用户拍板的点

1. **真实本地接缝实现（`createLocalEventStore` 等）要不要进 testing。** 本方案默认进（§2.1-7，迁移成本最低，
   42+ 处只改一行 import）。替代方案：testing 只给 `makeTestStores(root)` 之类的高层夹具，
   这些工厂不出现——用例要改 31+ 个文件的写法，成本高但口径更纯。我倾向前者。
2. **两个契约校验器（`validReplayEntryContent` / `sealedFactProblemOf`）**留在插件包经 testing 引用，
   还是把这两条用例迁 `plugin-acceptance`。默认前者。
3. **testing 面是否对第三方插件作者承诺稳定。** 默认不承诺（§5）。
4. **`compaction-cache-rebase` 等 3 个文件迁 `plugin-acceptance`**：验收层对 context 包的依赖已具备
   （`plugin-acceptance/package.json` 已含全部插件），但会让 acceptance 的用例数增加；确认这是想要的归宿。

## 6.1 裁决（用户 2026-10-16，已定，取代上节「默认/倾向」）

1. 真实本地接缝工厂（`createLocalEventStore` 等 7 个）**进 testing 面**，仅作测试专用再导出（§2.1-7 成立）。
2. 两个事件契约校验器（`validReplayEntryContent` / `sealedFactProblemOf`）**进 testing**；对应插件用例留在原包（§2.1-8 成立）。
3. testing 面**不对第三方承诺稳定**，只算仓内契约，不进协议冻结（§5 成立）。
4. 用例归宿确认：`compaction-cache-rebase` 迁 `plugin-acceptance`；`pressure.test` 的失败分类段迁 core `test/model/`；
   `artifact-publish-dedup` 难以改写时迁 `plugin-acceptance`。

## 7. 验证口径（每个切片都要满足）

- 该包 `pnpm --filter <pkg> test` **全量通过**，`test:coverage` 达到该包 `vitest.config.ts` 的阈值
  （当前各包 80/80/80/80 棘轮），且覆盖率不得低于切片前的实测值（切片开始时先记录基线）；
- `typecheck` 与 `lint` 通过（别名换了，tsc 与 vitest 看同一份源码这件事要双验）；
- **变异检验**：对被替换成 testing 的夹具做至少两处破坏——(a) 改坏 `createFakeTransport` 的一个关键行为
  （如不吐 `stop` 块）、(b) 改坏 `makeAgentFixture` 的一处接线（如漏装一个接缝）——跑该包用例，记录红几条，
  逐字节还原；杀不死要如实写出，并把断言挪到有区分力的层；
- 切片 1 另做：对三道门禁各变异一次（在 `src/` 里加一条 `import '../testing'`、在某个插件 `src` 里加
  `@topos/core/testing`），确认红。
