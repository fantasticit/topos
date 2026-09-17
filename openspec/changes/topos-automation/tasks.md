# 任务

> **交付顺序**：本 change 排在 `topos-plugin-open-surface` 与 `topos-plugin-wiki` 之后。
> **且它与 `topos-sandbox-consent` 改同一个 `pickMode` 与同一条 `unavailable` 路径，
> 先后必须先裁**（建议那份先落）。
> **内部顺序**：0 → 3 → 1 → 2 → 4 → 5 → 6 → 7（预批准与令牌先行：daemon 一起来就已经在
> 无人值守地跑了）。
> **§2「宿主生命周期改造」建议单独走一轮评审**——它要拆掉的是今天唯一的保命逻辑。

## 0. 前置

- [x] 0.1 拆 `topos-cli/src/commands/runtime.ts`（已约 493 行，硬顶 500，无豁免）
      —— 现为 35 行的纯转出入口，装配拆进 `runtime-{scopes,plugins,options,capabilities,plugin-wiring,run-body}.ts` 六份。
- [x] 0.2 定下与 `topos-sandbox-consent` 的先后，并在 design §3.5 记下裁决
      —— `design.md` §3.5「裁决（tasks 0.2）：本 change 先落，sandbox-consent 在它之上写」。

## 1. daemon 进程骨架

- [x] 1.1 `topos daemon` 子命令
      —— `commands/args.ts` 的 `DAEMON_ACTIONS`（start/status/stop/uninstall）+ `commands/daemon.ts`
      的 `daemonCommand`；`test/commands/daemon-command.test.ts` 四组用例。
- [x] 1.2 单实例互斥用**真原语**（`open(path,'wx')` 或固定回环端口）；
      spec 里写明 `DocStore` 做不到（`write` 是 last-write-wins、rename 无条件覆盖）
      —— `topos-host/src/single-instance.ts`（按数据根路径推导的回环端口）；理由与
      `DocStore` 做不到那一段写在 `design.md` §2.1；用例四份
      （`single-instance*.test.ts`），含真进程竞争与 `SIGKILL` 后自动回收。
- [ ] 1.3 版本退位完整时序：停止受理新运行 → 等在途结束（**有超时**）→ 松锁 → 新的接管；
      **超时后拒绝接管并告知用户，不 `force`**（force 就是重号）
      —— **未落地**：源码里没有任何退位时序，第二个实例是**当场失败**
      （`singleInstanceBusyMessage`），不存在"等在途结束 → 松锁 → 接管"这条路。
      只有后半句有据：`test/handover-no-duplicate-seq.test.ts:141` 把 `force` 的后果
      （盘上重号）摆了出来，为"不 `force`"这条裁决背书。
- [ ] 1.4 `topos daemon status / stop / uninstall` 三条；`status` 能区分
      "没在跑" / "在跑但不健康"
      —— 三条命令都在（`commands/daemon.ts`），但 `statusCommand` **只答"未在运行 /
      正在运行"加一行最近心跳**，判不出"在跑但不健康"。`health/verdict.ts` 那三档
      不在 `@topos/host` 的转出面上，`commands/daemon-records.ts` 文件头明写引不到、
      也不打算引。
- [ ] 1.5 自启注册：**由壳（Rust）写那个文件，不得由 daemon 内任何 Node 路径写**
      （`HOME_ESCAPE_SEGMENTS` 挖掉那三处的理由就是"下次登录持久化执行"）
      —— **自启注册本身没有落地**。`commands/daemon-autostart.ts` 只有一个 `revoke()`
      接缝，三平台恒答 `absent`（「本产品尚未提供开机自启注册」），且刻意**没有配套的
      `enable()`**。那条"不得由 Node 路径写"的硬约束写在该文件头，但今天没有任何一处
      写过那种文件——约束成立是因为无事可做，不是因为壳接了这一半。
- [ ] 1.6 三平台各一个文件 + 薄分派；Linux 含 `loginctl enable-linger`；
      `uninstall` 逐平台验收（launchd `bootout`+删 plist / schtasks `/delete` /
      systemd `disable --now`+删 unit），**只删文件不反注册会留幽灵条目**
      —— **未落地**，`daemon-autostart.ts` 文件头自陈「三平台的真实现是 1.6，不在本轮」。
      那张三平台差异表在文件头，当施工图用，不是实现。

## 2. 宿主生命周期改造（最贵的一块）

