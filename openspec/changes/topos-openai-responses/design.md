# 设计：OpenAI `/v1/responses` 传输层

## D1 接口类型按地址自动选（方案 A）

- 判定只有一处：`packages/topos-core/src/model/openai/wire-api.ts` 的 `defaultWireApiOf(baseUrl)`。
  主机名等于 `api.openai.com` 或以 `.api.openai.com` 结尾时走 `responses`，其余走 `chat-completions`；
  地址解析失败按 `chat-completions`（不合法地址在 `requireConfig` 就被拒绝）。
- 判据是**主机名**，不是地址字符串包含 `openai`：`http://127.0.0.1/openai/v1` 一类本地反代仍走 chat。
- `createOpenAITransport` 增加 `wireApi?: OpenAIWireApi` 选项，显式值优先。`stream` / `complete` /
  `completePrompt` 按它分派；`embed` / `listModels` 不变（两种接口的这两条路径相同）。
- 宿主主会话、压缩、子任务、辅助模型、命令行主端点与辅助模型都经 `createOpenAITransport` 构造，
  **一行不改**即生效；没有持久化字段、迁移、界面与新文字。
- 措辞修订：`transport.ts` 的「本包不认识任何端点」继续成立，含义收窄为「**不猜端点地址、不读环境
  变量；只按已给出的地址选择同一家提供方的线上形状**」。平台中性：这是协议提供方的官方主机名，
  与任何插件无关；core 已有按模型名识别方言的先例（`inline-reasoning.ts`）。

## D2 请求映射（`responses-request.ts`）

| 本包历史                                   | Responses 请求体                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 开头连续的 `system` 消息                   | 合并为 `instructions`（`\n\n` 连接）                                                                                         |
| 中途的 `system` 消息                       | 原位写成 `{type:'message', role:'developer'}`，前缀逐字节稳定（core-foundation D4）                                          |
| `user` 文本加图                            | `input_text` + `input_image`（data 地址，`detail:'auto'`）；取不到字节的丢弃                                                 |
| `assistant` 文本                           | `{type:'message', role:'assistant', content}`；有续传 phase 时原样回填                                                       |
| `tool_use`                                 | `{type:'function_call', call_id, name, arguments}`，**不带 `id`**                                                            |
| `tool_result`                              | 每个结果一条 `function_call_output`；失败沿用 `request.ts` 导出的 `ERROR_PREFIX`                                             |
| 工具结果的图                               | 这一批 output 排完后补一条只含 `input_image` 的 user 消息（与 chat 同一处置）                                                |
| `tools`                                    | 扁平 `{type:'function', name, description, parameters, strict:false}`                                                        |
| `thinking.effort`                          | 有值才带 `reasoning:{effort}` 与 `include:['reasoning.encrypted_content']`；`toggle` 无对应参数，忽略                        |
| `maxOutputTokens` / `temperature` / `topP` | `max_output_tokens`（含推理 token）/ 有值才透传                                                                              |
| 固定                                       | `store:false`；不带 `previous_response_id`、`parallel_tool_calls`、`tool_choice`、`truncation`、`prompt_cache_key`、推理摘要 |

`store:false` 的理由：历史在本地，靠投影重建（压缩、视图折叠、分叉都会改写历史），依赖服务端链路的
`previous_response_id` 与这些机制冲突，也不把对话留在服务端。代价是推理只能靠加密内容回放（D4）。

`completePrompt`：`{model, input: prompt, stream:false, store:false}`，**温度只在调用方给出时透传**
（chat 那条路缺省补 0；推理模型可能拒收温度，Responses 这条路不替调用方补）。

## D3 流事件与非流式解析（`responses-events.ts`）

| 事件                                                                      | 产出                                                                                                                              |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `response.created`                                                        | `message_start{messageId: response.id}`                                                                                           |
| `response.output_text.delta` / `response.refusal.delta`                   | `text_delta`（拒答也要让用户看到）                                                                                                |
| `response.reasoning_summary_text.delta` / `response.reasoning_text.delta` | `reasoning_delta`，换段补 `\n\n`                                                                                                  |
| `response.output_item.added`（function_call）                             | 记 `item_id → {call_id, name}`，产出 `tool_call_start`                                                                            |
| `response.function_call_arguments.delta`                                  | **按 `item_id` 查回 `call_id`**，产出 `tool_call_input_delta`                                                                     |
| `response.output_item.done`（function_call）                              | 没收到过增量就整段补一次，再 `tool_call_end`                                                                                      |
| `response.output_item.done`（reasoning / message）                        | 收进续传项（D4）                                                                                                                  |
| `response.completed`                                                      | 续传块（若有）→ `stop`（有调用 `tool_use`；只有拒答 `refusal`；否则 `end_turn`）→ `usage`                                         |
| `response.incomplete`                                                     | `max_output_tokens` → 截断；`content_filter` → 拒答；其余 `unknown` 并留原文                                                      |
| `response.failed`                                                         | 抛 `OpenAIEndpointError(message, {code})`，分级交给 `retry.ts`（`server_error` 过载、`rate_limit_exceeded` 限流）                 |
| `type:'error'` 事件                                                       | 同上。**实现时核实**：SDK 7.4.0 只在 data 顶层有 `error` 键时才抛，`{type:'error', code, message}` 会原样交出来，所以本层自己处理 |
| 其余                                                                      | `unknown`（读取端忽略）                                                                                                           |

