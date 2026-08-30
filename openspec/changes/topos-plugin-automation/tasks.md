# 任务

按依赖排序。**每一节做完都跑得通。**

TDD 四段一律走完：Red → Green → Refactor → **Wire**。Wire 未完成不算完成。

> 本份经过三路只读评审后重写。第一版有三节（3 / 8.1–8.2 / 4.3 的一半）写的是永远
> 跑不到的代码，逐条修正见 design 各节的「第一版错在哪」。

## 0. 前置下沉（三组，互不依赖，都排在搬家之前）

### 0A. `SummonRef` 上移 `@topos/core`

- [x] 0A.1 `SummonKind` / `SUMMON_KINDS` / `SummonRef` 落户 `core/src/protocol/summon.ts`
- [x] 0A.2 `host/src/session-team.ts` 改为从 core 再导出（**不复制**）
- [x] 0A.3 `app/src/summon-catalog.ts` 那份手写副本换成 `@topos/core/protocol` 的真类型
- [x] 0A.4 `automation/types.ts` 那条裁决改写成"住在 core，三处共用"
- [x] 0A.5 **判据挪层**：这条裁决运行期杀不死（类型被擦除、结构类型下抄一份处处可换、
      `SUMMON_KINDS` 结构相等 `toEqual` 也分不出）。守它的改成**值的同一性**
      （`toBe`，不是 `toEqual`）+ **源码断言**（本文件无第二份声明），两个包各一份
      （跨包扫描违反包边界）。见 design §12.6

### 0B. 健康判定下沉 `@topos/core`

- [x] 0B.1 `health/{record,verdict,probe}.ts` 落户 core（三个都不认识 `ToposHost`）。
      **落点分两处，因为 core 有一条结构性约束**：直接碰文件系统的代码只许出现在
      `src/store/local/` 与 `src/node/`（`.eslintrc.cjs` 的 D4 + `persistence-boundary.test.ts`
      两层落地）。于是 `record` / `verdict` 进 `src/health/`，读盘那一半进
      `src/node/health-probe.ts`，`@topos/core/health` 这个子入口把两半一起转出。
      `probe.ts` 里**翻成四档**那一层（`automationSchedulerProbeFrom`）没走——它引
      `automation/wiring.ts` 的 `AutomationSchedulerStatus`，是「定时任务」专有的一层，
      按 design §4.2 本来就该两个组合根各写一次
- [x] 0B.2 `cli/src/commands/daemon-records.ts` 改用 core 的判定，并**删掉它文件头那条
      "已知欠账"**——那条欠账自己指的出路就是这一步。
      **它只被兑现了一半，如实记**：那条欠账写的是 `daemon.json`（端点记录）的字段名
      有三个读者，而本轮下沉的是**心跳记录**。心跳那一半的重复真的没了（路径与格式
      都走 `@topos/core/health`）；端点那一半仍在，改记在 `readDaemonProcess` 上，
      理由是它牵着引导凭据的兑换语义与壳里那份 Rust 读法
- [x] 0B.3 两个组合根各装一次探针（host `main.ts` 已有；cli 新增 `readDaemonHealth`，
      接在 `topos daemon status` 的「运行情况」上）
- [x] 0B.4 用例：命令行在 daemon 真跑着时，答的是"在跑"而不是 `unavailable`
      （`daemon-command.test.ts` 的「调度器状态走 @topos/core 的真判定」两条 +
      `daemon-records.test.ts` 的「后台服务此刻的处境」四条）

### 0C. core 中性化

- [x] 0C.1 三个标识符改名（design §8 那张表）
- [x] 0C.2 完整引用点跟改：20 个文件，与 design §8 那张表逐条对上。
      **§8 漏了一处**：`security/approval.ts` 的 `PreapprovalError` jsdoc——两次
      「定时任务」加两条 `topos-host/src/automation/dispatch.ts` 的**跨包文件路径**
      （core 在正文里写 host 的目录结构，本身就是反向依赖），已改成宿主侧符号名
- [x] 0C.3 注释中性化，「执行权限」一个字没碰（`git diff | grep` 输出为空）
- [x] 0C.4 `security/types.ts` 那句已改
- [x] 0C.5 `ExecPolicy.preapproval` 字段名确认没改

**0C 验收**（判据本身写错过一次，修正见 design §12.4）：注释里指名道姓的领域词已清；
`topos-automation design §3.3` 这类**变更单引用留着**——core 里引 openspec 变更单是
既有惯例（同形态覆盖八个变更单），只抹掉 automation 那几条等于为了过一条 grep 砍掉
可追溯性。

## 1. 新包骨架

- [x] 1.1 `packages/topos-plugin-automation/`：两入口 `package.json`、`tsconfig*`、
      `vitest.config.ts`、`.eslintrc`
- [x] 1.2 护栏落地，**三条不是一条**：`src/**` 禁 `node:`（`src/node/**` 放行）、
      `@topos/core` 根入口只许 `import type`、需要值时引 `@topos/core/protocol`。
      **写法上要注意**：`allowTypeImports` 只有 `@typescript-eslint/no-restricted-imports`
      认得，写在基础规则上 ESLint 直接判配置非法（实测 `should NOT have additional
properties`），所以是两条规则并列
- [x] 1.2b **护栏加了第二道**：`test/package/browser-safe-entry.test.ts` 静态扫描
      `src/`（排除 `src/node/`）。理由与 core 的 `protocol/no-node-dependency.test.ts`
      一字不差——**`.eslintrc` 本身可以被改掉，改掉之后没有任何东西会红**。
      变异检验：`node:fs` 红、值导入 core 红、`import type` 放行
- [x] 1.3 `pnpm install` 通过（`pnpm-workspace.yaml` 用的是 `packages/*`，新包自动收录，
      不用改）
- [x] 1.4 别名表登记 **host 与 cli 两张**，`/node` 子入口排在裸包名前面。
      **app 那张不在本节**：它今天一个 `@topos/plugin-*` 都不引，等 §9 引真类型时再加
- [x] 1.5 `build-sidecar.mjs` 的 `SIDECAR_PACKAGES` 登记新包（`sidecar-bundle.test.ts`
      36 条绿）
- [x] 1.6 `pnpm build` / `typecheck` / `lint` 通过

## 2. 搬家

- [x] 2.1 `types` / `schedule` / `task-doc` / **`missed`** 进 `.` 入口
      （`missed.ts` 是 `topos-daemon-lifecycle` 那轮新增的，见 design §1 的校准说明）
- [x] 2.2 `store` / `loop` 进 `./node` 入口
- [x] 2.3 `AutomationError`（照 `MemoryError`）+ `automation-rpc.ts` 的
      `asHostError()` 翻译层（照 `memory-rpc.ts:131`）
