# 模型预设核实记录（S4 / U24「获取 API 密钥」）

核实日期：2026-12-05。方法：WebFetch 打开厂商官方文档页（下列 URL），由页面摘要取值；
DeepSeek、Anthropic、智谱、Kimi 四页另行复核了一次原文摘录，结果一致。
未在官方页面找到的不写进预设。预设名取厂商名，不是新增文案。

## Anthropic Messages 预设

| 预设 id                  | Base URL                                               | 模型 id（官方页原文）                                                          | 凭证放法                                      | 来源                                                                                                         |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `anthropic`              | `https://api.anthropic.com`                            | `claude-opus-5-5`、`claude-sonnet-5-5`、`claude-haiku-5-5`、`claude-fable-5-2` | x-api-key                                     | https://platform.claude.com/docs/en/models/overview ；密钥页 https://platform.claude.com/docs/en/get-api-key |
| `deepseek-anthropic`     | `https://api.deepseek.com/anthropic`                   | `deepseek-v4-pro`、`deepseek-flash`                                            | x-api-key（文档用 ANTHROPIC_API_KEY）         | https://api-docs.deepseek.com/guides/anthropic_api                                                           |
| `zhipu-coding-plan`      | `https://open.bigmodel.cn/api/anthropic`               | `glm-5.4`、`glm-5.3-flash`                                                     | Authorization: Bearer（ANTHROPIC_AUTH_TOKEN） | https://docs.bigmodel.cn/cn/coding-plan/tool/claude                                                          |
| `moonshot-anthropic`     | `https://api.moonshot.cn/anthropic`                    | `kimi-k3`                                                                      | Authorization: Bearer（ANTHROPIC_AUTH_TOKEN） | https://platform.kimi.com/docs/guide/claude-code-kimi.md                                                     |
| `dashscope-coding-plan`  | `https://coding.dashscope.aliyuncs.com/apps/anthropic` | `qwen3.7-plus`、`qwen3.6-plus`                                                 | Authorization: Bearer（ANTHROPIC_AUTH_TOKEN） | https://help.aliyun.com/zh/model-studio/coding-plan                                                          |
| `minimax-anthropic`      | `https://api.minimax.cn/anthropic`                     | `MiniMax-M4`                                                                   | Authorization: Bearer（ANTHROPIC_AUTH_TOKEN） | https://platform.minimax.cn/docs/token-plan/claude-code                                                      |
| `volcengine-coding-plan` | `https://ark.cn-beijing.volces.com/api/coding`         | `ark-code-latest`                                                              | Authorization: Bearer（ANTHROPIC_AUTH_TOKEN） | https://docs.volcengine.com/docs/ark/coding-plan-personal-ai-claude-code?lang=zh                             |

说明：

- 智谱、Kimi、MiniMax 文档在 Claude Code 配置里写 `glm-5.4[1m]` / `kimi-k3[1m]` / `MiniMax-M4[1m]`，`[1m]` 是 Claude Code 的上下文后缀，不是线上模型 id；预设只取不带后缀的 id（Kimi 文档的 cURL 示例即用 `kimi-k3`）。
- 火山方舟 Coding Plan 不能用 `/api/v3`（另计费）。
- 「未核实」不写进预设：火山方舟 `/api/plan` 地址（只见于搜索摘要）、Kimi Code 独立地址、硅基流动是否接受 Bearer。

## 「获取 API 密钥」控制台页

| 预设 id                                 | 密钥页                                                                 | 来源                                                                             |
| --------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `openai`                                | https://platform.openai.com/api-keys                                   | https://developers.openai.com/api/docs/quickstart                                |
| `deepseek` / `deepseek-anthropic`       | https://platform.deepseek.com/api_keys                                 | https://api-docs.deepseek.com/                                                   |
| `zhipu`                                 | https://bigmodel.cn/usercenter/proj-mgmt/apikeys                       | https://docs.bigmodel.cn/cn/guide/start/quick-start                              |
| `zhipu-coding-plan`                     | https://bigmodel.cn/apikey/coding-plan-per                             | https://docs.bigmodel.cn/cn/coding-plan/tool/claude                              |
| `moonshot` / `moonshot-anthropic`       | https://platform.kimi.com/console/api-keys                             | https://platform.kimi.com/docs/guide/agent-support                               |
| `dashscope`                             | https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key   | https://help.aliyun.com/zh/model-studio/get-api-key                              |
| `dashscope-coding-plan`                 | https://bailian.console.aliyun.com/cn-beijing/subscription/coding-plan | https://help.aliyun.com/zh/model-studio/coding-plan                              |
| `volcengine` / `volcengine-coding-plan` | https://ark.volcengine.com/region:cn-beijing/apikey                    | https://docs.volcengine.com/docs/ark/coding-plan-personal-ai-claude-code?lang=zh |
| `siliconflow`                           | https://cloud.siliconflow.cn/account/ak                                | https://docs.siliconflow.cn/cn/userguide/quickstart                              |
| `openrouter`                            | https://openrouter.ai/keys                                             | https://openrouter.ai/docs/api/reference/authentication                          |
| `minimax-anthropic`                     | https://platform.minimax.cn/console/plan                               | https://platform.minimax.cn/docs/token-plan/claude-code                          |
| `anthropic`                             | https://platform.claude.com/keys/api-keys                              | https://platform.claude.com/docs/en/get-api-key                                  |

## S8 相关事实

- Codex `~/.codex/config.toml`：`model_providers.<id>` 有 `name`、`base_url`、`env_key`、`experimental_bearer_token` 等；`wire_api` 现仅支持 `responses`（缺省亦然）。来源：https://learn.chatgpt.com/docs/config-file/config-reference
- cc-switch：供应商存 SQLite `~/.cc-switch/cc-switch.db` 的 `providers` 表（`settings_config` 列为 JSON 文本）。来源：https://github.com/farion1231/cc-switch 、`src-tauri/src/database/schema.rs`。
