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

- [x] 纯函数：树 + 名册 + 黑板未读 → 面板视图模型。含短号编号（D8）、按
      `assigneeRef` 分组、分段进度、摘要句、DAG 的正反向边。
- [x] 用例覆盖：成员一项都没有、成员项全是 `pending`、依赖成环、`assigneeRef`
      指向名册上没有的人（**fail open：照常显示，不吞**）。
- [x] **变异检验**：把「按 `assigneeRef` 分组」改成恒返回空分组 → 红 7 条，逐字节还原。

### 6. 组件（D7 的六个文件）

- [x] `TeamActivityPanel.tsx` / `TeamLeaderCard.tsx` / `TeamRoster.tsx` /
      `TeamDag.tsx` / `TeamTaskDetail.tsx` + 样式模块。**多出两份**：
      `TeamTaskChip.tsx`（短号 + 标题的唯一渲染点，D8 第二条落地在一处而不是三处）
      与 `dock-shell.ts`（断点 + 三档降级导航，两条路共用，逐字搬运不是抄一份）。
- [x] `ActiveDock.tsx` 只判形态；无团队那条路**一个字不改**（原实现整体改名为
      `GenericDock`，函数体一字未动）。
- [x] 两条路共用 `data-dock-target` 与 `navigateToDockTarget` 三档降级。
- [x] 抬头用通用词「团队活动」、团队展示名占第二行（D7 这一句改写过），**不抄 dsh 品牌名**。
- [x] 主题：颜色一个字面量都不进组件（`rules/frontend-theming.md`），第 6 节那条
      grep 跑过，0 行命中。
- [x] 措辞过 `rules/user-facing-copy.md`：不许把 `team` / `work` / `subagent` 当名词
      抛给用户；短号当屏可解析（D8 第二条改写过：单独出现时必带 `title`，DAG 区是
      那张对应表）。

### 7. 交互

- [x] DAG 悬停高亮整条依赖链、点击固定（参考图那句提示）。
- [x] 成员卡 / 任务节点点一下 → 滚到转录对应行；第三档降级摆一条看得见的提示。
- [x] 折叠 / 展开与现有断点逻辑一致（同一个 `useIsNarrowViewport` 与同一档断点）。

### 8. 测试纪律

- [x] **禁止断言文案与颜色**（`topos/no-presentation-assertion` 机检）——断在
      `data-*` 与结构上。
- [x] 固定墙钟 `sleep` 不算等待（Wire 用例里的 `setTimeout` 是轮询节拍）。
- [x] **Wire 两个 prop 各断各的**：`summon` 断形态与分母，`board` 断未读那一格。
      漏后者时 typecheck 照样过而未读永久读 0（评审 finding 1）。
- [x] **依赖图的几何单独可测**（`team-dag-geometry.ts` + 同名用例）：列号递增、边从前置
      右缘出进后继左缘、画布不超过面板内容区。三个几何变异各自当场红（评审 finding 3）。

### 面板定宽 320（用户拍板）

- [x] `.panel` 由 420 收到 320；依赖图节点随之由 132/34 收到 120/28，两列 268 落回
      内容区 294 之内（此前 298，**溢出 4px**）。用例用派生出的几何值钉住这个关系，
      并读 CSS 比对那两个常量，防两处漂移。
- [x] 成员卡头一行的收缩顺序：**先收职业、再收人名**，状态徽章与计数定长不参与。

### 二期与参考图的出入（如实记，不是漏做）

**只剩两条**，都是「实现约束逼我改」而不是「我觉得这样更好」：

- **右上角只有两枚都有真动作的按钮**（折叠全部分区 / 收起面板）。参考图那枚
  「面板 / 侧栏切换」在 topos 里没有对应物，摆一枚点了什么都不发生的按钮比少一枚更糟
  （`rules/user-facing-copy.md`：不许指向一个不存在的动作）。成员卡上那枚三点图标同理。
- **「队长」改称「主理人」**：本仓这个角色只有一个名字（`SummonDetail.tsx` 那枚徽章、
  `rosterOf`）。**成员状态四档而不是参考图的两档**：「已完成全部分派」与「一项都没分到」
  在参考图里都读作"不忙"，而用户要做的判断相反。

### 评审 + mock 回来之后修的（十条，全部落地）

1. Wire 只接上一半（`board` 没断）——见上。
2. 坏团队配置渲染空主理人名 → `TeamLeaderView.known`，改摆一条三段齐的降级提示。
3. 依赖图几何一个坐标都没断 → 拆出 `team-dag-geometry.ts`，三个变异全杀。
4. 未分派成员的卡是"点了什么都不发生的按钮" → 没有锚点就渲染成非交互元素。
5. 派生层用例复述被推翻的 D8 原文 → 改注释（用例本身新旧两版都成立）。
6. 提示条短号与汉字粘连 → 补空格（其余三档检查过，一个短号都不含）。
7. 详情卡第二行的间隔点可能悬空 → 两边都是肯定陈述时才摆。
8. 面板定宽 320 + 节点尺寸倒推 + 成员卡收缩顺序。
9. `leader.working` 的去重杀不死 → 补两条同时在跑的夹具（同一人两项 / 两人各一项）。
10. `hold` 压住的成员显示「等待中」是假话 → 成员状态拆成 `blocked` / `pending` 两档，
    措辞按最坏那一种取（见 `design.md` 末节那条已知口子的更新）。