- [x] 2.4 接缝类型（dispatch / outcome）随 `loop` 进插件包，**实现留在 host**
      ——**落地形态与本条描述不同，如实记**：`loop.ts` 上那两个接缝本来就是它自己声明的
      （`ScheduleDispatch` / `ScheduleLoopStore`），跟着 `loop.ts` 一起过去了；`dispatch.ts`
      与 `outcome.ts` 里没有第二份接缝类型可搬，它们整份留在 host
- [x] 2.5 `wiring.ts` 拆分（**它已从 178 行涨到 284 行**，多出的是 downtime 那一组）：
      `AutomationSchedulerStatus` 四档 + 两个常量 + `resolveSchedulerStatus` + 时区读取 + `AutomationDowntime` 类型 + `captureAutomationDowntime` 进插件包；
      store 装配、两个探针 `WeakMap` 与 `main.ts` 的接线留 host。
      **`captureAutomationDowntime` 依赖 `daemonHeartbeatPath`，所以这一条必须排在
      §0B（health 下沉 core）之后**，否则插件包会引一个还住在 host 里的东西
- [x] 2.6 host 侧改 import：`dispatch` / `outcome` / `wiring` / `automation-rpc` /
      `main.ts` / **`diagnostics/bundle.ts`** / **`diagnostics/targets.ts`**
- [x] 2.7 跟着改的用例：`diagnostics/{export,targets}.test.ts`、
      `daemon-lifecycle.test.ts`、`health/probe.test.ts`（另加 `health/heartbeat.test.ts`
      与两处 `package/dependency-audit.test.ts` 的白名单）
- [x] 2.8 **把 core 的 health 里那七条领域文案挪进插件包**（design §12.7）。
      `core/src/health/index.ts:25` 自己写着「core 只交判据——它不认识"定时任务"
      这个词，也不该认识」，而隔壁 `verdict.ts` 把这个词硬编进了七条**用户可见**
      文案。core 的 `HealthVerdict` 只留判据与事实（哪一档、哪几个时刻），
      **翻成用户读得懂的那句话是本能力块的词汇**，两个组合根都从插件包引同一份。
      跳闸用例扫不到 `src/`，所以这一条没有任何机检守着——漏了不会红

## 3. 用例分档（**不是"一字不改"**）

- [x] 3.1 `schedule.test.ts` 跟着走，**除 import 说明符外一字未改**
- [x] 3.2 `store.test.ts` 跟着走，`isHostError` 那两处改成 `AutomationError`
- [x] 3.3 **`loop.test.ts` 拆两份**：语义那半（注入 store 与 timer 接缝）进插件包；
      wire 那半（真宿主）留 host
- [x] 3.4 五份留守：`dispatch` / `outcome` / `loop-wire` / `rpc` / `preapproval-wire`
      （`downtime-wire` 也留守——它测的是宿主那个 `WeakMap` 接线；`missed.test.ts`
      跟着 `missed.ts` 走）
- [x] 3.5 **补 `task-doc.test.ts`**——它 472 行今天没有独立用例，而它是 §5 那张
      参数表"上下界同一组数"的对照基准
- [x] 3.6 **补跨包格式契约用例**：`idempotencyKeyOf`（插件）与 `automationSessionIdOf`
      （host）取同一对坐标，喂同一 `(taskId, windowStart)`，断言反解得回来

**验收**：`loop-wire.test.ts` 仍然绿（它守 `markScheduled()` 那条接线）。

## 4. 能力块

- [x] 4.1 `host-capabilities.ts` 加第十四块，`requires: []`，**不给 `pinned`**
- [x] 4.2 `run-wiring.ts` 装配跟上 —— **落在 §7 那一次提交里，如实记**：本节做完时
      工具（§5）还没落地，`factsOf` 里一格 `automation: enabled.has('automation')`
      唯一的消费者是提示词标志，而标志是 §7 的事。单独先加一格没有消费者的事实，
      正是本仓点名过的那种"有实现、有导出、零调用者"。
      **落地时撞上一件 design / tasks 都没预料到的事**：`run-wiring.ts` 当时正好卡在
      `max-lines` 的 500 行有效行上限上，加四行（import + facts 一格 + factsOf 一格 +
      标志一行）直接 504。于是把**桌面外观那一块的装配配置**（`appThemeConfig` +
      `heroSourceOf`，只服务一个能力块、不产出那四个键中的任何一个）切进
      `app-theme-config.ts`
- [x] 4.3 **两份手抄的"十三块"用例**：`host/test/capability-blocks.test.ts`、
      `app/test/capability-labels.test.ts` 的 `toHaveLength(13)`。
      **还有第三份，两处都没写到**：`host/test/capability-rpc.test.ts` 里
      「十三块全列出来」那条清单 + 回执长度 `toBe(13)`
- [x] 4.4 `app/src/capability-commands.ts` 的 `LABELS` 加一行 `automation: '定时任务'`
      ——否则界面原样显示英文标识
- [x] 4.5 `cli/test/commands/capability-wiring.test.ts` 同族一并看 —— **不用改**：
      命令行那份扫的是 `capabilityEnabled(env, ENV_KEYS.*)` 的实参（五个布尔环境键），
      而 automation 这一块**没有环境键**，两张表不相交
- [x] 4.6 **循环每一拍读一次能力开关**（design §7.3），用例守"关掉之后当拍不再交付"。
      落成 `ScheduleLoopOptions.enabled` 这条接缝（**函数不是布尔**：布尔在起循环那一刻
      就取好了，正是要修的那个形态），host 在 `main.ts` 接上同一处判定
      （`capabilityEnabledSet`，不另写一份）。三条附带裁决写在 `loop.ts` 文件头第六条：
      关着的那一拍**照常报数**（否则 `3 × tick` 后误报 `schedule-stale`，而那句指引
      对不上病因）、关着时**清游标**（否则关一周再打开会刷出一屏"已跳过"）、
      开关自己抛错时**按开着算**（照 `readDisabledCapabilities` 那条既有裁决）
- [x] 4.7 **host 侧 RPC 不加闸**（照 mcp，只在 app 侧关）——`control.ts` 里
      `AUTOMATION_METHODS` 本来就是无条件注册的，本节确认之后一个字节没改

## 5. 工具面

- [x] 5.0 **删掉 `app/test/tool-labels.test.ts` 里给本包开的临时豁免**。§1 立包时
      `src/` 只有两个入口桶、扫不出工具，那条"每棵树都真的交出了工具名"的用例当场红，
      于是加了一行显式豁免并写明移除条件。**工具一落地就删**——删掉之后那条用例真的
      扫到了本包，且**一次就红**：四个工具名在 `TOOL_LABELS` 与 `TOOL_IDENTITY`
      两张表里各缺一条，各补四行后绿
