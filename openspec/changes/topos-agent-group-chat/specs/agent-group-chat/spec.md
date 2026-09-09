# Agent 群聊规格

## ADDED Requirements

### Requirement: 工作区协作入口

系统必须允许用户在当前工作区选择一个小队、通过成员提及编写任务，并通过既有任务创建路径发起协作。

#### Scenario: 发起小队协作

- **WHEN** 用户选择小队并发送协作任务
- **THEN** 系统创建一个真实任务并召集该小队
- **AND** 不创建新的工作区、消息存储或工作项副本

### Requirement: 用户明确指派

系统必须在群聊输入区以稳定 Agent 标识记录成员提及，将其解释为对该成员的明确指派，并由协调者用工作项记录和调度该工作。

#### Scenario: 顺序指派开发与评审

- **WHEN** 用户输入“@Claude Code 实现登录模块，完成后让 @Codex 评审”
- **THEN** 协调者为被提及成员创建相应工作项
- **AND** 根据用户表达的顺序建立依赖并推进工作

#### Scenario: Agent 回复提到其他成员

- **WHEN** 执行 Agent 的普通回复包含另一个成员名称或提及
- **THEN** 系统不因此启动新的 Agent 运行

### Requirement: 群聊复用任务输入交互

群聊输入区必须沿用任务输入框的容器、引用芯片、候选面板、键盘操作与发送状态，并在既有文件候选之外增加当前小队 Agent。

#### Scenario: 同一候选面板选择 Agent 或文件

- **WHEN** 用户在群聊输入区输入 `@`
- **THEN** 系统按组列出当前小队 Agent、工作区文件与本会话产物
- **AND** 选择 Agent 后插入携带稳定 Agent 标识的提及芯片
- **AND** 选择文件后仍插入既有文件引用芯片

#### Scenario: 使用键盘选择提及

- **WHEN** `@` 候选面板打开且用户按上下方向键与 Enter
- **THEN** 系统移动并确认当前候选，不提交整条消息
- **AND** 用户可以按 Esc 关闭候选面板并继续编辑

#### Scenario: Agent 候选显示已有身份

- **GIVEN** 小队成员的 Agent 资产带有显示名称和头像
- **WHEN** 用户在群聊输入框输入 `@`
- **THEN** 候选项显示该 Agent 的已有头像和显示名称
- **AND** 内部标识仅作为次级信息用于消歧
- **AND** 选中后提交的仍是稳定 Agent 标识

#### Scenario: 提交失败保留草稿

- **WHEN** 群聊任务提交失败
- **THEN** 系统保留正文、Agent 提及与文件引用
- **AND** 提供可以继续修改或重新提交的错误反馈

#### Scenario: 沿用任务 Chat 的发送方式

- **GIVEN** 用户在任务 Chat 中选择了发送快捷键
- **WHEN** 用户在群聊输入区按下该快捷键或点击发送按钮
- **THEN** 系统使用与任务 Chat 相同的发送判定提交内容
- **AND** Shift + Enter 保持换行，输入法合成期间不提交
- **AND** 按钮以 Tooltip 告知当前快捷键

### Requirement: 折叠侧栏可识别

侧边菜单收起后，系统必须让每个入口的图标、交互热区和选中状态居中，并以 Tooltip 展示入口名称。

#### Scenario: 使用折叠侧栏

- **WHEN** 用户收起侧边菜单并悬停任一入口
- **THEN** 该入口的图标与选中背景在侧栏中轴居中
- **AND** Tooltip 展示该入口的可读名称
- **AND** 键盘焦点与读屏名称仍可识别该入口

### Requirement: Agent 头像身份一致

Agent 目录、群成员与提及候选必须复用同一头像解析规则；已知本机 Agent 在没有自定义头像时必须显示对应产品图标。

#### Scenario: 展示本机 Claude Code 与 Codex

- **GIVEN** Claude Code 或 Codex Agent 没有自定义头像
- **WHEN** 系统在 Agent 目录、群成员或提及候选中展示该 Agent
- **THEN** 系统分别显示 Claude Code 或 Codex 产品图标
- **AND** 如果 Agent 已有资产头像，则资产头像覆盖产品图标兜底

### Requirement: 可审计执行

系统必须把给成员的行为指令与工作内容写入成员会话日志，并通过既有成员报告和工作项结算链记录结果。

#### Scenario: 外部 Agent 完成工作

- **WHEN** 本机或远程 Agent 返回最终结果
- **THEN** 结果成为成员报告并回到协调者
- **AND** 工作项状态由执行结果更新，而不是由回复文案推断

### Requirement: 本机 Agent 发现

系统必须能够发现宿主中受支持的 Agent 可执行文件并读取版本，且发现过程不得启动 Agent、读取账户数据或授予工作区权限。

#### Scenario: 发现已安装的本机 Agent

- **WHEN** 用户执行本机扫描
- **THEN** 系统列出可执行文件位置与版本
- **AND** 仅在用户选择后创建绑定该运行环境的 Agent 配置

### Requirement: A2A 远程 Agent 接入

系统必须允许用户通过 Agent Card 地址连接 A2A Agent，并在保存前验证 Agent Card 与 JSON-RPC 接口声明。

#### Scenario: 连接需要 Bearer Token 的远程 Agent

- **WHEN** 用户提供 Agent Card 地址和令牌环境变量名
- **THEN** 配置只保存环境变量名而不保存令牌值
- **AND** 宿主只在远程请求时读取并发送该令牌

### Requirement: Agent 自定义

系统必须分别配置 Agent 身份、职责、行为指令、Topos 工具和运行环境绑定。

#### Scenario: 更换运行环境

- **WHEN** 用户把已有 Agent 改绑到另一个兼容运行环境
- **THEN** Agent 的身份标识和小队引用保持不变
- **AND** 后续运行使用更新后的运行环境

### Requirement: Agent 小队

系统必须允许用户选择唯一 Topos 协调者和多个执行成员组成可复用小队，并配置成员是否可修改工作区。

#### Scenario: 创建小队

- **WHEN** 用户选择协调者、执行成员和工作区权限后保存小队
- **THEN** 系统通过既有团队配置源保存小队
- **AND** 小队可被协作入口选择并召集
- **AND** 不把成员列表直接转换为固定执行依赖
