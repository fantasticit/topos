# 交接：PR #51 五路评审的未修项

> ## ⚠️ 这份已经消化完了，别照着它再做一遍
>
> **§三 那四条**：3.1 / 3.2 是真 bug，已修；**3.3 是误报**（同文件 `:303` 那条既有用例
> 早就断了 `rpcCode === -32602`，删掉整张表红 2 条而非全绿，未作改动）；3.4 已修，
> 且判据挪了两层（本节句柄还不够，`告诉用户` 同时是节标题的一部分）。
>
> **§四 那 36 条**：全部处理完毕，去向在 `tasks.md` 的「已知口子」里。其中**四处描述
> 被实测证伪**，逐条更正也在那里：I19 不是全仓零覆盖、I4a 是 12 个不是 6 个、
> I17 给的变异是空操作、4.2 第 3 条的"零编译错误"在插件包里不准。
>
> **§四明确不做的两条**（拆 `SummonRef` 中转站、单实例锁品牌）后来也都处理了：
> 前者已拆，后者三条落点全部评估过、结论是不做，理由记在 `tasks.md`。
>
> **仍然有效的是 §五与 §六**——那两节讲的是环境陷阱与工作纪律，不是待办。
> §五第 1 条（钩子假警报）在整轮里一直是真的；§六两条（变异杀不死时挪层不放宽、
> `design.md` 上文原文不许改）也一直守着。
>
> 还有一条 §五没记、这几轮踩到的：**并发 agent 的 scratchpad 路径不是独占的**，
> 两组用同一个子目录名会互相覆盖实验文件。撞变异备份就会"还原成别人的文件"。

> 这份是**续作说明**，不是设计裁决。裁决在 `design.md`（尤其 §12 的实施期校准），
> 任务清单在 `tasks.md`（86 条已全部完成）。本份只回答一件事：**接手的人该从哪儿动手。**

## 一、现在的状态

- **分支** `feat/plugin-automation`，**PR** https://github.com/fantasticit/topos/pull/51
- **worktree** `/Users/zhaoxu/Documents/topos/.claude/worktrees/plugin-automation`
- **最后一个提交** `62f79af`（已推送）
- **验证**：`pnpm -r build` / `typecheck` / `lint` / `test` **四条退出码全 0**，22 个包全绿
- **tasks.md 的 86 条全部勾完**；下面列的都是**评审之后新发现的**，不在原任务清单里

**PR 本身是可合并的**（功能完整、全绿）。下面这些是质量欠账，**不是阻塞项**——但第
二节那四条建议在合并前处理，它们要么是真 bug，要么是"用例守不住它声称守的东西"。

## 二、五路评审做了什么，为什么值得信

派了五个只读 agent：`code-reviewer` / `pr-test-analyzer` / `silent-failure-hunter` /
`comment-analyzer` / `type-design-analyzer`。

**最有力的一条证据是三方独立命中**：前三个 agent 各自从不同角度报了同一个 Critical
（命令行还握着旧的用户名尺子），那基本排除误报。**那一条已经在 `62f79af` 修掉了。**

`comment-analyzer` 还总结出一条规律，接手时值得记住：

> 七条 Critical 里有五条是「同一个 PR 内**先写注释、后改代码，注释没回头改**」

它给的建议是把「**改实现时 grep 一遍旧标识符与旧路径**」变成和变异检验同级的标准
动作——本轮七条里有四条，一次 `grep isSafeAutomationId` 或 `grep automation/wiring`
就能拦住。

---

## 三、建议合并前处理（四条）

### 3.1 【真 bug】`updateTool` 的 not-found 把 `failures` 丢了

- **位置**：`packages/topos-plugin-automation/src/node/tools/index.ts:277-280`
- **现象**：那里只 map `existing.tasks`，而 `scanTasks()` 同时返回 `failures`。于是一份
  读不回来的任务在「没有标识为 X 的定时任务，已有的是：…」这条错里**彻底消失**。
- **为什么是 bug 不是缺陷**：同一个文件的 `failureLinesOf`（`:163-172`）写着相反的
  裁决——「读不回来的那几份如实报出来，**从清单上消失才是最坏的那种**」。两处对同
  一件事给了相反的答案。
- **零覆盖。** 补实现 + 补用例。

### 3.2 【真 bug】`workspaceChoicesOf` 把一次读失败翻成关于用户机器的肯定断言

