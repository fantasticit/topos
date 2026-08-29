# 任务

按依赖排序。**每一节做完都跑得通。**

TDD 四段一律走完：Red → Green → Refactor → **Wire**。Wire 未完成不算完成。

> 本份经过三路只读评审后重写。第一版有三节（3 / 8.1–8.2 / 4.3 的一半）写的是永远
> 跑不到的代码，逐条修正见 design 各节的「第一版错在哪」。

## 0. 前置下沉（三组，互不依赖，都排在搬家之前）

### 0A. `SummonRef` 上移 `@topos/core`

- [ ] 0A.1 `SummonKind` / `SUMMON_KINDS` / `SummonRef` 落户 core
- [ ] 0A.2 `host/src/session-team.ts` 改为从 core 再导出（**不复制**）
- [ ] 0A.3 `app/src/summon-catalog.ts:29-35` 那份手写副本换成 core 的真类型
- [ ] 0A.4 `automation/types.ts:206-212` 那条"不许照抄一份同形状新类型"的裁决**改写**
      成"住在 core，三处共用"——它这一轮第一次真正兑现，注释要说这件事

### 0B. 健康判定下沉 `@topos/core`

- [ ] 0B.1 `health/{record,verdict,probe}.ts` 落户 core（三个都不认识 `ToposHost`）
- [ ] 0B.2 `cli/src/commands/daemon-records.ts` 改用 core 的判定，并**删掉它文件头那条
      "已知欠账"**——那条欠账自己指的出路就是这一步
- [ ] 0B.3 两个组合根各装一次探针
- [ ] 0B.4 用例：命令行在 daemon 真跑着时，答的是"在跑"而不是 `unavailable`

### 0C. core 中性化

- [ ] 0C.1 三个标识符改名（design §8 那张表）
- [ ] 0C.2 **完整**引用点跟改：core src 八处（含 `index.ts` 根入口转出与
      `composition/tools.ts`）、core test **四份**、host src 四处、host test 两份、
      app 注释三处
- [ ] 0C.3 注释中性化，**但「执行权限」一个字不碰**（design §8.2）
- [ ] 0C.4 `security/types.ts` 那句"只能在「定时任务」里改"改成"由调用方决定它的
      寿命与修改路径"
- [ ] 0C.5 `ExecPolicy.preapproval` 字段名**确认没改**

**0C 验收**：`rg '定时任务|automation' packages/topos-core/src` **只剩 `preapproval`
这个词本身**（`scope/runtime-access.ts:105` 那句用户可见拒绝语除外，见 design §11）。

## 1. 新包骨架

- [ ] 1.1 `packages/topos-plugin-automation/`：两入口 `package.json`、`tsconfig*`、
      `vitest.config.ts`、`.eslintrc`
- [ ] 1.2 **`.eslintrc` 里落 `no-restricted-imports`**：`.` 入口对 `@topos/core`
      只许 `import type`、禁 `node:` import（design §3 的护栏，**十行，不许推迟**）
- [ ] 1.3 `pnpm-workspace` + 依赖，`pnpm install` 通过
- [ ] 1.4 **三张 vitest 别名表**（host / cli / app）登记新包，注意 `/node` 子入口
      必须排在裸包名之前
- [ ] 1.5 **`packages/topos-desktop/scripts/build-sidecar.mjs` 的 `SIDECAR_PACKAGES`**
      登记新包——host 加上依赖的那一秒 `sidecar-bundle.test.ts` 就红
- [ ] 1.6 `pnpm build` 通过

## 2. 搬家

- [ ] 2.1 `types` / `schedule` / `task-doc` / **`missed`** 进 `.` 入口
      （`missed.ts` 是 `topos-daemon-lifecycle` 那轮新增的，见 design §1 的校准说明）
- [ ] 2.2 `store` / `loop` 进 `./node` 入口
- [ ] 2.3 `AutomationError`（照 `MemoryError`）+ `automation-rpc.ts` 的
      `asHostError()` 翻译层（照 `memory-rpc.ts:131`）
- [ ] 2.4 接缝类型（dispatch / outcome）随 `loop` 进插件包，**实现留在 host**
- [ ] 2.5 `wiring.ts` 拆分（**它已从 178 行涨到 284 行**，多出的是 downtime 那一组）：
      `AutomationSchedulerStatus` 四档 + 两个常量 + `resolveSchedulerStatus` + 时区读取 + `AutomationDowntime` 类型 + `captureAutomationDowntime` 进插件包；
      store 装配、两个探针 `WeakMap` 与 `main.ts` 的接线留 host。
      **`captureAutomationDowntime` 依赖 `daemonHeartbeatPath`，所以这一条必须排在
      §0B（health 下沉 core）之后**，否则插件包会引一个还住在 host 里的东西
