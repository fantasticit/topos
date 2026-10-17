# 任务清单

每片的完成定义见 design §7（全量 test + coverage 达阈值 + typecheck + lint + 变异检验）。
先做切片 1，2–9 可并发（互不依赖，各改各的包），10 最后。
实现代理不要碰其他切片的包；一片一个 worktree、一个分支、一个 PR（`CLAUDE.md` 约定）。
`pnpm` 在各自 worktree 内需先 `pnpm install`。

## 用户裁决（2026-10-16，详见 design §6.1）

1. 真实本地接缝工厂（7 个）进 testing，测试专用再导出。2. 两个事件契约校验器进 testing，插件用例留原包。
2. testing 面不对第三方承诺稳定，不进协议冻结。4. `compaction-cache-rebase` 迁 `plugin-acceptance`，
   `pressure.test` 失败分类段迁 core，`artifact-publish-dedup` 难改写时迁 `plugin-acceptance`。

## 切片 1：core 侧入口与门禁（约 14 个文件）

- [x] 1.1 新建 `packages/topos-core/src/testing/`：`index.ts`（桶文件 + 头注释：内部契约、不对外承诺、禁引测试框架）
      与按 design §2.1 的 8 组导出实现。**夹具正本取自**
      `packages/topos-plugin-skill/test/support/{model,loop,composition,log-fixture,agent-fixture,tools}.ts`
      （把 `@core/...` 改成相对 import，**不许用 `@/`**）。
- [x] 1.2 `packages/topos-core/package.json` 加 `exports["./testing"]`。
- [x] 1.3 新增 `packages/topos-core/test/package/testing-surface.test.ts`（design §4-1）；
      调整 `test/composition/seam-construction.test.ts` 对 `src/testing/` 的处理；
      `test/package/package-manifest.test.ts` 若钉了 exports 清单则同步。
- [x] 1.4 新增 `packages/topos-core/test/testing/*.test.ts`：testing 面自己的行为用例
      （假传输、脚本步骤、夹具能起真 agent、校验器），镜像 `src/testing/` 结构；覆盖率不得拖低 core 阈值。
- [x] 1.5 `packages/topos-plugin-acceptance/test/package/plugin-no-testing-in-src.test.ts`（design §4-2）。
- [x] 1.6 共享 ESLint 配置加 `no-restricted-imports`（design §4-3）。
- [x] 1.7 变异检验：三道门禁各一次，另对 `createFakeTransport` / `makeAgentFixture` 各一次（用 plugin-skill 现有用例当探针）。
- 验证：`pnpm --filter @topos/core test:coverage`、`typecheck`、`lint`；`pnpm --filter @topos/plugin-acceptance test`。

## 切片 2–9：各插件迁移（可并发）

通用步骤（每片都做）：

1. `vitest.config.ts` 与 `tsconfig.json` 加 `@topos/core/testing` 别名（排在 `@topos/core` 之前）；**此时先不删 `@core`**。
2. 用 design §1.2 的归类：公开入口已有的符号改引 `@topos/core` / `/protocol` / `/extension` / `/tool-guard` /
   `/plugin-control` / `/rate-limit` / `/observability`；夹具与真实接缝工厂改引 `@topos/core/testing`；
3. 删本包 `test/support/` 里已由 testing 提供的副本（`model.ts` / `loop.ts` / `composition.ts` / `agent-fixture.ts` /
   `log-fixture.ts` / `tools.ts` 视包而异），用例改引 testing；
4. design §3 里属于本包的那几个「驱动 core 内部」文件按处置表改写/迁出；
5. 本包 `test/public-surface.test.ts`（若有）改钉「`src/` 不得引 `@topos/core/testing`」；
6. 确认本包 `grep -rn "@core" test` 为 0（`vitest.config.ts` / `tsconfig.json` 的别名行留给切片 10）；
7. 验证（design §7）。

| 切片 | 包                                                                                                    | 文件数                | 其中缺公开符号 | 特别注意                                                                                                                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------- | --------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2    | `topos-plugin-work`                                                                                   | 39（含 support 副本） | 16             | `executors.test` / `job.test` / `reclaim.test` 用 `createNodeProcessRunner`；`view.test`、`events.test` 用 `deriveMessages` 等公开符号                                            |
| 3    | `topos-plugin-subagent`                                                                               | 33                    | 16             | `events.test.ts` 的 `sealedFactProblemOf`（§6-2）；`agent-fixture.ts` 副本删掉                                                                                                    |
| 4    | `topos-plugin-team`                                                                                   | 30                    | 11             | `blackboard-cursor.test` 用 `createLocalDocStore`；`rate-limit-shared.test` 符号已公开                                                                                            |
| 5    | `topos-plugin-artifact`                                                                               | 27                    | 15             | `artifact-publish-dedup.test`（`dispatchToolCalls`）按 §3 处置；`artifact/support.ts` 用三种存储工厂；`agent-fixture.ts` 副本                                                     |
| 6    | `topos-plugin-context`                                                                                | 20                    | 8              | **最重的一片**：§3 里 5 个文件（`pressure`、`pressure-current-step`、`compaction-cache-rebase`、`blob-read`、`spill-policy`）要改写或迁出；9 个文件用 `deriveMessages` 等（公开） |
| 7    | `topos-plugin-skill`                                                                                  | 12                    | 4              | `degrade-without-skill.test` 的动态 `import('@core/composition/index')`；夹具副本是 testing 的**源头**，切片 1 之后才删                                                           |
| 8    | `topos-plugin-memory`                                                                                 | 4                     | 1              | `replay-entry.test` 的 `validReplayEntryContent`（§6-2）                                                                                                                          |
| 9    | 其余 5 包：`workflow`(3)、`image-generation`(3)、`wiki`(2)、`automation`(1)、`image-understanding`(1) | 10                    | 6              | `image-*/support/context.ts` 两份相同；`workflow/test/fixture/*` 与其他包目录名不同                                                                                               |