- **位置**：`packages/topos-plugin-automation/src/node/tools/index.ts:130`
  （`.catch(() => [])`）与 `:141`
- **现象**：`docs.read` 的 IO/权限失败被吞成空表，于是 `choices.length === 0` 那一支
  会说「**这台机器上还没有登记任何工作区**，请先请用户建立或指定一个」——一句从一次
  读失败推出来的、关于用户机器的**肯定断言**。
- **这与本 change 反复强调的「缺席 ≠ 零」是同一个错，只是换了个对象。**
- **建议**：catch 的结果与"读到了空表"分开（返回 `undefined` 表示答不出来），文案改成
  「当前无法读取已登记的工作区清单，请直接向用户确认工作区标识」，并把那条错报出去。

### 3.3 【用例守不住它声称守的东西】`RPC_CODE_OF` 整张表可以删掉，两条用例照样绿

- **位置**：`packages/topos-host/src/automation-rpc.ts:324-331`
- **守它的两条**：`packages/topos-host/test/automation/rpc.test.ts:332-341`（只断
  `thrown.code`，**一个字没碰 `rpcCode`**）与 `:350-358`（断 CORRUPT → `-32000`，
  而 `-32000` 正是 `HostError` 的缺省值，`packages/topos-host/src/errors.ts:15`）
- **于是**：把 `RPC_CODE_OF` 整个删掉、`asHostError` 永不设 `rpcCode` → **两条全绿**。
- **补法（一行）**：`:341` 后加 `expect(thrown.rpcCode).toBe(-32602)`。

### 3.4 【用例守不住】提示词那条「转告用户」扫的是整份文本，不是本节

- **位置**：`packages/topos-plugin-automation/test/prompts.test.ts:63-66` 的
  `openedText()` 返回的是 **core 的 `prompts/` + 本节**装配出来的整份提示词，而
  `:207-212` 两条 `toMatch` 落在这份整体上。
- **于是**：`/回执|告诉用户|转达/` 被 core 的 `prompts/20-tools.md:20` 满足，
  `/后台服务|调度/` 被本节前面另一句满足——**把 `58-automation.md` 里「建完之后要把
  三件事告诉用户」整段删掉，这条大概率仍然绿**。而那正是 design §9 点名要守的四件
  之一，也是这块能力最坏的失败方式（任务建好了、没有任何东西会执行它）。
- **补法**：同一份文件 `:108` 已经拿到了精确句柄
  （`opened.sections.find(one => one.id === SECTION_ID)`），正文那五条改用它。
  `:194` 的 `expect(text).toContain('prompt')` 同理。

---

## 四、可以单独一轮做的（按主题分组）

### 4.1 静默失败（`silent-failure-hunter`）

| #   | 位置                                                                                   | 问题                                                                                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I2  | `plugin-automation/src/node/loop.ts:538-543` + `topos-host/src/capability-state.ts:30` | 每拍读能力开关抛错时**每 30 秒报一条**，一天 2880 条。而 `loop.ts:71-73` 自己的文件头**逐字**用同一个算术反对过这件事（坏任务文档走 `createBrokenReporter` 去重了，这条没有）。另：`readDisabledCapabilities` 的注释自称"读不出来即当作没关过"，实现里**没有 try/catch**，是一句裸的 `JSON.parse` |
| I3  | `plugin-automation/src/node/wiring.ts:133-138`                                         | `resolveSchedulerStatus` 的 catch 把原始错误**整个丢掉**（没有 `onError`）。用户读到的 `SCHEDULER_SILENT` 指向「设置 → 诊断」，而那条错被吞在两层 catch 里、一个字都没落盘——**指向一个什么都不会显示的页面**                                                                                      |
| I5  | `topos-host/src/main.ts`（`provideAutomationScheduler` 在 ~575，而就绪通知在 ~516）    | 那段窗口里 `automation.list` 走 `SCHEDULER_ABSENT`，而它够得着界面。**文案已在 `62f79af` 改成不指命令**，但更根本的修法是把探针提到 `startListening` 之前（它只读心跳文件，不依赖 listener）                                                                                                      |
| S1  | `topos-host/src/automation-rpc.ts:230-234`                                             | `readDowntime` 的 catch 完全静默。今天 probe 是常量闭包、永不抛，是纯防御——但既然是防御，配个出口                                                                                                                                                                                                 |
| S2  | `plugin-automation/src/missed.ts:136-138`                                              | 时钟倒挂那一档报 `0` 而不是缺席。`lastAliveEpochMs >= now` 的成因是时钟被调过或心跳来自另一台机器——那种情形我们**答不出来**，而 `nothingMissed()` 说的是"一次都没错过"，正是那个函数自己注释禁止的话。今天界面把两者画成同一片空白所以摔不出来，但契约层上这一格是错的                            |
| S3  | `topos-app/src/automation-view.ts:296`                                                 | 显示层的 `WEEKDAYS[cadence.weekday] ?? WEEKDAYS[0]` 仍在**猜「周日」**。写回那条路（`asCadenceFields`）已经修好，显示这条没有。今天不可达（列表走 `listTasks()` 会 fail-closed），但**没有任何东西挡着它变可达**                                                                                  |
| S4  | `topos-host/src/automation/outcome.ts:141,191`                                         | `prune()` 只挂在 `expect()` 上。一台只有一条任务、而它因 `exhausted` 被写回停用的机器上，`expect()` 此后再不被调，那条等不到结局的会话快照留到进程退出                                                                                                                                            |

