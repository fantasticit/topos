# 分期与 Wire 清单

三期，三个 worktree / 分支 / PR。二期与三期都基于一期分支（`feat/team-assignee-ref`），
在 PR 里说明依赖关系。

**TDD 一律 Red → Green → Refactor → Wire。Wire 未完成不算完成**——本仓库出过
`orphanJobsOf` 那种「有实现、有用例、有导出、全仓零调用者」的先例。

---

## 一期 · 协议与身份（分支 `feat/team-assignee-ref`）

### 1. `ExtensionAssignee.ref`（D1）

- [x] `plugin-work/src/types.ts`：`ExtensionAssignee` 增 `ref?: string`，注释写清它与
      `params` 的分工（身份 vs 参数）。
- [x] `plugin-team/src/types.ts`：`memberAssignee` 同时写 `ref` 与 `params.member`。
- [x] 用例：`memberAssignee(x).ref === memberParamsOf(...)`，**二者恒等**（钉住 D1 那份
      有意的冗余；哪天有人只改一处，这条红）。

### 2. `WorkItemView.assigneeRef`（D2）

- [x] `core/src/protocol/work.ts`：`WorkItemView` 增 `assigneeRef?: string`。
- [x] `core/src/protocol/version.ts`：`PROTOCOL_MINOR_VERSION` 22 → 23，版本说明补一条。
- [x] `plugin-work/src/publish.ts`：`workItemViewOf` 投影这一栏（空串不写）。
- [x] `core/src/protocol/work-sync.ts`（或 `diffWorkItemViews` 所在处）：**补比对**。
      漏这一步的后果整段写在 D2 里——`satisfies` 拦不住，面板那格恒空。
- [x] **端到端用例（必须有）**：一次改派 → 产出一帧带着**新** `assigneeRef` 的增量。
      这条守的是「每一层各自都有用例但整条链是断的」那个形态。
      **落点更正**：`work_update` 这条**工具**路径今天改不了派给谁——`WorkOperation.update`
      有 `assignee` 这一格，而 `UPDATE_SCHEMA` 里没有对应入参，且全仓没有任何一处写它。
      因此用例落在**所有写入的唯一出口**（`workStoreFor` 装出来的那一摞的 `apply`）上，
      两端仍然是「一次真的改派」与「一个只看事件流的消费者」。

### 3. 黑板未读游标（D3）

- [x] `plugin-team/src/blackboard.ts`（或新文件，注意 500 行）：游标读写，
      键 `{team, reader}`，值 `Record<topic, lastReadSeq>`，落 `DocStore`。
- [x] `blackboard_read` 成功后推进游标（推进到本次结果的最大 `seq`）。
- [x] 未读数派生函数（纯函数，用例主战场）。
- [x] **Wire**：未读数送到 app 侧 `TeamBoardData`（app 手里已有全部 entries 与 seq，
      只需送游标这一个数字）。
- [x] 用例：写 3 条 → 未读 3；团长读一次 → **回落到 0**；成员再写 1 条 → 未读 1。
      **「回落」这一条是这一格存在的全部理由**，必须有。

### 4. 组合根跟随

- [x] `@topos/host`、`@topos/cli` 编译通过；CLI **不做界面**。
- [x] 全量 `pnpm -r run typecheck && lint && test:coverage`。

---

## 二期 · 界面（分支 `feat/team-activity-panel`，基于一期）

### 5. 派生层先行（`team-activity-data.ts`）

- [ ] 纯函数：树 + 名册 + 黑板未读 → 面板视图模型。含短号编号（D8）、按
      `assigneeRef` 分组、分段进度、摘要句、DAG 的正反向边。
- [ ] 用例覆盖：成员一项都没有、成员项全是 `pending`、依赖成环、`assigneeRef`
      指向名册上没有的人（**fail open：照常显示，不吞**）。

### 6. 组件（D7 的六个文件）

- [ ] `TeamActivityPanel.tsx` / `TeamLeaderCard.tsx` / `TeamRoster.tsx` /
      `TeamDag.tsx` / `TeamTaskDetail.tsx` + 样式模块。