- [x] 2.1 桌面壳不再 spawn 自己的 sidecar，改为连 daemon（不在跑就先拉起）
      —— `topos-desktop/src-tauri/src/daemon.rs`（`spawn_host` / `supervise` 已退役，
      文件头记着这次换主语）；`test/daemon-shell.test.ts`。
- [x] 2.2 `parent-watchdog.ts` 换主语；壳退出时 daemon **必须活下来**
      —— `parent-watchdog.ts` 的 `outliveParent`（挡 `SIGHUP` 与 stdio `EPIPE` 两条死法），
      在 `main.ts` 装上。
- [x] 2.3 用例：起壳、连上、杀壳，断言 daemon 还在且会话锁没成孤儿。
      **等待方式必须是轮询 `daemon status` 直到条件成立，不许固定墙钟 sleep**
      —— `test/daemon-outlives-shell.test.ts`：真三层进程，壳被 `SIGKILL` 之后轮询
      心跳记录直到"又拍了一拍、又推进了一轮"，再断言 `readHealth(...).state === 'running'`
      与会话锁的持有者。每一处等待的条件都是"那件事真的发生了"。
- [x] 2.4 用例：退位窗口里旧新两个 daemon **不得同时对同一条流 append**
      （断言 jsonl 无重号）
      —— `test/handover-no-duplicate-seq.test.ts:111`，读的是盘上的字节。同文件末尾
      另立一条**会说话的红线用例**，记着"取锁之前读过一次仍然重号"这个还没堵上的口子。
- [x] 2.5 用例：会话锁、限流账本、预算、插件授信仍是一个进程一份。
      **只在 host 包内自证，不得声称覆盖 CLI**（CLI 是独立组合根，见 design §1）
      —— `test/single-executor.test.ts`，四本账各一组；文件头明写不覆盖 `@topos/cli`。
- [ ] 2.6 `session-lock.ts` 的 `owner: 'desktop-host'` 硬编码改掉（daemon 化后是假话，
      且它是内部标识，会出现在用户可见错误里）
      —— **只做完了"会出现在用户可见错误里"那一半**：`sessionBusyMessage` 已改成
      三段式、不再含 `desktop-host`。字面量本身**还在**：`src/types.ts:138`
      （`readonly owner: 'desktop-host'`）与 `src/session-lock.ts:148`，落盘的锁记录里
      仍写着这个已经不成立的主语。

## 3. 预先批准

- [x] 3.1 自动化运行**单独收窄可写集合**：只有 `workspaceRoot` + 临时区，**不含 `$HOME`**
      （不沿用 `run-driver.ts` 那份 `defaultWritableRootsFor`）
      —— `core/src/exec/sandbox.ts` 的 `narrowPolicyForAutomation`（逐字段重建，不是删一个键），
      由 `exec/policy.ts:137` 在 `preapproval !== undefined` 时启用；
      `host/test/automation/preapproval-wire.test.ts:191/213/245` 三条一起才有区分力
      （第三条证明宿主确实把主目录当额外可写根传了进去，否则前两条恒等）。
- [ ] 3.2 预批准**按 violation 类别**生效；**`delete.bulk` 一律不放行**
      —— **机制齐了，配置这一半是空的。** `security/approval.ts` 的 `isPreapprovable`
      按类别判，`delete.bulk` 由 `NEVER_PREAPPROVABLE_VIOLATION_KINDS` 两层拒
      （解析层 + 应用层），`core/test/security/preapproval.test.ts` 守着。但
      **`AutomationTask` 上没有 `allowedViolations` 这一格**，界面也没有让用户选它的
      地方，于是 `automation/dispatch.ts` 的 `preapprovalOf` 取的是**空表**——产线上
      "按类别放行"一条都走不到，边界穿越照旧全停。见「已知口子」。
- [x] 3.3 改 `loop/pipeline.ts` 的强制点（宿主今天拿不到"之后再决定"的钩子）
      —— `core/src/loop/pipeline.ts:240` 的 `applyPreapproval(outcome, gate.preapproval)`。
- [x] 3.4 宽松判据键在 `decision === 'unavailable' && cause === 'no-channel'` 上；
      用例守着 `timeout` / `send-failed` / `mismatched` **一条都不放行**
      —— `security/approval.ts` 的 `applyPreapproval` 两件事一起判（注释写明为什么
      只看 `decision` 会把宽松策略接到一条活着的通道上）；
      `core/test/security/preapproval.test.ts` 逐档守着。