另：§3 中迁往 `plugin-acceptance` / core `test/model/` 的用例，由对应迁出方（切片 6 / 5）负责新增到目标包，
并在目标包里跑全量 test + coverage。

## 切片 10：删别名、收紧门禁（约 20 个文件，依赖切片 1–9 全部合入，且依赖 `fix/plugin-platform-path-gate`）

- [x] 10.0 **前置**：确认 `fix/plugin-platform-path-gate`（commit `f08e5076`）已合入 main；未合入则本片基于该分支
      （明确依赖未合并分支时可基于它，`CLAUDE.md` 约定）。
- [x] 10.1 删除这些文件里的 `@core` 别名：12 个插件包 + `plugin-app-theme` + `topos-experts` 的
      `vitest.config.ts` 与 `tsconfig.json`（共 14×2=28 处，约 28 行；`plugin-app-theme` 与 `topos-experts` 本就无人使用）。
- [x] 10.2 `plugin-no-platform-path.test.ts`：- `DEV_ALIAS_CONFIGS` 注释里「另含 `@core` 仅供用例的包内别名」删掉；- 新增断言：全仓 `packages/*/{vitest.config.ts,tsconfig.json,test,src}` 不得出现 `@core` 别名（词边界匹配，
      不误伤 `@coreui` 之类），并带「被扫文件数 > 0」的自检；- 收紧放行：配置文件里允许命中的行只限 `@topos/core` / `@topos/core/<子路径>` 这批别名，
      其余指向 core 路径的行报错（现在是整个文件放行）。
- [x] 10.3 更新 `AGENTS.md`/`CLAUDE.md` 若有「`@core` 仅供用例」的描述（实测 `grep -rn "@core" AGENTS.md CLAUDE.md rules`）。
- [x] 10.4 变异检验：往任一插件 `vitest.config.ts` 加回 `'@core': ...` 一行，确认门禁红；往一个测试文件加
      `from '@core/x'` ，确认红。
- 验证：`pnpm --filter @topos/plugin-acceptance test`；**12 个插件包 + experts 各跑一遍全量 test**（别名删除影响面）。

## 切片 10 实现记录

- 删除 `@core` 别名共 15 个包 x 2 处（vitest.config.ts + tsconfig.json）：任务清单里的 12 个插件包 + `plugin-app-theme`/`topos-experts` 之外，另有 `plugin-web`、`plugin-document-render` 也带着该别名（`plugin-app-theme` 本就没有）。
- **发现 2 处漏迁**：`plugin-document-render` 的 `test/support/context.ts` 与 `test/settings-control.test.ts` 仍从 `@core/...` 引 `createNodePathResolver` / `createNodeWorkspaceFs` / `createLocalDocStore`，已迁到 `@topos/core/testing`（并补上该包的 testing 别名）。
- 门禁（`plugin-no-platform-path.test.ts`）：登记表里的配置只许「键为 core `exports` 入口、值为该入口 `src` 单文件」的别名，外加覆盖率排除项 `'../topos-core/**'`；整目录别名判红。新增全仓扫描：任何包的 vitest.config.ts / tsconfig.json / src / test 里出现 `@core` 别名或 `from '@core...'` 即红（带被扫文件数自检）。登记表补入 `plugin-document-render`、`plugin-web`。
- `AGENTS.md` / `CLAUDE.md` / `rules` 里没有「`@core` 仅供用例」的描述，无需改动。
- 缓存 `enabled`：**不在 `model.cache` 公开面加字段**。`CacheBaseline` 刻意只有 `rebase`，改写方（压缩）不该获得与装配器状态相关的口子；客户端公开面已有只读读数 `ModelCallOutcome.cacheApplied`（即装配器的 `enabled`，同时进遥测 `topos.cache.enabled`）。`compaction-cache-rebase` 改为断言压缩后那次调用的 `cacheApplied === true`；变异（`rebase()` 里顺手把装配器降级）使该用例变红，旧断言（`model.cache` 在场）杀不死。

## 已知口子（实现时如实记录，不要悄悄消化）

- 全仓没有 CI 门禁，上述门禁只在本地钩子/手跑时生效。
- testing 面在 monorepo 内靠 `workspace:*` 与 src 别名消费；`dist/testing` 是否被发布流水线带出去、
  是否要从 npm 包里排除，未验证，留给发布侧确认。
- 覆盖率口径：各插件 `coverage.exclude` 里已有 `../topos-core/**`，经别名进来的 `src/testing` 不会被算进插件覆盖率；
  core 自己的覆盖率会多出 `src/testing`，需要 1.4 的用例兜住，否则会拖低 core 的阈值。

## 切片 1 实现记录

- `usage` 在 model 与日志构造器里重名：testing 面的 `usage` 是模型用量（`ModelUsage`），日志构造器那个（`Usage`，带 turns / wallMs）导出为 `runUsage`。
- ESLint 门禁的已知缝：同一条规则的后一块 override 会整块替换前一块，自带 `no-restricted-imports` 的 cli / doctor / app / ui / plugin-memory 没有并入 `TESTING_SURFACE_PATH`（切片 1 不改它们）；这几个包由 plugin-acceptance 的跨包扫描兜底。
- 变异检验里「用 plugin-skill 现有用例当探针」做不到：切片 7 之前插件仍用自己的夹具副本，探针改在 core `test/testing/` 上。
