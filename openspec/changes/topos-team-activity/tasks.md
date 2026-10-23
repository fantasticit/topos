## 零期 · 今天就能发（零协议变更，一处改动）

- [x] `@topos/app`：`transcript-work.ts` 的 `taskRowOf` 补取 `blocked.ref`（D3）。
      workId 早就在线上（`protocol/work.ts:139` 的 `WorkBlockedView.ref`、`publish.ts:81`
      的映射），只是这一行只取了 `kind`。

**验收**：一条「等依赖」的项，界面说得出它在等谁。

## 一期 · 地基（不动界面）

- [x] `@topos/plugin-work`：`WorkItem` 增补 `dependsOn?: readonly WorkId[]`（`types.ts`）。
- [x] `@topos/core`：`WorkItemView` 增补同名字段（`protocol/work.ts`）。
      **两处两个类型**——协议层自己声明一份工作项，理由在 `protocol/work.ts:4`。
- [x] `@topos/core`：`protocol/version.ts` 抬次版本（当前 16，`:247`），并在那块逐版本裁决
      记录里补一条。
- [x] `@topos/core`：`work-sync.ts:48` 的 `sameWorkItemView` 加上 `dependsOn` 的比较。
      **漏了它，只有依赖变化的项会被判成「没变」而不发帧**，界面永远收不到变更。
      （那份文件的注释自己写着「新增字段时必须记得改这里」，且有字段覆盖面自检。）
- [x] `@topos/plugin-work`：`tools.ts:166` 的 `createSchemaOf` 加入参。
      **不加就是零生产者**：模型没有任何路径能声明依赖，`dependsOn` 变成一个有实现、
      有用例、有导出而全仓没人写的字段（CLAUDE.md 点名的 `orphanJobsOf` 形态）。
- [x] `@topos/plugin-work`：`tree.ts` 的不变量——依赖成环（第二张图，`hasCycle` 用不上）、
      跨作用域方向、悬空标识（D1）。**`applyRescope` 那条路也要查**。
- [x] `@topos/plugin-work`：就绪判据 `readyOf`（纯函数，判据 `done`）。
- [x] `@topos/plugin-work`：`gates.ts` 的 `entryProblem` 加一道闸——前置没全 `done` 不许进
      `in_progress`。**没有这道闸，`dependsOn` 只是装饰**。
- [x] `@topos/plugin-work`：`WAIVABLE_CONSTRAINTS`（`types.ts:83`）加 `awaiting-dependency`
      一档（D1 的代价）。
- [x] `@topos/plugin-work`：把 `resumeBlocked`（`tree.ts:645`）接上——某项落 `done` 时解开
      依赖它的那些（D2）。**这条今天是零生产者**，顺手补掉。
- [x] `@topos/plugin-work`：`view.ts` 的模型可见文本带上依赖（`:177` 那条「标识必须出现在
      文本里」的纪律）。

**验收（已达成）**：`t1,t2 → t3` 建得出来（模型有入参）、查得到、就绪判据算得对；前置
没完时进 `in_progress` **与**直接置为 `done` 都被拒；t1、t2 都 `done` 时 t3 自动解开；
成环 / 跨作用域 / 悬空当场被拒；老工作项（没有 `dependsOn`）行为逐字不变。

**落地时补的三条裁决**（原清单里没有，实现时发现必须做）：

- **`gates.ts` 的 `settleProblem`**：依赖这条闸原本只管「进入进行中」，于是一次
  `pending → done` 就能跳过前置——而必经那条（`requiredProblem`）**两个状态都管**。
  更硬的理由不是对齐：前置没完就把后继记成 `done`，**是在断言一件假话**（它的输入
  根本不存在），而工作项树是要被重放、被审计的账。现在两个状态各有一道对称的闸。
- **`@topos/core` 的 `WORK_VIEW_WAIVED_CONSTRAINTS` 跟着加一档**：`publish.ts` 那个
  `satisfies WorkItemView` 是设计上就为这一刻准备的（「哪天运行时加一档而协议没跟，
  `as` 会静默把一个非法值发上线」），运行时枚举一加，不改协议这一侧当场编译不过。
  并进同一个次版本 17，不另抬一档。