- [x] 5.1 按 design §5.1 那张对照表实现四件工具——**十二格逐格对**。
      **三处形状与那张表不同，都是刻意的，如实记**：
      ① `interval` 不收 `anchorEpochMs`（相位锚点必须落在周期整数倍网格上，否则一次
      改名重存就把整条时间线平移、跑过的窗口全变成新窗口，所以由工具算）；
      ② `once` 收的是本地日 + 本地时刻而不是 `atEpochMs`（模型手上没有"此刻是几号"
      的可靠来源，让它算 epoch 毫秒等于请它猜；换算只有 `resolveLocalDateTime` 一份）；
      ③ `automation_update` 里显式 `null` 的语义是**清空这一格**，不给才是保持原样
      （JSON 里没有 `undefined`，这两件事只能靠 `null` 分开）
- [x] 5.2 `trigger` 三选一变体，**cron 写不进来**。两道闸：schema 里摆三个带
      `kind: {const: …}` 的 `oneOf` 变体（给采样看），运行时再判一次闭集（schema 不是
      一道执行得了的闸）
- [x] 5.3 **`workspaceId` 必填**，不给时当场失败并列出可选工作区（本次运行那一个 +
      `readSystemConfig` 里登记过的）。**列不出来不许把闸放掉**——读登记失败只让候选
      那半句缺席
- [x] 5.4 `approvedMode` 缺省 `read-only`；`enabled` 缺省 `false`。**两条都不是工具层
      自己实现的**，见 5.9
- [x] 5.5 `summon` / `modelProfileId` 给模型（不给的话模型建的任务弱于表单）
- [x] 5.6 `taskId` 重名**直接失败**，不静默覆盖
- [x] 5.7 回执携带调度器状态（走 0B 的真判定）。**不是 `running` 时多一行"请把上面
      这一句原样转告用户"**：模型读完一段中性的状态描述天然倾向于自己消化掉它
- [x] 5.8 **回执携带语义契约**——`topos-daemon-lifecycle` 的 tasks 5.3 那笔账在这里还。
      **提成了共享常量**（`@topos/plugin-automation` 的 `AUTOMATION_LIFECYCLE_SCOPE`，
      住在浏览器安全的 `.` 入口），但**今天还不是一次 import**：界面对本包的依赖要动
      四处白名单，那是 §9.1。在那之前 `AutomationLifecycleNotice.tsx` 留一份逐字相同的
      字面量，由 `app/test/automation-lifecycle-copy.test.ts` **读本包源码比对**
      （形态照 `tool-labels.test.ts`，不引入运行时依赖）。**§9.1 落地后应换成 import
      并删掉那条用例。** 编辑页第二段（去哪看运行记录）**没有**进回执：那一段指的是
      桌面界面上的位置，而工具在命令行那个组合根上同样装着
- [x] 5.9 工具层校验上下界与 `task-doc.ts` **是同一组数**——**做法是不写第二套校验**：
      除了三个触发变体怎么翻成落盘形态，每一格都交给 `taskFrom`。于是"同一组数"不是
      一条要维护的约定，是同一段代码。另外**写入排在 `evaluateSchedule` 之后**，
      算不出下一次触发就什么都不落盘——「模型存得进去的一定跑得起来」在这条路上因此是
      结构性成立的。`readLocalDate` / `readTimeOfDay` 为此从 `task-doc.ts` 导出
      （`once` 那一档的日期与时刻值域必须与 `calendar` 的 `at` 逐字同一份）
- [x] 5.10 `approvedMode` 那一格旁边加一句：谁写下它不再受限，上限仍由解析层守
      （`node/tools/schema.ts` 的 `APPROVED_MODE`）
- [x] 5.11 **Wire**：`run-wiring.ts` 装上工具贡献，判据仍是 `facts.automation` 那一格
      （与提示词标志同读一处）。**探针递的是一个每次现问的闭包**，不是当场取到的那
      一个——探针在后台服务起来的那一刻才装上，而工具贡献每轮装配求值。
      `host/test/automation-tools-wire.test.ts` 落在**传输层收到的请求**上

## 6. 文案

- [x] 6.1 **只改 `SCHEDULER_ABSENT`**：「本进程不执行定时任务。是否会按时执行取决于
      本机的后台服务。」——不指位置、不替另一个进程回答
- [x] 6.2 **`SCHEDULER_SILENT` 一个字不碰**（它与 `health/probe.ts:87` 共用）
- [x] 6.3 ~~改那两段 `danger-full-access` 注释~~ —— **删除，不做。第一版读错了主语，
      它们逐字仍然为真**（design §5「第一版错在哪」）

**6.1 落地时又准了一格**：那句话里原本还有「后台服务随桌面应用启动，也随它退出而
停止」——那是桌面端的语义，而 `topos daemon start` 起的那条是**显式常驻**的。这一档
如今只在"连探针都没装"时出现，不该替另一条路径回答，已删掉那半句。

## 7. 提示词节

- [x] 7.1 `prompts/58-automation.md`，**frontmatter 三格写全**：`id: automation` /
      `order: 58` / `when: automation`（前缀不参与定序，`order` 才算数）
- [x] 7.2 正文四件（design §9），外加一件 §9 没列而漏了同样不响的：
      **`enabled` 不显式给就是停用**——模型会回一句"已建好，每天九点会跑"，
      而用户要等到第二天早上才发现那是假的
- [x] 7.3 `promptDir()` 导出 + 两个组合根各并入一次。
      **落点是 `src/node/prompts.ts` 不是 `src/`**：算目录要 `node:path` / `node:url`，
      而 `.` 那一半禁 `node:`（本包三条护栏之一）。
      **`origin` 由本包自己拼**（照 `memoryPromptDir()`）：漏了就按核心来源算，
      区间从 [50, 89] 松成 [0, 99]，插件的节能插到安全约束节之前且一处不报。
      变异检验：拿掉 `origin` → 插件包红 1、宿主 `prompt-dirs.test.ts` 红 1。
      **命令行那一侧的标志今天恒假，而那不是占位**：那一支还没装工具与存储（§8），
      置真得到的正是"提示词说你有、工具表里却没有"。
      **顺带补上命令行那份缺失的护栏**：`CLI_PLUGIN_PROMPT_DIRS` 提成具名常量 +
      `cli/test/commands/prompt-dirs.test.ts`——桌面宿主那份用例早就有，
      命令行这边一份都没有，于是那道 `origin` 闸在这个宿主上**一个字都不会说**

## 8. 命令行

