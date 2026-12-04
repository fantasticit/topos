# Cindy 与 Topos（梅莉）在「像用 Codex 一样完成任务」上的差距分析

2026-12-02。只读源码调研，未改任何仓库文件。

## 0. 取证基线与标注

| 项           | 值                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Cindy 最新版 | `60d74021b666870e35fdac8d9b712353199e6b8b`（浅克隆在 scratchpad 的 `cindy-latest`）                                        |
| Cindy 旧快照 | `d0d6a9d3`。`<tmp>/topos-cindy-ux-reference` 工作区已被系统清理到只剩约 60 个文件，子代理改从其 git pack 只读取证          |
| Topos        | worktree `topos-worktrees/fix-plugin-toggle-scroll`，HEAD `fcd409569`                                                      |
| 许可         | Cindy 根 `package.json` 为 Apache-2.0，`claude-agent-sdk` 为 Anthropic 商业条款（Topos 已作为依赖引入 0.3.333，未 vendor） |

路径缩写：

- Cindy：`MC/` = `packages/maker-core/src/agents/`，`R/` = `apps/desktop/src/renderer/`，`DM/` = `apps/desktop/src/main/`，`PR/` = `docs/product-rules/`。
- Topos：`LE/` = `packages/topos-plugin-local-engines/src/`，`APP/` = `packages/topos-app/src/`，`CORE/` = `packages/topos-core/src/`。

行号标注：

- **[新]**：我在 `60d74021` 上逐条重查过的行号。
- **[旧]**：`d0d6a9d3` 的行号（来自子代理或旧调研）。对应文件我已确认在最新版仍存在，但行号会偏移（`codex/index.ts` 17028 → 17802 行，`claude-code/index.ts` 8740 → 9205 行）。
- **[未核实]**：没读到代码证据，只是推断。

**先纠正任务说明里的两个前提：**

1. 引擎集成不在 `packages/topos-plugin-external-agent`。该包已不存在，现在是 `packages/topos-plugin-local-engines`（清单 `capability.key: local-engines`，协议 1.14）。
2. 旧调研 `research/cindy-cli-dispatch.md` 的 (b) 对照表大半已过时。它描述的「每轮起进程、`approvalPolicy: never`、无审批回路、无额度、事件只有 5 类」都已被后续实现推翻。当前 Topos 已有常驻进程、结构化事件、审批回路和额度。**差距已从「后端协议没接」转移到「事件语义没接全 + 呈现层 + 首次使用门槛 + 没跑过真机」。**

---

## 1. Cindy 端到端是怎么做到的

### 1.1 选模型 / 引擎

- 用户只选模型，引擎按来源自动配（openai→codex、anthropic→claude-code），思考深度与 Fast 收在模型行浮层。规则：`PR/model-selector-unified.md:13-15` [旧]。
- 新草稿默认权限档是 `auto`：`R/state/newMakerDraft.ts:267,277,288` [新]。
- 二进制由 Cindy 自己下载并锁版本，启动页显示进度：`tools/claude/latest.json` 锁 `claude-code 2.1.321`，SDK 锁 `0.3.321`（`packages/maker-core/package.json:51` [新]）；下载逻辑 `DM/agent-binaries/` [旧]。**用户不需要自己装 CLI，也没有「授权可执行文件」这一步。**

### 1.2 建会话与发消息

- Codex：单个常驻 `codex app-server`，每会话一个 thread，`initialize` 带 `experimentalApi: true`（`MC/codex/app-server/host.ts:974` [新]）。
- Claude：`claude-agent-sdk` 的 `query()` 加流式输入，每会话一个常驻进程；`includePartialMessages: true`（`MC/claude-code/index.ts:4754` [新]），`settingSources` 沿用 user/project/local（`:4890` [新]），`thinking: {type:'adaptive', display:'summarized'}`（`:3063` [新]）。
- 运行中再发：默认排队，可改为同轮插话。默认值 `R/hooks/useComposerFollowUpPreference.ts:21` [新]；Codex 走 `turn/steer`（`MC/codex/index.ts:15905,15956` [新]）；Claude 往流式输入推一条（`MC/claude-code/index.ts:5154-5158` [新]）。队列面板 `R/components/new-chat/PendingQueuePanel.tsx`（864 行 [新]），可拖拽、编辑、逐行插话。

### 1.3 流式输出

统一事件 17 类：`packages/maker-core/src/types/events.ts:31-48` [新]。

| 内容        | 协议能力                                                                                                                                                                                                                                                | 呈现                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 正文        | Codex `item/agentMessage/delta`（`MC/codex/translator.ts:1803` [新]）；Claude `stream_event` 的 `text_delta`                                                                                                                                            | 每 32ms 合批，逐词淡入而非逐字打字机（`R/components/chat/rehypeStreamWordFade.ts` 674 行 [新]；合批常量 `makerChatStore.ts:7913` [旧]）                        |
| 思考        | Codex `item/reasoning/summaryTextDelta` + `summaryPartAdded`（`host.ts:88-116` [新]），且 `turn/start` **恒传 `summary:'auto'`**（`MC/codex/app-server/protocol.ts:328-332` [新]）；Claude `thinking_delta`（`MC/claude-code/translator.ts:1924` [新]） | `ThinkingCard.tsx`（279 行 [新]）：默认折叠、运行中计时、结束显示时长                                                                                          |
| 命令        | `item/started` / `item/completed` 的 `commandExecution`；**主动退订 `outputDelta`**（`host.ts:117-119` [新]），输出只取完成时的 `aggregatedOutput`                                                                                                      | 一行动作行（`AgentActionRow.tsx` 1336 行 [新]）：Spinner→Check、命令文本、就地展开看输入与结果。**Cindy 没有命令实时输出**                                     |
| 文件改动    | Codex `fileChange` item + `turn/diff/updated`（`host.ts:92` [新]，翻成 `turn_diff`：`MC/codex/index.ts:4256-4264` [新]）；Claude 无原生 diff，宿主在写前备份原文（`DM/turn-change-set/store.ts:936` [新]）                                              | 动作行上显示文件 chip 与 `+N/-N`，点开 diff；每轮一张「本轮改动」卡（`TurnChangesCard.tsx` 347 行 [新]），带撤销 / 重新应用 / 审阅，审阅进右侧逐文件 diff 面板 |
| 计划 / todo | Codex `turn/plan/updated`（`host.ts:98` [新]）翻成 `tool_use(update_plan)`（`translator.ts:1277` [新]）；Claude TodoWrite                                                                                                                               | 流内计划卡；滚出视野后输入框上方常驻「Step N / M」胶囊（`PinnedPlanPanel.tsx` 229 行、`TodoListCard.tsx` 510 行 [新]）                                         |
| 连续工具    | —                                                                                                                                                                                                                                                       | 聚成「工作过程」组（`WorkGroupBlock.tsx` 729 行 [新]）：运行中只露最近 5 条，完成后折叠成「已工作 Xs」，**正文与工具组按时间交错**                             |
| 子代理      | Claude `task_*`、Codex `collabAgentToolCall` → `agent_task_update`（`events.ts:37` [新]）                                                                                                                                                               | 嵌套 `AgentTaskCard.tsx`（821 行 [新]），可展开，可进右栏看子代理完整对话流                                                                                    |