- [x] 3.5 `APPROVAL_CAUSES` 新增一项区分"按预批准放行"与"人点了同意"（协议次版本）；
      `SANDBOX_MODE_SOURCES` 同样新增一项，别让 `modeSource: 'approval'` 撒谎
      —— `security/types.ts` 的 `APPROVAL_CAUSES` 末尾新增 `'preapproved'`（刻意加在末尾）；
      `exec/policy.ts:29` 的 `SANDBOX_MODE_SOURCES` 新增 `'preapproval'`，
      `policy.ts:101` 据它填 `source`。
- [x] 3.6 `approvedMode` 校验闸在**任务文档解析层**、fail-closed、未知值也拒
      （`danger-full-access` 下调用方走显式分支不进接缝，沿途无断言会响）
      —— `automation/task-doc.ts:146` 的 `readApprovedMode` 走闭集 `AUTOMATION_APPROVED_MODES`
      （不含 `danger-full-access`）；`core` 侧 `parseAutomationPreapproval` 再拒一次；
      `host/test/automation/store.test.ts:622` 两条（拒完全访问、拒未知档位）。
- [ ] 3.7 预批准文档键前缀写进 spec；**为它加一条 `CRITICAL_DIRS` 条目**；
      用例断言的是**那条目录条目存在**，不是"这次改不动"
      —— **走的是 design §3.4 给的另一条路，本条按字面没做。**
      `scope/runtime-access.ts` 的 `CRITICAL_DIRS` 是「先列先胜」，`['users']` 排在前面
      且是所有 `users/<uid>/…` 的前缀，**新加的嵌套条目永远轮不到**，是一条死规则。
      于是那里改成把自动化任务写进 `['users']` 那条的理由文本里，靠**继承**保护；
      `automation/types.ts` 文件头明写"不要再为它加一条嵌套条目"。
      用例断言的是"落点在 `users/<uid>/` 之下"（`store.test.ts:297`），不是目录条目存在。
      另：本 change 目录下**没有 `specs/`**，"写进 spec"那一半的载体是 `design.md`。
- [ ] 3.8 **变异检验**：把 3.1 的收窄去掉 → 至少一条用例红；把 3.2 的 `delete.bulk`
      例外去掉 → 至少一条用例红
      —— 相关用例里找不到任何一处变异检验的记录（本仓的惯例是把"改坏哪里、红了几条"
      写进用例文件头，如 `test/rate-limit-e2e.test.ts`、`test/single-instance-race.test.ts`）。
      没做，或者做了没留痕——两种都不算数。

## 4. 令牌与端口

- [x] 4.1 端口 + 令牌落盘的发现机制（壳不再 spawn，stdout 那条路没了）
      —— `host/src/daemon-endpoint.ts`（`<home>/daemon.json`，v2 记录，五档读法：
      missing / malformed / stale / consumed / live；陈旧那一档结构里根本没有凭据字段）。
- [x] 4.2 落点同时进 `CREDENTIAL_FILES`（挡读）与 `CRITICAL_FILES`（挡写），权限 0600
      —— `core/src/scope/runtime-access.ts` 两份清单各一条 `daemon.json`；0600 走
      `writeFileAtomic` 的 `PRIVATE_FILE_MODE`（`daemon-endpoint.ts` 刻意不复述那个数字）；
      落点不在保护清单上就拒绝写（`assertProtectedLanding`）。
- [x] 4.3 定下轮换语义：重启换不换、换了之后已连着的壳怎么办
      —— `host/src/bootstrap-credential.ts` 文件头的「完整时序」四行：起来即 `arm()` 铸一份
      （重启换）、兑一次即失效、**重铸只跟着"真的有客户端连上来过并且全部断开"走**
      （兑走了没人连上来时一份都不补，否则那次失窃再也没有一处说得出来）；已连着的壳
      用自己手里那份会话凭证，不受重铸影响。残留风险逐条写在同一段。
- [ ] 4.4 用例：一次带全部工具的运行**读不到**令牌文件
      —— **只覆盖到工具面的三条通道**：`core/test/tools/daemon-token-read.test.ts` 守着
      `Read`（含 `..` 折叠）、`Grep`（命中行被扣下）、`Glob`（不进结果）。
      **`Bash` 那条路没堵，`cat <home>/daemon.json` 照样读得到**——这是「已知口子」第一条
      明写的事实。按字面"带全部工具"这句话今天不成立。

## 5. 调度

- [x] 5.1 三种触发形态（周期 / 按间隔 / 单次）+ 可选生效区间
      —— `automation/schedule.ts` 的 `CalendarTrigger` / `IntervalTrigger` / `OnceTrigger`
      与 `EffectiveRange`；`test/automation/schedule.test.ts:53` 起九条。
      落盘形态是同一份类型（`AutomationTrigger = ScheduleTrigger`），不是第二份声明。
