# @topos/plugin-subagent — 子代理

让 agent 把一件能用一段任务说明讲清的事交给隔离的子会话执行，并把子会话的结论作为一份报告带回父会话上下文。子会话看不到父会话的对话历史，`task` 是它唯一的输入；它以所选专家的身份运行，专家决定其工具面、提示词与文件效果模式。每次委派在工作项树上对应一项，便于跟踪、重发与回收。

## 能力

- **工具**（3 个）
  - `subagent_start` — 起一个子代理。入参 `expert`（专家名，须逐字照抄专家清单）、`task`（任务说明），可选 `retry_of`（重发某个失败子代理时填其标识，原项被改为已取消并注明由谁接手）。宿主提供了提问应答通道时，每次派发前先向用户确认（展示专家名与任务说明全文），用户不同意则本次调用失败。
  - `subagent_wait` — 等待派出的子代理返回；可选 `id` 只等其中一个，不给则等全部在飞的子代理。结论在下一步开头进入上下文。
  - `subagent_experts` — 列出可委派的专家：名字与各自的适用时机。
- **提示词节**：`subagent`（`prompts/66-subagent.md`，委派时机、任务说明写法、失败重发规则）；`subagent-ask`（`prompts/67-subagent-ask.md`，仅在启用派发确认时出现，由动态标志 `subagentAsk` 控制）。
- **事件**：`plugin.p_QHRvcG9zL3BsdWdpbi1zdWJhZ2VudA.report` — 子代理报告进入父会话的会话事件。进入模型的正文在写入时封存为模型投影；同一条事件还封存历史卡片呈现、派生会话标识（用于把子会话用量计入父会话）与一次计量。
- **拦截器**：`subagent-agent-extension` — 与三个工具共用同一套运行内状态：步首排空报告收件箱；运行收尾前等待在飞子代理返回并最后排空一次收件箱（不设额外墙钟超时）。
- **运行接线**：`subagent-runtime`。
- **派生会话**：标记 `sub`，`attested: true`。
- **计量**：`expert-dispatch`（标题「协作任务」），按专家计数委派次数。
- **扩展槽（consumed）**：`@topos/plugin-work.executors` — 登记执行者 `topos.subagent`，承接在别处建好、再推进到进行中的专家工作项；运行关闭时中断全部在飞子代理。本次运行没有子代理执行环境时，启动该项会失败并由工作项派发层回滚。

## 启用与依赖

- 能力键 `subagent`，`defaultEnabled: true`；部署方环境变量 `TOPOS_SUBAGENT`（显式设置即锁定界面开关）。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires`：`@topos/plugin-work`；`dependencies`：`@topos/plugin-work`（`^0.0.1`，`required: true`）。`@topos/plugin-work` 未启用时本插件不启用。
- 无 `modelSlots`；子代理的模型由装配配置 `modelOf` 映射，不给即与父代理使用同一个模型。

## 配置

本包从运行配置 `extensions['topos.subagent']`（常量 `SUBAGENT_CONFIG_KEY`）读取装配配置，由组合根写入，不是用户配置项。不给这个键即整块不装。字段（`SubagentSuiteConfig`，`workStore` 除外）：

- `experts`（必填）— 专家配置来源；`definitions` — 按专家名索引的专家正文。
- `lifecycleId`（必填）— 运行时实例标识，孤儿判定依赖它。
- `newId`（必填）— 子代理标识生成函数。
- `maxDepth`、`depth` — 子代理链深度限制与当前深度。
- `modelOf` — 子代理模型档位映射。
- `maxTurns`、`maxToolFailures`、`maxRetryableFailures` — 子代理的轮数、失败与重试预算。
- `ask` — 宿主的提问应答通道；给了即启用派发前确认。
- `extraWritableRootsByMode` — 派生运行按权限档位取得的额外可写根。

## 限制与注意事项

- 每位专家只回报一次，没有第二轮追问；任务说明须一次写全。
- 经 `retry_of` 对同一件事重发最多 2 次（`MAX_SUBAGENT_RETRIES`），达到上限后须向用户说明情况；流程中的一步不能用 `retry_of` 重发。
- 报告写入会话日志：未调用 `subagent_wait` 时，本轮收尾才返回的结论在下一轮可见。

## 开发

- 构建：`pnpm -F @topos/plugin-subagent build`；测试：`pnpm -F @topos/plugin-subagent test`
- 相关设计裁决：`openspec/changes/topos-subagent/`、`openspec/changes/topos-subagent-dispatch-review/`、`openspec/changes/topos-unified-plugin-boundary/`
