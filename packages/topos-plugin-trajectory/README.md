# @topos/plugin-trajectory — 轨迹

按运行与调用顺序呈现当前对话的执行记录，用于排查运行问题。本插件只提供一个界面：它读取平台提供的当前对话回放，把每次运行拆成输入、模型、工具三条泳道上的记录，标注状态、起始时间与耗时，并支持按文字筛选与查看单条详情。它不注册工具、提示词或控制方法，不改变运行行为。

## 能力

- **界面（surface）**：`trajectory`（「轨迹」）— slot `conversation-overlay`，`layout: panel`，嵌入式执行（`dist/surface-app/embedded.js`），入口位于对话的「更多」菜单（`conversationMenu: more`）。界面经平台客户端调用 `conversation.current` 与 `conversation.replay` 读取当前对话及其回放，并读取 `appearance.tokens` 适配外观。
- **轨迹模型**（`src/model/`）
  - 每次运行（`TrajectoryRun`）记录序号、状态、步数、轮数、起止时间、耗时与告警。
  - 每条记录（`TrajectoryRecord`）归入 `input` / `model` / `tool` 泳道，状态取 `completed` / `error` / `running` / `interrupted` / `incomplete` 之一。
  - 筛选（`filterTrajectory`）在记录的标题、摘要与详情中做不区分大小写的子串匹配。

## 启用与依赖

- 能力键 `trajectory`，`defaultEnabled: true`；未声明 `environmentKey`。
- 发行：只出现在 `desktop` profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空；`cli` profile 不包含本插件。
- 无 `requires`、无 `dependencies`、无 `modelSlots`。

## 限制与注意事项

以下来自 `openspec/changes/topos-trajectory-plugin/tasks.md` 的「已知口子」：

- 已记录模型请求端到端耗时与工具执行跨度；TTFT、解码阶段耗时和吞吐量仍未持久化，界面不推算。
- 首版不做自动循环检测、卡点归因与跨会话比较。
- 首版概览不做范围框选与新记录计数；聚合概览只用于判断密度与分布，刷新保留当前账本位置。

## 开发

- 构建：`pnpm -F @topos/plugin-trajectory build`（含 surface 的两次 vite 构建）；测试：`pnpm -F @topos/plugin-trajectory test`
- 相关设计裁决：`openspec/changes/topos-trajectory-plugin/`、`openspec/changes/topos-ui-trajectory-runtime-shortcut/`