- [x] 5.2 **每个 tick 按墙钟重新判**，不用 `setTimeout(delta)`（Darwin 不计休眠）
      —— `evaluateSchedule` 不持有任何"还差多久"的状态；`schedule.test.ts:182`
      「语义一」四条，含"合盖八小时后醒来"。
- [x] 5.3 宽限窗：窗口后 N 秒内仍算到点，超出即错过；**跳过不补跑**并留痕
      —— `classifyElapsed` + `collectElapsed`；`schedule.test.ts:236`（语义二，含闭区间
      边界）与 `:286`（语义三，含 `MAX_MISSED_WINDOWS` 截断）；留痕落在
      `loop.ts` 的 `MISSED_DETAIL` → `claimRun(status:'skipped')`，
      `test/automation/loop.test.ts:201` 三条。
- [x] 5.4 幂等：`EventStore` 里"窗口 W 已触发"的记录就是幂等键
      （单次任务停用是 `DocStore` 上的 read-modify-write，无 CAS）
      —— `idempotencyKeyOf` 只是 (taskId, 窗口起点) 的函数；`store.ts` 的 `claimRun`
      先查后写、进程内串行；`store.test.ts:861` 四条（含并发认领只有一次赢、
      `skipped` 同样占位）。`disableExhausted` 的文档逐条说清"不会重跑"**不靠**写回停用。
- [x] 5.5 **注入墙钟 + 时区**（不只是 `TimeoutSeam`，它只表达相对毫秒），
      夏令时重复/缺失那一小时要有用例
      —— `WallClockReading`（绝对时刻 + IANA 时区）由调用方传入；
      `schedule.test.ts:426`（前拨缺失的一小时，四条）与 `:459`（回拨重复的一小时，三条），
      另有 `:498` 守着"时区由读数带入，不由进程环境决定"。
- [ ] 5.6 **变异检验**：把 5.3 的"跳过"改成"补跑" → 至少一条用例红
      —— 与 3.8 同：`schedule.test.ts` / `loop.test.ts` 里没有任何变异检验的记录。

## 6. 健康与监管

- [x] 6.1 心跳（含最后一次成功调度的墙钟）+ 一条不经主循环的存活探测
      —— `health/heartbeat.ts` 的 `markScheduled()` 推进 `lastScheduledEpochMs`，
      由 `main.ts:566`（`onRoundComplete`）真的调上了；
      `health/verdict.ts` 的 `evaluateHealth` 三样输入全是参数（心跳读数 + 墙钟 + pid 探测），
      **不经被判的那个进程**；`test/health/*.test.ts` 四份 + `test/daemon-lifecycle.test.ts:181`。
- [ ] 6.2 重启由平台自启机制承担（launchd `KeepAlive` / systemd `Restart=`）
      —— **决定做了，承担者不存在。** 壳侧 `supervise` 重启循环已退役、
      `parent-watchdog.ts` 明写"本文件不管重启"，`SupervisionKind` 也把
      `platform` / `on-demand` / `unknown` 三档建模出来并让降级在界面上看得见
      （`exitedDetail`）。但 `supervisionFromArgv` 认的 `--supervised` **今天没有任何
      调用方传**，因为 1.5/1.6 没落地——也就是说没有任何平台机制会重启它。
- [x] 6.3 **拒绝自启的用户**：daemon 由壳按需拉起，且界面上说清
      「关闭应用后定时任务不会运行」
      —— 按需拉起在 `topos-desktop/src-tauri/src/{daemon.rs,lib.rs}`（`lib.rs:373` 记着
      design §6.3）；那句后果是 `health/verdict.ts` 的 `ON_DEMAND_CONSEQUENCE`，
      只在 `supervision === 'on-demand'` 时缀在 `healthy` 那句后面，
      经 `AutomationSchedulerStatus.detail` 原样摆到「定时任务」页
      （`AutomationPane.tsx:256`，`automation-pane.test.tsx:122` 守着"界面不另编一句盖掉它"）。
- [x] 6.4 自己落一份日志文件并轮转（壳的 stderr 转发那条线断了，而强制接管留痕、
      交还锁失败、监听出错**全部只写 stderr**）
      —— `health/log.ts` 的 `createRotatingLog` + `captureStderr`，在 `main.ts` 装上；
      `test/daemon-lifecycle.test.ts:159`（写到 stderr 的同时进轮转日志）、
      `:342`（接着盘上那一份算）、`:355`（落在数据根之下）、`:447`（心跳落盘失败也有落点）。