- [ ] `ActiveDock.tsx` 只判形态；无团队那条路**一个字不改**。
- [ ] 两条路共用 `data-dock-target` 与 `navigateToDockTarget` 三档降级。
- [ ] 抬头用团队展示名 + 「活动」，**不抄 dsh 品牌名**。
- [ ] 主题：颜色一个字面量都不进组件（`rules/frontend-theming.md`）。
- [ ] 措辞过 `rules/user-facing-copy.md`：不许把 `team` / `work` / `subagent` 当名词
      抛给用户；短号必与标题同现（D8）。

### 7. 交互

- [ ] DAG 悬停高亮整条依赖链、点击固定（参考图那句提示）。
- [ ] 成员卡 / 任务节点点一下 → 滚到转录对应行。
- [ ] 折叠 / 展开与现有断点逻辑一致。

### 8. 测试纪律

- [ ] **禁止断言文案与颜色**（`topos/no-presentation-assertion` 机检）——断在
      `data-*` 与结构上。
- [ ] 固定墙钟 `sleep` 不算等待。

---

## 三期 · 编排（分支 `feat/team-auto-dispatch`，基于一期）

### 9. 并发键（D4）

- [x] `plugin-work/src/gates.ts`：`busySibling` 两档分流（新的 `occupancyProblem` 是唯一
      分流点，判据只有 `ExtensionAssignee.ref` 一条）；`entryProblem` /
      `relocateProblem` / `closeParallelProblem` 三处跟着。
- [x] 拒绝正文指名道姓（"执行者「甲」此刻正在进行工作项 a（…）"），并把挡人的那一项
      经 `details.conflictingId` 机器可读地透出去。
- [x] 用例（`plugin-work/test/gates.test.ts`，21 条），四个方向各有：成员项进入、同层有
      普通项在跑 → **放行**；同一位在别处跑着 → 拒；普通项进入、同层有成员项在跑 →
      **放行**；关并行时几位在跑 → 不拒。**外加一条混合**（一个普通项 + 两位在跑 →
      不拒），它是"数的是受层锁约束的那一半"与"整条闸废掉"的分界。
      **第三个方向的期望在这一版之前写的是「拒」，那是上一轮裁决留下的化石**——
      紧接着三行之下就写着「裁决改成双向」，而双向的定义就是带 `ref` 的项**不占层锁
      的名额**；design.md 的 D4 逐字写着这个方向「新逻辑放行」，实现与用例也都是放行。
      这是全份文档里唯一一处两条裁决正面矛盾，第七轮评审查出来的。
- [x] **裁决改成双向**（评审第 1、2 条的共同根因：原来只做了「不被层锁挡」，没做
      「不占层锁的名额」）。**带 `ref` 的项完全退出层锁这个维度**，那道过滤收进
      `runningIn` 一处、三个调用方共用。单向那一版实测出两个 bug：
  - 关并行放行（"带 `ref` 的项不构成矛盾"）→ 紧接着同层普通项被拒，占位者正是刚被
    宣布不构成矛盾的那一项，拒绝理由还建议去做**刚被允许撤销的那件事**；
  - `self` 那一支的项在**根层永久饿死**——调度器让带 `ref` 的项几乎恒有一个在根层
    跑着，而根层挂不上 `parallelChildren`、挪走撞 `parent-missing`，一条出路都没有。
    它同时让 `50-work.md`（"`self` 是其中一个选项"）与 `68-team.md` 互相矛盾。
- [x] `busyMessage` 在**根层**不再建议 `parallelChildren`（那是一个挂不上去的开关），
      改成指向 `relocate.ts` 写下的那条真出路：挪进同一个父项、再在父项上放开并行，
      **并把作用域一起说**——新建的父项缺省是会话级，两个工作区级的项照着做会当场撞
      `scope-mismatch`（那次拒绝可恢复，但一句话省得掉的一轮没理由让调用方去撞）。
- [x] `50-work.md` 的限定词**改过一次**：第一版写的是「你自己动手的那些项」，而分流判据
      是 `assigneeRef !== undefined`，不是「是不是 `self`」——`subagent` / `job` / `user`
      都不带 `ref`，照样受层锁约束。同一份提示词又写着「`self` 是**其中一个选项**」，
      两段连读会让模型推出「派给子代理的几项不占层名额」，而实测第二个 `subagent` 项
      照样被 `layer-busy` 拒。现在的判据是「**还没落到某一位身上**的那些项」，并举了
      三支字面量（`self` / `job` / `user`）；抬头那句与并行那一节两处都改了。