### 4.2 类型设计（`type-design-analyzer`）

| #   | 位置                                                                                        | 问题                                                                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `plugin-automation/src/errors.ts:12-14`                                                     | **裁决理由指向一个不存在的消费者**。原文说"界面按它分岔（`use-automation.ts` 认 `AUTOMATION_TASK_CORRUPT`）"，而全仓搜下来 `topos-app` 里**只有一句注释**，没有任何代码读 `error.code`。保留字面量仍然对，但正确理由是另一个：`HostError.code` 原样落进 JSON-RPC 的 `data.code`（`topos-host/src/control.ts:678`），**那三个字符串是宿主对 webview 的协议面**                 |
| 2   | `topos-host/src/automation-rpc.ts:324` 与 `plugin-automation/src/node/tools/index.ts:76,94` | 两处翻译表用**开放的 `Record<string, …>`**，往 `AUTOMATION_ERROR_CODES` 加第四档**两处都不会红**，新码安静退回缺省。而 `tools/index.ts:75` 的注释写着"闭集在这里兑现"——它没兑现。改成以 `AutomationErrorCode` 为键（tools 那份取全量、去掉 `?? fallback`）                                                                                                                    |
| 3   | `plugin-automation/src/types.ts:147` vs `src/schedule.ts:121`                               | `AUTOMATION_TRIGGER_KINDS` 与 `ScheduleTrigger` 的绑定**只有单向**。往联合加第四变体而不动闭集 → **全仓零编译错误**，而后果是模型写不出、工具当场拒、回执把它说成"每天"。改法两行：`satisfies readonly ScheduleTrigger['kind'][]` + 一条反向 `extends` 断言                                                                                                                   |
| 4   | `topos-host/src/main.ts:609` 之后                                                           | **`ScheduleLoopLock` 的不变量是时间性的，闸只落在 t0**。`assertHolding` 只在起循环那一刻跑一次；而 `unwind.push(() => lock.release())` 在 `:375` 就压进去了，**循环从来没进过那个拆解阶梯**。今天 609 之后没有会抛的步骤所以没出事，但 `wireDaemon` 的整个设计前提就是"任何一处抛出去调用方会倒着拆干净"。最小改法：`:609` 后压一步 `unwind.push(() => { loop.stop(); })`     |
| 5   | `plugin-automation/src/node/loop.ts:197-202`                                                | `ScheduleLoopLock` **只验形状**：`{ ok: true, release: async () => {} }` 编译期与运行期全过（用例自己就是这么造的）。它挡住了 `SingleInstanceOutcome` 未窄化直传（真收益），但表达的**不是"持有锁"，是"长得像一把锁"**。建议在 `@topos/core/protocol` 加一个 `unique symbol` 品牌，唯一生产者是 `acquireSingleInstance()`——伪造从此必须写成一句显式 `as`，而显式 `as` 可 grep |
| 6   | `plugin-automation/src/node/wiring.ts:229`                                                  | `claimRun` 的串行队列寄存在**模块级** `WeakMap` 上，而 `AutomationToolsOptions.store`（`tools/index.ts:61`）**接受任何 store**，唯一约束是 `:373` 的一句注释。模块被加载两次就是两张表（仓里存在 `topos-desktop/src-tauri/sidecar/node_modules/@topos/plugin-automation/dist/` 这份内嵌副本）。建议把缓存挂到 `ProcessContext` 上，或给 store 一个品牌                        |
| 7   | `topos-host/test/session-team.test.ts:233`、`topos-app/test/summon-catalog.test.ts:369`     | `SummonRef` 的源码断言**只扫一个文件**，而裁决说的是"全仓零副本"。第四份副本落在同包别的文件里两条都不响。改成扫整棵 `src/`（本仓已有成熟形态：那几份领域无关跳闸用例、cli 的 `layer-boundaries.test.ts`）                                                                                                                                                                    |
| S   | 同上两处中转站                                                                              | 更根本的一招：**把中转站拆掉**，两个包的消费点直接引 `@topos/core/protocol`（界面已证明引得动）。再导出站正是副本最容易复发的地方，而两条源码断言恰好只盯着这两个文件                                                                                                                                                                                                         |

