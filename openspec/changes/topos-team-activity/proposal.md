## Why

用户给了一张参考图（`dsh-agent-teams` 的活动面板）：团队名 + 「3 成员 0/3 完成」、队长卡、
分段总进度条、一句摘要「t3 等待前置，其余已开工」、带树线的成员名册（每位的当前任务与
n/m）、任务依赖图、选中任务详情。**一屏之内答完了「这个团队现在到哪一步」。**

topos 今天答不出这句话。三层原因，越往下越硬。

### 第一层：转录卡兼着两职

工作项、成员、子代理这几张卡在转录里是**归一**的（`transcript-rows.ts` 的 `upsertNamed`：
同一项只有一行，原地更新）。于是同一张卡既当**历史**（这一轮当时发生了什么）又当**现状**
（它现在怎么样了）。`topos-active-dock` 记录的正是这个矛盾的一半：那一行留在它第一次出现
的位置，而视口跟着新消息走。

### 第二层：依赖**声明不出来**，不只是"只能有一个"

这一层此前被说成「`blockedBy` 是单个」——**那是错的，`WorkItem` 上没有 `blockedBy` 字段**。
真相更硬：

- 唯一表达依赖的地方是 `WorkItem.blockReason`（`plugin-work/types.ts:154`）的
  `{ kind: 'awaiting-dependency', workId }`（`:57`）——**单个** workId。
- 而 `tree.ts:143-148` 的 `coherenceProblem` 是**双向**强制的：`blocked` 必有原因，
  **非 `blocked` 不得携带原因**（`types.ts:153` 明写「离开该状态时必须一并清掉，留着就是
  一条过期的谎话」）。

两条合起来的后果是：**一个 `pending` 项根本表达不出「我要等谁」**，而且一旦解除受阻，
那条声明当场被抹掉。topos 缺的不是「多前置」，是**连一份静态的依赖声明都存不住**。

顺带三件相关的事实，改之前必须知道：

- **`blockedBy` 这个名字在本仓已经被占用两次**，且都不是这个意思：
  `plugin-work/types.ts:355` 的 `WorkRejectionDetails.blockedBy` 是 `layer-busy` 那条**拒绝**的
  细节（「正占着这一层的那一项」，消费者是 `tools.ts:387`）；`topos-host/src/host-capabilities.ts`
  的 `blockedBy` 是**能力块**依赖。新字段不许叫这个名字。
- **解开依赖的通路有实现、没人调**：`tree.ts:623` 的 `findBlockedBy` 与 `:645` 的
  `resumeBlocked` 支持 `awaiting-dependency`，全仓只有 `test/tree.test.ts` 引用。
  也就是说**今天一条「等依赖」的项永远不会自动解开**——这是本 change 顺手要补的口子，
  且它与新字段无关。
- **同类约束已经裁决过一次**：`gates.ts:80` 的 `requiredBlocker` 判的是必经项**是否 `done`**，
  理由写在 `:82`：「『必经』说的是『必须完成』，不是『必须收尾』」。新的依赖判据**必须与它
  同一套语义**，否则同一个仓库里两条同类约束给出两个答案。

### 第三层：面板要断言事实，而转录行不是事实的全集

`transcript-work.ts:26-47` 的 `resetRows` 明写「没见过的项不建行」，理由记在注释里
（否则「新的对话里展示着别处没做完的任务」）。所以 `TranscriptState.rows` **不是**工作项树的
完整投影——它是这一条会话见过的那部分。

拿它算 n/m 会**分母缺项**（面板说 0/3，树上是 7 项），画 DAG 会**悬空边**。
`dsh` 恰恰把这件事做对了：`snapshot.ts` 的模块注释写着它读的是磁盘上的 team 文件
（_the truth source_），"so the panel always reflects the on-disk state"。

## Intent

**把「现在到哪一步」做成一等公民，并给它补上地基。** 四件事，可分期：

0. **今天就能发**：界面把「等的是谁」显示出来（数据早就在线上，只是投影漏取）。
1. **协议地基**：工作项能声明一组前置（`dependsOn`），语义与既有的 `required` 统一。
2. **调度**：前置齐了自动往下推，而不是等团长再问一次。
3. **界面**：转录卡与浮坞分工，且浮坞读**工作项树**而不是渲染流。

## Scope

- `@topos/core`：`WorkItemView` 增补 `dependsOn`（`protocol/work.ts`，抬次版本）。
  **注意是 `WorkItemView` 不是 `WorkItem`**——协议层自己声明一份工作项，理由写在
  `protocol/work.ts:4`。两处两个类型，都要改。
- `@topos/plugin-work`：`WorkItem.dependsOn`、就绪判据、入参、闸、解除通路、模型可见文本。
- `@topos/plugin-team`：自动派发的那一次 `update`。
- `@topos/app`：零期的 `blocked.ref`；三期的面板与它的新数据源。

**不动的**：黑板机制、成员编排权（`authority.ts`）、子代理的上下文防火墙。

## Approach

### 一、`dependsOn` 是声明，判据跟 `gates.ts` 统一

