## D1 · `ExtensionAssignee.ref`：身份与参数在**类型上**分开

**不整包透传 `params`，也不新造一张注册表。** `ExtensionAssignee` 增一栏：

```ts
// plugin-work/src/types.ts
interface ExtensionAssignee {
  readonly kind: 'extension';
  readonly extKind: string;
  /**
   * 这一支执行者的**实例身份**：成员名、作业别名这一类。**它上线。**
   * 与 `params` 分开不是洁癖——协议那条「执行者的参数不上线」的裁决因此
   * 一个字都不用改，被上线的是身份，不是参数。
   */
  readonly ref?: string;
  readonly params: Record<string, unknown>;
}
```

**为什么是类型上的一栏，而不是 `params` 里的一个约定键。** `params` 是
`Record<string, unknown>`，约定键没有任何一层拦得住写错；而 `publish.ts` 与 `gates.ts`
两处都要读它——一个拼错的 `params.rev` 在两处各自静默退化成"没有身份"，
没有一处会报错。做成字段，写错当场编译不过。

**为什么不挂在 `WorkAssigneeContribution`（`tools.ts:54`）上。** 那是**工具面**的贡献，
而 `publish.ts` 的 `workItemViewOf` 与 `gates.ts` 的 `busySibling` 都在存储/投影面，
手里没有贡献表。要么把贡献表一路穿到两处（多两个装配参数、多两处忘了传的机会），
要么让执行者信封自己带着它。**信封自己带着**——`dispatchKeyOf` 已经是这么做的先例。

`memberAssignee` 是唯一的构造处（`plugin-team/types.ts:118`），改一处即全仓生效：

```ts
return { kind: 'extension', extKind: MEMBER_ASSIGNEE_KIND, ref: member, params: { member } };
```

**`params.member` 保留、不删**：`memberParamsOf` 是编排权判定的支点（`authority.ts`），
它逐字段校验类型而不是 `as`——那条纪律不该为省一个字段而放弃。两处冗余是**有意的**，
且由一条用例钉住二者恒等。

## D2 · `WorkItemView.assigneeRef`：线上多一栏，不多一类

协议次版本 22 → 23。`WorkItemView` 增 `assigneeRef?: string`，投影里一行：

```ts
...(item.assignee.kind === 'extension' && item.assignee.ref !== undefined
  ? { assigneeRef: item.assignee.ref }
  : {}),
```

**命名跟 `WorkBlockedView.ref` 同一条习惯**：可定位的不透明标识。界面认得出就用它分组，
认不出就当没有——与 `assignee` 本身「不透明分类字符串」的处置一致，**不需要消费者按它分支**。

**`diffWorkItemViews` 必须跟着加比对**。`topos-team-activity` 在这里翻过一次车：
`dependsOn` 漏了比对函数，`satisfies` 拦不住（可选字段少一个照样满足），
结果是**面板那格恒空而每一层各自都有用例**。本 change 的验收里因此有一条端到端的：
**一条改派（`work_update` 换 assignee）必须产出一帧带着新 `assigneeRef` 的增量。**

**空串不写**：与 `dependsOn` 空表不写同一条理由，两种表示法混着发只会换来一帧假增量。

## D3 · 黑板未读：只追加的流 + 一个可变的游标

黑板是 `EventStore`（只追加、`seq` 单调，`blackboard.ts:76` 的 `PostedEntry.seq`），
游标是「读到哪儿」——**那正是 `DocStore` 的用途**（可变的具名小文档、原子写）。
两个存储面各司其职，**不合并**：把游标写进只追加流，就得靠"最后一条"来重建当前值，
而那正是只追加流最不擅长的查询。

- 键：`{team, reader}`，值：`Record<topic, lastReadSeq>`。`reader` 取 `TeamActor`——
  成员也读黑板，一份全团共用的游标会让团长的未读被成员的读取清掉。
- `blackboard_read` 成功后推进（推进到本次结果里的最大 `seq`）。
- 未读数 = 该读者在各 topic 上 `seq >` 游标的条数之和。

**上线走已有那条通路**：app 手里已经有全部 entries（含 `seq`，`team-board-data.ts`），
因此**只需要把游标这一个数字送上去**，不需要为未读数新造一类事件。