- [x] 8.1 `runtime-plugin-wiring.ts` 加一支（工具 + 提示词 + store + 探针）。
      **标志不是"改成 `true`"，是从工具贡献推导出来的**（`automationWiringOf` 一处产出
      `{ tools, promptFlag: tools.length > 0 }`）：同一个表达式写两遍是同义，但不是
      不可分岔——下一个人给工具那一侧加条件时，标志那一行不会有任何一处提醒他。
      探针走 `automation-scheduler.ts`（`readDaemonHealth` → `automationSchedulerStatusOf`），
      **递的是每次现问的闭包**，因此本文件"不读盘"那条纪律没有破。
      **落地时发现一个 design 没预料到的坑，见「已知口子」倒数第二条**
- [x] 8.2 **`startScheduleLoop` 入口要一个单实例锁句柄**——把约束从"约定"改成"破不了"
      （design §6.1）。落成 `ScheduleLoopOptions.lock`（必填）+ 入口那一行
      `assertHolding`：类型那层挡"把抢不到的结果递进来"（`ok: true` 是字面量），
      运行期那层挡 `as` 出来的赝品（还要 `release` 是个函数）。
      **`@topos/host` 那一侧的调用点还没接**——见下面「已知口子」最后一条
- [x] 8.3 用例：不持锁的进程起不了循环（`test/node/loop.test.ts` 末尾四条：
      一把都没有 / 递抢不到的那个结果 / 只有一句"我有锁"的赝品 / 持锁的照常起得来）
- [x] 8.4 `commands/automation.ts`：`list` / `show` / `rm` / `enable` / `disable`。
      渲染切在 `automation-format.ts`（照 `artifact.ts` / `artifact-format.ts` 的先例）。
      **不复用工具回执那份 `taskLinesOf`**：那份自陈"给模型转述用，不是给界面渲染用"，
      里面有"请把上面这一句原样转告用户"这类只对模型成立的话，而且没从插件包转出来
- [x] 8.5 `args.ts` 动作闭集（`AUTOMATION_ACTIONS`）+ `EXIT_CODES` + `remedyText` 三段式。
      `add` / `new` / `create` **单独回答**，不并进"认不出这个动作"那一档——那句话字面
      没错，但用户读完仍然不知道下一步，而这正是他最可能敲的那一个
- [x] 8.6 `list` 显示调度器状态（真判定，走 §0B 那份）。用例咬的是"与
      `automationSchedulerStatusFor` 现算出来的一致"，且**在跑与没跑不是同一句**——
      后者防的是"接一个恒定值上去"这种改法
- [x] 8.7 `--help` 写明**没有 `add`**，并给出真的执行得了的替代
      （`topos run "每天九点…"`）。那句指路只有一份（`AUTOMATION_CREATE_HINT`），
      `--help` 与那条参数错读同一个常量

## 9. 桌面界面

- [x] 9.1 **app 三道白名单各改一处**：`package.json` 依赖、
      `test/package/dependency-audit.test.ts` 的 `ALLOW` 表（精确相等断言）与说明符
      白名单、`vitest.alias.ts`
- [x] 9.2 `use-automation.ts` 读能力块开关（照 `use-mcp.ts` 的真形态：
      `capabilities.some((capability) => …)`）
- [x] 9.3 停用时那一页显示说明**而不是报错**
- [x] 9.4 `automation-draft.ts` 的声明镜像换真类型（草稿里 `hour`/`minute` 是
      `string` 那部分**刻意不同构**，不动）
- [x] 9.5 **合并 `automation-time.ts`**（design §3）——它是 `schedule.ts` 的行为镜像，
      自陈"两处语义必须一字不差"。留着两份等于把双真相来源做实
- [x] 9.6 `test/automation-draft.test.ts` 那两条夏令时用例改成对着插件包的实现验
- [x] 9.7 `tools/affected-test-scope.mjs` 的 app 映射表补 automation 条目——今天一条
      没有，改这几个文件时本地钩子挑不出对应用例

## 10. 领域无关跳闸（硬要求）

- [x] 10.1 新立 `test/domain-neutral.test.ts`，词表从 `@topos/plugin-wiki` 那份逐条
      搬来（含末尾出自 `@topos/cli` 的 `powerpoint`）
- [x] 10.2 扫本包 `prompts/` 整棵；`src/` 不在范围内
- [x] 10.3 **CLAUDE.md 那张表改成「六个面、七份用例」**

## 11. 变异检验

- [x] 11.1 别名表已登记（host / cli 在 §1，app 在 §9）
- [x] 11.2 改坏"cron 堵死"，记录红了几条，逐字节还原。**两处各改一次**：
      ① schema 那一格换成 `{type: 'string'}` → 红 1（那条从真 schema 上现读变体的用例）；
      ② 运行时那道闭集判断整个拿掉 → **第一次杀不死**。原因是结构性的：`kind: 'cron'`
      会一路掉到 `once` 那一支、再因为没有 `date` 而失败，同样是 `ok: false`，但模型
      读到的是「执行日期必须是一段非空文本」，它会去补一个日期而不是换一种触发形态。
      **判据挪到"那条错说不说得出该改成什么"**（错误里必须摆出三种形态），补完重放
      同一个变异 → 红 1。不是放宽断言，是换一层断
- [x] 11.3 改坏"缺省 `read-only`"（`task-doc.ts` 的 `readApprovedMode`）→ 红 3
      （`task-doc.test.ts` 1、`store.test.ts` 1、`tools.test.ts` 1）
- [x] 11.3b 另外两处顺手做了：**`taskId` 重名改成静默覆盖** → 红 1；
      **`workspaceId` 那道闸拿掉** → 红 3（含装配那一份）。
      **执行时机那段文案改一个字** → app 的跨包比对红 1
- [x] 11.4 改坏"停用后不执行" → 插件包红 3、宿主红 1（§4 那一轮）
- [x] 11.5 **四次杀不死，四次都挪层、没有一次放宽**，逐条如实记：
      ① `SummonRef` 那条裁决运行期杀不死（类型被擦除、结构类型下抄一份处处可换）
      → 判据挪到**值的同一性**（`toBe`）+ 源码断言两层；
      ② `topos daemon status` 探针拆掉只红 1 条（原断言靠两个临时目录 mtime 差几毫秒）
      → 改成 `toContain(wedged.detail)` + `not.toContain(healthy.detail)`；
      ③ cron 闭集判断拿掉红 0 条——`kind: 'cron'` 会掉进 `once` 那一支、因没有 `date`
      而失败，**同样是 `ok: false`，但模型读到的是「执行日期必须是一段非空文本」，
      它会去补一个日期而不是换一种触发形态** → 判据挪到"那条错说不说得出该改成什么"；
      ④ 能力开关判定恒真只红 1 条（`capabilities` 当时有 `[]` 缺省，而空表的结论恰好
      是"不下结论"）→ 补从 `App` 打起的 E2E，并把参数改成必填（漏传变成编译错误）