- [ ] 6.5 接进 `topos doctor`
      —— **零命中**：`@topos/doctor` 的 `facts.ts` / `report.ts` / `node/`、
      `topos-cli/src/commands/doctor.ts`、`topos-host/src/doctor-check.ts` 里没有任何
      后台服务 / 定时任务的检查项。而多条面向用户的措辞（`verdict.ts` 的 `DIAGNOSTICS`）
      **正指着「设置 → 诊断」**——现在指过去看不到与后台服务有关的任何一行。

## 7. 存储与资源

- [x] 7.1 任务定义落用户级 `DocStore`；运行记录落 `EventStore`
      —— `automation/types.ts` 的 `automationTaskKey`（`users/<uid>/automation/tasks/<id>.json`）
      与 `automationRunsDirSegments`；`automation/store.ts` 两个面各一份；
      `store.test.ts:277`（一份人读得懂的 JSON、标识只由文件名承载）与 `:297`（落点在
      `users/<uid>/` 之下——保护名单靠继承这一条成立）。
- [x] 7.2 用例：改任务定义后历史运行记录**不被追溯改写**
      —— `store.test.ts:814`「**改了任务定义，历史运行记录仍是当时那一份**」；
      实现上 `recordOf` 把快照**重建一个对象**，不存调用方那个引用。
- [ ] 7.3 **变异检验**：让运行记录随任务定义改写 → 7.2 必须红
      —— 与 3.8 / 5.6 同：`store.test.ts` 里没有变异检验的记录。
- [x] 7.4 调度器走 `host.submitToSession` 那条路，**不自己进 driver**
      （`budget.wait()` 零调用者、`run-driver` 那句 `acquire()` 返回值被丢弃）
      —— `automation/dispatch.ts:142` 走 `host.submit(...)`（今天的方法名），排队、并发
      上限、限流全归那一侧；`loop.ts` 文件头第一条明写"本模块一个都不重做"。
      `test/automation/loop-wire.test.ts:163` 到点触发一次真运行、结局回写进运行记录。
      **括号里那两笔账没还**：`budget.wait()` 至今全仓零调用者。
- [ ] 7.5 定一条"排队超过多久算放弃"
      —— 没有这条规矩。全仓找不到任何排队放弃的时限：`loop.ts` 的
      `DEFAULT_QUIESCE_TIMEOUT_MS` 管的是收场时等在飞的落地，
      `outcome.ts` 的 `DEFAULT_OUTCOME_TTL_MS` 管的是"盯多久就不盯了"，两个都不是它。

## 8. 界面

- [x] 8.1 新主路由**「定时任务」**（不叫"任务"——顶栏已有「新建任务」）；
      逐个编辑点：`App.tsx`/`AppPanes` → `nav.ts` → `AppSidebar`（三处）→
      `AppTopbar.ROUTE_TITLES` → `live-state.ts`
      —— 五处都在：`nav.ts:17` 的 `'automation'`（连同"为什么不叫「任务」"的理由）、
      `AppTopbar.tsx:29`、`AppSidebar.tsx:190/393`、`App.tsx:244/355`、
      `live-state.ts:262`；`automation-pane.test.tsx:67` 断言这一屏挂在自己的路由视图上。
- [x] 8.2 两个页签：任务列表 · 运行记录；空态一句话 + 新建入口，**不编领域卡片**
      —— `AutomationPane.tsx:113/118` 两个页签；空态在 `:329`（一句说清下一步 + 新建入口），
      运行记录空态在 `:536`；`automation-pane.test.tsx:56/144/289` 守着。