### 1.4 审批

- Codex：服务端请求 `item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`、`item/tool/requestUserInput`（类型定义 `protocol.ts:639-769` [新]），决定值含 `acceptForSession`（`MC/codex/index.ts:9040,9423` [新]）。
- Claude：SDK `canUseTool` 分三路——AskUserQuestion → `ask_user_question`，ExitPlanMode → `plan_review`，其余 → `permission`（`MC/claude-code/index.ts:1028,2526-2527,2673` [新]）。
- 界面：`PermissionPrompt.tsx`（339 行 [新]）**替换输入框**。Enter 允许一次，Ctrl/⌘+Enter 本会话允许，Esc 拒绝 [旧 :1-14,165-176]。`AskUserQuestionPrompt.tsx`（2156 行）是多步向导。`PlanActionCard.tsx`（390 行）+ `PlanViewerCard.tsx`（418 行）做计划审阅：Enter 批准，写反馈即要求修订。
- 等待审批时：会话列表亮蓝点（`R/features/cc-agent/sidebar/SessionStatusIcon.tsx:11` [新]），并发 `needs-reply` 系统通知（`DM/notificationService.ts:138` [新]）。

### 1.5 中断、继续、出错

- 中断：Claude `q.interrupt()`（`MC/claude-code/index.ts:3830` [新]），Codex `turn/interrupt`。
- 中断或出错后：`InterruptedTurnBanner.tsx`（212 行 [新]）给「继续任务」，`ErrorBanner.tsx`（1310 行 [新]）给「重试 / 忽略」。
- 自动重试中有横幅：Codex `willRetry`、Claude `api_retry` 都翻成非终止 error [旧 `codex/translator.ts:1123-1140`、`claude-code/translator.ts:1133-1215`]。
- 额度耗尽：显示「将于 X 自动继续」，到点自动续跑（`PR/usage-limit-auto-continue.md` [旧]）。

### 1.6 恢复历史

- 消息从 Cindy 自己的本地库加载，不从引擎读回 [旧]。
- 续聊：Codex `thread/resume`，原生历史损坏时用 Cindy 自己的记录做交接（`MC/codex/history-recovery.ts` [旧]）。
- 导入 CLI 既有会话：`DM/session-import/sources/claude.ts`、`codex.ts` 等 12 个来源 [新，目录已核对]；界面 `R/components/settings/SessionImportSection.tsx`（1057 行 [新]）。
- 分叉、回滚（`RewindPreviewDialog.tsx` 414 行）、编辑最后一条重发（`UserMessageEditBox.tsx` 476 行）[新，文件已核对]。

### 1.7 额度与上下文

- Claude `get_usage` 控制请求 + `rate_limit_event`；Codex `account/rateLimits/read` + `account/rateLimits/updated`（`host.ts` 订阅表 [新]）。细节见旧调研 a3，本次未逐行重查。
- 上下文用量环 `R/components/status/ContextCapacityRing.tsx`（285 行 [新]），点击可手动压缩；`compact_boundary` 渲染为分隔线。

---

## 2. Topos 逐环节对照

判定四档：**已做到** / **做了但体验差** / **没做** / **做了但没验证**。

> 全局前提：下表「已做到」只表示代码路径与录制回放用例存在。**两款引擎都没有在开发版跑通过真实一轮**（Claude SDK 打包修复后未跑；Codex p26/p29/p3c 冒烟未跑；Windows 全未验证）。所以凡涉及真实 CLI 行为的「已做到」，实际都是「做了但没验证」。