- **`work_waive` 的入参从「半派生」改成全派生**：取值表本来就是从常量渲染的，但逐条
  含义与工具描述里另有**两处手抄**。加一档之后模型会看见一个没有任何说明的名字，而
  没有一处报错。改成 `Record<WaivableConstraint, string>`——**加一档少一个键当场编译
  不过**。

**分文件**：`tree.ts` 接完线是 512 有效行（上限 500），按 `depends.ts` 的先例拆出
`resume.ts`（受阻的**判定**那一半，施加仍走 `tree.ts` 的唯一入口）。现在 `tree.ts`
回到 471 行。`tools.ts` 目前 478 行，**只剩 22 行余量**，下一个往那里加东西的人得先拆。

## 二期 · 自动派发（依赖一期）

- [x] ~~**前置**：确定团队工作项挂在哪一层、由谁标 `parallelChildren`。~~
      **这条前置是写错的，实测不成立。** 团队成员的工作项**不挂在任何固定层**——由团长用
      `work_create` 建、`parentId` 模型自己填（对比 `plugin-subagent/tools.ts:166`：子代理
      才是由代码建一个 `parallelChildren: true` 的容器项）。而**提示词早就把这件事教给团长
      了**：`plugin-team/prompts/68-team.md:44` 明写「根层恒为串行……先建一个
      `parallelChildren` 为真的父项，再把几条活的 `parentId` 指过去」，且
      `test/team-dispatch-path.test.ts:134/147` 两条用例钉着正反两面。
      **教训**：这条是照 review 的提示写进清单的，而 review 与我都只翻了 `src/`，没翻
      `prompts/`——模型面的裁决住在提示词里，它和代码一样是产线的一部分。
- [x] `@topos/plugin-team`：在成员收场**之后**的位置挑一个就绪项 `update` 成 `in_progress`
      （D4）。落点是 `runtime.ts` 的 `teamAgentExtension` → `auto-dispatch.ts`，经
      `memberAwareClaim` 的新第三参 `onSettled` 在「认领到收场、交给模型之前」触发。
- [x] 四条闸：前置全 `done`（**不重写判据，直接问 `plugin-work` 的 `entryProblem`**）、
      `inFlight()` 加本趟已派出的、按存储实例的互斥锁、正文逐个前置追加 `topic=<id>`。
- [x] **落点自检**：`auto-dispatch.ts` 的 `awaitTerminal` 先等刚收场那几项真的落终态；
      用例的判据落在「执行体接手下一项那一刻 `store.load()` 拿到的那份树」上，而不是
      「最后 t1 是不是 done」——后者对一个永远落空的实现完全免疫。

**验收（已达成）**：前置齐了自动往下推；一位成员还在飞时它名下的项不被抢；被派的成员
知道去读哪个 topic；团长的显式派发仍然优先。

**实现时自己做的三条裁决**：

- **只推声明了 `dependsOn` 的项。** 一条没声明前置的待办恒为「就绪」，自动推它等于**替
  团长做了他还没做的编排决定**；而 `dependsOn` 是他自己写下的「这几项完了就该轮到它」。
- **名单外的成员不派**（那样的项在成员执行体那侧只会当场抛）。
- **「成员不许派活」这条编排权是结构性成立的，没有再加一道读 `actor.role` 的判断**：
  成员跑在自己的会话上，`pool.of(memberSessionId)` 必然是空名册，钩子一次都不会被叫到。
  加那道判断会是一行**产线不可达的死代码**。

## 三期 · 界面（依赖零期与一期；与二期互不阻塞，但先后有讲究）

