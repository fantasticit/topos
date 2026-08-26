## Purpose

桌面端在对话右侧提供一块**只读导航器**，摆出当前会话里还没完成的工作项、子代理、团队成员执行与流程，点一下滚到转录里对应的那张卡。转录既有渲染不受影响。

> **⚠️ 三条要求已被 `openspec/changes/topos-team-activity` 取代**（那份 change 的 D5，
> 三期把浮坞升级成活动面板）。**原文都留着**，各自就地有批注：
>
> 1. 「活跃条目从转录行派生」——数据源改成**转录行 + 当前会话那棵工作项树**；
> 2. 「面板 MUST NOT 渲染卡片正文……它是导航器，不是第二份渲染」——**前半句仍然有效**，
>    后半句那个前提（面板只做导航）被取代；
> 3. 「面板 MUST NOT 显示耗时或进度」——**耗时那半仍然有效**，进度那半被取代。
>
> 其余每一条（点击滚过去、三档降级链、窄窗口折叠、措辞与身份一处产出）**全部继续有效**。

## ADDED Requirements

### Requirement: 活跃条目从转录行派生

活跃条目 MUST 由纯函数从当前会话的 `TranscriptState.rows` 算出，MUST NOT 另建一份聚合状态或另订阅一遍帧。

> **⚠️ 被 `topos-team-activity` D5 取代。** 现在的要求是：活跃条目 MUST 由纯函数从
> **当前会话的 `TranscriptState.rows` 与当前会话那棵工作项树
> （`LiveState.workTrees[sessionId]`）**一并算出。**「纯函数、不另建聚合状态、不另订阅
> 一遍帧」这三条一个字都没变**——新数据源同样是 `work.delta` 帧的纯折叠、同样按
> `sessionId` 分开、同样没有任何一处写回。变的只是入参多了一份，理由是 `rows` 按
> `resetRows` 的纪律**不含**这条会话没见过的项，拿它算分母会缺项、画依赖会悬空边。

一条行进入面板当且仅当**两条同时成立**：

1. `kind` 属于 `task` / `subagent` / `member` / `workflow`；
2. `status` 不是终态。

终态判定 MUST 复用 `process-names.ts` 已有的归档（`done` / `completed` / `failed` / `interrupted`），MUST NOT 另写一份状态表。`status` 缺席 SHALL 视为**未完成**。

条目顺序 SHALL 与转录中的出现顺序一致。

#### Scenario: 未完成的进面板

- **GIVEN** rows 里有一条 `kind: 'task'`、`status: 'in_progress'` 的行
- **WHEN** 计算活跃条目
- **THEN** 该行在结果里

#### Scenario: 完成的移出面板

- **GIVEN** rows 里那条工作项的 `status` 变成 `completed`
- **WHEN** 重新计算活跃条目
- **THEN** 该行不在结果里

#### Scenario: 状态还没报过的照样显示

- **GIVEN** rows 里有一条 `kind: 'subagent'` 且没有 `status` 的行
- **THEN** 该行在结果里

#### Scenario: 产物与工具不进面板

- **GIVEN** rows 里有 `kind: 'artifact'` 与 `kind: 'tool'` 的行
- **THEN** 两者都不在结果里

### Requirement: 面板绑定当前会话，且空则不渲染

面板内容 MUST 取自**当前会话**的转录行。切换会话时 MUST 反映新会话的行，MUST NOT 残留上一条会话的条目。

活跃条目为空时 MUST NOT 渲染任何面板节点——不渲染空壳、不留占位。

#### Scenario: 新会话没有活跃条目

- **GIVEN** 切到一条还没有任何活跃条目的会话
- **THEN** DOM 里没有面板节点

#### Scenario: 切会话不残留

- **GIVEN** 会话 A 有两条活跃条目，且面板正显示它们
- **WHEN** 切到会话 B（无活跃条目）
- **THEN** DOM 里没有面板节点

### Requirement: 点击滚到转录里那张卡