| 环节                      | Topos 现状                                                                                                                                              | 判定                                                                                                                                       | 证据                                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选模型 / 引擎             | 模型菜单里有插件贡献的引擎行，按工作区问 `session.engines.list`；选择只有三格 `{engineId, ref, permission}`                                             | 做了但体验差：**没有思考档位与 Fast**                                                                                                      | `APP/features/models/application/use-session-engine-models.ts:34-36`；`packages/topos-plugin-contract/src/session-engine-declaration.ts:145-157`；合成档案不带 effort：`LE/engine/engines.ts:142-151` |
| CLI 来源                  | 用系统 PATH 上的 CLI，可执行文件经平台进程授权，摘要不一致即拒启动                                                                                      | 做了但体验差（见 3.2）                                                                                                                     | 清单 `executables[].source:"system"`、`userSelected:true`（`packages/topos-plugin-local-engines/package.json`）；`LE/failure-cause.ts:58-63`；`LE/surface/model/recovery.ts:62-63`                    |
| 首次授权                  | 「引擎 × 工作区 × 档位」弹一次授权卡，升档再问                                                                                                          | 已做到，但叠加在程序授权之上                                                                                                               | `LE/engine/engine-consent.ts:86-141`                                                                                                                                                                  |
| 建会话                    | 按轮认领，不持有会话；会话 × 引擎各留一份任务                                                                                                           | 已做到                                                                                                                                     | `LE/node/session-input/index.ts:48-60`；`engine-bind.ts:67-94`                                                                                                                                        |
| Codex 驱动                | 常驻 app-server，多 thread，空闲 10 分钟回收，`experimentalApi: false`                                                                                  | 做了但没验证                                                                                                                               | `LE/providers/codex-host.ts:28,277-278`；`codex-params.ts:18-21`                                                                                                                                      |
| Claude 驱动               | SDK 持久 Query，流式输入，`spawnClaudeCodeProcess` 交回平台监督，空闲 10 分钟                                                                           | 做了但没验证                                                                                                                               | `LE/providers/claude-session.ts:44,195-229`                                                                                                                                                           |
| 发消息                    | 每句末尾追加一段语言说明；别的执行者答过的轮次包成 JSON 快照前置                                                                                        | 做了但体验差（见 3.9）                                                                                                                     | `LE/task-input.ts:82`；`LE/context-packet.ts:98-105`；`LE/engine/engine-context.ts:58-91`                                                                                                             |
| 流式正文                  | 两家 delta 都接了，直接转 `message.delta`                                                                                                               | 已做到；但整轮所有正文共用一个 messageId                                                                                                   | Codex `LE/providers/codex-events.ts:51-54`；Claude `claude-events.ts:116-126`；`LE/node/session-input/bound-session.ts:297-314`                                                                       |
| 思考                      | 接了 Codex `summaryTextDelta` 与 Claude `thinking_delta`                                                                                                | 做了但体验差：**Codex 没传 `summary`**，是否有摘要取决于用户 `~/.codex/config.toml`；Claude 没设 `thinking.display` [未核实是否影响新模型] | `codex-thread.ts:358-362`（`turn/start` 只有 `threadId/input/effort`）；`codex-events.ts:106-107`；`claude-session.ts:204-228`                                                                        |
| 命令实时输出              | Codex 订阅 `outputDelta`，100ms / 4KiB 节流；Claude 轮询未声明的 `getTaskOutput`，250ms                                                                 | 已做到，**这一项比 Cindy 强**                                                                                                              | `codex-events.ts:102-105`；`LE/providers/output-stream.ts:11-13`；`claude-task-output.ts:1-24`                                                                                                        |
| 入参成形进度              | Claude 工具入参流式时按 1KiB 档播 `tool.pending`                                                                                                        | 已做到                                                                                                                                     | `LE/presentation.ts:30-60`                                                                                                                                                                            |
| 文件改动 diff             | Codex `fileChange` 的 diff 被拼成一段文本当「输出」；**没有 `turn/diff/updated`**；没有本轮改动卡、撤销、审阅                                           | 做了但体验差                                                                                                                               | `LE/providers/engine-events.ts:107-122`；全插件 grep `turn/diff` 零命中                                                                                                                               |
| 计划 / todo               | 没有。`turn/plan/updated`、`plan` item、TodoWrite 全落 `observation` 或普通工具行                                                                       | 没做                                                                                                                                       | 全插件 grep `turn/plan\|TodoWrite\|update_plan` 零命中；`codex-events.ts:109`                                                                                                                         |
| 网页搜索、子代理条目      | Codex 只认 `commandExecution / fileChange / mcpToolCall / dynamicToolCall`，其余（webSearch、collabAgentToolCall、imageView 等）落 `observation` 不上屏 | 没做                                                                                                                                       | `engine-events.ts:97-133`                                                                                                                                                                             |
| 审批                      | 两家原生请求都接到平台审批卡，带审计与执行回执                                                                                                          | 做了但体验差：**只有「允许一次」**，没有本会话允许                                                                                         | `LE/ports.ts:118-125`；`codex-permission.ts:17-19,123-125`；`claude-permission.ts:176-184`                                                                                                            |
| 引擎向用户提问 / 计划审阅 | AskUserQuestion、ExitPlanMode、EnterPlanMode、Codex `requestUserInput` **一律自动拒绝**                                                                 | 没做                                                                                                                                       | `claude-permission.ts:37-41,48-49,224-225`；`codex-permission.ts:23-25,105-111`                                                                                                                       |
| 中断                      | 协议级中断，不杀进程，5 秒未交回则本地结算                                                                                                              | 做了但没验证                                                                                                                               | `claude-session.ts:46,391-397`；`codex-thread.ts:384-390`                                                                                                                                             |
| 运行中再发                | 忙时交平台排队，没有同轮插话                                                                                                                            | 做了但体验差                                                                                                                               | `LE/node/session-input/claim-gate.ts:34-42`；`index.ts:52-54`                                                                                                                                         |
| 出错与重试                | 四类恢复提示（未安装 / 版本 / 授权失效 / 登录失效）有；运行期错误直接 `JSON.stringify` 上屏；自动重试中无提示                                           | 做了但体验差                                                                                                                               | `recovery.ts:58-71`；`claude-events.ts:55,66`；`codex-events.ts:65-71`（`willRetry` 只落观察）                                                                                                        |
| 恢复历史                  | 会话记录是 Topos 自己的；原生会话 `resume` / `thread/resume`，失败则按记录重建上下文                                                                    | 做了但没验证                                                                                                                               | `claude-session.ts:475-489`；`codex-thread.ts:9-13`                                                                                                                                                   |
| 导入 CLI 既有会话         | 没看到引擎会话的导入（有 `topos-plugin-history-import` 包，未核对其来源范围）                                                                           | [未核实]                                                                                                                                   | —                                                                                                                                                                                                     |
| 额度                      | 两家都有读取与推送；显示在模型菜单的来源组头。输入区底部摘要已被用户移除                                                                                | 已做到（未真机验证）                                                                                                                       | `LE/quota/engine-quotas.ts`；`approval.md` Q02「已移除」                                                                                                                                              |
| 上下文用量 / 压缩         | 适配器产出 `usage` 事件（含 `contextWindow`），是否有用量环 [未核实]；`compact_boundary` 无呈现                                                         | [未核实]                                                                                                                                   | `engine-events.ts:59-66,226-238`                                                                                                                                                                      |
| 过程呈现                  | 成功轮次的全部过程折成一行「已工作 Xs · 处理记录」，默认收起                                                                                            | 做了但体验差（见 3.3）                                                                                                                     | `APP/features/conversation/ui/transcript/TurnProcessSummary.tsx:7-48`                                                                                                                                 |

---

## 3. 「不丝滑」的前 10 个原因（按体感影响排序）

### 3.1 两款引擎都没在开发版真实跑通过一轮

这是第一位的问题，不是呈现问题。所有「已做到」都建立在录制回放用例上。

- 证据：memory `engine-round-status.md`（#449 以例外推送合入，Claude SDK 打包修复后未跑真实一轮，Codex p26/p29/p3c 冒烟未跑）；`openspec/changes/meyli-session-engines/tasks.md` 全部未勾选，与实现脱节。
- 后果：用户说「topos 做不到」很可能字面成立——不是体验差，而是某一步直接断。在跑通之前，下面 9 条的排序都只是基于代码的推断。

### 3.2 首次使用要过三道门，而且第一道门会被 CLI 自动更新反复打回