- [x] **新数据源**：工作项树的一份完整投影送到界面（D5）。
      **协议一个字都没动**——帧早就在发（`publish.ts` 的 `publishingWorkStore` 先发基线再
      发项级增量），而且协议自带接收半边 `core/work-sync.ts` 的 `applyWorkDelta`，
      **全仓只有测试引用它**（又一条 `orphanJobsOf`，顺手接上）。缺的只是界面把帧折成
      `rows` 之后丢掉了全量。落点：`app/src/work-tree.ts` + `LiveState.workTrees`，与
      `transcripts` 同一个键空间并列。三条裁决：合并语义直接用协议那份（不手写第二套
      upsert）、与转录**共用同一道去重闸**（增量是相对的，一帧迟到的 `added` 会把已删的项
      凭空复活）、失步不清空（界面没有「要一份基线」的通道）。
      **半条 Wire，如实记**：写侧接线是真的，**读侧还没有消费者**——下一个消费者是面板。
- [x] 分组键：**按 D5 裁决砍掉**「每位成员各自的 n/m」与「这位成员当前在做什么」两格，
      换成**全局进度**（整棵树 `done` / 全部，不分人）。成员名一个字都没往线上加。
- [x] 浮坞升级成活动面板，四类一套卡片语法（`task | subagent | member | workflow`）。
- [x] 依赖的呈现（单前置连线 / 多前置汇合）。
- [ ] 转录卡收敛为历史——**与上面同期，不能单独做**（D6：它今天的 `upsertNamed` 正是浮坞
      的数据来源，先动它会砸掉浮坞）。
      **本轮明确不做，如实记**：D6 写的是「转录卡的收敛要与本节同期」，而面板这一步
      刻意选了**不动转录**的接法——面板把 `rows` 当第二份入参（要身份与 `workflow`
      那一档），因此 `upsertNamed` / `resetRows` 一个字都不许改，两处仍然共存。
      D6 那条「同期」说的是**在浮坞换到新数据源之前不许动转录卡**，那一半已经满足；
      「之后要不要收敛」是下一步的事，不是本轮的欠账。
- [x] 在 `openspec/changes/topos-active-dock/` 标注 **D4 与 D5 两条**被本 change 取代
      （D5 是「不摆耗时、不摆进度」，此前只提了 D4）。其中 `data-dock-target` 那条锚点裁决
      **继续有效**，不在取代范围内。
      **多标了两处**：D1 里那条藏着的成本自白（「面板只显示转录里有行的东西」——它以
      「面板只做导航」为条件，条件没了豁免就失效），以及 `specs/topos-desktop/spec.md`
      里三条对应的 MUST / MUST NOT（那份是规范正文，只改 design 会留下一条与产线相反的
      normative 语句）。

**三期落地时的四条裁决**（原清单里没有，实现时发现必须定）：

- **两个来源合成一份，按工作项标识对齐。** 树答不了「身份」（成员名与专家名刻意没上线，
  D5 裁决①），`rows` 答不了「全集」——两边各缺一半，只能合。对齐键现成：三类行的标识里
  都嵌着工作项标识（`task-<id>` / `member::<成员名>::<id>` / `subagent-<id>`，最后一条成立
  是因为 `registry.ts` 建项时 `item.id = spec.id`，而 `suite.ts` 发的 `subagent.started`
  用的是同一个 `spec.id`）。对不齐的后果是同一项在面板上出现两次。
- **两边都在时，事实以树为准、身份以行为准。** 状态、执行者取树（此刻的事实），
  图标、色调、标题取行（与转录卡同源）。反过来的形态是：一项在别处收了尾，这条会话的
  面板一直挂着它。
- **树上有、这条会话没建过行的那一档，标题直接取 `item.title`，不套 `processTitle`。**
  那个函数对 `member` 一档只认成员名，套上去会得到一句「成员」——而工作项标题恰恰是
  那一刻唯一说得出「这是件什么活」的东西。类别则由 `assignee` 派生（两套键都认，与
  `ASSIGNEE_LABELS` 同一条理由：改造之前落盘的项重放出来仍是裸值）。
- **依赖那一格在前置全 `done` 时不摆。** 面板答的是「现在该做什么」，一条已经满足的
  依赖不改变任何下一步；「当初依赖过谁」是历史，归转录（D6）。悬空的前置一律算未满足
  （D1 的 fail closed），且**解析不到标题时少说一句，不退回去摆不透明标识**。

