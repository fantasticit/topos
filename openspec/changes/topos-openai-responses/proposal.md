# 提案：OpenAI 官方接口改走 `/v1/responses`

## Why

OpenAI 官方渠道（`https://api.openai.com/v1`）上，新一代推理模型在 chat completions 接口上
**带工具时不能调整推理强度**，服务端直接 400。Topos 的会话几乎每一轮都带工具，于是这类模型
在官方渠道上不可用。诊断见 `/private/tmp/…/diag-gpt/diagnosis.md`（协调者 scratchpad，不入库），
结论是：问题出在线上形状，不在模型目录或思考档位；官方推荐的工具调用接口是 Responses。

## What

- core 的 `createOpenAITransport` 增加一个 `wireApi` 选项（`'chat-completions' | 'responses'`），
  缺省值由端点地址决定：主机名为 `api.openai.com` 或 `*.api.openai.com` 走 Responses，
  其余仍走 chat completions。`stream` / `complete` / `completePrompt` 按它分派，
  `embed` / `listModels` 不变。
- 新增 Responses 的请求映射、流事件翻译与非流式解析。
- 加密推理续传：`assistant.message` 增加可选字段 `reasoningReplay`（传输层不透明的续传状态），
  只在模型名与线上形状都一致时回放。协议次版本 11 → 12。

## 用户裁决（2026-12-03，经协调者转达）

- D1 方案 A：按地址自动选，不加持久化字段、不露设置、无迁移、无界面、无新文字。
- D2 推理续传本轮做。
- D3 不请求推理摘要。
- D4 不改 `control/` 下任何文件；`core-modules.json` 登记留给用户决定。
- D5 不做错误提示改动；目录里的 `max` 档不动，待真机实测。

## 不做

- 宿主、命令行、模型档案、导入导出格式：一行不改（构造点都经 `createOpenAITransport`）。
- 界面：没有任何界面与文字变化，因此没有 UX 初稿。
- `previous_response_id`、`prompt_cache_key`、`parallel_tool_calls`、`truncation`、推理摘要。
- 续传失败后的自适应重试（见 tasks「已知口子」）。

## 影响

- `packages/topos-core/src/model/openai/`：新增 `wire-api.ts`、`responses-request.ts`、
  `responses-events.ts`、`responses-transport.ts`、`chat-response.ts`（搬移）。
- `packages/topos-core/src/model/`：`types.ts`、`stream.ts`、`result.ts`、`client.ts` 透传续传状态。
- `packages/topos-core/src/session/`：`types.ts`、`model-visible.ts`。
- `packages/topos-core/src/loop/step.ts`：写入续传状态。
- `packages/topos-core/src/protocol/version.ts`：次版本 12。
