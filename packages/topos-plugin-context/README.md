# @topos/plugin-context — 上下文管理

管理一次运行的上下文容量：超长工具输出转存并在上下文中只留截断附注与定位符，模型可按需分段回读；接近上限时发出容量提醒；在获得授权时自动压缩对话历史。同时为输入框提供上下文用量浮层，让用户看到当前会话的估算用量构成。

## 能力

- **工具**（2 个）
  - `blob_read` — 按定位符（工具结果末尾截断附注中的 `locator=…`）回读此前被截断的完整内容，可用 `offset` / `length` 分段取回；只能读本次会话产生过的定位符。
  - `context_search` — 按词法（`query`，最多 256 字符）或原始消息序号（`sourceSeq`）发现当前会话的历史来源；只返回来源与完整引用，不返回正文，正文用 `blob_read` 核实。
- **提示词节**：`context-management`（`prompts/70-context.md`）— 由标志 `compaction` 控制，仅在本轮启用自动压缩时出现。
- **控制方法（control）**：`context.usage` — 按 `workspaceId` / `sessionId` 估算会话上下文用量，返回估算 token 数、上限及其来源（`configured` / `assumed`），并按 `system` / `conversation` / `tools` / `injected` 分项。
- **界面（surface）**：`context-usage`（「上下文用量」）— slot `composer-addon`，`layout: popover`，`composerTrigger: status`。
- **事件**：`plugin.p_QHRvcG9zL3BsdWdpbi1jb250ZXh0.compaction-summary`、`…compaction-started`、`…compaction-finished` — 压缩摘要与压缩起止；本插件为诊断页登记各自的回放条目。
- **拦截器**
  - `tool-output-spill` — 单条工具结果超过上限时转存，上下文中只保留截断内容与定位符。默认装上。
  - `context-compaction` — 仅在 `mode` 为 `auto` 时装上：越过阈值即生成摘要改写模型历史。
  - `context-pressure` — 用量越过提醒档位时发出容量提醒。
- **运行接线**：`context-runtime` — 每轮按主模型的上下文窗口与通用策略生成运行配置，并把 `blob_read`、`context_search` 登记为专家可选工具。

## 启用与依赖

- 能力键 `context-management`，`defaultEnabled: true`；未声明 `environmentKey`。
- 固定启用：manifest 带 `pinnedReason`（超长内容的转存与回读依赖此项），环境变量与用户偏好都无法停用。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires` 为空；`dependencies`：`@topos/plugin-work`（`^0.0.1`，`required: true`）。由于本插件固定启用，它的必需依赖同样被强制开启。
- 无 `modelSlots`；摘要缺省使用主对话模型。

## 配置

运行配置由本插件的运行贡献自行写入，或由组合根覆盖，不是用户配置项：

- `extensions['topos.context']`（`CONTEXT_CONFIG_KEY`，`ContextConfig`）
  - `limitTokens` — 上下文上限。取自本轮主模型的 `contextWindowTokens`；未配置时使用假定值 `1000000`，并标记 `limitSource: 'assumed'`。
  - `mode` — `auto`（越阈即压）或 `notify`（只发提醒）。仅当主模型配置了上下文窗口且通用策略 `automaticModelHistoryRewrite === true` 时为 `auto`。
  - `lifecycleId` — 运行时实例标识，用于判定未闭合的压缩是进行中还是孤儿。
  - 可选：`threshold`（自动压缩触发比例，缺省 `0.8`）、`thresholds`（提醒档位，缺省 `[0.8]`）、`keepRecentEvents`、`summaryModel`（缺省与主对话同一模型）、`history`。
- `extensions['topos.spill']`（`SPILL_CONFIG_KEY`，`SpillConfig`）
  - `enabled` — 给 `false` 才不装溢出策略；缺省装上。
  - `outputLimit` — 单条工具结果进入上下文的字符上限，缺省 `30000`。

## 限制与注意事项

- 上限为假定值时只驱动提醒，不驱动压缩。
- `context_search` 的词法索引只覆盖已授权的原始日志模型表示，不保证覆盖转存输出中未记录的中段；分段读取不等于全文恢复。

## 开发

- 构建：`pnpm -F @topos/plugin-context build`（含 surface 的 vite 构建）；测试：`pnpm -F @topos/plugin-context test`
- 相关设计裁决：`openspec/changes/topos-context/`、`openspec/changes/topos-context-working-set/`、`openspec/changes/topos-tool-output-budget/`、`openspec/changes/topos-unified-plugin-boundary/`