**验收**：面板的每一格都有出处且**不受「这条会话见没见过这一项」影响**；浮坞与转录卡对
同一行给出一致的身份（`processIdentityOf` 同源）；参考图那格「0 消息」空着或换成有决策
价值的量。

**交付顺序提醒**：三期不依赖二期，但**没有二期时三期是反效果**——面板画出「t3 就绪」却
永远没人派，用户看到一个显示着「可以开始」而一直不动的节点。

## 四期 · 冷启动恢复（补「成员项没有冷启动恢复」那个口子）

**根因比记着的那一条更大。** 原来那条写的是「成员项不是 `job` 所以捞不到、没有
`lifecycleId` 所以改判据也判不出持有者」。前半条对；后半条查下去发现**全仓只有子代理
账本盖过章**（`plugin-subagent/registry.ts` 建项时写 `lifecycleId`）——后台作业也从来
没人盖过，`JobManagerOptions.lifecycleId` 收下了那个值却**一次都没读过**。也就是说
`orphanJobsOf` 在产线上**恒为空表**，一整套判定 / 回收 / 留痕 / 接线连同它们的用例，
全部在测一件不会发生的事。缺的不是调用者，是**唯一的生产者**。

- [x] `@topos/plugin-work`：新增 `claim.ts` 的 `claimingWorkStore`——一层**改写操作**的
      装饰器，把 `update status:'in_progress'` 这一条补上 `lifecycleId`。**必须是改写而
      不是"推进之后再补一次写"**：两次写之间死掉的进程会留下一条「在进行中、没有持有者」
      的记录，而那正是孤儿判定唯一判不出来的形状。
- [x] `WorkOperation.update` 增补 `lifecycleId` 字段（`types.ts`）+ `tree.ts` 的 `patchOf`
      落它。**模型面一个字都碰不到它**（`tools.ts` 的入参表里没有）：能声明就能伪造，
      而伪造它等于伪造"谁还活着"。
- [x] 判定从 `job.ts` 搬进 `reclaim.ts` 并改名 `orphanWorkOf`，判据由
      `assignee.kind === 'job'` 放宽成 `isDispatchableAssignee`（`executors.ts` 那个唯一
      原语，不列第二份种类清单）。连带 `reclaimOrphanJobs` → `reclaimOrphanWork`、
      `ReclaimedJob` → `ReclaimedWork`，留痕正文里的"该后台作业"改成"该工作项"。
- [x] `workStoreFor` 把盖章层包在**最外面**（盖章 → 发帧 → 派活）。**装配条件与
      `workAgentExtension` 是同一个**（都盯 `lifecycleId`）：只盖章不回收等于白记，
      只回收不盖章等于恒为空表。两个组合根因此一行都不用改——两边本来就在
      `WORK_CONFIG_KEY` 上给了 `lifecycleId`。

**三条裁决**：

- **`self` / `user` 不在回收范围内。** 前者是 agent 自己的循环在推它（重启后接着推得动），
  后者在等的那个人还在。收掉它们是凭空毁掉一件没出事的活。这条安全线放在**判定**里，
  不放在盖章那一侧——盖章那一侧要判就得先把那一项读回来，且立刻变成同一条判据的第二份。
- **子代理一并覆盖，且不动 `plugin-subagent` 一个字。** 它的项本来就带着 `lifecycleId`
  （建项时盖的），只是被"只认 `job`"这条判据挡在外面；判据一放宽它自己就进来了。它自带
  的 `reapOrphans` 与本条**不冲突**——那个方法**全仓零生产调用者**（`subagentAgentExtension`
  从不调它），所以在产线上子代理的孤儿此前同样一条都收不掉。**没有顺手删它**：那是
  `plugin-subagent` 自己的账，删它要连着它的用例一起判，不该塞进这一份改动。
  （**后续已删**，见下「这一期新添的账」第二条。）
- **盖章不区分「这一次进入」与「本来就在进行中」。** `dispatch.ts` 必须区分（起两次进程
  不可回滚），盖章不必：盖自己的章是幂等的。要区分就得多读一次全表，而那次读的唯一收益
  是"两个实例同写一棵树"的场景，那个场景本仓由会话锁排除。