- Topos：① 程序授权（按可执行文件摘要固定）→ ② 引擎 × 工作区 × 档位授权卡 → ③ 用户自己在终端装好并登录 CLI。
  - 摘要不一致即判 `program-changed`，提示「本机 X 已更新，程序授权已失效；请重新授权后继续」：`LE/failure-cause.ts:58-63`、`recovery.ts:62-63`。
  - Claude Code 默认自动更新，Codex 发版也很频繁，所以这张卡会周期性出现。
  - 换一个工作区、或升一档权限，再弹一次②：`engine-consent.ts:5-9`。
- Cindy：二进制自带并锁版本，没有①②；默认档就是 `auto`。
- 这是 Topos 进程授权模型与「沿用系统 CLI」两个裁决叠加的结果，属于架构性代价（见第 6 节）。

### 3.3 过程呈现：整轮正文并成一个气泡，过程默认收成一行

- Topos：一轮内引擎说的所有话都用同一个 `messageId`（指令标识）发到 `answer` 通道：`bound-session.ts:297-314`、`:379`。于是「我先看一下 X」「改好了，现在跑测试」这类中间说明与最终结论连成一段。工具步骤在轮次成功后折成「已工作 Xs · 处理记录」，默认 `open=false`：`TurnProcessSummary.tsx:13`。
- Cindy：正文与工具组按时间交错；工具组运行中露最近 5 条，完成后才折叠；纯读文件 / 搜索的组概括成「读取 N · 搜索 N」。
- 体感差别：在 Codex / Cindy 里用户看到的是「说一句 → 干几步 → 再说一句」的叙事；在 Topos 里是「一段长文 + 一个要点开才看得到的抽屉」。

### 3.4 没有计划 / todo

- Topos：`turn/plan/updated` 与 TodoWrite 没有任何映射（grep 零命中）。平台事件协议里也没有承载它的事件：`CORE/protocol/events.ts` 的 `KnownAgentEvent` 只有 10 种（run、message、tool 四种、notice、error）。
- Cindy：流内计划卡 + 输入框上方常驻「Step N / M」。
- 长任务时这是用户判断「它走到哪了、还剩多少」的唯一依据。

### 3.5 引擎不能向用户提问，也不能进计划模式

- Topos：AskUserQuestion、ExitPlanMode、EnterPlanMode 直接拒绝，交给模型的说明是「当前运行无法向用户发起审批。重试无效…」：`claude-permission.ts:37-49,224-225`。Codex 的 `item/tool/requestUserInput` 与扩权请求同样拒绝：`codex-permission.ts:23-25`。
- 后果：模型本想问「用方案 A 还是 B」，被告知问不了，只能自己猜着干或者停下来用正文问——后者要多一轮往返。
- Cindy：三类交互都有专门界面（1.4）。
- 注意：Topos 的会话控制端口本来就能出带选项的输入请求（授权卡就是这么出的，`engine-consent.ts:99-106`、`bound-session.ts:222-227`），所以「提问」这一半不需要新平台原语。

### 3.6 审批只有「允许一次」

- Topos：端口注释写明「只出『允许一次』与『取消审批』」：`ports.ts:118-125`。Codex 的 `acceptForSession`、Claude 的 `updatedPermissions` / `suggestions` 都被明确放弃：`codex-permission.ts:17-19`、`claude-permission.ts:9-11`。
- 后果：同一类越界命令（例如反复 `git push`、反复访问同一域名）每次都出卡。
- Cindy：SDK 给出会话级建议规则时显示「本会话允许」，Ctrl/⌘+Enter 一键。
- 附带问题：Claude 的「越界询问」档实际是 `acceptEdits`，「自动」档由原生分类器直接放行用户明确要求的越界操作（`claude-permission.ts:61-69`），两档放行范围差距大，界面没有说明（已登记为待用户决定）。

### 3.7 运行中只能排队，不能插话

- Topos：`sessionBusy` 时返回 `queued`：`claim-gate.ts:34-42`。没有 `turn/steer`，SDK 流式输入也只在回合边界推下一句。
- Cindy：排队 / 插话二选一，可对调默认，队列可拖拽编辑。
- Codex CLI 自身支持运行中补一句，所以这是「像用 Codex 一样」的直接缺项。

### 3.8 思考展示不稳定，且选不了思考档位

- Codex：`turn/start` 没传 `summary`（`codex-thread.ts:358-362`；每轮进程那条路同样，`codex.ts:162-174`）。用户没在 `config.toml` 里设 `model_reasoning_summary` 时，可能整轮没有任何思考文本。Cindy 专门为此恒传 `'auto'`（`protocol.ts:328-332` [新]）。
- Claude：没设 `thinking.display`。Cindy 显式设 `summarized`。对较新的模型默认是否省略思考文本，我没有实测 [未核实]。
- 档位：引擎选择没有 effort 字段，Claude 不传 effort，Codex 回退到模型默认档（`codex-thread.ts:349-353`）。Cindy 在模型行浮层里可调思考深度与 Fast，运行中还能改（`MC/claude-code/index.ts:628,6979-7025` [新]）。

### 3.9 发给引擎的话被改写过

- 每一句末尾都追加 `EXTERNAL_LANGUAGE_DIRECTIVE`（约 90 字）：`task-input.ts:82`、`conversation-context.ts:32-33`。它进了原生会话记录，用户之后用 `claude --resume` 或 Codex 自己看这条会话时，每句话后面都拖着这段。
- 中间有别的执行者答过时，本轮指令被包进 `{messages, omittedMessages, instruction}` 的 JSON：`context-packet.ts:98-105`。上限 32KiB、80 条、单条超 8192 字符截断（`:53,66,69-75`），且只含可见的用户与回复正文，不含工具结果。
- 斜杠命令、原生技能没有入口；图片不作为图片输入传给引擎，`turn/start` 的 `input` 只有一个 text 项：`codex-thread.ts:360`；Claude 侧 `userMessage` 的 content 是纯字符串：`claude-session.ts:231-233`。
- Cindy：交接文本只前置、不落库不上屏；斜杠命令合并 desktop / agent-builtin / agent-skill 三个来源（`R/lib/slashCommands.ts` 727 行 [新]），Codex 的命令来自 `skills/list`（`MC/codex/commands.ts:8` [新]）。

### 3.10 运行期错误不可行动