```ts
// plugin-work/src/types.ts —— 运行时那一份
interface WorkItem {
  /** 声明：按设计要等哪几项全部 `done`。建项时就定，不随状态被抹掉。 */
  readonly dependsOn?: readonly WorkId[];
}
```

**判据是 `done`，不是「终态」**（D1）。与 `gates.ts:80` 的 `requiredBlocker` 逐字同义，
也与来源一致——`dsh` 的 `state.ts:96-99` 同样是 `status !== 'completed'`。
代价是需要第三条可豁免约束（`WAIVABLE_CONSTRAINTS` 今天只有 `required` 与 `open-children`），
这笔代价写在 D1 里，不靠放宽判据绕过。

**它与 `blockReason` 的关系由 D2 裁决**：`dependsOn` 是不随状态消失的声明，
`blockReason` 仍是「此刻卡在谁」的运行时事实，由前者驱动——顺手把 `resumeBlocked`
那条零生产者的通路接上。

### 二、自动派发**几乎不用新写**，因为派发机制已经在了

`dispatch.ts:64` 的 `dispatchingWorkStore` 已经做到「任何项**进入** `in_progress` 就交给
执行体」，而且把「先掐后派」「不因派活失败改写落盘结果」都裁决好了。

所以二期真正要写的只有一句话：**挑一个就绪项，把它 `update` 成 `in_progress`**。
派发、级联、失败出口全都免费。

**挂点不是 `member-claim.ts`**（此前的提案写错了）。三条硬约束：它的签名
（`member-claim.ts:66`）拿不到 `WorkStore`；`base()` 非空时整条分支直接 return——用户在成员
收场那一刻说了句话就不派了，而团长与用户对话是常态；更要命的是**时序**：`ticket.settle`
是成员 `finally` 的最后一句（`member.ts:488`），而工作项终态写回还要再过一次
`.then` + `await store.load()`（`topos-host/src/work-executors.ts:257` → `settle.ts`）——
认领源醒来那一刻，刚收场那一项在树上**仍是 `in_progress`**，它的后继算出来永远不就绪。

正确的挂点与四条闸见 D4。

### 三、面板读工作项树，不读渲染流

这一条推翻 `topos-active-dock` 的 D4（「导航，不是第二份渲染」）**与 D5**（「不摆耗时、
不摆进度」）——两条都要在那份 change 里标注被本 change 取代。

**原裁决的理由要正面回应，而且不能只回应一半。** 它写的是「两处渲染必然漂移，两处都
看起来正常」。这次的两处从定义上就该不同（转录卡=当时、浮坞=现在），所以「重复渲染」
那条不成立。

**但它还有一条更要命的、藏在 D1 里的成本自白**：

> 代价：面板只显示转录里有行的东西。**这不是缺陷——面板是导航器**，导航到一张不存在的
> 卡没有意义。

这条豁免**有条件**，条件就是「面板只做导航」。一旦面板开始断言事实（分母、依赖图、计数），
「只显示有行的东西」就从无害代价变成**正确性缺陷**。因此推翻 D4 的同时必须换掉数据源：
面板读工作项树的一份完整投影，不读 `TranscriptState.rows`。

## Alternatives（看过、不借的两样）

- **成员间直连邮箱**（dsh 的 `inbox/` + 点对点投递）。`member-claim.ts:21-25` 裁决过：
  「下一步自然就是能不能让成员之间也用它，**n² 那条从这里漏**」。dsh 那边每条投递都经
  `deliverToMember` 触发一整轮模型运行（`members.ts:373`），n 个成员互发一次就是 n² 轮。
  **但被拒的是「点对点的内容管道」，不该顺手把「唤醒」那半也丢掉**：topos 的黑板是纯拉取
  的，没有任何机制让成员 B 知道 A 刚写下了 B 要的结论。自动派发的正文里指明「去读哪个
  topic」就补上了这半，成本为零（D4）。
- **`attempt` / `attemptId` 代次凭据**。不借，但**代价比此前写的大**，如实记：
  - `authority.ts:171` 的 `ownedBy` 只接在**工具面**（`runtime.ts:253` 的 `WorkOperationGate`）。
    `work-executors.ts:257` 的 `settleMember` 直连 `store.apply`，**一个字都不过那道闸**——
    改派之后旧成员跑完，照样把终态写在已经归别人的项上。`member.ts:509` 的 `postToBoard`
    与 `:469` 的成员事件同样不经鉴权。
  - 凭据在 dsh 还有第二个用途：**回滚的安全边界**（`scheduler.ts:246`：派发失败要回滚，
    但期间团长改过派就不许动）。topos 的自动派发一旦「写成功、起成员失败」，
    `dispatch.ts:89` 明说不改写落盘结果——那一项就停在 `in_progress`。
  - 结论：不引入代次凭据，**代价是自动派发没有安全的回滚边界，且改派期间旧成员的写回
    拦不住**。这两条记进「已知口子」，并由 D4 的 `inFlight()` 闸把常见情形挡掉。

## What Changes

逐条裁决见 `design.md`，分期与 Wire 清单见 `tasks.md`。