**验收（已达成）**：一条 `memberAssignee()` 建出来的成员项，在「持有它的运行时实例已经
不在」时被判成孤儿、被回收成 `failed`、**且同层其余项因此从 `layer-busy` 里解开**
（`plugin-team/test/member-cold-start.test.ts` 先证明它当时确实被钉住，再证明回收之后
推得动）。变异检验五处全杀（不盖章 / 判定不看种类 / 判定退回只认作业 / 树上不落这个字段 /
组合根不装盖章层）。

**这一期新添的账**：

- **两个实例同写一棵树时，后一次推进会把持有者改成自己**，前一个实例的项因此漏判。
  本仓由会话锁排除这个场景，真要收口得引入代次凭据（与「改派期间旧成员的写回拦不住」
  同一把钥匙）。
- [x] ~~**`JobManagerOptions.lifecycleId` 仍然是一个没人读的必填项。**~~ **已摘。**
      连同调用点：`host/work-executors.ts` 的 `WorkRuntimeInput.lifecycleId` 与
      `host/work-runtime.ts` 的传参那一行（命令行那边本来就不建作业管理器，一个字没改）。
      **佐证在 `plugin-work/test/claim.test.ts`**：新加一条「后台作业项同样在这一层盖章」
      ——盖章与执行者的种类无关，作业项走的是与成员、子代理**同一层**，摘掉那个字段
      一件事都没丢。变异检验：`claim.ts` 不盖章 → 该节 5 条红。
- [x] ~~**`SubagentRegistry.reapOrphans` 仍然零生产调用者。**~~ **已删**（连同 `reapOn`）。
      **先验证再删**：`plugin-subagent/test/registry.test.ts` 的「孤儿」一节改走
      `plugin-work` 的 `reclaimOrphanWork`，一个本包方法都不碰——子代理项是
      `extension` 信封、建项时就盖了 `lifecycleId`，判据放宽之后它自己就落进通用那条路，
      祖先记 `failed`、后代由终态不变量级联，留痕带 `ORPHAN_RECLAIM_MARKER`。
      两处变异都杀得死：判定退回只认 `job` → 「被通用回收路收走并留痕」红；
      判定不比对持有者 → 「自己实例在飞的子代理不是孤儿」红。
      **`orphans()` 留着**：它是只读查询（没有第二份**写**路径），且是本包对外说得清
      「谁判得出是孤儿」的那一面。

## 已知口子（如实记，不假装解决了）

- [x] ~~**改派期间旧成员的写回拦不住。**~~ **已修，且没有引入代次凭据**——原判断成立：
      需要的只是**把既有的那道闸接到漏掉的路上**。`settleMember`（`work-ownership.ts` 的
      `settleGuard`）写回前过闸、不归它就不写树；`postToBoard` 不归它就**换主题**
      （`w1` → `w1#superseded`）并在正文说明。判定一律问 `plugin-team` 的 `authorize`，
      没写第二份归属判断——顺带白拿了「作业项归属由父项推导」那条（手写必漏）。
      **补了一条豁免**：「树上没有这一项」按「还是它的」处理，不按「被改派了」。工具面把
      这两件事判成同一个答案是对的（模型可以改道重试），**收尾路上后果相反**——那时该说
      「这份结局没有地方可写」，说成「已改派给别人」会让用户去找一个不存在的负责人。
- [x] ~~**自动派发没有安全的回滚边界。**~~ **已修（`rollbackStalled`）。**
      原以为能靠孤儿回收兜住，**核对下来兜不住**：`claim.ts` 的盖章发生在「进入进行中」
      那一刻、盖的就是当前进程，所以**本进程活着的整段时间里那条项永远不算孤儿**，回收只在
      重启后跑；而这个洞恰恰发生在进程还活着的时候，那一项会靠 `busySibling` 把同层钉死到
      重启为止。
      **记 `failed` 不是退回 `pending`**：退回会变成转不停的圈——自动派发每次有成员收场就
      重挑，而起不来的成因基本是稳定的（专家名对不上、装配没就绪）。
      **三问替代代次凭据**：还在飞吗（`inFlight()`）· 还在进行中吗 · 执行者还是同一个吗
      （细到成员名，不只是派发键）。触发点两处，其中一处是**本仓实测踩过**的那种：
      成员执行体里 `experts === undefined` 那条是 `return` 不是 `throw`，注册表因此认为
      「起来了」，`onStalled` 一次都不会被叫到。