面板的每一行 MUST 可点击，点击 MUST 把转录滚到对应的卡片并给它一次视觉高亮。

面板 MUST NOT 渲染卡片正文（工作项树、团队名册、黑板等）——它是导航器，不是第二份渲染。

> **⚠️ 后半句的定性被 `topos-team-activity` D5 取代**：面板现在**也断言事实**（全局进度、
> 依赖边），不再只是导航器。**前半句原样有效且照旧有用例守着**：黑板留言的正文、工作项的
> `detail`、成员的收场原因、产物一律只在转录里（那份 change 的 D6：面板只放「不翻页就得
> 知道」的东西）。「点一下滚到转录里那张卡」这条本身一个字都没改。

目标卡片不在 DOM 里时 MUST 什么都不做，MUST NOT 抛错。

#### Scenario: 点一下滚过去

- **GIVEN** 面板里有一条指向某张卡的行
- **WHEN** 点击它
- **THEN** 该卡片被滚进视口中部

#### Scenario: 目标已经不在了

- **GIVEN** 面板里那一行指向的卡片已从 DOM 移除
- **WHEN** 点击它
- **THEN** 不抛错，且不发生滚动

### Requirement: 窄窗口折叠成徽章

浮层 SHALL 贴对话区右侧的空白区展示。视口窄到浮层会压住对话内容时，面板 MUST 折叠成一枚带活跃条目计数的徽章，展开由用户点击触发。

面板 MUST NOT 改变对话区的宽度——不得采用挤压式布局。

#### Scenario: 宽窗口展开

- **GIVEN** 视口宽到浮层不与对话区重叠
- **THEN** 面板以展开形态呈现

#### Scenario: 窄窗口折叠且带计数

- **GIVEN** 视口窄于折叠断点，且有 3 条活跃条目
- **THEN** 面板呈现为徽章，且徽章上写着 3

### Requirement: 措辞与图标复用既有词表

面板的标题、状态词、图标与色调 MUST 复用 `process-names.ts` 与 `agent-identity.ts` 已有的那几份，MUST NOT 新造一套措辞。

面板 MUST NOT 显示耗时或进度。

> **⚠️ 「进度」那半被 `topos-team-activity` D5 取代**：面板 MUST 显示一个**全局进度
> n/m**（整棵工作项树 `done` / 全部，不分人），且它 MUST 取自工作项树而不是转录行。
> 同一条裁决还明确 **MUST NOT** 做「每位成员各自的 n/m」与「这位成员当前在做什么」
> ——线上没有分组键，且那是写在协议里的裁决，不许在界面上拿一个恒等于同一个值的字段
> 冒充分组。**「耗时」那半原样有效。** 本节其余（措辞与身份一处产出）全部继续有效。

#### Scenario: 面板与卡片说同一个词

- **GIVEN** 一条 `status: 'blocked'` 的工作项
- **THEN** 面板上的状态词与卡片上的一致

## MODIFIED Requirements

### Requirement: 转录给可导航的行带上锚点

转录中属于活跃四类（`task` / `subagent` / `member` / `workflow`）的行，MUST 在**它自己渲染出来的那个 DOM 节点**上带一个能按转录行标识查到的锚点。

锚点 MUST NOT 挂在聚合卡上：成段的 `task` 行被聚合成一张清单卡、成段的 `member` 行被聚合成一张团队卡，锚点挂在卡上会让同一张卡里的每一行都滚到同一个位置，面板的逐行导航因此失效。

除该锚点属性之外，转录的既有渲染 MUST NOT 改变——卡片的结构、措辞、折叠行为一字不动。

#### Scenario: 同一张清单卡里的两行各自查得到

- **GIVEN** 转录里有两条未完成的工作项行，被聚合渲染成同一张清单卡
- **THEN** 能按各自的行标识在 DOM 里查到两个**不同**的节点

#### Scenario: 团队卡里的成员行查得到

- **GIVEN** 转录里有一条 `member` 行，渲染在团队卡内
- **THEN** 能按该行的标识在 DOM 里查到它