## 12. 收尾

- [x] 12.1 **四条**全过：`pnpm -r build` / `typecheck` / `lint` / `test`，22 个包全绿。
      **`build` 不能省**：host 与 cli 的 `tsc` 走插件包的 `dist` 而不是 vitest 的 src
      别名，不 build 插件包会得到 TS2305/TS2353 这类假错误——两轮各栽过一次
- [x] 12.2 桌面端 `sidecar-bundle.test.ts` 36 条绿
- [x] 12.3 复核 host 里剩下的 automation 引用（**零命中**）。**判据不是"只剩八个文件"**——
      `diagnostics/*`、`health/*`、`asset-rpc.ts`、`daemon-endpoint.ts`、
      `parent-watchdog.ts`、`single-instance.ts`、`token.ts` 等十来处含 automation
      字样是**正当的**（真依赖或对既有 change 的引用注释）。判据改成：
      `rg -l "from '.*automation/(types|schedule|store|task-doc|loop)" packages/topos-host/src`
      **零命中**

## 已知口子

> 下面「五路并发清理那一轮新记的」一节是评审后那 36 条欠账处理完之后留下的；
> 每一条都有人实测过，不是推测。

### 八路清理之后那次独立评审留下的（Major #1 已修，下面是没修的）

> Major #1 是「诚实披露」本身举错了例子：注释里那句
> `{ ...合法的一份, approvedMode: 'danger-full-access' }` **编译不过**（TS2322，
> `ConfinedSandboxMode` 类型层就排除了它），而三道闸里真正能被展开重新塞回去的是
> `allowedViolations: ['delete.bulk']`——它是合法的 `BoundaryViolationKind`，类型层
> 不响，品牌被展开带过来所以品牌也不响。已改准，并补了一条**用展开构造、一句 `as`
> 都没有**的用例钉住第二层防线（变异：拿掉那道拒 → 红 2 条）。

- **`summon-commands.ts` 的值副本现在全仓零覆盖，而这一轮恰好删掉了唯一守它的断言。**
  `const KINDS: readonly SummonKind[] = ['expert', 'team']` 与
  `@topos/core/protocol` 的 `SUMMON_KINDS` 是同一份事实；上一版 `session-team.test.ts`
  有一条 `expect(SUMMON_KINDS).toBe(CORE_SUMMON_KINDS)`——**那是唯一盯着"值有没有被抄
  一份"的断言**，拆中转站时随那条同一性断言一起删了，换上的三条只认类型声明与 import
  来源，对一个手写字符串数组完全瞎。**覆盖从"host 有一条"变成"全仓零条"，而副本就在
  app 里。** 正解是 app 直接引 `SUMMON_KINDS`（它引得动协议层的值），一并消灭
  `summon-commands.ts` 里那两句 `as SummonKind`。
- **`failureLinesOf` 的截断上限抄成两份**（插件 `AUTOMATION_FAILURE_DETAIL_LIMIT = 10`、
  命令行 `MAX_LISTED_FAILURES = 10`），没有任何一处把它们钉在一起——**而同一个提交刚为
  `health.ts` / `wiring.ts` 那对副本专门写了「第一句之后一个字都不差」的用例**。
  两份措辞不同是合理的（一份给模型、一份给终端），但两个上限数字没有理由是两个常量。
- **`plugin-automation/src/types.ts` 自己就是第三个 `SummonRef` 中转站**
  （`export type { SummonRef } from '@topos/core/protocol'`，同包四个消费点引的是
  `./types.js`），而宣布"中转站已拆"的那段注释就写在它里面。字面上没说谎（只声称拆了
  宿主与界面那两个），但这个包**一条扫全树的闸都没有**。
- **两份源码断言的注释立论错了一半**：说「第 1、2 两条都是『没有命中即绿』，`SRC_ROOT`
  一漂就双双恒绿」——第 2 条扫空时返回 `[]`，是**红**不是绿（同文件的帮手 docstring
  自己写着「空表也是失败」）。第 3 条那道闸仍然有价值，它兜的是第 1 条。
- **`srcFilesMatching(pattern)` 收任意 `RegExp` 并调 `.test()`**：同文件的姊妹常量
  `SUMMON_IMPORT` 带 `g` 标志，哪天有人把它传进来，`lastIndex` 会跨文件漂、产出静默的
  假阴性。收成非 global，或内部 `new RegExp(pattern.source)`。
- **同一个提交里出现了两套文案断言标准**：`automation-format.test.ts` 一边把整句断言
  放宽成"守结构不守文案"，一边给新加的截断披露写了 `其中 N 份` / `同一个目录` 这类
  逐字断言。截断披露算不算"行为"可以争，但两个方向出现在同一份 diff 里，下一个人不
  知道该照哪个。
- **`runtime-plugin-wiring.ts` 那段说明刚修完仍然不准**：它宣布「这里刻意不复述那把
  尺子的细则」，然后仍然复述了一遍，而且 `UNSAFE_USER_ID` 挡的是**任何位置的空格**，
  不只是"首尾空白"。要么真的不复述，要么把这一格补上。
- **`summon-avatar` 软链成环时抛的是「path 指向了包根之外」**，那不是发生的事（注释
  承认了，但用户读到的仍是一句错的话）；顺带这一档从 `SUMMON_NOT_FOUND` 变成了
  `INVALID_PARAMS`，无害但属于行为改动。

### 八路全量清理那一轮新记的

> 这一轮把上面几节里**明确决定不做**的两条结构性改动也评估/落地了，另修了一条真
> 安全洞。三条评估结论写在下面，它们比"没做"本身更值钱。

**结构性裁决（做了 / 不做，都附理由）**

- **`UnattendedPreapproval` 加了 `unique symbol` 品牌**（做了）。签发者与品牌同包、
  加冕排在三道真闸之后、消费方从不构造——这三条是品牌能成立的判据。
  **但它拦不住"摊开一份合法的再改要害那格"**：TS 的对象展开保留符号键，
  `{ ...合法的一份, approvedMode: 'danger-full-access' }` **一句 `as` 都不用写、编译照过**，
  `grep 'as UnattendedPreapproval'` 也照不到。前提是手里先有一份走过解析层的值，
  仓里今天没有一处这么做。要焊死得让类型不可展开，代价是每个读取点都改，不划算。