- [x] 8.3 编辑页：名称 · 工作区（可选） · 提示词 · 模型/技能/专家 · 预批准档 ·
      触发形态 · 生效区间。**没有连接器那一栏**
      —— `AutomationEditor.tsx`：名称 `:98`、工作区（可选）`:111`、提示词 `:125`、
      模型/技能/专家 `:245`、预先批准的权限范围 `:442`、生效日期 `:485`；
      触发形态在 `AutomationSchedule.tsx`（执行频率 / 重复方式 / 间隔 / 时刻 / 执行日期）。
      "没有连接器那一栏"连同理由写在 `AutomationEditor.tsx`，
      `automation-pane.test.tsx:57` 守着。

      **8.3 的版式在本轮重做过一次**（照用户给的参照图）。字段一格没增没减，改的是摆法：

          - **两栏。** 此前是一根 900px 宽的单列，实测 **1902px 高**——保存钮在一屏半以下，
            而屏幕右边空着四百多像素。现在左栏是**这条任务要做什么**（名称与提示词，它们是
            正文），右栏是**它什么时候跑、能做什么**（时间、权限、开关，它们是正文的属性）。
            实测 1180×895，一屏装得下，**一格都没有被折叠掉**。
          - **左栏长得像一份文稿**：大字无边框的名称、铺满剩余高度的提示词、工具（工作区 /
            模型 / 技能 / 专家）收进底下一行。提示词那一格的占位语换成了**目标 / 背景 / 步骤
            三段骨架**——空白页问题不是"不知道该在这儿打字"，是"不知道该写到什么程度"。
          - **执行频率从两排压成一排五档**（每天 / 每周 / 每月 / 按间隔 / 单次）。数据上仍是
            `triggerKind` × `calendarUnit` 两层，摊平**只在控件这一层**，任务文档一个字节没变。
            理由写在 `AutomationSchedule.tsx`：两层是数据结构的形状，不是用户脑子里的形状。
          - **生效区间前面加了一个开关**。「始终生效」此前要靠两格空日期表达，而那是一个用户
            读不出结论的形态。关掉时清空两端——那正是"不设区间"的意思。
          - **空表不再先报必填。** 名称与提示词两格此前在用户敲下第一个字之前就各挂着一条红字；
            现在那一类要碰过那一格才报，**其余（越界、认不出、文档被改坏）照旧当场报**，
            保存仍然按真实的问题清单拦着。
          - **出口收进框里**：标题栏一个叉、页脚一颗「取消」，主面板顶上那颗「返回定时任务列表」
            撤掉。此前刻意只留一个出口，针对的是"两个措辞不同的出口散在两个组件里"；
            现在两者在同一个有头有脚的框内，是对话框的通用手势。
          - 文件拆成三份（`AutomationEditor` 框 / `AutomationCompose` 左栏 /
            `AutomationSettings` 右栏），`AutomationSection` 随之退役。
            界面预览在 `topos-app/automation-preview.html`（`?filled=1` 看填满那一档）。

- [ ] 8.4 桌面通知；**失败不发**
      —— **现状与本条后半句相反。** 通知那条路是既有的会话通知
      （`use-notify.ts` → `notify-policy.ts` → `notify.ts`），它的 `NotifyKind` 含
      `'failed'`、`TITLES.failed = '任务失败'`，也就是**失败照发**。而且这条路按会话
      跃迁发，与定时任务没有任何专门的接线（自动触发的会话标识是 `auto-<taskId>-<窗口>`，
      通知这一侧不认它）。要么把"失败不发"这条裁决撤掉并写明理由，要么去改
      `notify-policy.ts`——现在是两处说法不一致。
- [x] 8.5 模板是可被贡献的资产，运行时自带零个；领域无关用例守着
      —— `AutomationPane.tsx:38` 明写"没有模板区……运行时自带零个"；
      `automation-pane.test.tsx:57`「只有任务列表与运行记录——没有连接器那一栏，
      也没有模板区」，文件头点名这条撞的是本仓的领域无关铁律。
- [ ] 8.6 与 `topos-plugin-surface`（正要把 app 这批写死的导航/标签表换成插件自带清单）
      的时序说一句
      —— `design.md:322` 那两行**只是把要求重述了一遍**（"两份要说一句谁先"），
      没有给出谁先。对比 0.2 与 `topos-sandbox-consent` 的那条裁决是有结论的。

## 9. 措辞（按 `rules/user-facing-copy.md` 逐条）

- [ ] 9.1 自启询问：「登录本机后将自动启动后台服务」（原稿用了「你」，应为「您」）
      —— 全仓没有这句话，也没有自启询问这个交互——1.5/1.6 没落地，没有可问的东西。
- [ ] 9.2 需要当场批准时的运行记录，三段式：
      「本次运行需要更高的执行权限，已停止。自动化任务无法请求授权。
      请在『定时任务』中打开该任务手动运行，或降低其操作范围。」
      —— 这条记录不存在。最接近的一句在 `automation/task-doc.ts:152`，但那是
      **保存任务时**拒绝「完全访问」的解析层错误，不是一次运行停下来之后留的记录。
      而且原稿那句里的"打开该任务手动运行"指向一个**本产品没有的动作**
      （`loop.ts:198` 明写"本产品没有『立即运行一次』这条通道"），照抄会违反
      `rules/user-facing-copy.md`。这一条要重写，不是照搬。
