## Purpose

宿主把提问与审批收进同一张待决槽：界面只答人已经看见的那一条，类型以槽里存档为准。

## ADDED Requirements

### Requirement: 统一 request-hub

宿主 SHALL 用一张 `Map` 持有进行中的 `permission` 与 `input` 请求。键 MUST 是对应 `RequestFrame.id`，MUST NOT 另造 `approvalId`。每条 MUST 带 `sessionId` 与完整 `AgentRequest`。桌面路径的 `createAgent` MUST 注入 `ask` 通道；没有通道 MUST NOT 注册 `ask_user`。

#### Scenario: 审批入槽

- **WHEN** 闸门产生一次 permission 并写出请求帧
- **THEN** hub 以该帧 id 挂起 promise，AND 会话 phase 进入 `needs-input`

#### Scenario: 提问入槽

- **WHEN** 模型调用 `ask_user`
- **THEN** host 自造请求 id、发出 `{ type: 'input', … }` 帧，AND hub 挂起直到人答或 core 超时

### Requirement: 超时不是用户拒绝

hub MUST 只 resolve「人答了」。审批或提问因超时 / 通道故障结束时，宿主 MUST NOT 替用户写成 `rejected`。结局走 core 既有的 fail-closed / 「没问到人」。

#### Scenario: 审批超时不记成拒绝

- **GIVEN** 一条 permission 仍挂在 hub
- **WHEN** core 因超时结束该请求
- **THEN** hub 不把该 id resolve 成 `rejected`

### Requirement: 未知请求可看见但不能乱答

协议次版本允许的 `$unknown` 请求 MUST 仍发帧。应答 MUST 只能是 `{ type: 'input', outcome: 'unavailable' }`，MUST NOT 当成 permission 放行。

#### Scenario: 未知类型不能允许一次

- **WHEN** 收到无法识别的 request 联合成员
- **THEN** 界面只能标无法应答，AND `session.answer` 带 `allowed-once` 失败
