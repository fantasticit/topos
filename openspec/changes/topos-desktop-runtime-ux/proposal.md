## Why

`@topos/core` 已有提问、审批、子代理、工作项、工作流与团队黑板。CLI 是第一消费者。桌面端在 `topos-desktop-client` 只接了半截：所有 request 帧都画成审批、没接 `ask`、过程行共用一条灰字、流程页是空壳、团队没有任何展示。用户对着半截界面无法完成一次真正的「被问 / 被拦 / 看见过程」。

## Intent

把提问、审批、子代理、工作项焦点、流程定义和团队黑板接到桌面：**事实在转录，回执只从 composer 提交**。不改协议请求类型，不引用 `@topos/cli`。

## Scope

- host：`approval-hub` 扩成 request-hub；`createAgent` 注入 `ask`；`session.answer` 按存档类型分流；控制面 `team.list` / `team.blackboard.read`。
- app：`pendingRequests` 队列；composer 只绑当前会话队头；转录分 request / tool / task / subagent 只读卡片；连接器补流程编辑与只读黑板。

## Approach

协议请求只有 `permission` 与 `input`。多一类就多一条 UI 分支——本 change 不增加第三类。host 把两类收进同一张 hub；app 用一条队列。过程展示 = 转录卡片 + 现有页补全，不新开直播页。

本 change 叠在 `topos-desktop-client` 之上，不重开桌面壳、不改协议主版本。

## What Changes

- 退役 `approval-hub` / `pendingApprovalIds` / 转录底下一张可点的 `ApprovalCard`。
- `session.answer` 看 hub 里存的 `request.type` 分流，不信客户端自称。
- 转录 `kind: 'request'`；过程按 kind 分卡片；`work.focus` 是 task 上的焦点，不是假工作流行。
- 连接器流程栏接 `AssetEditor`；有团队配置才出现只读黑板页签。

## Capabilities

### New Capabilities

- （无独立新能力名）行为落在既有 `topos-host` / `topos-control` / `topos-desktop` 上，见 `specs/`。

### Modified Capabilities

- `topos-host`: 统一 request-hub；桌面路径必须注入 `ask`。
- `topos-control`: `session.answer` 按类型分流；新增 `team.list` / `team.blackboard.read`。
- `topos-desktop`: composer 应答面；转录只读请求/过程卡；流程编辑；团队黑板只读。

## Impact

- 改 `packages/topos-host` 与 `packages/topos-app`。
- 非影响：`@topos/core` 协议请求联合、`@topos/cli` 命令面、Tauri 壳。

## Non-goals

- 不改协议请求类型，不抬主版本，不发明 `team.*` 协议事件。
- 不引用 CLI 渲染代码。
- 不做会话级「始终允许」、子代理内部转录嵌套、团队聊天、GUI 写黑板。
- 不做独立直播路由（工作项树 / 子代理列表 / 黑板各占一条）。
