## Purpose

桌面把请求、过程、流程定义与团队黑板接到人看得到的地方：转录只读，回执只从当前会话 composer 提交。

## MODIFIED Requirements

### Requirement: 审批钉在会话上

（修正 `topos-desktop-client`：卡片上不再有提交按钮。）权限审批与提问 MUST 呈现在所属会话的转录内，且 MUST 只读。应答 MUST 只从当前会话 composer 的队头提交。MUST NOT 用转录卡片或全局对话框提交结局。kernel 强制（`enforcedBy === 'kernel'`）的 permission MUST 入队，MUST NOT 提供「允许」。

#### Scenario: 两会话同时要许可

- **GIVEN** 会话 A 与会话 B 各有一条未决权限请求
- **WHEN** 用户在 A 的 composer 允许
- **THEN** 只放行 A 的那一次调用，AND B 仍等待

#### Scenario: 转录卡片不能提交

- **WHEN** 转录里有一张未决 permission 卡
- **THEN** 该卡没有可点的允许/拒绝，AND 提交入口只在 composer

## ADDED Requirements

### Requirement: composer 只答当前会话队头

`pendingRequests` 非空时，composer MUST 从「发下一条」切成「答队头」。MUST 卸掉编辑器、斜杠、@、Plus。MUST NOT 在审批上回车提交。选择题点选项即提交；自由文本空串可以发出（core 当 blank）。一律有「跳过」→ `cancelled`。组件 MUST NOT 持有结局：按下只调 `session.answer`，只读痕迹等出队/帧回来再画。切走再切回：草稿丢弃，队列靠 hub 重建。

#### Scenario: 有队头不能发新消息

- **GIVEN** 当前会话有未决 request
- **WHEN** 用户试图 `session.submit` 一句新话
- **THEN** 界面不发出该 submit（composer 不在发消息态）

#### Scenario: 审批回车不提交

- **GIVEN** 队头是 permission
- **WHEN** 用户按回车
- **THEN** 不调用 `session.answer`

#### Scenario: 选择题带 choiceId

- **GIVEN** 队头 input 带 `choices`
- **WHEN** 用户点其中一个选项
- **THEN** `session.answer` 带该 `choiceId`

### Requirement: 请求行是只读投影

转录 MUST 用 `kind: 'request'`，带 `requestType: 'permission' | 'input' | 'unknown'`。有 `callId` 的 permission MUST 挂在对应工具行下面。未决状态只来自 hub 还活着的 id。出队后冻成 `answered` / `rejected` / `cancelled` / `unavailable`。测试认 `data-request` / `data-request-type` / `data-request-status`，不认选项文案。

#### Scenario: permission 与 input 分流

- **WHEN** 一帧 permission 与一帧 input 先后到达
- **THEN** 两行的 `data-request-type` 不同，AND 都不画成一律 `approval`

### Requirement: 过程按 kind 分卡片

转录 MUST NOT 用同一条 `ProcessLine` 画 tool / task / subagent。`work.focus` MUST 标在对应 task 上，MUST NOT 另造一种「工作流」行。subagent 三帧按 `id` upsert；`parentId` 只用来缩进，不解析 id；`interrupted` 与 `failed` MUST 分值。team MUST NOT 成为一种转录 kind。

#### Scenario: 子代理一张卡

- **WHEN** 同一 `id` 先后到达 started / status / report
- **THEN** 界面只有一张 subagent 卡，AND 终态来自报告

#### Scenario: focus 不是假行

- **WHEN** 收到 `work.focus` 指向已有 task T
- **THEN** T 带焦点标记，AND 不新增 `kind: 'workflow'` 行

### Requirement: 流程定义可编辑

连接器流程栏 MUST 打开现成资产编辑器。坏模板 MUST 仍出现在清单。「添加」MUST 写新模板，MUST NOT 启动 run。MUST NOT 新开直播工作流页。

#### Scenario: 坏模板能打开

- **GIVEN** 工作区有一份无法解析的 workflow 文件
- **WHEN** 用户从连接器打开它
- **THEN** 进入编辑器而不是从清单消失

### Requirement: 团队黑板只读

有团队配置时连接器 MUST 提供团队页签：左主题、右该主题下的结论。MUST 只读。无团队配置 MUST NOT 占页签。不墙钟轮询；`blackboard_write` 落地后按 `sinceSeq` 拉增量。

#### Scenario: 无团队不占坑

- **GIVEN** 工作区没有团队目录且未设 `TOPOS_TEAM`
- **WHEN** 打开连接器
- **THEN** 没有团队页签