- [x] **变异检验（六次，全部逐字节还原）**：
      ①三处判据全部改回老判据 → 红 7 条；
      ②「不看层」改成「看层」 → 第一轮只红 1 条，把 `details.conflictingId` 那条用例的
      两项**挪到不同层**之后红 2 条（**不放宽，挪到有区分力的那一层**）；
      ③把对称退出改回单向（只在关并行处过滤） → 红 3 条；
      ④根层也照着建议那个挂不上去的开关 → 红 1 条；
      ⑧`busyMessage` **无条件**返回根层那句（于是非根层也读到「根层没有父项」）→ 红 1 条。
      这一格上一轮**只做了反方向**，而正方向那条用例当时断的是
      `.toContain('parallelChildren')`——根层那句自己就含两次，对这个变异完全免疫。
      现在断的是 `.not.toContain('根层没有父项')`；
      ⑨根层那条出路不提作用域 → 红 1 条。

### 10. 自动派发（D5）

- [x] `WorkItem.hold` + `work_create` 的 `hold` 入参（**不上线**，`workItemViewOf` 无此栏）。
      **`work_update` 也加了这一格**——只给建项那一条的话 `hold` 是个上得去下不来的闩，
      而 D6 要求「开工」从模型面消失，放下来就没有别的说法了。
- [x] `auto-dispatch.ts`：去掉「只推有 `dependsOn` 的项」，换成 D5 的新判据。
      **顺带收窄了状态判据**：从 `pending | blocked` 收到 `pending`——去掉那道过滤之后，
      一条 `awaiting-user` 的受阻项会被自动推出去（`entryProblem` 对它一句话都不说），
      而"等用户拍板"正是老裁决唯一说对的半句。条件满足在树上只有一种表达
      （`resumeBlocked` 挪回 `pending`），因此这条收窄没堵掉任何真实路径。
      **它顺手堵掉的第二个洞比第一个更硬**：旧判据收 `blocked`，而 `approvalMissing`
      恰恰只在 `blocked + awaiting-approval` 这一格放行——于是旧代码会在**审批还没批
      下来**的时候把需审批的成员项推出去，而"开工前问过人没有"正是那道闸的全部意义。
- [x] 新挂点：`agent/pre-step` 上一条**运行级**拦截器（`team-auto-dispatch`，order 取
      `PLUGIN_INTERCEPTOR_ORDER_RANGE.min`），**不在 `store.apply` 里**。
      三条讲究：认自己那次运行（`payload.runId`）、成员身份下一条都不装、没工作项面
      整块不装。
- [x] 失败出口两个挂点共用，**按消息文本去重**（不是按"报过没有"）：后者会让第二种
      故障永远说不出口——专家名拼错报了一句、用户改好继续、稍后盘写不动而一个字都不报，
      现象是"团队安静地停了"。
- [x] **树没动过就整趟跳过**（评审第 5 条）：步首挂点每步都跑，而一趟派发是一次读盘
      加一轮对每一项问闸门的扫描。判据与每步注入同形（内容变没变）。两处讲究：
      只在"这一趟什么都没派出去"时才坐实指纹（派出去了的话手里那份是改之前的），
      出错时不坐实（否则一次读不动盘就让这条路自己关掉自己）。
- [x] `withStoreLock` / `awaitTerminal` / `inFlight()` 一个字不改。
- [x] 用例：判定层（三项互不依赖 → 一趟全推、`hold` 那项不动、`hold` 一撤下一趟推出去、
      受阻项不推）+ 接线层（假模型真的调四次 `work_create`，三位同时开工、带 `hold`
      的那一项停在待办）+ **拦截器那一层**（`test/auto-dispatch-interceptor.test.ts`，
      14 条）：id 就是那个导出的常量、座次在插件区间、成员那一轮一条都不装、别人那一步
      一项都不推、自己那一步照常推、连着三步不改树只读一次盘、树再变一次照常推、
      同一个故障只说一句而换一个故障再说一句、**经组合根那条挂载路径坐进链子且座次真的
      在两条探针之间**，以及第七轮补的四条（中止之后整趟不做、派出去的那一步不记指纹、
      出错的那一步不记指纹、写入被拒要说出口且不记指纹）。
