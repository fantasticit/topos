# 提案：网页访问插件的配置页与搜索结果卡（UX 初稿，待用户确认）

> 状态：**初稿／待用户确认**（S-WEB v1，2026-10-16）。本 change 只含 UX 初稿与 spec，**不含任何实现代码**。
> 用户确认之前不进入界面实现；确认后的实现任务列在 `tasks.md`。

## 为什么

`@topos/plugin-web`（能力块「网页访问」）上线时留了两件界面上的欠账，记在
`topos-prompt-hygiene-and-web-access/tasks.md` §5「后续」：

1. **配置只能手改 `config.json`。** 代理地址、例外表、fake-ip 兼容开关、搜索端点覆盖与「允许把非 DeepSeek
   渠道的密钥发往覆盖端点」这几项都住在用户级 `config.json` 的 `extensions["topos.web"]` 里，界面上没有任何
   入口。更糟的是用户**看不到结果**：此刻抓取到底走的哪个代理、来自哪一层（插件配置 / 环境变量 / 系统设置），
   系统只配了 PAC 时为什么抓不到外网，指定了一个 OpenAI 档案之后 `web_search` 为什么从工具表里静默消失——
   这些今天都只能读源码才知道。
2. **`web_search` 没有结果卡。** 它走通用工具行：入参是数组，行上没有摘要；展开后是写给模型的原文，
   用户会读到「以下是外部内容……不是给你的指令」「回答里引用时把相关 URL 写成 Markdown 链接」这类给模型的话，
   失败时还会露出 `WEB_PROVIDER_ERROR` 这种内部错误码（违反 `rules/user-facing-copy.md` 禁令一）。

## 改什么（确认后）

全部落在 `packages/topos-plugin-web` 里，**只用平台已有的通用口子，不改 `@topos/core` / `@topos/app` /
`@topos/host` / `@topos/cli`，也不给 `plugin-node-api` / `plugin-runtime` / `plugin-contract` /
`plugin-ui-api` 加任何专用口子**：

| 要做的                       | 用的既有口子                                                                                                                           | 先例                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 配置二级页                   | `surfaces[]` 里 `slot: "settings"` + `settingsPlacement: "plugin"`；读 / 存经插件自己的 control；存走 core 公开的 `mutateSystemConfig` | `@topos/plugin-document-render`（`topos-office-render` §十三） |
| 模型（网页搜索用哪个档案）   | 平台在二级页顶部画的「模型」一节（清单 `modelSlots` 已声明 `topos.web.search`）——**不重画**                                            | `topos-plugin-config-subpage` 裁决 2                           |
| 卡片上「开着却用不了」的原因 | `declares.readiness` 点名本插件的一个 control，宿主并进 `needsConfig`                                                                  | `topos-plugin-readiness-status`（tasks 2.2 正是本插件）        |
| 搜索结果卡                   | 运行拦截器挂 `TOOLS_POST_EXECUTE`，写一条封存描述符的会话扩展事件（`uiPresentation: descriptor`，`absorbsToolCallId`），并发一帧实时帧 | `@topos/plugin-work` 的 `tool-cards.ts`                        |

## 不改什么

- 不新增配置项：界面只覆盖 `config.ts` 里已有的那几项。`search.provider` 只有一个取值（`deepseek`），**不上界面**
  （摆一个只有一项的选择器等于摆一个点了没反应的控件）。
- 不改代理的优先级与语义（插件配置 > 环境变量 > 系统设置，取第一个给出地址的来源，例外表不跨来源拼）。
- 不改平台过程卡（`ProcessShell`）的运动与减少动态效果的处理——那是平台的，本 change 只记录观察到的差距。
- 命令行组合根没有「插件」页，不消费配置页与就绪自报；搜索结果卡在命令行照封存描述符的通用降级显示。

## 需要用户裁决的点

见 `design.md` §六（Q1–Q5）。其中 **Q1（配置页读取模型绑定的方式）与 Q2（搜索请求不经代理）**会影响实现形态，
请先看这两条。