- Claude 的 `error` 与失败 `result` 直接 `JSON.stringify` 成一句话：`claude-events.ts:55,66`。
- Codex `willRetry` 的错误只落 `observation`，界面上没有「正在自动重试」：`codex-events.ts:65-71`。
- 结构化类别只识别「登录失效」一种：`codex-events.ts:14-15`、`claude-events.ts:18-19`。额度耗尽、网络、过载都落到通用失败。
- Cindy：「先说发生了什么，再给恢复操作，技术详情默认折叠」；额度耗尽自动等待续跑。

### 排在 10 名之外但值得记一笔

- 没有 `turn/diff/updated`、本轮改动卡、撤销（3.3 的延伸）。
- 子代理进度无呈现（Claude Task 只是一行普通工具，Codex collab 条目不上屏）。
- `experimentalApi: false`，Codex 的 `thread/settings/update`、协作模式等实验能力用不上。
- 等待审批时会话列表提示与系统通知 [未核实]。

### Topos 领先或持平的地方（避免误判）

- 命令实时输出：Topos 有，Cindy 主动不做。
- 工具入参成形进度（`tool.pending`）。
- 审批有审计账本与执行回执（`recordExecution`：`claude-permission.ts:197-211`、`codex-permission.ts` 150-164 行段）。
- 按轮换引擎不需要显式切换动作，同一会话里主模型与两款引擎可以逐句混用。
- 所有子进程受平台监督。

---

## 4. 多 agent 与不同 agent

### 4.1 Cindy 的机制

| 机制                   | 做法                                                                                                                                                                                                                                | 证据                                                                                                                                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一会话换引擎         | 选择器只登记意图，下一条发送时在一个事务里切换。优先恢复「停泊」的原生会话，否则按时间顺序重放 Cindy 库里的可见历史生成有上限的交接文本，从最早的删起并标出缺失；**不调模型做摘要**。交接文本只前置给新引擎，界面与落库仍是用户原文 | `R/components/new-chat/ChatInput.tsx:7224-7229` [新]；`DM/maker-ipc/channels.ts:237` [新]；`DM/maker-ipc/agentHandoff.ts:876-878`（`buildHandoff`，全文件 1575 行 [新]）；`sessionAgentSwitchHandler.ts`（2474 行 [新]）；`PR/model-selector-unified.md:286-293,519-529` [新] |
| Agent 自己换路由       | `set_session_runtime` 可改模型、来源、思考档、Fast；带 harness 时等同完整切换，下一条发送生效                                                                                                                                       | `PR/session-runtime-control.md:22-45` [新]                                                                                                                                                                                                                                    |
| 子代理                 | 三家统一成 `agent_task_update`；嵌套卡 + 右栏完整对话流                                                                                                                                                                             | `events.ts:37` [新]；`MC/codex/subagent-live-cards.ts`（1492 行 [新]）；`AgentTaskCard.tsx`                                                                                                                                                                                   |
| 跨引擎派发（团队）     | Lead 会话 `start_team` → `create_worker`，可选 `agent: claude-code / codex / pi / acp` → `send_to_worker`。软上限 5、硬上限 8                                                                                                       | `packages/lizi-mcps/src/xdt-helper/create_worker.ts:170-172` [新]；`packages/maker-shared/src/orcaTeam.ts` [旧 :235-239]                                                                                                                                                      |
| 跨引擎派发（另开任务） | `send_to_session` 的 create 模式可指定目标 harness                                                                                                                                                                                  | `packages/lizi-mcps/src/xdt-helper/send_to_session.ts:404` [新]                                                                                                                                                                                                               |
| 伙伴                   | 一个伙伴 = 一个项目仓库 + 身份，伙伴之间用 `send_to_session` 协作                                                                                                                                                                   | `PR/cindy-bots-runtime.md` [旧 :21-24]                                                                                                                                                                                                                                        |
| 并行                   | 会话列表状态点（错误红 > 等待蓝 > 完成未读绿）、系统通知；每会话独立 worktree                                                                                                                                                       | `SessionStatusIcon.tsx:11` [新]；`DM/worktree/WorktreeManager.ts`（2329 行 [新]）                                                                                                                                                                                             |
| 给引擎注入自有工具     | Claude 走进程内 SDK MCP；Codex 把同一批 MCP 实例经 streamable-HTTP 桥用 `-c mcp_servers.*` 注入                                                                                                                                     | `DM/maker-host/index.ts:1838` [新]；`packages/lizi-mcps/src/types.ts` [旧 :597-610,1040]                                                                                                                                                                                      |
| 长任务                 | goal 模式自主续跑；额度耗尽等重置自动继续                                                                                                                                                                                           | `PR/goal-mode.md` [新]                                                                                                                                                                                                                                                        |

关键点：**Cindy 的多 agent 协作全部建立在「给每个引擎注入同一套 MCP 工具」之上。** 派发、记忆、定时、浏览器、computer-use 都是 MCP 工具，引擎无关。

### 4.2 Topos 的对应机制与差距

| Topos 机制                                                  | 现状                                                                                                                                                                                    | 相对 Cindy 的差距                                                                                                                                                                                               |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按轮换引擎                                                  | 已有，且比 Cindy 更轻（不用显式切换）。历史由投递包补给：`LE/engine/engine-context.ts`                                                                                                  | 投递包是 JSON 包装、32KiB 上限、纯文本、没有「停泊恢复」之外的覆盖标记上屏；用户看不到「对话是完整带过去还是压缩了」                                                                                            |
| `topos-plugin-subagent`（`subagent_start / subagent_wait`） | 主模型的工具，起隔离子会话                                                                                                                                                              | 引擎会话里用不了：平台工具没有注入给本机 CLI。引擎自己的子代理又没有呈现                                                                                                                                        |
| `topos-plugin-team`（`team_start`、黑板）                   | 主模型的工具                                                                                                                                                                            | 同上；成员能否指定为本机引擎走的是插件既有的成员任务路径（`LE/work-execution.ts`、`task-manager.ts`），与模型优先会话是两套，成员任务的越界请求一律自动拒绝（`LE/node/session-input/engine-permission.ts:4-6`） |
| 伙伴（`topos-plugin-companions`）                           | 用户已裁决「只有一个梅莉」，不做 Cindy 式多伙伴                                                                                                                                         | 不是差距，是产品取舍                                                                                                                                                                                            |
| 引擎内 MCP 注入                                             | 旧派发路径有 `topos_conversation` 这个 MCP（`LE/presentation.ts:199-221`），模型优先会话的 Claude 选项里**没有 `mcpServers`**（`claude-session.ts:204-228`），Codex thread 参数里也没有 | **这是多 agent 与浏览器 / computer-use 的共同前置缺口**                                                                                                                                                         |
| 并行隔离                                                    | 用户裁决默认直接在工作区改，不建 worktree                                                                                                                                               | 两个引擎会话同时改同一工作区没有隔离；Cindy 有 worktree 并行会话                                                                                                                                                |