- [ ] 2.6 host 侧改 import：`dispatch` / `outcome` / `wiring` / `automation-rpc` /
      `main.ts` / **`diagnostics/bundle.ts`** / **`diagnostics/targets.ts`**
- [ ] 2.7 跟着改的用例：`diagnostics/{export,targets}.test.ts`、
      `daemon-lifecycle.test.ts`、`health/probe.test.ts`

## 3. 用例分档（**不是"一字不改"**）

- [ ] 3.1 `schedule.test.ts` 跟着走，**真的一字不改**
- [ ] 3.2 `store.test.ts` 跟着走，`isHostError` 那两处改成 `AutomationError`
- [ ] 3.3 **`loop.test.ts` 拆两份**：语义那半（注入 store 与 timer 接缝）进插件包；
      wire 那半（真宿主）留 host
- [ ] 3.4 五份留守：`dispatch` / `outcome` / `loop-wire` / `rpc` / `preapproval-wire`
- [ ] 3.5 **补 `task-doc.test.ts`**——它 472 行今天没有独立用例，而它是 §5 那张
      参数表"上下界同一组数"的对照基准
- [ ] 3.6 **补跨包格式契约用例**：`idempotencyKeyOf`（插件）与 `automationSessionIdOf`
      （host）取同一对坐标，喂同一 `(taskId, windowStart)`，断言反解得回来

**验收**：`loop-wire.test.ts` 仍然绿（它守 `markScheduled()` 那条接线）。

## 4. 能力块

- [ ] 4.1 `host-capabilities.ts` 加第十四块，`requires: []`，**不给 `pinned`**
- [ ] 4.2 `run-wiring.ts` 装配跟上
- [ ] 4.3 **两份手抄的"十三块"用例**：`host/test/capability-blocks.test.ts`、
      `app/test/capability-labels.test.ts` 的 `toHaveLength(13)`
- [ ] 4.4 `app/src/capability-commands.ts` 的 `LABELS` 加一行 `automation: '定时任务'`
      ——否则界面原样显示英文标识
- [ ] 4.5 `cli/test/commands/capability-wiring.test.ts` 同族一并看
- [ ] 4.6 **循环每一拍读一次能力开关**（design §7.3），用例守"关掉之后当拍不再交付"
- [ ] 4.7 **host 侧 RPC 不加闸**（照 mcp，只在 app 侧关）

## 5. 工具面

- [ ] 5.1 按 design §5.1 那张对照表实现四件工具——**十二格逐格对**
- [ ] 5.2 `trigger` 三选一变体，**cron 写不进来**
- [ ] 5.3 **`workspaceId` 必填**，不给时当场失败并列出可选工作区
- [ ] 5.4 `approvedMode` 缺省 `read-only`；`enabled` 缺省 `false`
- [ ] 5.5 `summon` / `modelProfileId` 给模型（不给的话模型建的任务弱于表单）
- [ ] 5.6 `taskId` 重名**直接失败**，不静默覆盖
- [ ] 5.7 回执携带调度器状态（走 0B 的真判定）
- [ ] 5.8 **回执携带语义契约**——`topos-daemon-lifecycle` 的 tasks 5.3 明写"等
      `automation_create` 落地时接上"，那笔账在这里还。四条：关窗仍在跑 / 彻底退出
      不执行 / 关机休眠不执行且不补跑 / 已启动的可能被中断。措辞与编辑页那段
      （`AutomationLifecycleNotice.tsx`）**取同一份**，别写第二套说法
- [ ] 5.8 工具层校验上下界与 `task-doc.ts` **是同一组数**——用例「模型存得进去的一定
      跑得起来」
- [ ] 5.9 `approvedMode` 那一格旁边加一句：谁写下它不再受限，上限仍由解析层守

## 6. 文案

- [ ] 6.1 **只改 `SCHEDULER_ABSENT`**：「本进程不执行定时任务。是否会按时执行取决于
      本机的后台服务。」——不指位置、不替另一个进程回答
- [ ] 6.2 **`SCHEDULER_SILENT` 一个字不碰**（它与 `health/probe.ts:87` 共用）
- [ ] 6.3 ~~改那两段 `danger-full-access` 注释~~ —— **删除。第一版读错了主语，它们
      逐字仍然为真**（design §5「第一版错在哪」）

## 7. 提示词节

