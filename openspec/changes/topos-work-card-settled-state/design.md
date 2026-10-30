# 设计：任务列表卡停转

## 屏幕

S1 · v1 · 2026-10-30 · **状态：用户已确认（2026-10-30）** · 设计源：[`assets/prototype.html`](assets/prototype.html)
（`assets/render-ux.mjs` 用 Playwright 截图）

![S1 亮色](assets/ux-01-card-states-light.png)

![S1 暗色](assets/ux-01-card-states-dark.png)

| 帧   | 情形                                               | 卡头                         | 条目                                       |
| ---- | -------------------------------------------------- | ---------------------------- | ------------------------------------------ |
| S1-a | 运行中，有一项进行中且由本次运行执行               | `circle-notch` 旋转          | 那一项 `running` 旋转                      |
| S1-b | 运行中，只剩待办 / 受阻                            | `list-checks` 静态           | `pending` / `blocked`（不变）              |
| S1-c | 运行收场（正常结束或用户停止），本会话项停在进行中 | `list-checks` 静态，x/y 不变 | 那一项 `pending` 虚线圈 + 状态字「已中断」 |
| S1-d | 运行收场，后台作业项仍在进行中                     | `circle-notch` 旋转          | 那一项 `running` 旋转，带「后台作业」标签  |
| S1-e | 全部收场（完成 / 失败 / 取消）                     | `check`（不变）              | 不变                                       |
| S1-f | 成功结束、卡上只剩待办 / 受阻 / 已中断             | —                            | 这一轮照常收进过程摘要                     |

交互约定：本次不新增任何入口或操作。卡的展开 / 收起、焦点、锚点行为不变；`initiallyExpanded` 仍按「还有没收场的项」
（未改，避免一张还有待办的卡在新到达时被默认收起）。被用户停止的一轮不是成功结局，按既有规则本就不收进摘要（S1-f 只覆盖成功结束）。
减少动态效果：旋转本来就随运动偏好关闭；本改动只减少旋转，不新增运动。亮 / 暗主题沿用现有 token，无新颜色。

## 用户确认时追加的两条裁决（2026-10-30）

- **裁决 5 · 活动面板与卡片同一判据**：被停止、停在进行中、且没有人在做的本会话项，右栏活动面板里不再显示「运行中」，
  与卡片一样显示「已中断」（静态待办图形）。判据只有一处（下节 `executing`），活动行与清单卡条目读同一个派生函数；
  活动面板是平台组件，它只画插件写进活动摘要的 `status` / `statusLabel`，平台不推断、不点名插件。
- **裁决 6 · 新一轮开始就重算**：本会话出现新的活着的运行时，立即重算并重发本会话的清单卡（与活动行），让停在进行中的项
  重新转起来，不必等这一轮第一次改动工作项。挂在与 `settle` 对称的插件公共 API 起跑时机上（见「运行起跑与收场：挂在哪里」）。

## 判据（唯一一处）

`@topos/plugin-work` 的 `presentation.ts`：

```
executing(item, live) = item.status === 'in_progress' && (item.assignee === 'job' || live)
卡头 icon = 有任一 executing → 'circle-notch'
          ；否则全部收场 → 'check'
          ；否则 → 'list-checks'
条目：in_progress 且不 executing → mark 'pending'，state「已中断」；其余照 STATUS_DISPLAY
```

`live` = 本会话此刻有没有活着的运行，由插件自己记（`presenter.ts` 的会话状态，按「工作区对象 + 会话标识」记——宿主每一轮新开一个会话上下文对象，按对象记会每轮清零）：

- 某次运行**起跑**（`AgentInstallation.prepare`，裁决 6）时记为活着；第一次发布 / 换焦点时也记（兜底：没装派生运行扩展的路径）；
- 该运行收场（`AgentInstallation.settle`）时移出，且记进「已收场」集合——之后同一运行标识的迟到写入
  （例如后台作业收场经那一次运行的存储写回）不会把它复活；
- 活着与否翻转的那一刻，把本会话全部清单卡与活动行重算一遍，只发生变化的那几张 / 那几行。

活动行（`placement: 'activity'`）与清单卡条目共用同一个派生函数（`presentation.ts` 的 `itemShapeOf`）：
停在进行中而没人在做的项，活动摘要的 `status` 是 `pending`、`statusLabel` 是「已中断」（裁决 5）。