### 4.3 测试空洞（`pr-test-analyzer`）

除了 §3.3 / §3.4 两条 Critical，还有：

| #      | 位置                                                    | 问题                                                                                                                                                                                                                                                                                                                               |
| ------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I9     | `plugin-automation/test/node/tools.test.ts:270-286`     | 「列不出可选工作区时照样拒绝」测不到它声称的东西：删掉 `index.ts:130` 的 `.catch` → rejection 被外层 catch 接住 → 同样 `ok:false`，**变异存活**。与 cron 那条同病（"同样是 `ok:false`，但说的不是同一件事"），而 cron 那条已经挪层了                                                                                               |
| I10    | `plugin-automation/test/node/tools-wire.test.ts:86`     | 与自己的文件头矛盾：头注说要守"不是另造一个 store"，断言却落在**盘上有没有这个文件**。把 `automationStoreFor` 换成 `createAutomationStore` 照样绿。有区分力的写法就在隔壁：`wiring.test.ts:56` 用的是 `toBe` 引用相等                                                                                                              |
| I12    | `plugin-automation/test/node/health.test.ts:71-76`      | 搬家时 `exited + on-demand` 丢了"真的出得来"的证明：旧件用**真判定**造 verdict，新件改成**手搓**。而 `allVerdicts()` 里那条 exited 走的是缺省 `supervision:'platform'`。**这份文件自己的头注 `:39` 写着「走真判定：手搓 verdict 会把『哪一档真的出得来』一起假掉」**——它犯了自己点名的那件事                                       |
| I13    | `topos-host/test/health/probe.test.ts:99-119`           | 用例叫「说明取的是插件包那一份翻译」，断言却是 `toStrictEqual({… detail: automationHealthDetail(verdict)})`——一份**逐字复制**的本地副本照样绿。而"抄两份的东西不会被改两份"正是这次搬家的全部动机                                                                                                                                  |
| I14    | `plugin-automation/src/node/tools/receipt.ts`           | 整个文件只有 `includes` 级覆盖。`schedulerLinesOf` 的两支（`:118-126`）改成恒返回 `[detail]` 全绿；`taskLinesOf` 的 null 支、`rangeLineOf`、`describeTrigger` 三支与 `WEEKDAY_NAMES` 下标、`localStampOf`/`formatterFor` **全部零覆盖**（含那个 `hourCycle:'h23'` 的午夜裁决）。命令行侧 `automation-format.ts` 是同一个洞的另一半 |
| I15    | `plugin-automation/src/node/tools/index.ts:76-80,92-97` | `AUTOMATION_ERROR_TO_TOOL` 整张表零覆盖（`grep "read-failed" test/` 零命中）。缺的现场：盘上有坏文档、模型对同一 `taskId` 调 `update`/`create` → `readTask` 抛 CORRUPT，本该翻成 `read-failed`。删掉整张表 → 全绿                                                                                                                  |
| I16    | 同上 `:225,309`                                         | 写盘失败被报成「参数错」（落 fallback `'invalid-input'`），模型读到"请修正参数后重试"。零用例                                                                                                                                                                                                                                      |
| I17    | `plugin-automation/src/node/tools/input.ts:57-77`       | 「update 不重算相位锚点」那 20 行论证零覆盖。把 `trigger` 加进 `previousFieldsOf` → 全绿                                                                                                                                                                                                                                           |
| I18    | `topos-host` 与 `topos-cli` 两侧                        | 「每次现问的探针闭包」零覆盖（`run-wiring.ts:919` 与 `automation-scheduler.ts:48-54`）。那段论证是"探针在后台服务起来那一刻才装、当场取会永远停在『本进程没装探针』"                                                                                                                                                               |
| I19    | `plugin-automation/test/node/wiring.test.ts:134-138`    | `captureAutomationDowntime` 只覆盖缺席那一档，**零覆盖的是这个函数存在的全部理由**（在这一刻冻住、不是每次去读）。改成 `() => lastAliveIn(home)` → 全绿                                                                                                                                                                            |
| S8-S10 | 见各处                                                  | `blockEnabled` 的**异步**拒绝零覆盖；`assertHolding` 三条一律裸 `.toThrow()`；`automationTimeZone` 的 UTC 兜底零覆盖（实现改成 `return 'UTC'` 照样绿）                                                                                                                                                                             |
| S11    | `plugin-automation/src/node/tools/index.ts:244-251`     | `automation_list` **没有任何截断**，N 条任务 × 4 行直接进上下文。实现缺席而非用例缺席                                                                                                                                                                                                                                              |