- [x] **走组合根那条挂载路径真验一遍座次**（评审第 3 条）：上一版直接 `teamAgentExtension()(...)`
      再手工 `attach`，绕过了 `attachRunInterceptors` / `seatedInterceptors`——于是"id 是
      那个常量"证明的只是**扩展的返回值**，不是组合根真的把它坐进了链子。现在那一条走
      真挂载路径，并在本条 order 的前后各注册一条**探针**拦截器，各自记下自己跑的那一刻
      树长什么样：前面那条看到 `pending`、后面那条看到 `in_progress`，座次因此被行为钉死，
      而探针一个字的文案都不读。文件头同时改成**如实的替身清单**（四样：`WorkStore` /
      `MemberRegistryPool` / `AgentConfig` / `AgentExtensionContext`）——这个文件存在的
      一半理由就是"不许留一句谁都不会发现的假话"，尺子要量到自己身上。
- [x] **变异检验（五次，全部逐字节还原）**：⑤拆掉「成员身份下一条都不装」 → 红 1 条；
      ⑥拆掉「只认自己那次运行」 → 红 1 条；⑦去重改回「报过没有」 → 红 1 条；
      ⑩派发挪到 `next()` 之后（座次实际后移一格）→ 红 1 条；
      ⑪拦截器造出来了但 `attach` 什么都不挂 → 红 6 条。

### 11. 提示词（D6）

- [x] `prompts/68-team.md` 删掉「两步派活」与「要几个人同时干」两整节，重写新的一节
      （做什么 / 做到什么份上 / 派给谁 + `dependsOn` + `hold`），`in_progress` 与
      `parallelChildren` 从这一节里消失。
- [x] `team-dispatch-prompt.test.ts` 跟着换判据：新增一条「不再教模型把项推到进行中」，
      入参单子换成 `assignee / member / dependsOn / hold`。
- [x] 领域无关跳闸用例——**本包此前根本没有那一份**，按 CLAUDE.md 那条「新立一份，
      词表从既有那几份逐条搬来」新建 `plugin-team/test/domain-neutral.test.ts`，
      并把 CLAUDE.md 那张表从「六个面、七份用例」改成「七个面、八份用例」。

### 12. 第七轮评审（三个角度并行）查出来的八条

**这一轮的发现里有一条是用户按得到、且第一次按没反应的。**

- [x] **S1 · 用户按停之后自动派发还能起新成员，并把运行再拖住最多 30 分钟。**
      纯代码可达，不需要并发巧合（路径逐条写在 `auto-dispatch.ts` 文件头第 5 条与
      design 的 D5 裁决更新里）。两处一起堵：`run.signal` 判在
      **三个入口**（步首拦截器早退——早于指纹那次读盘、`pass` 开头、
      `autoDispatchReady` 每一轮循环），`MemberRegistry` 加**关停闩**
      （`cancelAll` 之后 `begin` 交出一张已中止、且不进在飞名册的票；由
      `teamAgentExtension` 松闩，因为名册按会话索引而闩的有效期到下一次运行为止）。
- [x] **S2 · 「等前置」的项恒为 `pending`，而裁决与派生层都建立在它是 `blocked` 上。**
      调查结论：`topos-team-activity` D2 的**设置那一半从来没实现**，不是被别的裁决否掉的。
      已补（`tree.ts` 的 `withDependencyBlock`），完整论证与要转达给二期的那句话写在
      design 的 D9。顺带修掉 `work_create` 回话打的是入参那一份（会说假话），以及
      `50-work.md` 那句「受阻之后的恢复要你自己做」——「等前置」这一种运行时会替它恢复。
- [x] **S3 · `pick` 用的索引比真正裁决的那道闸窄一圈。** 缝**不消除**（`applyBatch` 必须
      用全集，否则 `apply` 与重放折出两棵树），改成**说出口**：写入被拒走一条与"出错了"
      分开的通知，且**不坐实那一趟的指纹**。
- [x] **S4 · `awaitTerminal` 的「约 2 秒」是错的，且最该命中它的那条路恰好等不到终态。**
      预算改**墙钟**、轮询改**退避**，并补第三条逃生舱「在树上但已经不归刚收场的那一位」
      （判据与宿主的 `settleGuard` 同源）。**顺带**把 `runtime.ts` 那段被实测推翻的性能
      论证改成实话：闸门扫描占整趟 0.5%，真实收益是"树没变时省掉第二次 `load`"。