### 4.3 接口位（浏览器 / computer-use 另有代理在查）

建议只定一个中性接口：**「会话引擎工具桥」**。平台把当前会话已启用插件的工具集以 MCP 端点形式暴露，引擎插件在起原生会话时把这个端点挂进去（Claude 的 `mcpServers`，Codex 的 `-c mcp_servers.*`）。浏览器、computer-use、子代理派发、记忆都作为这个桥后面的普通工具接入，平台不需要知道任何引擎或任何工具的名字。浏览器 / computer-use 线只需提供它们的工具声明，不需要自己碰引擎适配。

---

## 5. 实现建议（按「投入小、体感提升大」排序）

通用约束：引擎适配只改 `packages/topos-plugin-local-engines`；平台包只加中性原语，不出现引擎标识；**标「需批文字」的项会新增面向用户的文字，须先获批**；涉及界面的项须先出 UX 初稿。

### 阶段 0：先证明它能跑（不做这步，后面全是空谈）

| #   | 做什么                                                                                                | 改哪里                                           | 怎么验证                                            |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------- |
| 0.1 | 在开发版分别用 Codex、Claude Code 跑通「读文件 → 改文件 → 跑命令 → 触发一次越界审批 → 中断 → 续一句」 | 不改代码，先跑；断在哪修哪                       | 真机录屏 + 任务日志；按 `systematic-debugging` 定位 |
| 0.2 | 补跑 Codex p26 / p29 / p3c 冒烟                                                                       | `LE/../test/engine/` 既有用例对应的真实 CLI 冒烟 | 冒烟回执                                            |
| 0.3 | 把 `tasks.md` / `approval.md` 同步到实现现状                                                          | `openspec/changes/meyli-session-engines/`        | 文档变更，逐项对照代码路径                          |

### 阶段 1：只改插件、不动平台、基本不新增文字

| #   | 做什么                   | 改哪里                                                                                | 怎么改                                                                                                                                                                                                                                                                           | 怎么验证                                                    | 新增文字                                   |
| --- | ------------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------ |
| 1.1 | Codex 恒传推理摘要       | `LE/providers/codex-thread.ts:358-362`、`codex.ts:162-174`                            | `turn/start` 加 `summary: 'auto'`（字段出处见 Cindy `protocol.ts:328-332`，先在 `research/codex-schema/v2/TurnStartParams.json` 核对字段名）                                                                                                                                     | 录制回放：断言出现 `thinking` 事件；变异：去掉该字段应红    | 无                                         |
| 1.2 | Claude 显式要思考摘要    | `LE/providers/claude-session.ts:204-228`                                              | 选项加 `thinking: { type: 'adaptive', display: 'summarized' }`（Cindy `MC/claude-code/index.ts:3063`）；先在 `sdk.d.ts` 核对当前版本的字段形状                                                                                                                                   | 真机一轮看思考区是否有内容；回放用例                        | 无                                         |
| 1.3 | 语言说明不再拼进每句话   | `LE/task-input.ts:82`；`codex-params.ts:127-128`；`claude-session.ts:210-214`         | 把 `EXTERNAL_LANGUAGE_DIRECTIVE` 挪到 Codex `developerInstructions` 与 Claude `systemPrompt.append`（与人格正文拼接）。注意这两处只在新建原生会话时生效，改动等价于人格变更，要走同一条「作废原生会话」逻辑（`LE/engine/engine-task.ts:20-52`）                                  | 用例断言投递文本等于用户原文；人格 + 语言并存的用例         | 无                                         |
| 1.4 | 引擎提问接到现有输入请求 | `LE/providers/claude-permission.ts:37-49,218-237`；`codex-permission.ts:105-121`      | AskUserQuestion 与 Codex `item/tool/requestUserInput` 不再拒绝，转成平台已有的带选项输入请求（授权卡用的同一端口，`bound-session.ts:222-227`）。题干与选项来自模型，原样显示                                                                                                     | 回放 + 真机：让模型提一个二选一问题，选后原生继续           | **可能需批**：若要加「跳过」之类的固定按钮 |
| 1.5 | 补齐条目映射             | `LE/providers/engine-events.ts:97-133`                                                | Codex 的 `webSearch`、`collabAgentToolCall`、`imageView` 等不再落观察，映射成工具起止（`toolKind` 用现有 `search` / `other`）。Claude 的 `Task` / `WebSearch` / `WebFetch` 给对的 `toolKind`（`claudeKind`，`:84-95`）。字段出处搬 Cindy `MC/codex/translator.ts` 的 item 分派段 | `engine-events-replay.test.ts` 加录制；两条路投影逐字节一致 | 工具行标题若要中文名则**需批**             |
| 1.6 | 自动重试与失败说人话     | `LE/providers/codex-events.ts:65-71`；`claude-events.ts:54-67`；`LE/failure-cause.ts` | `willRetry` / `api_retry` 发平台已有的 `notice` 事件；失败类别扩到额度耗尽、网络、过载（Cindy `claude-code/translator.ts` 的 api_retry 段与 `codex/translator.ts` 的 willRetry 段给了判据）；不再把 JSON 原样上屏                                                                | 回放用例覆盖四类；变异：类别判错应红                        | **需批**：每类一句提示与恢复动作文字       |

阶段 1 做完，预期体感：思考看得到、引擎能问问题、搜索与子代理步骤看得到、出错知道怎么办。全部是插件内改动。

### 阶段 2：平台加中性原语（每项都要先过「没装该插件时还成立吗」）