### 4.4 其余（`code-reviewer` / `comment-analyzer`）

| #   | 位置                                                        | 问题                                                                                                                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I4a | `topos-host/src/health/index.ts:36-47`                      | 六个**零消费者**的纯转发导出（`HEALTH_REASONS` / `MISSED_BEATS_BEFORE_STALE` / … ），`src/` 与 `test/` 里零引用，`src/index.ts` 也不转出 health。删                                                                                                                                                                                       |
| I4b | `topos-host/src/health/record.ts:9-12`                      | 整个文件是壳，而它给的"留着它"的理由是**假的**（说消费者之一是 `@topos/plugin-automation` 的 `lastAliveIn()`，可那在另一个包里、方向上引不到）。真实消费者只有 `main.ts:30-31` 与 `health/heartbeat.ts:46`，两处都能直接引 `@topos/core/health`                                                                                           |
| C4' | `topos-cli/src/commands/args.ts:292` vs `dispatch.ts:82-86` | `args.ts` 的注释宣布「`AUTOMATION_CREATE_HINT` **只有这一份**」，而 `dispatch.ts` 的 `USAGE` 里**手抄了一份措辞不同的**。注释预言的坏结果此刻就是现状，而它把这个现状描述成已消除的历史                                                                                                                                                   |
| I8' | `topos-core/src/scope/runtime-access.ts:94,105`             | design §8.1 点名的三处 core 领域泄漏，**有一处一个字没动**：`:94` 仍硬编 `users/<uid>/automation/tasks/<id>.json`，`:105` 那句**用户可见的拒绝语**仍写着「工作项与自动化任务的定义」。§8 在 tasks.md 里是勾着的                                                                                                                           |
| I5' | `plugin-automation/src/node/health.ts:41-47`                | `ON_DEMAND_CONSEQUENCE` 说「该服务**随应用一同启动**」，而 `supervisionFromArgv` 只认 `--supervised`，所以 `topos daemon start` 拉起来的那条**也是 `on-demand`**。命令行现在引同一份文案，于是纯命令行用户会读到「随应用一同启动」——而他从来没打开过桌面应用。**这正是 `781ad8b` 刚从 `SCHEDULER_ABSENT` 里删掉的那半句，隔壁常量没跟上** |
| I2' | `topos-host/src/app-theme-config.ts:60`                     | 「`resolveWithinWorkspace` 全仓唯一那一处」——实际调用点至少五处，而且同一个包里就有一份没被消灭的手写形态（`summon-avatar.ts:89`）                                                                                                                                                                                                        |
| I3' | `topos-app/vitest.alias.ts:52`                              | 「这一格是它唯一一次被写下来的地方」——同构映射写了三份（app / cli / host 各一）                                                                                                                                                                                                                                                           |
| I4' | `topos-app/src/automation-draft.ts:182`                     | 「这个文件里唯一还手抄着的数」——同文件还有三组（`:357` hour、`:360` minute、`:372` dayOfMonth）                                                                                                                                                                                                                                           |
| S   | `topos-plugin-automation/src/task-doc.ts` 的 `assertUserId` | 「放开的只有字符集」**不完整**：旧尺子还有 `{0,63}` 的长度上限，新函数一个字符都不限（多数文件系统单段上限 255 字节）。另：错误消息没提 `.` 与 `..`，一个叫 `..` 的用户读不出为什么被拒                                                                                                                                                   |
| S   | `topos-core/src/security/approval.ts`                       | 「`parseUnattendedPreapproval` 唯一造得出」需注明是**纪律不是类型保证**——`UnattendedPreapproval` 是普通 interface、没有 brand，`preapproval-wire.test.ts:281` 就直接构造了一个                                                                                                                                                            |
| S   | `topos-host/src/main.ts:163`                                | 「停表会把心跳文件删掉」——现在写的是 `lifecycle:'closed'` 终局记录，不删文件。**同一个文件 `:530-534` 还专门解释了这件事已经改掉**。这条在 `origin/main` 上就假了，不是本 PR 引入的                                                                                                                                                       |