- **`ScheduleLoopLock` 的品牌：三条路全部评估过，结论是不做。** 交接单提议放
  `@topos/core/protocol`（否：单实例锁是宿主进程模型的概念，core 不该认识）；放 host
  （否：依赖方向不允许，插件引不到宿主）；**放插件包自己**（这一条前两轮没人评估过，
  仍然否）——**品牌的所有权不归"声明接缝的模块"，归"守得住加冕那一刻的模块"**，
  而插件包里不存在也不可能存在签发者（取锁要绑回环、认 greeting，全在 host）。
  符号转出则 host 能自拼一份带品牌的对象，回到纪律；不转出则 host 的合法加冕与赝品
  写的是同一句 `as`，`grep` 名单从第一天起被污染。
  **实测更正**：仓内三处 `lock: { ok: true, release }` 夹具**都不是 `as unknown as`**，
  加品牌后三处全红；而真正走 `as unknown as` 的两条负向用例加了品牌照旧过。
  净效果是「挡不住赝品，只打红诚实夹具」。若将来要一道闸，ESLint 规则（禁止
  `startScheduleLoop({ lock: <ObjectExpression> })` 出现在 `src/**`）比品牌划算——
  它不需要依赖倒置、不打红任何夹具，**而且它真的会在 commit 时跑**。

**两条影响面超出本 change 的结构事实（H 组实测）**

- **`@topos/host` 的 `tsc` 看依赖包的 `dist`，vitest 看 `src`**（host 的 `paths` 只有
  `@/*`，而它的 `vitest.config.ts` 有源码别名）。而 `tools/affected-tests.mjs` 的
  `PRODUCTION_BUILD_PACKAGES` 只含 `@topos/app`。**任何加在依赖包源码上的类型约束，
  在 host 侧要等一次手工构建才生效**——装了不通电，然后在某次无关的重新构建时集中爆掉。
- **本仓没有任何自动门禁运行 `typecheck`**：pre-commit 是 lint-staged（eslint + prettier
  - 占位检查），pre-push 是 `affected-tests`（vitest，esbuild 转译**不查类型**），根
    `package.json` 的 `typecheck` 脚本零调用者。**所有纯类型的闸（含上面那道品牌）今天
    的执行力都等同于"有人记得手跑一次"。**

**安全**

- **`summon-avatar` 那份手写边界判定与共用那份不等价，差的是一个真窟窿**（已修）：
  `realpath().catch(() => SUMMON_NOT_FOUND)` 把**悬空软链**（链在、目标还不在）归成
  「没有这张头像」，而目标存不存在是攻击者说了算的（先种链、后落文件）。换用
  `resolveWithinWorkspace` 之后走 `readlink`，判越界。
- **头像文件的媒体类型按后缀白名单认，不按内容认**，而白名单里有 `.svg`——**SVG 进
  webview 是可执行标记面，且它来自第三方召唤包**。同包的壁纸路是按魔数认的
  （`mediaTypeOf`），两处不一致。既有形态，未动。
- **`app-theme-config.ts` 那条壁纸路没有任何软链越狱用例**（这一轮只给 `summon-avatar`
  补了）。两处判的根不同（工作区根 vs 包根）。
- **`SYMLINK_LOOP` 被并进「path 指向了包根之外」那句文案**：软链成环时用户读到的是
  一句不完全准确的话。没为它单开分支——那会造出一条 40 层软链才够得着、没有用例覆盖的死支。
- **`summon.avatar` 的边界判定从异步 realpath 变成同步 fs**：`PathResolver` 接缝按设计
  只有同步签名，没有异步变体。同包的 `plugin-assets.ts`（在 HTTP 热路径上）早就这么干，
  是既有形态；但"接缝没有异步面"这件事值得记一笔。

**界面与文案**

- **列表这一层对读不出的 calendar 触发是「整条不摆」，那一行用户既看不见也删不掉。**
  根因是 `AutomationCadence`（`automation-view.ts`）的 `weekday` / `dayOfMonth` 是必填
  `number`，**没有装得下"这一格答不出来"的槽**；正解是放宽该类型后把这里改成缺席。
  在那之前，一条 cadence 读不出的任务在界面上是彻底隐形的。
- **`asTaskRow` 丢一行时全程无声**（不只 cadence，`taskId` 为空、`kind` 认不出也一样）。
  屏幕上没有任何一处说得出"有 N 条任务这个版本读不出来"。宿主今天 fail-closed 所以
  不可达，但一旦宿主改成容错读，用户会看到一张少了几行的列表而不知道为什么。
- **`cadenceTextOf` 的 monthly 分支没有 weekly 那句「认不出」**：`dayOfMonth: 99` 会画成
  「每月 99 日」。比周日那个假话轻（明显是错的），但两格该同一个待遇。
- **共用翻译层拿掉了指路，两个组合根都还没补上各自那一句。** 这是刻意的降级：宁可两边
  都少一句"去哪儿点"，也不要念一句对一半用户是假的话。命令行的 `absent` 那一档有
  `daemon.ts` 自己补的 `topos daemon start`；桌面端目前一句都不补；命令行「仍在跑但已
  停摆」那几档（`beat-stale` / `schedule-stale`）也没人说该 `stop` 再 `start`。
- **`ON_DEMAND_CONSEQUENCE` 与 `exitedDetail` 的按需支硬绑在"自启注册还没实现"上。**
  tasks 1.6 落地时**必须同时改这两句**，否则会念给用户一句已经不成立的话（已在代码
  注释里点名）。

**其余**

- **`capability-state.ts` 形状不对那一档静默**（`{"ids":"automation"}` 语法合法但不是
  数组，回空集且一行痕都不留；`{"ids":["a", 42]}` 同理被静默 `filter` 掉）。用户屏幕上
  的结果与坏 JSON 一模一样（关掉的能力块全部回来），却更难自查。测试侧已用 `it.fails`
  立住，**实现补上的那一刻它会以「预期失败却通过了」红出来**。
- **坏文档明细的上限在两个包里各一份常量**（插件 10 / 命令行 10），没有任何机制保证
  同步。本来就是两个读者、可以不同；若哪天要求一致，得有人挑一处当真相。
- **`storeTable` 降级那一档只写 stderr**，没有任何组合根把它接进结构化日志；
  `AutomationStoreReport` 也没从 `src/node/index.ts` 导出。
- **`summon-commands.ts` 里有一份闭集的值副本**（`const KINDS = ['expert', 'team']`），
  而 `SUMMON_KINDS` 就在 `@topos/core/protocol` 里、界面引得动。拆中转站那两条新断言
  **都盯不住它**（声明扫描只认 `interface|type`，来源扫描只认那两个名字的 import）。
- **`SummonRef` 的两条源码断言只扫本包 `src/`，扫不到 `test/`**；来源扫描是行级正则，
  带注释的 import 体认不出（靠 prettier 的格式化兜着，不是靠判据兜着）。