### push 前复审修的（五条）

- **Critical**：`ready` 这个 `kind` 被 `pending` 与 `blocked` 两种 `phase` 共用，于是
  一位卡在「等用户拍板」上的成员，卡上写「未开始」而同屏图例写「等待前置」——**错的
  那一句恰好把唯一需要用户动手的那一项说成"还没轮到"**。拆出 `stalled`
  （受阻、说不出在等什么，说「受阻」不编理由）。`design.md` 末节跟着补了成因统计。
- 降级提示那句「主理人与成员名单为空」在名册非空时是假的（fail open 出来的成员卡就在
  它下面）——按 `members.length` 拆成两句。
- 手上只剩 `failed` / `cancelled` 项的成员显示「已完成」+「0/1」——拆出 `stopped`，
  `settled` 只在每一项都 `done` 时成立。
- `canvasSizeOf().height` 一个断言都没有、空表回 `-Infinity`；**并在几何那份文件头
  如实写清哪几个方向没被钉住**（`NODE_H` / `ROW_GAP` 的下界是排版取舍，没钉）。
- 三条低于报告线的：人名与职业的收缩因子都是 1（注释说的"先收职业"是假话，改成 100）、
  一条恒真的死断言、以及「未分派 + 有前置」丢了分隔符。

### 最后一处：受阻那一档的措辞收口

- [x] `PHASE_LABELS.blocked`「等待前置」→**「受阻」**，`hintLinesOf` 的 blocked 那一句
      不再断言成因。理由：那句话对四种受阻成因里的三种是**字面错误**（`awaiting-user`
      被说成"在等别的工作项"），而且它与成员卡不同源——同一个状态两个说法。
- [x] 对拍用例**从派生层现取 `label`**（不断文案），单改任意一处当场红；另有一条如实
      标注的哨兵钉住那两格存在。

另有两条**曾经偏离、已按裁决改回照图**，记在这里免得下一个人又"修"回去：

- **短号在成员卡与详情卡里单独出现**（只带 `title`），照图。D8 第二条为此改写过，
  理由整段在 `design.md`：禁的是不透明标识，短号当屏可解析。
- **抬头「团队活动」+ 第二行团队名，两行都要**，照图。重复由抬头用通用词解掉，
  不是由删掉一行解掉。

---

## 三期 · 编排（分支 `feat/team-auto-dispatch`，基于一期）

### 9. 并发键（D4）

- [ ] `plugin-work/src/gates.ts`：`busySibling` 两档分流；`entryProblem` /
      `relocateProblem` / `closeParallelProblem` 三处跟着。
- [ ] 拒绝正文指名道姓（"某某此刻正在跑某项"），不是一句"忙"。
- [ ] 用例，四个方向各一条：- 成员项进入、同层有普通项在跑 → **放行**（新行为）- 成员项进入、同一个人在别处跑着 → **拒**（不看层）- 普通项进入、同层有成员项在跑 → **拒**（行为不变）- 关并行时几个成员在跑 → **不拒**（它压根不看层）
- [ ] **变异检验**：把新判据改回老判据、把「不看层」改成「看层」，各跑一遍，
      如实记录红了几条。杀不死就把断言挪到有区分力的那一层，**不放宽**。

### 10. 自动派发（D5）

- [ ] `WorkItem.hold` + `work_create` 的 `hold` 入参（**不上线**）。
- [ ] `auto-dispatch.ts`：去掉「只推有 `dependsOn` 的项」，换成 D5 的新判据。
- [ ] 新挂点：团长这一轮工具调用返回之后跑一遍派发；**不在 `store.apply` 里**。
- [ ] `withStoreLock` / `awaitTerminal` / `inFlight()` 一个字不改。
- [ ] 用例：团长建三项互不依赖的成员项 → **三个人同时开工**（不必先建并行容器）；
      带 `hold` 的那项不动；`dependsOn` 链上的后继在前置 `done` 后自动接上。

### 11. 提示词（D6）

- [ ] `prompts/68-team.md` 删掉「两步派活」与「要几个人同时干」两整节，重写新的一节。
- [ ] 领域无关跳闸用例照跑（`plugin-team` 那一份的词表）。

---

## 已知口子（三期做完之后仍然在）

逐条见 `design.md` 末节：改派期间旧成员写回拦不住（**暴露面因三期变大**）、
短号跨会话不稳定、`hold` 不上线因此面板分不出「压着」与「没轮到」。
