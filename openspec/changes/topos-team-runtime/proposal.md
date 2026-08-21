## Why

P7（`topos-workflow-team`）把团队做成了**配置 + 编排权闸门 + 黑板**，三样都落了地。但它没有回答两个问题，而这两个缺口在真机上一起现形：

1. **一个宿主进程只有一个团队，且只能在启动时定。** 选团队的唯一入口是环境变量 `TOPOS_TEAM`（`topos-host/src/host-capabilities.ts`），桌面端没有任何界面能碰它。用户的原话是「我让派专家团队，llm 说没有 team 这个专家，导致我无法测试 team、team board」——模型说的是实话：团队与子代理是两套东西，它手上确实只有 `blackboard_read` / `blackboard_write`。
2. **成员没有执行体。** `role: 'member'` 全仓只出现在测试里，没有任何生产路径会以成员身份起一次运行。于是一个激活的团队实际给到的只有：团章进系统提示词、黑板两个工具、工作项编排权闸门。`TEAM.md` 里那份成员名单**没人去跑**。

第 2 条不是孤例。`WorkAssignee` 的四种里，`job` 同样没有执行体——`createJobManager` 写完了、测了、导出了，**全仓零生产调用者**（与 CLAUDE.md 记着的 `orphanJobsOf` 是同一种欠账）。因此「工作项树是清单、后台作业、跨会话任务的**同一个机制**」这条骨架，至今只有第一半是真的。

本 change 补的就是这两处：**团队要有入口**，**assignee 要有执行体**。

## What Changes

### 团队从进程级降到会话级

- 会话上多一份具名小文档记「本会话带哪个团队」（`DocStore`，原子写）。`TOPOS_TEAM` 保留为**初始值**，不再是唯一来源。
- `capabilitiesOf`（`topos-host/src/run-driver.ts`）改读它。
- 新增控制面方法 `team.select`，桌面端 `+` 号里的「团队」一档调它。**它不是 mention**：mention 只是写进用户消息的一段文本，模型可看可不看；带不带团队是**装配事实**，必须落在会话状态上。

### 模型侧两个工具

- `team_start(name)`：召集一个已存在的团队。**从下一轮生效**——本轮的工具表与提示词节在运行开始时就定死了，中途热插会让「模型可见即已记录」当场断掉（进了模型请求的东西必须能从会话日志重建）。工具返回时把这件事说清楚，不假装立刻生效。
- `team_create(name, description, charter, leader, members[])`：把一份阵容**序列化成 `TEAM.md` 落盘**，不自动召集。

### 「团队不由模型临时组建」这条裁决怎么处置

P7 的原话是「专家团：配置，不是临时组队。模型不能在运行时叫几个人来帮忙——那样每次组出来的阵容都不一样，事后没人答得出上次是谁干的」。

**这条裁决的理由一个字都没变，本 change 也没有推翻它**：`team_create` 产出的是一份**落在工作区里的文本**，可版本化、可 diff、可审计；召集仍然只能经 `parseTeamConfig(text)`。变的只是「谁写这份文本」——从"只能是人"放宽到"人或模型"。

因此 `test/team/parse.test.ts` 那三条审计用例**原样保留**：产出 `TeamConfig` 的入口有且只有解析一段文本这一条。序列化住在**另一个模块**（`team/serialize.ts`），与解析共用一份文法常量（`team/grammar.ts`），并由一条**往返用例**钉死：`parseTeamConfig(serializeTeamConfig(c), c.name)` 与 `c` 逐字段相等。

### assignee → 执行体

一张注册表，按 `assignee.kind` 分派。工作项进入 `in_progress` 时由它起对应的执行体：

- `member`：起一次以该成员身份跑的运行（复用 `createChildSessionStarter` 那套：自己的会话日志、按该成员的专家白名单裁工具、`writable` 决定文件效果模式）。
- `job`：把已经写好的 `createJobManager` 接上——它等这条路等了两个阶段。
- `self` / `user`：没有执行体，与今天一致。

成员运行的三处与子代理不同：

1. 注入 `team: { actor: { team, role: 'member', member }, config }`——编排权闸门与团章提示词节靠它。
2. 会话标识 `<父会话>--member-<成员>-<工作项>`，与子代理的 `--sub-` 分开（`isChildSessionId` 跟着扩，否则成员日志会以裸 UUID 的形态混进用户的会话列表）。
3. **不给 `subagent_*`，也不给 `team_start` / `team_create`**。前者 `composition/agent.ts` 已经挡住（裁决原话：子代理「是按成员数展开的扇出，正是编排权要防的东西」）；后两个要新挡——一个成员改得了阵容，编排权就绕过去了。

### 结论只走黑板

成员收尾时把结论以 `by=<成员名>`、`topic=<工作项标识>` 追加上黑板，**不走子代理那个收件箱**。收件箱是父子直连的通道，用在这里等于在「成员之间只经黑板间接可见」上开一条后门。团长在下一步步首看到工作项进了终态，去黑板取。

### 并发要能表达得出来

多个成员同时跑 = 同层多个 `in_progress`，需要父项标 `parallelChildren`。该字段在类型与判定上都已存在，**但模型表达不出来**——`work_create` 的入参里没有它，于是模型只能在撞上 `layer-busy` 之后干瞪眼。给 `work_create` 加这个入参。

与子代理的隐形容器（`SUBAGENT_CONTAINER_ID`）**不同处理**：那里并发是工具的实现细节，模型不该操心；团队里「这批活能不能并行」是团长的真实决定，应当由它显式标、并且在树上看得见。

### 协议增补（次版本）

`member.started` / `member.status` / `member.report` 三个事件，与 `subagent.*` 同构。不加的话成员就是黑盒——界面上只看得到一条工作项自己变了颜色。老端经 `$unknown` 逃生舱接住，降级方向安全。

## Capabilities

### Modified Capabilities

- `topos-team`：新增会话级选择、`team_start` / `team_create`、成员执行体、结论回流黑板。
- `topos-work-tree`：`work_create` 暴露 `parallelChildren`；`assignee` 执行体注册表（`job` 一并接上）。
- `topos-protocol`：次版本增补三个成员事件。
- `topos-desktop-client`：`+` 号里的团队一档；当前团队可见；TeamBoard 名册区分「子代理」与「成员」。

## Impact

- 新增：`packages/topos-core/src/team/{grammar,serialize}.ts`、`src/composition/member.ts`、`src/work/executors.ts`。
- 修改：`src/tools/{team-tools,work-tools}.ts`、`src/composition/{agent,tools}.ts`、`src/protocol/events.ts`、`packages/topos-host/src/{run-driver,control,team-rpc}.ts`、`packages/topos-app/src/{ComposerPlus,TeamBoard,team-experts}.tsx`。
- 依赖：P5 工作项树、P6 子代理、P7 团队与流程，三者都已落地。

## Non-goals

- **不做成员之间的直接通信**。n 个成员 n² 条边，那条裁决不动。
- **不做团队的图形化编排器**。`TEAM.md` 是人和模型共用的那一份文本，够了。
- **不把子代理与成员合并成一个概念**。子代理是一次性的上下文防火墙，成员是团里的长期身份、受编排权约束——合并会让编排权在子代理那一侧凭空失效。

## 分期

两刀，各自能独立验收：

1. **入口**：会话级团队 + `team.select` RPC + `+` 号一档 + `team_start` / `team_create` + `work_create` 的 `parallelChildren`。做完即可选团队、看团章生效、黑板读写。
2. **执行**：assignee 执行体注册表 + 成员执行体 + 三个协议事件 + TeamBoard 成员行；顺手把 `job` 接上。