- [ ] 7.1 `prompts/58-automation.md`，**frontmatter 三格写全**：`id: automation` /
      `order: 58` / `when: automation`（前缀不参与定序，`order` 才算数）
- [ ] 7.2 正文四件（design §9）
- [ ] 7.3 `promptDir()` 导出 + 两个组合根各并入一次

## 8. 命令行

- [ ] 8.1 `runtime-plugin-wiring.ts` 加一支（工具 + 提示词 + store + 探针）
- [ ] 8.2 **`startScheduleLoop` 入口要一个单实例锁句柄**——把约束从"约定"改成"破不了"
      （design §6.1）
- [ ] 8.3 用例：不持锁的进程起不了循环
- [ ] 8.4 `commands/automation.ts`：`list` / `show` / `rm` / `enable` / `disable`
- [ ] 8.5 `args.ts` 动作闭集 + `EXIT_CODES` + `remedyText` 三段式
- [ ] 8.6 `list` 显示调度器状态（真判定）
- [ ] 8.7 `--help` 写明**没有 `add`**

## 9. 桌面界面

- [ ] 9.1 **app 三道白名单各改一处**：`package.json` 依赖、
      `test/package/dependency-audit.test.ts` 的 `ALLOW` 表（精确相等断言）与说明符
      白名单、`vitest.alias.ts`
- [ ] 9.2 `use-automation.ts` 读能力块开关（照 `use-mcp.ts` 的真形态：
      `capabilities.some((capability) => …)`）
- [ ] 9.3 停用时那一页显示说明**而不是报错**
- [ ] 9.4 `automation-draft.ts` 的声明镜像换真类型（草稿里 `hour`/`minute` 是
      `string` 那部分**刻意不同构**，不动）
- [ ] 9.5 **合并 `automation-time.ts`**（design §3）——它是 `schedule.ts` 的行为镜像，
      自陈"两处语义必须一字不差"。留着两份等于把双真相来源做实
- [ ] 9.6 `test/automation-draft.test.ts` 那两条夏令时用例改成对着插件包的实现验
- [ ] 9.7 `tools/affected-test-scope.mjs` 的 app 映射表补 automation 条目——今天一条
      没有，改这几个文件时本地钩子挑不出对应用例

## 10. 领域无关跳闸（硬要求）

- [ ] 10.1 新立 `test/domain-neutral.test.ts`，词表从 `@topos/plugin-wiki` 那份逐条
      搬来（含末尾出自 `@topos/cli` 的 `powerpoint`）
- [ ] 10.2 扫本包 `prompts/` 整棵；`src/` 不在范围内
- [ ] 10.3 **CLAUDE.md 那张表改成「六个面、七份用例」**

## 11. 变异检验

- [ ] 11.1 **前置：确认 1.4 的三张别名表已登记**——漏了会让下面三条全部得出假结论
      （本仓因 `plugin-mcp` 漏登记犯过一次）
- [ ] 11.2 改坏"cron 堵死"，记录红了几条，逐字节还原
- [ ] 11.3 改坏"缺省 `read-only`"，同上
- [ ] 11.4 改坏"停用后不执行"（§4.6 那个新判断），同上
- [ ] 11.5 杀不死如实说，**把断言挪到有区分力的那一层**，不是放宽它

## 12. 收尾

- [ ] 12.1 `pnpm typecheck && pnpm test && pnpm lint` 全绿（先跑再下结论）
- [ ] 12.2 桌面端 `sidecar-bundle.test.ts` 绿
- [ ] 12.3 复核 host 里剩下的 automation 引用。**判据不是"只剩八个文件"**——
      `diagnostics/*`、`health/*`、`asset-rpc.ts`、`daemon-endpoint.ts`、
      `parent-watchdog.ts`、`single-instance.ts`、`token.ts` 等十来处含 automation
      字样是**正当的**（真依赖或对既有 change 的引用注释）。判据改成：
      `rg -l "from '.*automation/(types|schedule|store|task-doc|loop)" packages/topos-host/src`
      **零命中**

## 已知口子

- **跨进程互斥**：单实例锁已经解决"两个 daemon"；剩下的是"两个数据根指向同一棵
  `users/` 子树"，罕见，如实记。
- **命令行不会替用户起 daemon**，只会如实说。
- **停用期间没有运行记录**（design §7.4），空白由能力页那句话承担。
- **`SUMMON_NEEDS_CAPABILITY` 第三段指向桌面「插件」页**，命令行用户看不到。既有
  欠账，本轮之后会被更多人撞上。
- **`scope/runtime-access.ts:105` 那句用户可见拒绝语里仍有"自动化任务"**，按
  design §8.2 那条线不动。