- **仍然需要代次凭据的只剩一种**（未引入，按 proposal 的裁决停手）：同一条项被重开、再次
  进入 `in_progress`、派给**同一个**成员，而上一次尝试的运行还活着——那时两次尝试在树上
  完全同形，`settleGuard` 分不开。**伤害有界**：`createWorkSettler` 的幂等分支保证先落盘的
  说了算，后到的报 `already-settled`，最坏是旧尝试的结果压过新的。
  **纯粹的「A→B→又改回 A」不在此列**——改派不触发重新派发（`dispatch.ts` 只认「这一次
  进入」），那时根本没有第二次运行。
- **成员收场的两帧事件仍可能来自已被改派的旧成员**（`member.ts` 的 `memberStatusEvent` /
  `memberReportEvent`）。查下来**不构成冒充**：转录行的归一键是
  `member::<成员>::<工作项>`，A 与 B 各自一行、互不覆盖，A 的帧陈述的是关于 A 的事实。
  真正的冒充只发生在黑板上（`TeamBoard.tsx` 按 `topic` 把留言归到当前负责人名下），
  而那条已经由换主题堵上。要在帧上标注「这次不算数」只有两条路：给 `member.status` 加协议
  字段（要走协议增补），或塞进 `reason`——而 `memberWakeupTextOf` 会把 `reason` 渲染成
  「它没有正常收尾」，对一个 `completed` 的成员那是句假话。**因此留着。**
- [x] ~~**成员项没有冷启动恢复。**~~ **已修**（见下「四期」）。
- **收场唤醒进程重启即丢。** 通知躺在 `member-registry.ts` 的 `ctx.pending` 里，
  `claimSettled` 一次 `splice` 取走。事实本身还在树上（工作项是终态），所以严重度中等；
  dsh 的 `deliveredAt` / `readAt` 租约解决的正是「送到没有、能不能重投」。
- **自动派发的锁只到存储实例这一层。** 按 `workStoreFor` 的实例索引，跨运行、跨会话各有
  自己的实例，那一层由 `apply` 的原子性与闸门兜底——最坏是一次派发落空，不是两个成员抢到
  同一项。真正收口要一把**跨运行的树级锁**（dsh 的 `withTeamLock` 是那个形状），那属于
  `plugin-work` 的基础语义，不该顺手改。
- **`awaitTerminal` 是轮询**（5ms tick、约 2 秒预算）。只能轮询是因为终态写回在宿主的
  `settleMember` 里，`plugin-team` 够不着一个「写完了」的信号。结构上的解法是让
  `plugin-work` 出一个「某项落终态」的钩子（与 `dispatchingWorkStore` 对称的另一半），
  那要动组合根。**等不到时照样跑一遍派发**——那次等待是优化不是安全前提，闸门在写入
  那一刻仍然拦着。
- **自动派发的公平性未定义。** 多个成员同时空闲、多个项同时就绪时谁先拿到哪一个，本
  change 不规定。真出现争抢再定，别提前发明一套优先级。

### 面板这一侧的口子（三期收尾时记）

- **历史会话打开后，面板是空的——因为回放一帧 `work.delta` 都不发。**
  `core/session/replay.ts` 产出的帧只有 `run.started` / `notice` / `tool.started` /
  `tool.finished` / `message.delta` / `message.end` / `run.finished`；工作项相关的会话事件
  撞上第 87 行那个逃生舱，被降成一条 `message` 等于事件名的 `notice`。
  **这不是本 change 引入的**，但它把三期的立论削掉一半：「长运行与跨会话是面板存在的理由」
  对**宿主重启之后的历史会话**不成立，而本仓有三处注释当它已经兑现。
  真要补，是在回放里补一条从工作项事件重建 `work.delta` 的通路（协议增补不必，
  `applyWorkDelta` 已经在协议里），属 `@topos/core` 的活，不在本 change 的 Scope 里。