| #   | 做什么                   | 改哪里                                                                                                                                                                                                                                        | 怎么改                                                                                                                                                                                                                                                                                                                         | 怎么验证                                                                   | 新增文字                                          |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------- |
| 2.1 | 正文与过程交错           | 插件 `bound-session.ts:297-314`；平台转录分组（`APP/features/conversation/ui/transcript/`、`TurnProcessSummary.tsx`）                                                                                                                         | 插件按原生 messageId 分段发 `message.delta` / `message.end`（事件已带 `messageId`，`CORE/protocol/events.ts:144-177`）。平台把一轮内「正文段 / 工具组」按到达顺序排，工具组完成后各自折叠。主模型自己的多步轮次同样受益，所以是中性改动。分组算法可参考 Cindy `R/components/chat/messageWorkGroups.ts` 与 `WorkGroupBlock.tsx` | 界面用例断言顺序；真机截图亮 / 暗 / 窄                                     | **需 UX 初稿**；「读取 N · 搜索 N」类概括**需批** |
| 2.2 | 步骤清单（计划 / todo）  | 平台：`CORE/protocol/events.ts` 加一个中性的「步骤清单快照」事件（次版本）；`APP/features/conversation/ui/activity/ActiveDock.tsx` 或输入区上方承载。插件：`codex-events.ts` 映射 `turn/plan/updated`，`claude-events.ts` 映射 TodoWrite      | 语义是「有序条目 + 每条三态 + 整份替换」。第二个消费者是 `topos-plugin-work` 的工作项或主模型自己的计划工具，满足「至少两个消费者」。界面可搬 Cindy `TodoListCard.tsx`（510 行）+ `PinnedPlanPanel.tsx`（229 行），依赖轻                                                                                                      | 协议解码用例；回放；真机                                                   | **需 UX 初稿**；「第 N / M 步」**需批**           |
| 2.3 | 本轮改动                 | 平台：中性「本轮文件变更集」原语（文件、增删行数、前后内容引用），复用已有 `packages/topos-ui/src/shared/file-preview/ui/DiffView.tsx`。插件：Codex 接 `turn/diff/updated`；Claude 在 Write / Edit 工具开始时备份原文                         | 思路搬 Cindy `DM/turn-change-set/store.ts`（`captureKnownFileBefore` :936、`noteTurnDiffEvent` :1059，1500 行级，只摘机制）与 `TurnChangesCard.tsx`（347 行）。备份存插件 `declares.storage`，不自拼路径。主模型的写文件工具是第二个消费者。先只做「看」，撤销放后面                                                           | 并发修改不静默漏报的用例；不完整范围要如实标出                             | **需 UX 初稿**；卡片标题与按钮**需批**            |
| 2.4 | 「本会话允许」           | 平台：`packages/topos-plugin-node-api/src/session-input.ts:195-234` 的权限应答加一档会话范围决定，沿用现有审批策略与审计。插件：Codex 回 `acceptForSession`，Claude 回带 `updatedPermissions`（取 SDK 给的 session 级 `suggestions`）         | 映射搬 Cindy `MC/codex/index.ts:9040,9423` 与 `PermissionPrompt.tsx` 的「只有 SDK 给出会话级建议才显示」判据。会话范围授权必须进审计且随会话结束失效                                                                                                                                                                           | 允许 / 拒绝 / 撤回 / 换代 各一条；改坏范围映射应红；两款真实程序各触发一次 | **需批**：按钮文字；**需 UX 初稿**                |
| 2.5 | 思考档位                 | 平台：`session-engine-declaration.ts:145-157` 的选择加可选 `effort`；引擎行已带 `thinking` 标志（`LE/engine/engine-models.ts:132-136`），改成带档位清单。界面复用主模型已有的思考档位控件（`APP/features/models/ui/ComposerModel.tsx:47-59`） | 插件把 effort 写进合成档案（`engines.ts:142-151`），两条驱动已支持（`codex-thread.ts:349-361`、`claude-session.ts:225-227`）                                                                                                                                                                                                   | 契约用例；真机换档后看 `turn/start` 入参                                   | 档位名沿用现有，无新增                            |
| 2.6 | 程序授权不被自动更新打回 | 平台进程能力（`topos-host` / `topos-plugin-runtime` 的可执行文件授权）                                                                                                                                                                        | 这是安全决策，需用户裁决。可选：按路径 + 代码签名身份授权而不是按摘要；或摘要变化时在发送处一键重授而不是打断到设置页                                                                                                                                                                                                          | 授权用例；更新 CLI 后的真机流程                                            | 若改提示则**需批**                                |

### 阶段 3：补齐「像用 Codex」的剩余能力

| #   | 做什么                              | 改哪里                                                                                                                                         | 要点                                                                                                                                                                                 | 新增文字                                |
| --- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| 3.1 | 同轮插话                            | 平台会话输入契约加「运行中由持有者接收补充输入」的中性能力；插件 Codex 调 `turn/steer`，Claude 往流式输入推一条                                | 机制与 ack 超时处理搬 Cindy `MC/codex/index.ts:15905-15956` 附近；队列面板可参考 `PendingQueuePanel.tsx`                                                                             | 「排队 / 插话」**需批**，**需 UX 初稿** |
| 3.2 | 计划审阅                            | 插件 `claude-permission.ts` 的 ExitPlanMode 分支；平台需要一个「审阅一段文档并批准 / 要求修订」的中性请求                                      | 搬 Cindy `PlanActionCard.tsx`（390 行）的交互：批准、写反馈即修订、取消                                                                                                              | **需批**，**需 UX 初稿**                |
| 3.3 | 会话引擎工具桥（4.3 的接口位）      | 平台：把会话已启用的插件工具暴露为 MCP 端点。插件：Claude `mcpServers`、Codex `-c mcp_servers.*`                                               | 这一项打开后，子代理派发、记忆、浏览器、computer-use 才能在引擎会话里用。Codex 的 HTTP 桥做法见 Cindy `DM/mcp-integrations/codexHttpBridge.ts` [旧] 与 `DM/maker-host/index.ts:1838` | 无                                      |
| 3.4 | 引擎子代理进度卡                    | 平台：中性「嵌套任务进度」事件；插件映射 Claude `task_*` 与 Codex collab                                                                       | 聚合逻辑搬 `MC/codex/subagent-live-cards.ts`（只摘机制）；界面参考 `AgentTaskCard.tsx`                                                                                               | **需 UX 初稿**                          |
| 3.5 | 斜杠命令与图片输入                  | 插件声明可用命令（Codex `skills/list`；Claude `settingSources` 下的命令与技能）；附件按图片项传给 `turn/start` 的 `input` 与 SDK 的 content 块 | 原 P4，已裁决功能但界面未批                                                                                                                                                          | **需批**，**需 UX 初稿**                |
| 3.6 | 额度耗尽自动续跑、导入 CLI 既有会话 | 插件                                                                                                                                           | 规格见 Cindy `PR/usage-limit-auto-continue.md`；导入见 `DM/session-import/sources/{claude,codex}.ts`                                                                                 | **需批**                                |