`toEndpointError` 放行本层转出的 `OpenAIEndpointError` 并补一道脱敏：走兜底分支会把小写的端点错误码当成
非 errno 丢掉。非流式 `responsesResultOf` 与流式共用 `stopOfResponse` 与 `reportUsage`，整体 `failed`
同样抛错。用量：`input_tokens` 含缓存命中量（与 chat 同口径做减法），`output_tokens` 含推理 token；
`reported` 按 `RESPONSES_USAGE_WIRE_NAMES` 如实报。取消、重试与 chat 同一出口，不新增重试逻辑。

`responses-transport.ts` 只按结构描述 SDK 客户端（`ResponsesClient`），不新增引 SDK 的文件：
`test/model/openai/boundary.test.ts` 逐个点名引 SDK 的文件，这道守卫没有改。

## D4 推理续传与事件形状扩展（协议次版本 12）

形状（通用命名，不写死 OpenAI）：

```ts
// session/types.ts（model/types.ts 重新导出，避免 model → session 的反向依赖成环）
interface ReasoningReplay { wire: string; model: string; items: readonly unknown[] }
AssistantMessageEvent.reasoningReplay?: ReasoningReplay
ModelContentBlock reasoning 块：{ kind:'reasoning'; text; replay?: ReasoningReplay }
ModelStreamChunk 增加 { type:'reasoning_replay'; replay }
ModelCallResponse / ModelCallResult 增加可选 reasoningReplay
```

数据流：`responses-events.ts` 收带 `encrypted_content` 的 reasoning 项（不带的不收：`store:false` 下回放它
会被按 id 查找而 400）与消息 `phase` → 终态前产出 `reasoning_replay` → `stream.ts` / `result.ts` /
`client.ts` 原样进结果 → `loop/step.ts` 写进 `assistant.message` → `model-visible.ts` 在推理文字为空但
续传状态存在时也产出 reasoning 块 → `responses-request.ts` 只在 `wire === 'openai-responses'` 且
`model === request.model` 时，把 reasoning 项排在这一步的消息与调用之前、phase 回填到消息上。

这是对契约的扩展，不是 SDK 渗漏：core 不解析 `items`，循环只透传；`loop/`、`tools/`、`security/` 仍不引
SDK 与传输层实现。chat completions 的 `request.ts` 不读 replay，带不带续传数据请求体逐字节相同（有用例）。

**全量回放**，不只回放当前交互：只回放「最后一条用户消息之后」那段，下一轮用户消息一来上一轮的 reasoning
项就会从历史中间消失，前缀变化、自动缓存失效，与「追加式守卫就是缓存策略」冲突。代价是请求体随会话增长。

兼容：字段可选，老端忽略即按不续传处理；主版本、会话目录不动。`observability/replay-entry-validation.ts`
不加这个字段（加密内容不进观测导出）。**与 feat/browser-p3 同时升到 12，后合者需顺延。**

## 支持范围

确认：用户，2026-12-04

### 支持

- OpenAI 官方接口走 Responses。结论：渠道接口地址主机名为 `api.openai.com` 或 `*.api.openai.com` 时，主会话、压缩、子任务、辅助调用改走 `/v1/responses`；其他地址照旧走 chat completions。来源：用户选择。
- 多轮推理续传。结论：`assistant.message` 增加通用可选续传字段，仅在模型名与接口类型一致时回放全部历史；线上协议次版本 +1。来源：用户选择。
- 核心模块登记。结论：OpenAI 传输层源文件与用例登记进 `control/rules/core-modules.json`。来源：用户选择。

### 不处理

- 接口类型设置项。结论：不存字段、不露出设置、无迁移、无新界面文字。来源：用户选择。
- 推理摘要。结论：不请求、不显示推理摘要。来源：用户选择。
- 错误提示改写与目录「最高」档。结论：本轮不改，「最高」档待真机测后再定。来源：用户选择。
- 辅助调用写死的温度与输出上限、换组织密钥后的续传失效。结论：记为已知口子，不在本轮处理。来源：默认假定。

### 可接受的异常

- 续传数据与当前模型或接口不一致。结论：不回放，按无续传发送。来源：默认假定。
- 非官方地址的 OpenAI 兼容网关。结论：行为不变，仍走 chat completions。来源：默认假定。

### 兼容范围

- 协议。结论：次版本增量扩展，老端忽略新字段；与 feat/browser-p3 同时升到 12，后合者顺延。来源：常设边界。
- SDK。结论：沿用锁定的 openai@7.4.0，不升级、不新增依赖。来源：默认假定。

### 人工兜底

- 真机验证。结论：用户在桌面开发版用自己的 OpenAI 官方渠道按 change 的 7 步验证；代理不读密钥、不发真实请求。来源：常设边界。