- **清单卡上「等待某一项」只说得出同一份清单里的名字。** `TaskListCard` 手里只有它自己
  那一组行；被等的那一项若由成员卡代表、或落在转录的另一段，标签退回泛称「等待依赖」。
  **这是有意的降级**（用例钉着），要让这一档也说出名字得把全量 `rows` 从 `AppTranscript.tsx`
  传下去。**标识一个字都不上屏**——退回泛称也不退回 `w-xxxx`。
- **一次没查清的偶发红。** `plugin-team/test/member-cold-start.test.ts` 的「盘上说得出是哪个
  实例在跑它」红过一次（`expected undefined to be 'life-now'`），随后 15 次未复现，
  **根因未定位**。按仓规该走 `systematic-debugging`，现在只是记着，不算已解决。

### 复审补记（第二轮独立复审抓出来的）

- **同一件东西有三个名字。** `control/rules/user-facing-copy.md` 的术语表规定对用户说「工作项」，
  而转录里那张卡叫「任务列表」
  （`process-names.ts` 的 `TASK_LIST_LABEL`），会话回放条目那一格叫「任务清单」
  （`session-replay-view.ts` 的 `REPLAY_ENTRY_LABELS`）。`control/rules/user-facing-copy.md`
  的术语表要求一件东西只有一个名字。**本 change 没有统一它**——两处都不是本轮改动的
  范围，且改名要连着回放那一侧的用例一起动。
- **本 change 第一个提交与第二个提交之间落盘的老工作项，`detail` 里还带着机器指令。**
  （**不写提交号**：这条记账经历过一次 rebase，写死的 SHA 当场就悬空了。）那一版的
  `detailWith` 把「按 `topic=…` 去黑板取」写进过工作项正文，而 `taskOf` 是
  `title + detail`——那些已落盘的项**下次起跑时照样会把这段话画到团队看板上**。
  没有写迁移。如实说：两个提交同日、未发版，实际受影响的窗口极窄，可能是零；
  但「窗口很窄」不等于「没有」。
- **`workTitleOf` 那条已修，不再是口子。** 它此前在成员报告之后返回的是结论正文而不是
  标题（回查取到 `"结论：三条，其一……"`），由工具卡摘要与受阻标签原样上屏。现在标题在
  起手那一帧另存为 `GuiRow.workTitle`，后续任何一帧都不覆盖；用例见
  `topos-app/test/work-title-lookup.test.ts`。**因此「把全量 `rows` 传下去」那一步现在
  是安全的**——那条口子写的是「有意的降级」，没写过安全性顾虑；这里要说的是：
  此前拦着那一步的**技术障碍**（回查会取到结论正文）已经不在了。

### 第三轮复审补记

- **`mergedFields` 里那行 `workTitle: existing?.workTitle` 杀不死。** 两个投影文件同时
  把它改成 `undefined`，`topos-app` 全包一条都不红——因为 `upsertNamed` 是展开合并
  （`{ ...旧, ...新 }`），而 `workTitle` 缺席时那个键根本不写进新对象，旧值自然留着。
  **双保险不是错，但如实记**：这一处**没有用例守着，也写不出守得住它的用例**——
  两条路的可观测结果完全相同（与 `plugin-work/runtime.ts` 里盖章层位置那条同一档）。

- **`messageOf` 的非 `Error` 分支全包零守护。** 那条「把诊断信息带上了」的用例只喂
  `new Error(...)`；把 `messageOf` 的 `String(error)` 那一支改成返回空串，全包一条不红——
  于是一次 `throw '字符串'` 或 `reject(undefined)` 会让这条通知失去唯一的诊断线索。
  **不是本 change 引入的**（`messageOf` 早就在），这里只是记账。