- [ ] 9.3 错过窗口的记录要有主语：「后台服务当时未运行，本次触发已跳过」
      （原稿「因未运行而错过」读不出是谁没运行）
      —— **有主语这一半做到了、也有用例**（`loop.ts:207` 的 `MISSED_DETAIL`，
      `test/automation/loop.test.ts:245`「留下的那句话说得出主语，且不指向一个不存在的动作」），
      但**本条给的那句字面已知为假、被刻意换掉**：服务现在是在运行的，窗口错过的成因
      换成了机器休眠 / 判定拖久 / 任务刚被启用（理由写在 `loop.ts:203`）。
      更要紧的是**停机期间错过的窗口根本不进这条路**——游标在内存里，重启后为 `null`，
      `evaluateSchedule` 的规矩是"没有历史就没有错过可言"。见「已知口子」。
- [x] 9.4 `topos daemon status` 与抢锁失败的输出定稿，抢锁失败走三段式
      —— `commands/daemon.ts` 的 `statusCommand`（状态 / 进程号 / 端口 / 最近一次心跳 /
      未在运行时的下一步），`test/commands/daemon-command.test.ts:122` 四条；
      抢锁失败走 `single-instance.ts:410` 的 `singleInstanceBusyMessage`，三档各一句
      三段式（同一数据根 / 数据根不同 / 占用方不认识），`single-instance.test.ts:259` 三条。
      命令行侧另有 `remedyText` 把三段拼起来，用例守的是那三段在不在、不是字面。
- [ ] 9.5 本轮其余新增字串逐条过一遍
      —— 没有留下"逐条过了一遍"的痕迹，无法核实。至少 8.4 那条（失败照发）说明这一遍
      没有覆盖到通知那一侧。

## 已知口子

- **诊断信息导出没有体积上限。** 界面上那个 `RUN_LIMIT = 200` 只管显示，而导出那条路
  （已搬到 `src/diagnostics/`，见 `openspec/changes/topos-diagnostics-selection`）把
  **选中任务的全部运行记录**连同其中每一条内嵌的任务定义快照（含提示词全文）一并带走，
  外加**每一次运行那条会话的完整事件流**——后者比运行记录大一个量级。
  这份文件存在的**全部理由就是被用户发出来**，而那个用途对体积敏感。
  **仍然不设上限**：上限会让"少了一段"变成静默的，而那正是这份包存在理由的反面。
  已经做的是两件让它可见、可控的事：回执上报出**字节数**（用户发之前自己判断得了），
  以及导出前先勾选（此前是无条件全导）。真要再收口的话有两条路：按时间窗截断并在包里
  如实写明截断了什么，或者把重复的任务定义提出来做一次引用。**在没人真的撞上之前不做**
  ——先做等于替一个还不存在的情形猜一个策略。
- **【daemon 化亲手造出来的洞】盘上那把令牌，模型 `cat` 一下就拿到整个控制面。**
  `CREDENTIAL_FILES` 只管 `Read` / `Grep` / `Glob` 三件工具；`Bash` 那条路没堵，而
  `<home>/daemon.json` 是 0600——**挡的是别的用户，不是同一用户下的受限进程**。
  这次的后果比 `config.json` 严重一个量级：控制面含 `plugin.kernel.approve`，
  也就是**模型拿到了它自己那道授信闸的钥匙**。
  **真解法**：盘上那串换成**一次性引导凭据**，壳兑一次换成会话凭证、兑掉即失效
  （`ticket.ts` 已有现成形态）。那把"静默完全沦陷"降级成"可发现的故障"——
  模型抢先兑走的话壳当场连不上，用户看得见。
- **`isProcessAlive` 在这个包里有三份**（`session-lock.ts` / `parent-watchdog.ts` /
  `health/probe.ts`，前两处都没 export）。判定形态一致，但"这个 pid 还活着吗"
  长出三份是典型的会漂的地方。§2 顺手收编。
- **命令行仍是第二个执行者。** `topos run` 不取会话锁、不限流、不依赖 host，
  账本会分叉。这是明确认账（design §1），不是遗漏。
- **没有按任务的预算上限。** 一条周期设错的任务会安静烧光配额，且**用户自己的交互会被
  自己的定时任务排在后面**（并发上限 4），而后者用户完全看不出原因。
- **`~/.topos/capabilities/disabled.json` 与 `locks/sessions/*.json` 今天模型可写**
  （既有欠账）。会话锁在 daemon 化之后从"信噪比"升级成"跨进程互斥的唯一凭据"，
  这条欠账的分量随之变重。