只有 `job` 不看运行：后台作业的执行者是独立进程，运行结束后照跑（裁决 2）。`self` 与 `user` 一样要求本会话有活着的运行——
`user` 项的「执行者」是人，回复要经由运行回来；其余执行者（子代理、团队成员、Agent 运行时）的项开工即离开清单卡
（`presenter.ts` 的 `representable`），不参与此判据。

## 停在进行中的本会话项降级成什么（裁决 4 要求写明理由）

闭集 `DISPLAY_MARKS = done | running | pending | blocked | failed | stopped`，候选只有三个：

- `stopped`（禁止符号、淡化）：平台把它和完成、失败一起画成**淡化的终结档**，也不计入未终结。但这一项没被取消，
  数据仍是 `in_progress`，下一轮模型会接着做——画成终结是在说谎。且它会和「已取消」长得一模一样。
- `blocked`（警示三角、琥珀色）：说的是「卡在某个外部条件上」，这里没有任何外部条件，琥珀色还会把注意力引过去。
- `pending`（虚线圈、不淡化）：意思是「还没做完、此刻没人在做」——恰好是这一项的真实处境。**选它**。

只用图形会和真正的待办混淆，因此状态字写「已中断」（术语表「收场 → 已完成 / 已中断 / 执行出错」），
图形答「此刻没人在做」，文字答「做到一半停下的」。读屏读到的是状态字。

## 运行起跑与收场：挂在哪里、能不能到界面

起跑挂在 `AgentInstallation.prepare`（裁决 6）：插件公共 API 里与 `settle` 对称的那一个——`createAgent` 的 `start`
在记完本次模型与工具之后、进入主循环之前调它，用的同样是 `config.events`。插件在这里把本次运行记成活着，
翻转了就重发本会话全部清单卡与活动行。这不是新增 API，平台一字不改。

收场挂在 `AgentInstallation.settle`：它是插件公共 API（`@topos/plugin-node-api` 的 `agentExtensionContribution`），
在 `runAgentLoop` 里**先于** `run.settled` / `run.finished` 调用（`loop/run.ts`），用的是同一条 `config.events`。
因此收场帧排在终态之前，宿主仍在转发这次运行的帧。由 `@topos/plugin-acceptance` 的 `work-cards-wire` 集成用例证明：
真实 Host 跑到 idle 后，App 转录折叠出的那张卡卡头已是静态。

`workAgentExtension` 此前只在给了 `lifecycleId` 时才装（只为孤儿回收）。现在只要配了工作项面就装：`prepare` 总是先记活着、
重发，再在有 `lifecycleId` 时回收孤儿；`settle`（重发）总是装。平台一字不改：core / host 不认识这条扩展做什么。

## 轮次收纳（App）

`AppTranscript.tsx` 的 `isActiveProcess` 此前对条目块用 `hasUnsettledMark`（`running | pending | blocked`）判「过程还在走」。
它的本意（函数注释「过程还在走」）就是「在跑」，而 owner 现在只在真有执行者时才给 `running`。改为条目块只认
`running` 标记。判据通用：任何插件卡、只看闭集标记，不认插件。`hasUnsettledMark` 仍用于「插件停用后」那句提示
（那里问的就是「还有没收场的项」），不动。活动摘要那一档（`UNSETTLED_ACTIVITY`）不在本次范围。

## 与原裁决的关系

推翻 `openspec/changes/topos-unified-plugin-boundary/design.md`：

- **:2467-2468**「清单卡卡头『还在跑 / 都收场了』沿用卡片级 `icon`」——仍由卡片级 `icon` 表达、平台仍不推导，
  **推翻的是「还在跑」的含义**：从「还有没收场的项」改为「有进行中的项且其执行者活着」，并新增第三态（静态 `list-checks`）。
  理由：用户 2026-10-30 裁决 1～3；原含义让一项待办就足以永远转圈，运行结束后没人负责停。
- **:2474-2475**「卡上仍有未终结标记时该轮不收」——改为「卡上仍有 `running` 标记时该轮不收」。理由同上：
  待办 / 受阻不是「过程还在走」，原判据让一张留着待办的卡把整轮过程钉在正文里。