**参考图那格因此有了诚实的对应物**，`topos-team-activity` D5 把它空着的理由
（「只增不减的计数器答不了『现在该做什么』」）就此不再成立——本 change 里它会回落。

## D4 · 并发单位是**人**，不是层

`gates.ts:61` 的 `busySibling` 是为**流程步骤**设计的串行语义（同层只能一项 `in_progress`，
放开要在父项标 `parallelChildren`）。成员项的并发单位是**人**——dsh 的约束就是
"一个成员一次一件"，而成员项散在树的各处，团长可能把它们挂在不同父项下。

**判据改成两档，靠 `ref` 分流**：

1. 候选项的执行者**有 `ref`**（今天只有成员项）：只与**同 `ref` 的在跑项**冲突，
   **不看层**。拒绝理由指名道姓说清那个人此刻在跑哪一项。
2. 没有 `ref`：**一个字不变**，走今天的 `busySibling`。

**两个方向的行为差，逐条说清**（这是本 change 唯一动 `plugin-work` 核心语义的地方）：

- **成员项进入、同层有普通项在跑** → 老逻辑拒、新逻辑放行。**这正是要的**：
  三个人并行不再需要团长先建并行容器。
- **普通项进入、同层有成员项在跑** → 两边都拒（普通项没有 `ref`，走老逻辑）。
  **行为不变**，非团队场景一个字不变。

**顺序约束不会因此丢**：`requiredProblem`（必经）与 `dependsOn`（前置）都与层锁分开判
（`gates.ts:287` 明写「必经排在并行之后判」）。表达"这几步要按顺序"的正确工具是那两个，
不是层锁——层锁只是它今天恰好兼着的一职。

**三处跟着改**：`entryProblem`（进入）、`relocateProblem`（挪进一层）、
`closeParallelProblem`（关并行）。第三处对有 `ref` 的项恒不适用（它压根不看层），
要有一条用例钉住"关掉并行不会因为几个成员在跑而被拒"。

**变异检验在这一条上必须做足**：把新判据改回老判据、把「不看层」改成「看层」，
各跑一遍，如实记录红了几条。

## D5 · 自动派发：缺省即开工，压着要显式说

去掉 `auto-dispatch.ts:154` 那条「只推有 `dependsOn` 声明的项」。**新判据**：
派给成员（`ref` 认得出）、过得了 `entryProblem`、且那个人此刻不忙的项，**一律推**。

原判据的理由（「一个没声明前置的待办恒为就绪，自动推等于替团长做了他还没做的编排决定」）
**反过来才对**：`work_create` 带上 `assignee: member` 这个动作本身就是编排意图，
再要求一次 `work_update` 是让模型替运行时记账。

**团长要"先摆好再一起开工"，说一句就行**：`work_create` 增 `hold?: boolean`，
落成 `WorkItem.hold`。**不上线**——参考图没有这一格，多一栏就多一次协议变更。
`hold` 的项自动派发一律跳过，团长手动 `work_update` 仍然推得动它。

**派发时机从「成员收场后」扩展到「树变动后」**。今天只挂在 `MemberSettledHook`
（`runtime.ts:422`），于是团长建完三项仍要等第一个人收场才轮得到第二个。
新挂点在**团长这一轮工具调用返回之后**，不在 `store.apply` 里面——
在 apply 里递归派发会让一次写入变成一串写入，而 `withStoreLock` 罩不住重入。

**`withStoreLock`、`awaitTerminal`、`inFlight()` 三道闸一个字不改**：它们各自答的问题
本 change 一个都没变。

## D6 · 提示词：删掉两整节

`prompts/68-team.md` 的「怎么把一件事派出去」两步法与「要几个人同时干」整节，
**是这套设计不顺手的自白书**。D4 与 D5 落地之后它们描述的事实不再成立，必须同期删。

新的那一节只说三件事：建项时说清做什么、做到什么份上、派给谁；要按顺序就写 `dependsOn`；
要压着不开工就带 `hold`。**「开工」这个概念从模型面消失**——那是运行时的事。

`64-team-admin.md` 不动。

## D7 · 面板双形态：接缝在 `ActiveDock`，不在调用点

`ActiveDock` 今天既做派生又做渲染。改成它只判形态：