- **通知没有去重与免打扰**：十条任务同时到点就是十条通知。
- **停机期间错过的窗口一条痕都不会留。** 游标（`loop.ts` 的 `cursors`）在内存里，
  一个进程一份，重启后为 `null`；而 `evaluateSchedule` 的规矩是**没有历史就没有
  "错过"可言**（`schedule.ts:589` 那行 `lastEvaluatedEpochMs ?? now - grace`）。
  于是"关机那三天漏了什么"用户**永远看不到**——运行记录上那三天是干净的，与
  "这三天没有任何窗口到点"长得一模一样。§9.3 要的那类留痕在这条路上**没有任何载体**。
  落盘游标当初被否掉的理由是"重启时刷一屏已跳过是噪音"，那个判断对**跳过不补跑**这件事
  成立，对**用户要不要知道**这件事不成立。
- **运行记录没有保留期，`claimRun` 与 `listRuns` 都是全流线性扫描。** `store.ts` 的
  `seen()` 每次认领都从头 `for await` 一遍整条流（实测约 34 µs/条），而 `listRuns`
  同样全扫且**没有分页**。先咬人的不是稳态而是**一拍之内的放大**：一条 5 分钟的任务
  跑满一年约 21 万条，单次 `claimRun` 约 7 秒；而一拍最多要为
  `MAX_MISSED_WINDOWS = 32` 个错过窗口各留一条痕 → **一拍约 234 秒**，远超
  `MISSED_TICKS_BEFORE_STALE × DAEMON_SCHEDULE_TICK_MS` 那 90 秒的 `schedule-stale` 阈值。
  **触发条件是停顿约 2.75 小时——笔记本合盖过夜就够。** 后果是一个**完全正常工作的
  服务把自己报成卡死**，而那句告警叫用户退出重开应用，重开改变不了任何事。
  界面那一侧同样贵：一年历史约 7 秒才打开一次「运行记录」。
- **进程在运行跑完之前退出，那条运行的结局永远不会落盘。** `outcome.ts` 那张盯梢表在
  内存里，进程一没就跟着没了，盘上停在 `claimed`。**这是有意的**（文件头第四条：
  补一条"失败"是在编），但它有一个没被认领的后果：界面上
  **"已提交但结局未知"与"正在运行"分不开**——两者都是一条停在 `claimed` 的记录，
  而没有任何一处说得出区别。
- **`AutomationTask` 没有 `allowedViolations` 字段**（`automation/types.ts`），界面上也
  没有让用户选它的地方，于是 `dispatch.ts` 的 `preapprovalOf` 取的是**空表**。
  也就是说 §3.2 那套"按 violation 类别放行"在产线上一条都走不到：无人值守时边界穿越
  **照旧全部停住**，与没有预批准时一字不差。这份预批准今天真正买到的只有另外两件——
  可写集合收窄（§3.1）与模式来源如实记成 `preapproval`（§3.5）。
- **宿主与命令行两侧的投影伪造告警措辞没有任何机器保证一致。**
  `topos-host/src/kernel-plugins.ts:339` 的 `fabricatedProjectionSink` 与
  `topos-cli/src/commands/runtime-plugins.ts:230` 那个内联 lambda 各写各的
  （前缀一个 `[topos-host]` 一个 `[topos]`，正文各自成文）。跨包共享一份文案常量做不到
  （包边界），而 **`FabricatedProjectionNotice` 在 `@topos/core` 的公开入口上零转出**
  （`src/index.ts` 里没有它），命令行那边连类型都只能靠结构推断——字段名漂了不会有
  任何一处报错。
- **「宿主把伪造告警的 sink 传给 `createKernelPluginRegistry`」那一行没有用例，只有目视。**
  `kernel-plugins.ts:372` 那句 `onFabricated: fabricatedProjectionSink(say)` 被删掉之后，
  降级照旧正确（守卫仍把凭空拼接的投影踢掉），**但没有任何一处说得出来**，而
  `test/kernel-plugin-wire.test.ts:294` 那三条只直接调 `fabricatedProjectionSink`，
  证不了它被接上了。命令行那一侧反而有
  （`topos-cli/test/commands/kernel-plugin-wiring.test.ts:288`）——两个组合根，只有一个守着。
- **没有 CI 门禁**（全仓既有欠账）。这一块的失败形态是"用户机器上有个后台进程行为不对"，
  比别处更难查。