- [x] **S5 · `ref` 当并发键没有命名空间，而它的作用域是整个工作区。**
      `memberAssignee(team, member)`，`ref` 由 `memberRefOf` 造（唯一出处），
      `params.member` 保持裸名。裁决与要转达给二期的那条写在 design 的「D1 补」。
- [x] **S5 续 · 那把键有构造没有解析，于是格式知识没有归属。** 构造与解析一起搬进
      `src/member-ref.ts`（零运行时 import，窄入口 `@topos/plugin-team/member-ref`），
      补上 `memberOfRef`，并给格式加转义——朴素拼法在含冒号的自由文本上 round-trip
      不成立，那会让两个不同的人重新共用一把并发键。**`ref` 的具体形式从此不写在
      任何文档与用例里**，一律走这两个函数。裁决在 design 的「D1 补之补」。
- [x] **B1（实证：断言恒真）** `work-move.test.ts` 的 `expect(message).toMatch(/a|b/)`——
      父项叫 `phase`，**含字母 `a`**，那一句永远通过。标识换成不会被子串命中的三个，
      并逐项钉住 `named` 的连接形态与条数（那条路走 `reject`，`message` 是唯一出口）。
- [x] **B2（实证：变异必存活）** 两条读盘计数用例对
      `quiet = dispatched?.length === 0 ? print : undefined` → `quiet = print` 完全免疫。
      新判据换成**树到底动没动**（派出去之后把树改回原样，下一步必须重新派），
      第二条讲究（出错不记指纹）补了**写入侧**的故障夹具——此前唯一的错误夹具在 `load`
      里抛，先炸在指纹那一步、`pass` 根本没被调到。
- [x] **B3** 写入被拒的夹具补上了（同 S3），`attempted` 那套护栏不再是死代码。
- [x] **B4** 补「把正在跑的项挪进它已经在的那一层」的夹具（模型重发整份入参是常态）。
- [x] **B5** 补「空串 `ref`」的夹具，**两条一起断**：仍受层锁约束 + 不构成跨层并发键。
      只断前一条的话，一个把空串当身份的实现照样绿（那时它是被 `busyPeer('')` 挡住的）。
- [x] **B8** 补**更新路**的 `hold: 'false'` / `'true'` 夹具（此前只测过建项路）。
- [x] **注释漂移三处**：`auto-dispatch.ts` 的收敛理由（D4 之后自动派发只推带 `ref` 的项，
      它们永远走不到 `busySibling`，收敛靠的是 `claimed` + `attempted`）；
      `reclaim.ts` / `claim.ts` / `plugin-work` 的 `runtime.ts` / `work-ownership.ts`
      四处「把同层其余项一起钉死」——D4 之后成员项钉死的是**那一位**、且是全工作区范围。
- [x] **文档矛盾三处**：tasks.md §9 用例清单里「普通项进入、同层有成员项在跑 → 拒」
      （三行之下就是「裁决改成双向」，design 逐字写着「新逻辑放行」，实现也是放行）；
      条数 14 → 21；proposal 的 Scope/Approach 描述的 `WorkAssigneeContribution.refOf` /
      `.concurrencyKey` **是一个从未存在过的 API**（D1 明确否决了这条路，全仓 grep
      `concurrencyKey` 零命中）；design 里 `work-executors.ts:257` 那个行号（实际 360，
      已改成不写行号）与「D5 只说 `work_create` 增 `hold`」。
- [x] **变异检验（十四次，全部 `cp` 回原文逐字节还原，不用 `git checkout`）**：
      | 变异 | 红了几条 |
      | --- | --- |
      | S2：`withDependencyBlock` 恒返回原样 | 4 |
      | S1a：`pass` 开头那句中止判断拆掉 | 1 |
      | S1a2：步首拦截器不判中止 | 1 |
      | S1b：名册关停闩拆掉 | 1 |
      | S1c：`autoDispatchReady` 循环里不判中止 | 2 |
      | S3：`onRejected` 改成空操作 | 2 |
      | S4：第三条逃生舱恒为假 | 1（且那一条从 10ms 变成 10 秒——正是要修的那个代价） |
      | S4b：退避改回定频 | 1 |
      | S5：`memberRefOf` 返回裸成员名 | 1 |
      | B1：`named` 改成空串 | 1（**修之前是 0**） |
      | B2：`quiet` 无条件记指纹 | 3（**修之前是 0**） |
      | B4：`relocateProblem` 不排除自己 | 1（**修之前是 0**） |
      | B5：`assigneeRefOf` 不把空串当没声明 | 1（**修之前是 0**） |
      | B8：`hold` 改成 `hold as boolean` | 1（**修之前是 0**） |

