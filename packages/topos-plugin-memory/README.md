# @topos/plugin-memory — 记忆

保存偏好、约定与背景信息，并在后续对话中使用。每个新轮次开始时在预算内注入一份记忆快照；模型可以显式写入、检索、更新和删除记忆；可选地由整理模型从已完成的对话中提取记忆建议，交由用户审核后应用。用户在设置中的「记忆」面板管理记录与候选。

## 能力

- **工具**（4 个）
  - `memory_write` — 显式写入一条记忆。入参 `text`，可选 `scope`（`user` 跨工作区 / `workspace` 本工作区，缺省 / `session` 仅本会话 / `run` 仅本次运行）、`recall`（`always` / `relevant`，缺省 `relevant`）、`tags`（逗号分隔）。
  - `memory_search` — 按正文和标签检索当前可见的活动记忆，返回稳定标识与修订号；可选 `scope`、`limit`（缺省 10）。
  - `memory_update` — 按修订号（`expectedRevision`）原位更新自己写入的记忆；目标是用户维护的记录时须带 `reason`，调用变为提交待审核候选，正式记录不变。
  - `memory_remove` — 按修订号删除自己写入的活动记忆；对用户维护的记录同样只能提交候选删除。
  - 四件都声明了 `sessionAccess: true`（协议 1.16），对认领会话的插件代会话执行方开放。
- **提示词节**：`memory`（`prompts/52-memory.md`，标志 `memory`）。
- **控制方法（control）**（19 个）
  - 记录：`memory.list`、`memory.create`、`memory.update`、`memory.remove`、`memory.history`、`memory.search`。
  - 候选：`memory.proposals.list`、`memory.proposals.accept`、`memory.proposals.reject`。
  - 设置：`memory.settings.get`、`memory.settings.update`。
  - 实例记忆：`memory.instances.bind`、`memory.instances.bound`、`memory.instances.list`、`memory.instances.create`、`memory.instances.update`、`memory.instances.remove`、`memory.instances.background.get`、`memory.instances.background.update`。这 8 个为 `peerOnlyControls`，只供插件间调用；实例身份由调用方声明，`owner` 必须与平台认证的来源插件一致。
- **界面（surface）**：`memory-settings`（「记忆」，描述「长期记忆与工作偏好」）— slot `settings`，`settingsPlacement: pane`，`settingsGroup: data-security`，`settingsOrder: 60`，嵌入式执行。
- **事件**：`plugin.p_QHRvcG9zL3BsdWdpbi1tZW1vcnk.context` — 每轮注入的记忆快照。
- **拦截器**
  - `memory-injection` — 请求前召回并注入记忆快照；装配配置 `inject: false` 时不注入，但工具仍可用。
  - `memory-organizer` — 步后调度记忆候选整理；仅在装配了整理调度器时生效。
- **会话上下文**：`memory-recall` — 为不经主循环的执行方的一轮提供同一份记忆召回结果（来源标签「记忆」）；会话绑定了实例记忆时使用实例仓储。
- **后台服务**：`memory-proposal-owner`。
- **运行接线**：`memory-model-context`。
- **扩展槽（consumed）**：`@topos/plugin-work.executors` — 登记执行者 `topos.memory.proposal`，以工作项形式执行候选整理任务。
- **迁移**：`dist/migrate.js` — 把旧版 `config.json` 中 `/models/bindings/topos.memory:embedding`、`/models/bindings/topos.memory:organizer`、`/models/profiles` 与 `/memoryProposals` 迁入 `/models/migrationClaims` 与 `plugin-settings/memory.json`；三个来源均为可选。
- **存储**：manifest 声明用户级数据目录 `memory/`；源码另在工作区数据目录 `memory/` 下保存工作区记忆、候选（`proposals/`）与实例记忆（`instances/`）。

## 启用与依赖

- 能力键 `memory`，`defaultEnabled: true`；声明了部署方环境变量 `TOPOS_MEMORY`，但因本插件固定启用而不生效。
- 固定启用：manifest 带 `pinnedReason`（停用后模型将无法记住此前对话中确认过的事实），环境变量与用户偏好都无法停用。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires` 为空；`dependencies`：`@topos/plugin-work`（`^0.0.1`，`required: false`）— 候选整理通过工作项执行；取不到工作项存储时整理任务无法执行，记忆的读写与召回不受影响。
- `modelSlots`（均为可选）：
  - `topos.memory:embedding`「记忆语义检索模型」（`purpose: embedding`）— 未配置或调用失败时使用关键词检索。
  - `topos.memory:rerank`「记忆重排模型」（`purpose: rerank`）— 未配置时保留原有排序。
  - `topos.memory:organizer`「记忆整理模型」（`purpose: chat`）— 从已完成的对话中提取记忆建议，由用户审核后应用。

## 配置

- 用户设置：`plugin-settings/memory.json`（`{ "version": 1, "proposalFormation": boolean }`），缺省 `proposalFormation: false`；经 `memory.settings.get` / `memory.settings.update` 读写。候选整理仅在 `proposalFormation` 为 `true` 且绑定了整理模型时启用。
- 模型：三个模型槽在宿主的模型绑定中配置。
- 运行配置 `extensions['topos.memory']`（`MEMORY_CONFIG_KEY`）由本插件运行贡献或组合根写入，不是用户配置项；可选字段包括 `budgetTokens`、`contextWindowTokens`、`rerankTimeoutMs`、`embeddingTimeoutMs`、`inject` 等。

## 限制与注意事项

- 记忆快照为空只表示本轮没有自动召回结果，不代表记忆库中不存在相关内容。
- 更新与删除必须携带 `expectedRevision`；版本冲突时须重新读取，不覆盖较新的修改。
- 模型只能直接修改自己写入的记录。

## 开发

- 构建：`pnpm -F @topos/plugin-memory build`（含 surface 的两次 vite 构建）；测试：`pnpm -F @topos/plugin-memory test`
- 相关设计裁决：`openspec/changes/topos-memory-plugins/`、`openspec/changes/topos-memory-context/`、`openspec/changes/topos-memory-rerank-model/`、`openspec/changes/topos-memory-settings-feedback/`、`openspec/changes/topos-unified-plugin-boundary/`
