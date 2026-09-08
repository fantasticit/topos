# Agent 群聊规格

## ADDED Requirements

### Requirement: 工作区协作入口

系统必须允许用户在当前工作区选择一个小队、通过成员提及编写任务，并通过既有任务创建路径发起协作。

#### Scenario: 发起小队协作

- **WHEN** 用户选择小队并发送协作任务
- **THEN** 系统创建一个真实任务并召集该小队
- **AND** 不创建新的工作区、消息存储或工作项副本

### Requirement: 用户明确指派

系统必须把用户消息中的 `@成员名` 解释为对该成员的明确指派，并由协调者用工作项记录和调度该工作。

#### Scenario: 顺序指派开发与评审

- **WHEN** 用户输入“@Claude Code 实现登录模块，完成后让 @Codex 评审”
- **THEN** 协调者为被提及成员创建相应工作项
- **AND** 根据用户表达的顺序建立依赖并推进工作

#### Scenario: Agent 回复提到其他成员

- **WHEN** 执行 Agent 的普通回复包含另一个成员名称或提及
- **THEN** 系统不因此启动新的 Agent 运行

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