---

## 已知口子（三期做完之后仍然在）

逐条见 `design.md` 末节：改派期间旧成员写回拦不住（**暴露面因三期变大**）、
短号跨会话不稳定、`hold` 不上线因此面板分不出「压着」与「没轮到」。

三期落地时新记的两条：

- **步首派发那条拦截器坐在插件区间（100），而每步注入坐在 30**——注入排在它之前。
  于是本步刚派出去的那几项，模型在**这一步**看到的仍是 `pending`，下一步才刷新。
  不为它去核心那张公示表要座位，是因为那张表是**跨包次序**的唯一出处，而这条滞后
  只影响一屏文字的新鲜度，不影响任何判定。
- **`relocateProblem` 对有 `ref` 的项恒放行**，这是推导出来的（它的冲突集合与层无关，
  一次移动一个成员都不增减），不是实测出来的。哪天 `ref` 的语义从"一次一件"变成
  别的东西，这条推导要重新做一遍。
- **步首那条拦截器挡子代理是借来的，不是设计出来的。** 团长派出去的子代理运行照样继承
  `TEAM_CONFIG_KEY`、`actor.role` 也仍是 `leader`，成员那道闸拦不住它；真正拦住它的是
  `@topos/plugin-subagent` 的 `child.ts` 把 `WORK_CONFIG_KEY` 整个剥掉，于是这里
  `store === undefined` 早退。**那是别人家的一条策略**——`child.ts` 哪天改成给子代理留
  一份工作项面，这条路就会静默地让子代理替团长派活，而本包不会有任何一处报错。
- **`ref` 的团队限定救不了同一个团队被两条会话各召集一次的情形**：两边的同名成员仍然
  共用一把并发键。那多半是**对的**（一份名册、一个人、一次一件），但这条从来没有被
  裁决过，只是恰好落在这个实现上。写在 design 的「D1 补」里。
- **老工作项的 `ref` 不会补成新格式**（记录只追加、原样落盘），因此升级前后建的同一位
  成员互不排斥。与「老工作项不会补上 `ref`」同一类。
- **派出去一项要付 5 次全量 `readState`**（指纹 1、锁内 1、`apply` 自读 1、写完再读 1、
  下一步指纹 1）。实测一次 `load` 在 200 项 / 2 万条会话事件的树上是 31.6ms。
  修它要动的是 `WorkStore` 的读缓存，不在本 change 的范围里。
- **松闩挡不住插队**：`abortCurrentRun` 之后紧接着起下一轮时，上一轮那几个还在路上的
  派发可能落在新一轮松闩之后。那时新一轮确实在跑、派出去的人也确实归它管，因此不是
  同一个坏结局；但这条差别没有任何一处会报错，写下来免得下一个人以为闩是全的。
- **`plugin-work` 的 `tools.ts` 距 `max-lines` 只剩两行**（498 / 500）。这一轮为了把 S2
  那几行塞进去，顺手压掉了三处写得散的表达。下一次往这个文件加东西必须先拆——
  按文件头自己划的那条线（定义与执行体 / 入参翻译），"把结果翻成回话"那一半
  （`describe` / `rejection`）是现成的切口。
- **`hold` 跨 `reopen` 存活**：压住 → 手动推 → 跑砸 → `reopen` 回 `pending`，`hold` 仍是
  `true`，自动派发从此一直跳过它而没有任何现象。按"它只对调度器说话、不是一道闸"这条
  定义是自洽的（`reopen` 取消的是"终结"，不是"先摆着"），但要显式改那一栏才放得下来。
  已写进 `types.ts` 的字段文档。
- **审批批复之后那一项再也进不去（`plugin-work` 的老账，不在本期修）**：审批经
  `resumeMove` 把项落回 `pending` 并清掉 `blockReason`，而 `approvalMissing` 的唯一放行
  条件是 `blocked + awaiting-approval`——于是一个 `needsApproval` 的项在获准之后反而
  被永久拒绝进入进行中。它与本期无关（本期只是不再让自动派发绕过那道闸），但这条闸
  今天有一个走不通的出口。
