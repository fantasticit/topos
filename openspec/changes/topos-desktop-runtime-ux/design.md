## Context

见 `proposal.md`。约束来自已落地的 `@topos/core`：组合根是唯一接缝具体化点；协议 v1 请求类型已冻；「模型可见即已记录」；提问与审批降级方向相反（超时不是用户拒绝）。总体架构见 `openspec/changes/topos-core-foundation/design.md`；桌面壳与控制面骨架见 `openspec/changes/topos-desktop-client/design.md`。本文件只覆盖运行时 UX 这一截。

## Goals / Non-Goals

**Goals:**

- 同一套 pending 队列覆盖 permission 与 input。
- 转录只投影事实；唯一提交回执的地方是当前会话 composer 队头。
- 有事件就画过程卡；没有不占坑。

**Non-Goals:**

- 第三种请求类型、协议新事件、独立直播页。
- 与 CLI 共享渲染组件。

## Decisions

### D1. 事实在转录，动作在 composer

卡片只读。只有 composer 能提交 `session.answer`。`needs-input` 时输入区变成答题/授权条，发新消息让位。

备选：卡片上的允许/拒绝按钮 —— 否决。两会话同时未决时全局 Dialog 已经错过一次（见 desktop-client D 审批钉在会话上）；把按钮再钉回转录等于同一条错再犯一遍，而且 composer 与卡片会抢结局。

### D2. 统一 request-hub，不信客户端自称的类型

host 把 `approval-hub` 扩成 `Map<id, PendingRequest>`。`id` 就是 `RequestFrame.id`。`session.answer` 分流看 **hub 里存的 `request.type`**：客户端把提问答成 `allowed-once` 必须失败。

`ask` 的 `InputResponder` 不带 id（core 已冻）。host 包装里 `journal.request(...)` 自造 id、发 `{ type: 'input', … }` 帧、挂 promise。桌面 `createAgent` **必须**传这个 `ask`——没有通道就不该注册 `ask_user`。

超时、中止、通道故障由 core 的 `settleWithin` / 审批闸门处理。hub 只 resolve「人答了」。超时不是用户拒绝，host 不得替用户 resolve 成 `rejected`。

备选：提问走第二条 RPC —— 否决，多一个通道就多一次「答错会话」。

### D3. 过程展示 = 转录分卡片 + 现有页补全

不再共用 `ProcessLine`。按 `row.kind` 分卡片，共用折叠壳。

| kind     | 来源                             | 呈现                                         |
| -------- | -------------------------------- | -------------------------------------------- |
| tool     | `tool.*`                         | 一行，入参可折                               |
| task     | `work.delta`                     | 状态闭集；受阻高亮；完成划掉                 |
| workflow | `work.focus`                     | **不是**第二种资产，是当前 task 上的焦点标记 |
| subagent | `subagent.started/status/report` | 三帧一张卡，按 `id` upsert                   |

**team 不进转录种类。** 黑板写入在转录里就是 `blackboard_write` 工具行。不把子代理会话嵌进同一条转录，不在转录里画工作项全树。

备选：新开「过程 / 团队 / 流程」直播路由 —— 否决，对话里已经有事件，再开一页是第二份真相。

### D4. 页补全：流程编辑、黑板只读

`workflow.list/read/write` 已在控制面。连接器「流程」接现成 `AssetEditor`；坏模板继续出现在清单。「添加」= 写新模板，不是启动 run。

控制面新增（不占 agent seq）：

- `team.list`
- `team.blackboard.read`

有团队配置才出现页签。人不能写黑板。不墙钟轮询，不发明 `team.*` 协议事件。

## 与既有裁决的关系

- 组合根是唯一接缝具体化点：`ask` / `permission` 只在 `run-driver` 的 `createAgent` 注入。
- 「模型可见即已记录」：请求帧进 journal；GUI 不另造一份事实。
- 协议 v1 已冻：加字段只准抬次版本；本期不需要新事件。
- 前端颜色走 `control/rules/frontend-theming.md`。