---

## 五、接手时必须知道的环境陷阱

这几条会浪费你很多时间，而且都不是代码问题：

1. **`PostToolUse` 钩子每次编辑都回灌一条 `ESLint found too many warnings` 但不列任何
   问题——那是假警报。** 根因：钩子跑的是 `$CLAUDE_PROJECT_DIR/tools/verify-hook.mjs`，
   而那个变量指向**主仓**，主仓那份 `verify-files.mjs` 还没有 `workspaceRootOf` 修复
   （修复在 PR #47，已合并到 main，**但主仓工作树需要 `git pull`**）。
   **判据**：在本 worktree 跑 `node tools/verify-files.mjs <文件>`，干净就没事；
   **ESLint 列出了具体规则名与行号才是真的**。

2. **这个会话里 `grep` / `rg` 的输出出现过畸变**（把 `capabilities` 显示成 `nies`、
   把刚写入的内容显示成不存在）。**拿不准就用 `Read` 工具复核**，那个是准的。

3. **`CLAUDE.md` 是指向 `AGENTS.md` 的符号链接**（git mode `120000`），`Edit` 拒绝
   穿符号链接写，要改得显式改 `AGENTS.md`。

4. **`build` 一条都不能省**：host 与 cli 的 `tsc` 走插件包的 `dist` 而不是 vitest 的
   src 别名，不 build 插件包会得到 TS2305/TS2353 这类**假错误**。两轮各栽过一次。
   验证一律跑四条：`pnpm -r build` / `typecheck` / `lint` / `test`。

5. **推送前有 `guard-push-review.mjs` 门禁**，要求独立 reviewer 审过并
   `node tools/guard-push-review.mjs --record`。**它检查的是「从已 review 那次到现在有没有碰过代码」**（`openspec/` 与 `control/rules/` 下的文档、仓库根说明文件不算代码），所以碰了代码的每次
   新提交都要重新 record。

6. **写代码时别把控制字符写成字面量。** 本轮踩过一次：`store-user-id.test.ts` 里嵌了
   一个裸 NUL，git 把整个文件当二进制（`Bin 0 -> N bytes`），**评审在 diff 里一个字
   都看不见**，而且 `Edit` 在那一行上会反复匹配失败。用 `String.fromCharCode`。

---

## 六、这一轮确立的两条纪律，接手时请继续守

1. **变异检验杀不死时，把断言挪到有区分力的那一层，不是放宽它。** 本轮四次杀不死、
   四次都挪层，逐条记在 `tasks.md` 的 11.5。最有代表性的是 cron 那条：拿掉闭集判断
   **红 0 条**，因为 `kind: 'cron'` 会掉进 `once` 那一支、因没有 `date` 而失败——
   同样是 `ok: false`，**但模型读到的是「执行日期必须是一段非空文本」，它会去补一个
   日期而不是换一种触发形态**。判据因此挪到"那条错说不说得出该改成什么"。

2. **`design.md` 上文的原文不许改。** §12 那十一条实施期校准记的是被实测证伪的描述，
   而**上文保持原样**——那些错误本身有信息，改掉之后下一个人只看得到结论。
   `comment-analyzer` 专门核过这条纪律守住了（四次修改 `--numstat` 全是纯新增、零删除行）。