- **同形态的固定 sleep 在 `topos-cli` 的 `test/render/` 还剩 3 个文件 9 处**：
  `prompt.test.tsx`（20ms，5 处，**sleep 最短、风险最高**）、`input.test.tsx`（80ms，3 处）、
  `status-bar.test.tsx`（40ms，1 处）。同一个病、同一个触发条件，只是还没被撞上。
- **`test/render/` 里没有共享的 `until` 助手**，现在两个文件各有一份几乎相同的实现。
- **没有机检拦「sleep 后直接断言」**：这条规矩写在 `CLAUDE.md` 里但只靠人看。一条
  ESLint 规则（`test/` 下禁止 `await` 一个裸 `setTimeout` promise 后紧跟 `expect`）
  能把它变成门禁。

### 五路并发清理那一轮新记的

- **`hourCycle: 'h23'` 那条午夜裁决杀不死**（`tools/receipt.ts` 与 `cli/automation-format.ts`
  各一处）。换成 `hour12: false` 两份用例全绿——Node 22.17 / ICU 77 上 en-US 的
  `hour12: false` 已经解析成 h23，两者在这台机器上行为完全相同；只有整格删掉才红
  （退回 h12，午夜变 `12:00`）。有区分力的层是 `formatterFor(tz).resolvedOptions().hourCycle`，
  但 `formatterFor` 未导出，钉它得为测试新开一个导出面，没做。
- **`?? fallback` 的移除在运行期不可观测。** 表齐全时它永不生效，价值全在类型上
  （加第四档 → `TS2741`，已实测）。而 vitest 不跑 typecheck、本仓没有 CI，这道闸只在
  有人手动跑 `typecheck` 时才响。
- **`failureLinesOf` 没有截断**（插件包与命令行各一份）。这一轮只给任务清单分了页
  （`AUTOMATION_LIST_PAGE_SIZE`），一台有 N 份坏文档的机器上那 N+1 行仍整段进上下文。
- **分页依赖 `DocStore.list` 的排序承诺，而调用链上没有一处复述这个依赖。**
  （原先这条写的是"契约上没承诺过顺序"，**那是错的**：`core/src/store/types.ts` 的
  `list` 上明写着「**顺序**：字典序升序。目录顺序在各文件系统上并不一致，不排序会让
  调用方偶发地依赖上一次的巧合」，本地实现也真的 `sort()` 了。）所以换后端不会漏条
  重条——除非那个后端违约，而那时 `offset` 分页会静默出错，且分页这一侧没有任何一处
  写着"我指望你是有序的"。
- **`cli/automation-format.ts` 与 `tools/receipt.ts` 有四样逐字副本**：`WEEKDAY_NAMES`、
  `APPROVED_MODE_NAMES`、`formatterFor`（连注释都一字不差）、`localStampOf` / `timeOfDayOf`。
  两份渲染分开是刻意的（读者不同），但星期表与时刻格式化不是渲染、是判定的镜子；
  这一轮给两边都上了七格星期的断言，漂开会红，副本本身没消。
- **`Symbol.for('topos.plugin-automation.stores.v1')` 的版本号靠纪律，没有机检。**
  `AutomationStore` 的契约（尤其 `claimRun` 的串行队列语义）改了而键没跟着抬，两个版本
  的 store 会互相顶替，比"各排一条队"更糟。
- **`resolveSchedulerStatus` 的 `onError` 缺省静默是有代价的默认值**：类型上可选，于是
  "忘了接"与"故意不接"在编译期长得一样。宿主三处已接（控制面、模型工具那条路、诊断
  导出），**插件包 `tools/index.ts` 里的三处仍未接**——要接得给 `AutomationToolsOptions`
  加一格再由两个组合根填。
- **单实例锁的品牌没做。** 完整改动面跨 core（品牌）、host（生产者 `single-instance.ts`
  与两处内联赝品）、插件包（消费者）三个包；且 `@topos/core/protocol` 是错的落点——
  单实例锁是宿主进程模型的概念。今天挡赝品的只有 `assertHolding` 那道运行期闸，仓里
  三处结构赝品全走 `as unknown as`，加品牌照旧放行。
- **`UnattendedPreapproval` 的「唯一生产者」是纪律不是类型**，现场在
  `topos-host/test/automation/preapproval-wire.test.ts:281`。加 brand 的代价已探明：
  生产侧只有 `host/src/automation/dispatch.ts` 的 `preapprovalOf` 一个构造点且走解析层，
  只会打到那一处字面量——值得单独一轮。
- **`deriveMissedRuns` 现在两档共用 `undefined`**（停用 / 答不出来）。今天两者下一步
  完全相同，分开是过度设计；界面要把它们说成不同的话，得在返回类型上分档。
- **`node/health.ts` 里还有三处对命令行用户不成立的文案**：`REOPEN`（"请重新打开应用"）
  与 `DETAILS` 的 `beat-stale` / `schedule-stale`。这一轮只改了 `ON_DEMAND_CONSEQUENCE`；
  修其余三处要先回答"命令行那一侧该指向哪条命令"，那是一次单独裁决。
- **同构 vitest 别名映射三份**（app / cli / host）。任一份把 `/node` 排到裸包名后面，
  只打死那一个包、症状是一堆 undefined，另两份照样绿。收成一份要跨三个包动配置。
- **`app/src/automation-commands.ts` 的 `asCadence` 仍在猜**（`weekday` 认不出退 0、
  `dayOfMonth` 退 1、`at.hour/minute` 退 0）。这一轮修的是它下游的显示层，源头这一格
  还在制造那个越界值。
- **`automation-draft.ts` 里 `[0,23]` / `[0,59]` / `[1,31]` 三组仍与插件包各写一份。**
  判据是「世界本身的数不算漂移风险」——钟面不会改成 25 小时，而 `100_000` 是有人挑的，
  那才是抄。如实记。
- **探针提前之后，启动瞬间那一格会短暂报 `stopped`**：从装上探针到 `startHeartbeat`
  之间的几毫秒里读到的是上一次的心跳或没有心跳。那句话在那一刻是真的；要彻底消掉得把
  `captureAutomationDowntime` 与 `startHeartbeat` 也提到 `startListening` 之前。窗口已被
  "就绪通知排到最后"堵掉大半，只剩"壳靠轮询 `daemon.json` 抢在就绪通知之前连上"这一条路。
- **装配失败时不再有排障日志**：就绪通知挪到最后之后，`wireDaemon` 中段抛出去的那一路
  可能一行 stderr 都没写过，`logs/daemon.log` 压根不会被创建。要补应当是在阶梯各步之间
  留结构化的进度痕，而不是把那句会撒谎的"可以来连了"放回去。
