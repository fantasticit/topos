# @topos/plugin-work — 工作项

为 agent 提供一棵可恢复的工作项树：模型用工具新建、推进、查询和豁免工作项，每一步运行前当前工作项概览被注入模型上下文。工作项可以指派给不同执行者（模型自己、用户、后台命令行作业，或由其它插件贡献的执行者），本包负责按执行者派发、失败回收与依赖约束。界面上的进度、依赖与分工以工作项树为准。

## 能力

- **工具**（4 个）
  - `work_create` — 新建一个工作项。标识由模型指定；`assignee` 取值按本次装配实际可用的执行者现算（`self`、`user` 恒在；`job` 仅在注册了后台作业执行体时出现，且须同时给 `command`；其它插件可经装配配置贡献执行者支）。可设 `parentId`、`scope`（`session` 缺省，或 `workspace` 跨会话）、`dependsOn` 等。
  - `work_update` — 更新工作项：改状态、改标题、置为受阻或解除、改作用域、重新打开（`reopen`）。状态取值为 `pending` / `in_progress` / `blocked` / `done` / `failed` / `cancelled`。
  - `work_query` — 查询工作项，可按 `scope`、`status`、标题文字筛选。工作区作用域的项不会自动出现在每步注入的概览里，只能经此工具查看。
  - `work_waive` — 豁免一条硬约束，可豁免的只有 `required` / `open-children` / `awaiting-dependency`，`reason` 必填；豁免不改写原标记，另行留痕。
- **提示词节**：`work`（`prompts/50-work.md`，工作项拆分、指派与依赖规则）、`work-approval`（`prompts/51-approval.md`，需审批工作项须先置为 `blocked`、`blockReason` 填 `awaiting-approval:<审批标识>`，用户同意后再推进）。
- **事件**：`plugin.p_QHRvcG9zL3BsdWdpbi13b3Jr.injected` — 每步注入的工作项视图。进入模型的正文在写入时封存为模型投影，转录中不出卡片，只在诊断、轨迹等观察面经 `replayEntry` 投影呈现。
- **拦截器**
  - `work-injection` — 每步运行前把当前工作项概览注入模型上下文，并挂接工作项工具卡片。
  - `work-agent-extension` — 运行开始时，在装配配置给出 `lifecycleId` 的前提下回收上一个实例遗留的孤儿工作项；回收失败时发出 `topos.work.orphan-reclaim-failed` 通知。
- **运行接线**：`work-runtime` — 按运行装配工作项存储、工具与执行者派发。执行者无法启动时把该项记为失败并发出 `topos.work.executor-stalled` 系列通知；执行进程无法停止时发出 `topos.work.executor-cancel-failed`。
- **扩展槽（provided）**：`@topos/plugin-work.executors`（`cardinality: 'many'`，`scope: 'run'`）— 其它插件在此登记工作项执行体，承接指派给它们的工作项。
- **存储**：工作区级，数据目录 `work/`（会话作用域的项写入 `session-<sessionId>` 流，工作区作用域的项写入工作区流）。

## 启用与依赖

- 能力键 `work`，`defaultEnabled: true`；部署方环境变量 `TOPOS_WORK`（显式设置即锁定界面开关；取值 `0` / `false` / `off` / 空串视为关闭）。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- 无 `requires`、无 `dependencies`。
- 本包被多个插件声明为必需依赖；本包停用时，声明了 `required: true` 依赖它的插件同样不会启用。
- 无 `modelSlots`。

## 配置

本包从运行配置 `extensions['topos.work']`（常量 `WORK_CONFIG_KEY`）读取装配配置，由组合根写入，不是用户配置项。不给这个键即整块不装。字段（`WorkConfig`）：

- `store` — 覆盖工作项存储。
- `lifecycleId` — 运行时实例标识；给了才在工作项上盖章并做孤儿回收。
- `executorAccess` — 由消费槽汇总出的只读执行入口。
- `assignees` — 其它能力块贡献的执行者支。
- `gate` — 逐次操作的闸，不给即不判。

`job` 执行者需要运行配置提供 `shell` 且未设置 `bashTool: false`；否则 `work_create` 的 `assignee` 不会出现 `job`。

## 限制与注意事项

- 未指派到具体执行者的项在同一层内串行；需要并行时须建父项并在父项上标 `parallelChildren`。指派到具体执行者的项按执行者串行。
- 结构性约束（同层单一进行中、成环、作用域越界、终态跳变）不可豁免。
- `awaiting-dependency` 的判据是前置项 `done`：前置项 `failed` 时后继会一直受阻，只能经 `work_waive` 显式豁免。

## 开发

- 构建：`pnpm -F @topos/plugin-work build`；测试：`pnpm -F @topos/plugin-work test`
- 相关设计裁决：`openspec/changes/topos-work-tree/`、`openspec/changes/topos-work-card-settled-state/`、`openspec/changes/topos-unified-plugin-boundary/`