- 当前会话带着团队（`SummonPort.summoned.kind === 'team'`）→ `TeamActivityPanel`；
- 否则 → 现有的 `DockRow` 列表，**一个字不改**。

两条路共用 `data-dock-target` 锚点与那条三档降级的滚动逻辑（`navigateToDockTarget`）——
那条裁决继续有效，参考图里点一个成员/任务同样要能滚到转录对应行。

**静态那半不需要新协议**（本 change 核实过的最重要一条事实）：
`topos-host/src/summon.ts:60` 的 `SummonMemberListing` 已有 `id / displayName / profession /
role / avatar`，`useSummon` 的 `teams` 里就带着，`summoned` 说得出当前带的是哪个团。
面板要做的是把它与工作项树按 `assigneeRef` 对起来。

**拆文件**（`max-lines` 500 卡死，参考图的量一定爆）：

```
TeamActivityPanel.tsx    骨架 + 抬头统计
TeamLeaderCard.tsx       队长卡
TeamRoster.tsx           树线成员名册
TeamDag.tsx              依赖图 + 悬停高亮 + 点击固定
TeamTaskDetail.tsx       选中任务详情
team-activity-data.ts    派生层（纯函数，用例主战场）
```

**抬头不抄 dsh 的品牌名。** 参考图写「AgentTeams 活动」；这里用这个团队自己的展示名
（`SummonCard.displayName`）+「活动」。抄一个别家产品名进抬头是不用讨论的错。

## D8 · 短号 `t1 / t2 / t3`：派生的可读物，不是标识

参考图里任务叫 `t1` / `t2` / `t3`。topos 的 `workId` 是**不透明串**，摆给用户看正是这个
仓库修过两次的毛病（`process-names.ts` 的 `PROCESS_KIND_LABELS` 上方记着两次实测原话）。

**裁决：派生一个会话内短号**，`t` + 树序序号（树序即落盘顺序，新项追加在末尾，
因此已有项的号不变）。**两条硬约束**：

1. **只在面板内部用**，不进任何模型请求、不进任何事件、不落盘。
2. **永远与标题同时出现**——参考图的 DAG 节点正是「t1 + 性能维度分析最近…」两行。
   单独出现的短号就退回成了一个不透明标识。

**这条区别要写进注释**：短号是派生的可读物，禁令没有被放宽。下一个人照着放行一个真标识，
是这份裁决没写清楚的错。

## 已知口子（本 change 不修，如实记）

- **改派期间旧成员的写回拦不住**：`work-executors.ts:257` 的 `settleMember` 直连
  `store.apply`，不过编排权那道闸（`topos-team-activity` proposal 已记）。D5 让自动派发更
  频繁，这条的暴露面因此**变大**。不引入代次凭据的判断不变，但暴露面变大这件事要说出口。
- **短号在跨会话时不稳定**：它按当前树序算，而工作区级的项在另一条会话里树序可能不同。
  面板是会话内的视图，可接受；哪天要在两条会话间引用同一项，得换成别的东西。
- **`hold` 不上线**，因此面板分不出「团长压着」与「还没轮到」。参考图没有这一格。
- **推进游标失败被吞掉**（一期落地时新记的）。`blackboard_read` 记不下已读位置时，
  这次读取照常交付，游标停在原地——症状是**未读数不回落**。抛出去的代价更大：模型会
  重读、重记、再失败，一个只影响未读提示的写入把黑板的唯一读路打成死循环；而走通知
  那条路也不成立，用户对此**没有任何可执行的动作**（`rules/user-facing-copy.md` 要求
  第三段指得到、点得着）。真正的出路是**工具层的诊断出口**——它今天不存在
  （`Tool.execute` 手里只有 `ToolContext`，没有事件汇）。有了之后应当改成往那里报一条。
- **模型改不了「派给谁」**（一期核实出来的事实，不是本 change 造成的）。
  `WorkOperation.update` 有 `assignee` 这一格，但 `UPDATE_SCHEMA` 里没有对应入参，
  且**全仓没有任何一处写它**。因此 tasks.md 一期第 2 节那句「一次 `work_update` 改派」
  在今天的工具面上不成立，端到端用例改落在 `WorkStore.apply` 这个唯一写入出口上。
  三期的自动派发会不会需要一条真正的改派路径，到那时再定。