- **`AUTOMATION_RPC_CODE_OF` 转出去只为用例**：它不是 `src/index.ts` 的公开面，但确实是
  个为测试而开的口子。
- **`core/src/security/types.ts` 上那句「只能由 `parseUnattendedPreapproval` 造出来」
  仍读起来像类型保证**——这一轮只在函数那侧加了限定，源头那句没动。

### 第二轮独立评审留下的（**九条已在"八路全量清理"那一轮修掉**，下面是仍成立的）

> 修掉的九条与去向：探针词重叠 → 换成「认领即挖掉」；只数行数不看原因 → 断原始错误
> 本身；`listHeadlineOf` 忽略坏文档 → 按 `broken` 分岔；`ON_DEMAND_CONSEQUENCE` 暗示
> 开关 → 改成陈述产品事实；`SUMMON_DECLARATION` 漏 `extends` → 补上并改扫整棵 `src/`；
> `storeTable()` 不校验槽 → `instanceof WeakMap` + 降级留痕；命令行尺子说明过期 → 改成
> 不复述细则；`automation-format.test.ts` 钉文案 → 判据挪到成分（时区那条改成对拍）；
> 几处计数与行号失准 → 两处改准、两处随别组重写自然消失。

- **`main.ts` 阶梯各步之间仍没有结构化的进度痕。** 装配中段失败现在会写一行「已回滚
  本次装配」（那是上一轮补的），但"它起到哪一步了"仍要靠猜。
- **`createSwitchReporter` 没有任何现实产线路径**（H 组复核确认）：桌面宿主递进去的
  闭包里读盘全包在 try 里、集合运算是纯的，唯一抛得出来的是那句 `stderr.write` 自己
  ——而它真抛时，reporter 会往同一条死流上再写一次。**闸留着是对的**（`startScheduleLoop`
  是导出的，模块边界的不变量不该由某一个组合根此刻的实现决定），但今天它是一段没有
  用例能从产线侧点着的代码。每拍那条路上真正生效的去重在 `capability-state.ts` 的
  `createCapabilityStateTrace`。

### 交接单里三处描述与实测不符（一并更正）

- **§4.3 I19 说"零覆盖"只对插件包成立**：`topos-host/test/automation/rpc.test.ts:608-620`
  一直有一条同形的，也杀得死那个变异。函数住在插件包，用例该补，但不是全仓零覆盖。
- **§4.4 I4a 的数字是错的**：`host/src/health/index.ts` 的零消费者转发导出是 **12 个**
  不是 6 个；I4b 里"诊断包是消费者"也是错的（`diagnostics/bundle.ts` 走的是同目录的
  `../health/index.js`）。
- **§4.3 I17 给的变异是空操作**：把 `trigger` 加进 `previousFieldsOf` 之所以全绿，不是
  用例弱，是 `trigger` 由 `taskFromToolInput` 另行赋值、那张表多一格没有读者。真变异是
  "不给 trigger 时把已落盘那份再送一遍 `triggerDocOf`"。
- **§4.2 第 3 条说"全仓零编译错误"在插件包里不准**：往 `ScheduleTrigger` 加第四变体会
  红 8 条（来自 `receipt.ts` / `schedule.ts` / `tools/index.ts` 的收窄）——但那 8 条说的是
  "你忘了处理这一档的日期算术"，**闭集本身确实全程沉默**，要害不变。

### 此前记下的

> **这一节清理过一次。** 清理前它有 **2 条早已修掉却还挂着**（用户名那把尺子、
> 锁句柄没接上）与 **2 组重复**（「只读会话」3 条、「错过了几次」2 条）。
> 一份已知口子清单里躺着已解决条目是**有害的**——读它的人会照着去找一个不存在的洞，
> 而这件事真的发生过。**修掉一条口子时，回来把它从这里删掉，那是修复的一部分。**
> 被删掉那两条的去向：用户名尺子 → `0a926dc` 换成 `assertUserId`，本轮再补
> `invalidUserId` 外壳；锁句柄 → `3e0e5f5` 接上（`main.ts` 的 `startScheduleLoop`
> 那次调用现在带着 `lock`）。

- **只读会话里，模型照样建得出一条 `workspace-write` 的无人值守任务。**
  四件工具**不过 `guardWriteMode`**：它们写的是 `<home>/users/<uid>/automation/`，
  不在工作区里，`ToolContext.policy` 那道闸管不着。上限仍由解析层守
  （`danger-full-access` 进不来）、这次会话的用户看得见转录、在「定时任务」里删得掉，
  但"本次运行只读"与"它建出来的那次运行可以写"之间确实有一格落差。
  要堵的话落点是工具层加一道 `guardWriteMode`，代价是只读会话里连建一条只读任务都不行；
  没堵，如实记。（§5 落地时发现，design 没预料到。）
- **文件名不是合法标识的那份坏文档，列得出来但删不掉。** `scanTasks` 把「文件名过不了
  `assertId`」也算进 `failures`（`assertId` 在 try 里），于是一份手写的 `我的任务.json`
  会经 `failureLinesOf` 进「到底有哪些」那份清单；而 `deleteTask` 删之前先 `assertId`，
  模型照着去删会收到「任务标识不可用」。**列出来了，工具却受理不了**，用户只能自己去
  文件系统删。要堵得让 `deleteTask` 认「原样的文件名」而不是「合法标识」，那会松掉它
  自己那道闸，需要单独裁决。
- **`automation_list` 报不出"应用未运行期间错过了几次"**：那要 `AutomationDowntime`
  读数，而它由宿主在起心跳**之前**捕获、挂在 `ToposHost` 上
  （`provideAutomationDowntime`），工具那一侧够不着。界面上那一格照旧由
  `automation.*` RPC 给。
- **`app/src/automation-view.ts` 是第三份镜像**（还指着已经搬走的路径）。它是投影不是
  全量副本，合不合并是另一个判断，见 design §12.11。
- **`AutomationField/Schedule/SaveReceipt/Section.tsx` 在 `affected-test-scope.mjs`
  上仍未登记**，改它们仍会撞门禁。
- **跨进程互斥**：单实例锁已经解决"两个 daemon"；剩下的是"两个数据根指向同一棵
  `users/` 子树"，罕见，如实记。
- **命令行不会替用户起 daemon**，只会如实说本进程不执行、并给出真判定。
- **停用期间没有运行记录**（design §7.4），空白由能力页那句话承担。
- **`SUMMON_NEEDS_CAPABILITY` 第三段指向桌面「插件」页**，命令行用户看不到。既有欠账。
- **`scope/runtime-access.ts` 那句用户可见拒绝语里仍有"自动化任务"**，按 design §8.2
  与 §11 那条线**刻意不动**（它是用户可见的字）。core 因此仍有一处领域词，如实记。