### 可以搬的 Cindy 文件清单（Apache-2.0）

搬入要求：保留 NOTICE（Cindy / Copyright 2026 XD Inc.），每个文件加来源与修改声明，去掉 `cindy` 标识，放进 `packages/topos-plugin-local-engines/licenses/`（已有先例）。单文件 500 行上限，凡超限的只摘机制。

| 用途                    | Cindy 文件                                                         | 行数            | 依赖轻重                      |
| ----------------------- | ------------------------------------------------------------------ | --------------- | ----------------------------- |
| Codex 协议类型与方法表  | `MC/codex/app-server/protocol.ts`                                  | 1303            | 轻，纯类型，取子集            |
| Codex 订阅 / 退订表     | `MC/codex/app-server/host.ts:88-126`                               | —               | 轻                            |
| Codex item → 事件的分派 | `MC/codex/translator.ts`                                           | 3111            | 中，只摘 item 分派与 plan 段  |
| Claude 流事件翻译       | `MC/claude-code/translator.ts`                                     | 2760            | 中，只摘 api_retry、task_* 段 |
| 流式 Markdown 逐词淡入  | `R/components/chat/rehypeStreamWordFade.ts` 等                     | 674             | 轻（只依赖 unified / hast）   |
| 思考卡                  | `R/components/chat/ThinkingCard.tsx`                               | 279             | 轻                            |
| 工具分组                | `R/components/chat/WorkGroupBlock.tsx`、`messageWorkGroups.ts`     | 729 + 约 570    | 中                            |
| todo 与常驻胶囊         | `TodoListCard.tsx`、`PinnedPlanPanel.tsx`                          | 510 + 229       | 轻                            |
| 本轮改动卡              | `TurnChangesCard.tsx`                                              | 347             | 中                            |
| 变更集存储              | `DM/turn-change-set/store.ts`                                      | 约 1500         | 中重，只摘机制                |
| 审批与计划审阅          | `PermissionPrompt.tsx`、`PlanActionCard.tsx`、`PlanViewerCard.tsx` | 339 / 390 / 418 | 轻到中                        |
| 队列面板                | `PendingQueuePanel.tsx`                                            | 864             | 中，要拆                      |
| 交接构造                | `DM/maker-ipc/agentHandoff.ts` 的 `buildHandoff`                   | 1575            | 中，只摘预算与省略标记逻辑    |
| 上下文用量环            | `R/components/status/ContextCapacityRing.tsx`                      | 285             | 轻                            |

不建议搬：`ErrorBanner.tsx`（1310 行，与供应商逻辑强耦合）、`AgentActionRow.tsx`（1336 行，带 lightbox / 插件 / 媒体）、`makerChatStore.ts`、`MessageStream.tsx`、`ChatInput.tsx`（都在万行级）。界面组件依赖 Cindy 自己的设计 token 与 i18n，搬进来要按 Topos 主题规则重写样式，平台组件里不得留下任何引擎名。

---

## 6. 哪些是架构性的，哪些只是没做完

### 架构性差距（修起来贵，根源在边界与事件模型）

1. **平台事件协议太窄。** `KnownAgentEvent` 只有 10 种，没有计划、变更集、嵌套任务、用量。Cindy 是单体，直接在统一事件里加一种就行；Topos 每加一种都要中性命名、找第二个消费者、抬协议次版本、过门禁。3.3、3.4、子代理、diff 都卡在这里。这不是做错了，是领域无关运行时的固有成本，但它决定了「追平 Cindy 呈现层」至少要四到五个新平台原语。
2. **进程授权按摘要固定 × 沿用系统 CLI。** 两个裁决单看都合理，叠加后的结果是自动更新的 CLI 会周期性把用户打回授权。Cindy 靠自带锁定版本绕开。不改其中一个裁决，这个摩擦消不掉。
3. **按轮认领 + 平台持有转录。** 好处是能逐句混用执行者；代价是引擎的原生会话不再是事实来源，于是有了投递包、JSON 包装、32KiB 上限，以及「同轮插话」需要新的会话输入能力。Cindy 是引擎持有会话、切换才交接，所以日常路径上没有任何改写。
4. **权限请求原语只有「允许一次」。** 这是为审计可追溯做的设计选择，放开会话范围授权要动平台审批策略，不是插件能自己加的。
5. **插件不能定制转录呈现。** 工具行、卡片都只能走平台给的中性呈现（`ToolUiPresentation` 只有标题、色调、图标）。Cindy 可以为 Codex 的每种 item 写专门组件。Topos 要么把通用卡片做得足够好，要么一直比 Cindy 粗一档。
6. **新增文字逐条审批。** 流程性而非技术性，但它实实在在拉长了每个呈现项的周期（阶段 1 的 1.6、阶段 2 几乎全部）。

### 只是没做完（插件内或小改动就能补）

- `summary: 'auto'`、`thinking.display`（各一行）。
- AskUserQuestion / `requestUserInput` 接到现有输入请求。
- webSearch、collab、Task 等条目的映射。
- 自动重试提示、失败分类、不把 JSON 上屏。
- 语言说明从每句话里挪走。
- 思考档位（契约加一个可选字段，界面控件已有）。
- 图片作为图片输入。
- `experimentalApi` 是否打开（需要先确认哪些能力依赖它）。
- **真实冒烟与文档同步**——这是最便宜也最该先做的一项。

### 一个不讨好的判断

用户感受到的「Cindy 丝滑、Topos 做不到」，按代码看有三层，权重大致是：

1. 真机没跑通（3.1）与首次门槛（3.2）——决定「能不能用」。
2. 过程呈现、计划、提问、审批粒度（3.3–3.6）——决定「用着像不像 Codex」。
3. 插话、档位、错误、交接（3.7–3.10）——决定「顺不顺手」。

Topos 在后端协议这一层的投入已经不比 Cindy 少（常驻进程、中断、续接、审批审计、实时输出都有，有的更严谨），但这些投入用户看不见。看得见的那一层——第 2 层——恰好落在平台事件模型最窄的地方。继续在插件里打磨协议细节的边际收益已经很低；接下来的工程量应当压在阶段 0（证明能跑）与阶段 2 的 2.1、2.2（让过程看得见）上。
