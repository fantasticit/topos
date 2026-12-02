# P2 实现方案：常驻进程、结构化事件、实时输出、中断与订阅额度

2026-12-01 · 诊断/设计代理 · 只读调查，未改产品代码、未运行任何 CLI 或 Sumi 命令。依据：`specs/engine/boundary.md`（含补充裁决）、`design.md` §3.3/§3.4/§5/§6、`tasks.md` P2、`approval.md` 末尾批准记录（O01、Q01、Q02、N07–N13 已批准）、`research/verification.md`（V02/V04/V06/V07/V08 与 V06 第二批诊断）、`research/probes/README.md`、获批初稿 `assets/s04-output-v3-*`、`s05-quota-v3-*`、`s05-quota-collapsed-v3-*`。

行号以本分支工作区当前内容为准（含 P0-C 未提交改动）；`plugin/` 代表 `packages/topos-plugin-external-agent/`，`T` 代表已装 SDK 的 `plugin/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`。

## 0. 结论速览

1. **O01 不需要任何平台改动。** 转录侧已经按 `callId` 把 `tool.progress` 追加进同一行的 `preview`（`packages/topos-ui/src/shared/lib/tool-row.ts`，截断规则 `tool-output.ts` 头 140 + 尾 60），插件也已把 Codex `item/commandExecution/outputDelta` 翻成 `tool.progress`（`plugin/src/presentation.ts:390-391`）。缺的只是**真实增量的来源**：Codex 在默认 unified exec 路径上不发增量（V06），Claude 前台命令没有已声明的增量通道。
2. **平台只需新增一项中性原语：来源额度快照展示契约**（Q01 组头、Q02 底部摘要与详情）。挂点是 `packages/topos-ui/src/features/models/ui/ComposerModel.tsx:244-247` 的来源组头 `<h3>` 与 `packages/topos-app/src/features/conversation/ui/composer/AppComposer.tsx:1177-1191` 的右侧工具区。
3. **现状每轮起进程**：Codex 每轮 `app-server` 一次（`plugin/src/providers/codex.ts:162-188` 启动、`:227` 收尾即停）；Claude 每轮 `claude -p`，写完提示即关 stdin（`plugin/src/providers/claude.ts:189-228`），**尚未使用已装的 SDK**（`plugin/package.json:1012` 仅声明依赖）。
4. **三处结构性阻碍**必须在实现前处理：(a) 进程端口每次启动都开一个绑定单一工作区的运行附件（`plugin/src/node/task-process-control.ts:84-98`），平台只认 `user-home` 与 `workspace` 两种启动目录（`packages/topos-plugin-node-api/src/node/process-policy.ts:203-207`），跨工作区单进程需要用户裁决（见 §8 D1）；(b) 清单里 Claude 运行前缀是 `-p --output-format stream-json`，而 SDK 实际参数以 `--output-format stream-json --verbose --input-format stream-json` 开头（`sdk.mjs` 内参数构造），不改清单 SDK 无法经平台启动；(c) 消息桥令牌按**进程环境**传给 Codex（`codex.ts:96-99,169`），共享进程无法逐轮换令牌，所以带桥的 @/团队成员路径与摘要路径在 P2 仍保持每轮进程，只有引擎会话走常驻。
5. **需等 Codex 额度（2026-12-03 01:50）后才能验证**：Codex 常驻真机冒烟、恢复不重放的副作用计数、unified exec 对照与随之的分支选择、Codex 额度真实读取与更新通知。所有单元/回放测试与 Claude 侧可先做。

## 1. 范围与不做

纳入（调用方给定）：Codex 单个常驻 app-server 多 thread、出错退役重建后 `thread/resume`、不重放未知结果操作；Claude 每会话持久输入（SDK）经平台监督启动本机 CLI；结构化事件（text/thinking/tool.start|progress|end/usage/session）；命令输出实时进既有 ProcessShell 工具行（O01）；中断；订阅额度（Q01/Q02/N07–N13）；原生 thread/session 标识归位到会话绑定。

不纳入：

- **diff（V09）**：`tasks.md` P2 列有此项，但本次调用方范围未列；V09 已证明 Claude 侧快照差无法可靠归因。是否仍属 P2 需确认（§8 D6），本方案不设计。
- 宿主审批卡与审计（P3）。P2 只留出按 thread/session 路由原生请求的接口，默认行为沿用 P1 的「越界一律暂停后拒绝」。
- 斜杠命令、附件、交接（P4）；「跟随最新输出」（G01，未批准）。
- 任何未批准文字。降级、恢复失败等如需说明文字，一律列为待决，不落盘。

## 2. 现状核对（文件:行）

### 2.1 Codex：每轮一个 app-server

| 位置                                          | 现状                                                                                                  | 对 P2 的含义                                                                                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin/src/providers/codex.ts:15-24`         | `createCodexAdapter(supervisor, env)` 返回无状态适配器，`run` 每轮调用 `runCodex`                     | 常驻宿主应挂在适配器实例上（适配器由用户级运行时创建一次，见 `plugin/src/node/standalone-runtime.ts:49-79` 的 `createExternalAdapters(supervisor, env)`） |
| `codex.ts:68-73`                              | 每轮 `initialize`（`experimentalApi:false`）+ `initialized`                                           | 宿主每代只握手一次                                                                                                                                        |
| `codex.ts:86-104`                             | 沙箱档位、`writable_roots`、模型、消息桥 MCP 配置都在 `thread/start`/`thread/resume` 参数里           | 这些天然是 thread 级，可在共享进程上逐 thread 给；**例外是桥令牌**：`bearer_token_env_var: 'TOPOS_BRIDGE_TOKEN'` + `:169` 进程环境注入，只能按进程        |
| `codex.ts:162-188`                            | `supervisor.launch({ args: ['app-server'], cwd: turn.cwd })`                                          | 进程 cwd 当前是工作区目录                                                                                                                                 |
| `codex.ts:192-199`                            | 进程退出即本轮失败                                                                                    | 常驻后退出要结算**所有**受影响 thread                                                                                                                     |
| `codex.ts:200-210`                            | 取消 = `turn/interrupt`（2s）后 `child.stop()`                                                        | 常驻后取消不得杀共享进程                                                                                                                                  |
| `codex.ts:222-227`                            | `finally` 里 `rpc.close` + `child.stop()`                                                             | 常驻后改为解除本轮订阅                                                                                                                                    |
| `codex.ts:274-287`                            | 每轮 `model/list` 只为取默认推理档                                                                    | 改为宿主每代缓存一次                                                                                                                                      |
| `plugin/src/providers/codex-session.ts:6-33`  | 有原生 id 走 `thread/resume`，失败且可重建上下文时发 `continuity-fallback` 观察并 `thread/start` 新建 | 与 design §3.3「不能恢复原生会话时报告中断，不静默新建」冲突，见 §8 D5                                                                                    |
| `plugin/src/providers/codex-events.ts:80-109` | 按 `threadId`/`turnId` 过滤通知；`turn/started` 回填 turnId                                           | 过滤逻辑可沿用为宿主路由后的第二道校验                                                                                                                    |
| `plugin/src/providers/json-rpc.ts:20-34`      | 服务端请求（含审批）一律回 `-32601`                                                                   | 宿主需按 `threadId` 路由给 thread 处理器（P3 挂接），默认回答沿用 P1 策略                                                                                 |
| `json-rpc.ts:55-77`                           | 请求 id 单调、超时 30s、`close` 一次性拒绝全部挂起                                                    | 宿主每代一个实例，退役时 `close` 即「挂起请求结算」                                                                                                       |

### 2.2 Claude：每轮 `claude -p`，未用 SDK

| 位置                                                | 现状                                                                                                                                         |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin/src/providers/arguments.ts`（`claudeArgs`） | `-p --output-format stream-json --include-partial-messages --verbose --permission-mode … --permission-prompts none`，有原生 id 加 `--resume` |
| `claude.ts:189-210`                                 | 每轮经监督器启动                                                                                                                             |
| `claude.ts:224-228`                                 | 写入整段提示后 `child.end()`，stdin 关闭即单轮                                                                                               |
| `claude.ts:215-217`                                 | 取消 = `child.stop()`（杀进程）                                                                                                              |
| `claude.ts:42-75`                                   | `ClaudeEvents` 解析 stream-json：`session_id` 首见即发 `session` 事件，正文增量、助手消息、`result` 终态                                     |
| `plugin/package.json:1012`                          | `@anthropic-ai/claude-agent-sdk ^0.3.333` 已在依赖，源码零引用                                                                               |

SDK 关键契约（已装 0.3.333）：`pathToClaudeCodeExecutable`（`T:2152`）、同步 `spawnClaudeCodeProcess`（`T:2658`，入参 `T:10648`，返回 `T:10596`）、`interrupt()`（`T:3233`）、`resume`（`T:2268`）、`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`（`T:3442`）、`SDKTaskStartedMessage` 带 `task_id`/`tool_use_id`/`is_backgrounded`（`T:6976` 起）、`get_task_output` 请求与响应（`T:4677-4705`，最后 8 KiB）。

SDK 运行时两点会影响接线（读 `sdk.mjs` 压缩代码所得，需在 P2-4 实测确认）：

- 未给 `pathToClaudeCodeExecutable` 时 SDK 去找随包可选原生二进制，找不到直接抛错；所以**必须传一个值**。插件拿不到平台解析出的真实路径（声明式端口不携带路径，`packages/topos-plugin-node-api/src/process-supervisor.ts:56-58`），只能传命令名，由桥接钩子忽略 `command`、按 `executableId` 经平台启动。SDK 用扩展名判断是否原生二进制（`.js/.mjs/.ts/...` 之外即原生），命令名不带扩展名时参数不会被插入脚本路径。是否还有存在性预检，需实测。
- SDK 传给钩子的 `env` 以 `process.env` 为底并追加自身变量；平台声明式端口只放行清单 `inheritKeys` 中且与宿主环境逐值相同的键（`task-process-control.ts:93-95`）。SDK 自加的变量会被丢弃，影响未知（V04 的监督探针走的是底层监督器，没有经过这层过滤）。

### 2.3 事件到 ProcessShell 的数据路径

```
适配器 → ProviderEvent（plugin/src/ports.ts:53-68：session/text/observation/error/terminal）
  → EventDelivery 20ms 合并（plugin/src/providers/shared.ts:14-35, 69-100；只合并正文与参数/思考增量，不合并 outputDelta）
  → task-execution emit：每个事件先写任务日志，再更新任务、原生 id（plugin/src/task-execution.ts:58-82，:69-71 写 providerSessionId）
  → live-presentation.observe → observeProviderData（plugin/src/live-presentation.ts:133-157）
      → presentation.ts 按 provider 把 observation 翻成 tool.started/progress/finished（:150-163；Codex :382-421；Claude :88-148）
  → presentationIo.record：逐帧经呈现端口落盘并推送（plugin/src/node/session-presentation.ts:79-89，delivery 'both'）
  → 宿主转录：tool-row 折帧，tool.progress 追加 preview（packages/topos-ui/src/shared/lib/tool-row.ts）
  → AppTranscript → ProcessCard（packages/topos-ui/src/shared/ui/ProcessCard.tsx:228-255 读 preview/previewOmitted）→ ProcessShell
```

要点：

- 协议 `ToolProgressEvent` 只有 `callId` 与 `text`（`packages/topos-core/src/protocol/events.ts:244-249`），语义是「按 callId 追加」；节流约定在发送侧（同文件 `tool.pending` 注释）。
- 当前每个 `tool.progress` 都以 `'both'` 落盘为一条会话事件；高频增量会让会话日志膨胀。需要在插件侧按 callId 合并后再呈现。
- 完成去重已有一半：Codex `item/completed` 时 `output.startsWith(previous.output)` 才切尾，否则**整段再追加一次**（`presentation.ts:409`），这正是 design §5 禁止的「再追加一份相同原文」；Claude `tool_result` 无条件整段追加（`presentation.ts:140-141`）。
- 失败命令会追加一句「命令未通过，外部 Agent 继续执行后续步骤。」（`presentation.ts:414`）。这是现有文字，P2 不改，但引擎会话里「外部 Agent」措辞是否保留应由 P0-C/P1 的身份裁决决定，不在本方案改动。

### 2.4 原生会话标识现在存在哪里

- 会话绑定 `ExternalSessionBinding`（`plugin/src/session-binding.ts:9-40`）只存 `agent/project/taskId/...`，**不存原生 id**；读取时已校验用户、工作区、会话（`:58-65`），可复用为复原核对。
- 原生 id 在任务记录 `ExternalTask.providerSessionId`（`plugin/src/task-types.ts:33`），收到 `session` 事件时写入（`task-execution.ts:69-71`），下一轮经 `provider-execution.ts:45` 传给适配器。
- 结论：绑定 → `taskId` → 任务 → 原生 id，已经是单一事实来源。`plan.md` 写的「thread/session id 存 session-binding.ts」若字面执行会形成第二份事实来源（违反 rubric C1）。处理见 §3.6。

### 2.5 进程端口与清单约束

- 运行时启动请求 `external-task-runtime`（`plugin/package.json` 的 `nativeCapabilities[1]`）：Codex 前缀 `["app-server"]`、Claude 前缀 `["-p","--output-format","stream-json"]`，均 `allowTrailing:true / maxCount:100 / maxBytes:16384`，cwd 只允许 `workspace`，`restart.maxAttempts:0`。
- 平台进程授权的键是「插件 id + 包摘要 + requestId + executableId」（`packages/topos-plugin-node-api/src/node/process-policy.ts:58-60`），**与工作区无关**；工作区只在每次启动时经运行附件核对一次（CLI 侧 `packages/topos-cli/src/commands/cli-process-platform.ts:58-82`，桌面侧 `packages/topos-host/src/host-process-policy-wire.ts`）。
- `createExternalTaskProcessSupervisor` 每次 `launch` 都开一个新运行附件，`runId` 随机，工作区取 `input.cwd`（`task-process-control.ts:84-87`），进程退出即关附件（`:107-119`）。常驻进程意味着这个附件长期不关；插件停用时平台按数据作用域失效回收（`process-policy.ts:89-104`）。

### 2.6 额度可承载的位置

- 模型菜单来源组：`packages/topos-ui/src/features/models/ui/ComposerModel.tsx:244-247`，每个来源一个 `section[data-model-channel-group]`，组头 `<h3>` 现为「来源图标 + 来源名」。初稿 Q01 正是在此 `<h3>` 内追加 N07 与额度条（`drafts/draft-extensions.tsx:189-208` 的挂点选择器）。
- 应用侧薄封装 `packages/topos-app/src/features/models/ui/ComposerModel.tsx:51-71` 已用 `renderSourceIcon` 注入来源图标，同构地可再注入来源额度。
- 底部摘要：`AppComposer.tsx:1177-1191` 右侧工具区（模型触发器所在行）；初稿 Q02 在触发器下方，菜单打开时隐藏（`draft-extensions.tsx:53-106`）。`AppComposer.tsx` 已 1328 行，新增内容必须放新文件，不能再往里堆。
- 额度数据目前在平台与插件中均不存在。

## 3. 分层方案

### 3.1 平台中性原语（只有额度一项）

**来源额度快照展示契约**，由提供模型来源的插件贡献，平台只渲染、不解析任何厂商载荷：

```ts
// 形状示意；最终字段在 P2-8 与 P1 的模型来源贡献契约一起评审，不在此冻结
interface SourceQuotaSnapshot {
  readonly sourceKey: string; // 与模型目录的 channelId 同一键空间
  readonly state: 'available' | 'unavailable' | 'stale' | 'not-subscription';
  readonly window?: 'week'; // 本期只有周窗口，对应 N07「周额度剩余」
  readonly remainingPercent?: number; // 0–100 整数，仅 state=available 时有
  readonly resetsAt?: number; // epoch ms，可缺
  readonly capturedAt?: number; // epoch ms，N10「更新于」
}
```

- 渲染：Q01 进组头（菜单打开时）、Q02 底部摘要（菜单关闭时，仅当前所选模型的来源）、Q02 锚定详情（点击/键盘打开，打开时触发器显示 N08 而非百分比）。三处同一时刻只出现一处（design §6）。状态到文字：available→N07（+N09 若有 resetsAt，+N10 若有 capturedAt），unavailable→N11，stale→N12，not-subscription→N13。不显示 0% 代替未知。
- N07–N13 由平台持有。这些词（订阅额度、周额度、重置）在没装任何引擎插件时仍成立，判别通过；平台测试用中性甲乙来源夹具。
- 运输：随 P1 定义的「模型来源贡献」走插件控制调用（拉取式），平台在**菜单打开、底部摘要挂载、会话回合结算后**各拉一次；插件侧缓存与限频，平台不定时轮询。P2 不新增推送通道。
- 协议：若 P1 的贡献契约在清单层新增键，按次版本递增；未知 `state` 值按 `unavailable` 处理（向前兼容），主版本不变。

O01 不需要平台改动；结构化事件的归一只在插件内（design §5「原生方法字符串不进平台」）。

### 3.2 插件实现总览

| 模块（新/改）                           | 职责                                                                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `providers/engine-events.ts`（新）      | 插件内归一事件：在 `ProviderEvent` 上新增 `thinking`、`tool`（`phase: start/progress/end`，带 `callId/name/kind/input/files/status`）、`usage` 三类；适配器直接产出。旧 `observation` 保留，给历史日志回放与非引擎路径 |
| `presentation.ts`（改）                 | 先认新 `tool`/`thinking` 事件，再走旧 observation 翻译；旧日志重放行为逐字节不变                                                                                                                                       |
| `providers/output-stream.ts`（新）      | 每个 callId 的输出累加器：增量合并节流、完成时重叠去重（§3.4），纯函数为主                                                                                                                                             |
| `providers/codex-host.ts`（新）         | Codex 常驻宿主：每用户、每可执行文件代一个 app-server；状态机、代、路由、退役、恢复（§3.3）                                                                                                                            |
| `providers/codex-thread.ts`（新）       | 单 thread 句柄：`thread/resume` 懒加载、`turn/start`、`turn/interrupt`、`thread/unsubscribe`                                                                                                                           |
| `providers/codex.ts`（改）              | 引擎会话轮次委托宿主；带桥轮次与摘要轮次保留现有每轮进程路径                                                                                                                                                           |
| `providers/claude-session.ts`（新）     | 每会话一个 SDK `Query` + 持久输入队列；`interrupt`、`resume`、关闭                                                                                                                                                     |
| `providers/claude-spawn.ts`（新）       | `spawnClaudeCodeProcess` 同步桥：同步返回 Writable/Readable 代理，内部异步走 `ProcessSupervisor.launch`（以 `research/probes/supervisor-adapter.mjs` 为原型，补反压、早期错误与退出语义）                              |
| `providers/claude-task-output.ts`（新） | `getTaskOutput` 轮询与降级（§3.4）                                                                                                                                                                                     |
| `providers/claude.ts`（改）             | 引擎会话轮次委托 `claude-session`；摘要轮次（`--tools ''`）保留 `-p` 路径                                                                                                                                              |
| `quota/`（新目录）                      | Codex/Claude 额度读取、稀疏合并、有效性判定，产出 §3.1 快照                                                                                                                                                            |
| `ports.ts`（改）                        | `ProviderTurn` 增加会话键（稳定的 Topos 会话或任务 id）；`ProviderAdapter` 增加可选 `release(sessionKey)`、`dispose()`                                                                                                 |
| `package.json` 清单（改）               | Claude SDK 启动前缀与所需环境键；Codex 常驻启动请求（视 D1）                                                                                                                                                           |

插件层只用公开端口：进程经 `ProcessSupervisor`（平台声明式端口），存储经 `DocStore`，不读平台内部路径，不自拼存储布局。

### 3.3 进程生命周期与崩溃恢复

**Codex 常驻宿主**（每宿主用户 × 当前已授权可执行文件摘要一份；跨用户不共用）

| 状态   | 进入条件                                                         | 允许的操作                                                                                                                                                                   | 离开                                                                                     |
| ------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 未启动 | 初始；或已退役且无新请求                                         | 无                                                                                                                                                                           | 首个需要宿主的请求（引擎会话轮次、模型目录、额度读取）→ 启动中                           |
| 启动中 | 懒启动：`launch` → `initialize` → `initialized` → `account/read` | 请求排队                                                                                                                                                                     | 握手成功→可用；失败→已退役（本次请求按失败结算并带 P0-A 的结构化类别）                   |
| 可用   | 握手成功，代号 `g`                                               | thread 加载、轮次、中断、额度读取                                                                                                                                            | 进程退出 / stdout 解析失败 / 写失败 / 关键请求超时 → 退役中；可执行文件摘要变化 → 退役中 |
| 退役中 | 只进入一次（幂等守卫）                                           | 拒绝新请求；`JsonRpc.close` 结算全部挂起请求；每个活动轮次结算为失败，原因「结果未知」（结构化类别 `transport`）；原生请求（审批）按取消结算；额度快照标为 stale；停止进程树 | → 已退役                                                                                 |
| 已退役 |                                                                  | 无                                                                                                                                                                           | 下一请求 → 新代 `g+1` 启动                                                               |

规则：

- **不重放**：新代只对需要的 thread 做 `thread/resume`，然后只发**新的**用户输入。已发出但结果未知的输入、命令、审批答复都不重发；轮次已结算为失败，用户可见、可自行重试。
- **代号贯穿**：thread 句柄、挂起请求、审批句柄都记录 `g`；回调先比对 `g` 与 `threadId`/`turnId`，旧代或未知 thread 的事件与请求一律丢弃/拒绝（为 P3 的 generation 核对提供输入）。
- **中断只打 thread**：取消走 `turn/interrupt`；超时不杀进程，本轮在本地按取消结算，后续同 `turnId` 事件被过滤。宿主整体无响应（例如连续两个请求超时）才退役——会波及其他会话，所以阈值保守，并在 §7 列为风险。
- **关闭会话**：`thread/unsubscribe`（schema 中存在，语义待 V02 实测），释放本地句柄，不结束进程。
- **重启风暴**：不自动重启，只在下一个请求到来时启动新代，天然受用户操作节奏约束。
- **空闲回收**：默认不做（进程随插件作用域存续，插件停用或宿主退出由平台回收）。是否需要回收见 §8 D4。
- **模型目录与额度复用**：P1 若先以一次性进程实现 `model/list`，P2-6 负责迁入宿主（design §3.3「不能额外起 app-server」）。

**Claude 每会话持久 Query**

- 每个被持有的 Topos 会话一个 `Query`：持久输入为异步队列，用户每次输入 `push` 一条 `SDKUserMessage`；回合以 `result` 消息结算；`resume` 取已存原生 session id；`cwd`、模型、权限档、`canUseTool`（P1 拒绝策略，P3 接审批）在创建时给定，权限档变化走 `setPermissionMode`（`T:3245`，降档时机仍按 design §4 先等操作边界）。
- 进程只经 `spawnClaudeCodeProcess` 桥启动；`pathToClaudeCodeExecutable` 传命令名（§2.2）。桥启动失败按 P0-A 的拒绝码分类上报，不允许回落到 SDK 自带启动。
- 中断：`query.interrupt()`，不关进程；关闭会话或插件停用：`query.close()` 后由监督器确认进程树退出。
- 进程意外退出：该会话当前回合结算为失败（结果未知），下一条输入新建 `Query` 并 `resume`；同样不重放。
- 版本门控：沿用 P0-A/P1 的能力检查；`mcpServersDelivery: 'initialize'` 要求 CLI ≥2.1.326（`T:2116`），若 P2 需要传 MCP 配置（消息桥）就以此为局部下限，否则不设。

### 3.4 实时输出（O01）

**共同部分：输出累加器 `output-stream.ts`**

- 按 callId 累加已发出的文本 `S`；增量到达先进缓冲，按 100ms 或 4 KiB 先到者合并成一帧 `tool.progress` 再呈现。只合并不丢弃，不模拟打字。数值是内部节流，不是产品承诺。
- 完成时拿到整段 `F`，计算还需追加的部分 `rest = dedupe(S, F)`：`F` 以 `S` 开头则取余下；否则在 `F` 中找 `S` 末尾锚点（最后 256 字符）之后的部分；`S` 已包含 `F` 则为空；都不满足才追加 `F`，并记一条只进任务日志的诊断观察（不上屏）。替换 `presentation.ts:409` 与 `:140-141` 的现有逻辑。
- 只追加，不回改（协议没有替换语义）；`preview` 的头 140 + 尾 60 截断与 `previewOmitted` 沿用。

**Codex：两个分支，取决于 12-03 后的对照实验**

实验（`research/verification.md` V06 第二批已写好命令与判读，额度恢复前不运行）：默认路径、`--disable unified_exec`、可选 `--disable unified_exec_tty`。

| 实验结果                                                  | 分支                        | 实现                                                                                                                                                                                                              |
| --------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 关闭后 `source=agent`、`outputDeltaCount>0`、首段先于退出 | A：可满足，但要改执行语义   | 需用户决定是否在宿主启动参数加 `--disable unified_exec`（§8 D2）。批准则启动参数加该项（清单 `allowTrailing` 已允许），并**重跑 V01 审批录制**（现有审批证据全部来自 unified exec 路径）。不批准则走分支 B 的表现 |
| 关闭后 `source=agent` 仍 0 条                             | B：Codex agent 路径不可满足 | 命令行执行中只显示既有「运行中」状态，完成后一次性显示输出。这偏离已批准的 O01，必须先回用户重裁（§8 D2），不得自行降级                                                                                           |
| `source` 仍是 `unifiedExec*`                              | 开关未生效                  | 不下结论，查 CLI 版本与参数后重跑                                                                                                                                                                                 |

两分支共用：`item/commandExecution/outputDelta` → 累加器（已有翻译，补节流与去重）；`item/completed` 的 `aggregatedOutput` → `dedupe`。`terminalInteraction` 通知不含输出，不显示。

**Claude：`getTaskOutput` 轮询 + 降级（已裁决）**

- 触发：收到 `system/task_started` 且有 `tool_use_id`、`is_backgrounded:false`，并能对上本轮一个已开始的命令类工具调用时，为该 `task_id` 启动轮询。
- 节奏：每 250ms 一次（探针实测值），同一任务最多一个在途请求；收到该任务的 `task_notification`、对应 `tool_result`、回合结束或中断即停。
- 增量计算：响应 `{output, total_bytes, truncated}`。`total_bytes` 未增长则无新内容；否则在新 `output` 中找上次尾部的锚点，取其后部分；锚点找不到（两次轮询间超过 8 KiB）就追加新尾部，不插入任何标记（补充裁决：降级不加说明文字）。stdout/stderr 已合并，按纯文本追加。
- 降级：Query 实例上没有 `getTaskOutput`、调用抛错或被拒绝，本会话停止轮询；该命令行保持「运行中」，完成后 `tool_result` 整段显示。不加文字。
- 已知限制照实记：命令启动约 3 秒后才可读；短命令只在完成后显示；SDK/CLI 升级可能移除该方法。

### 3.5 额度：数据来源、合并、刷新与过期判定

**Codex**（复用常驻宿主）

- 读：`account/rateLimits/read` → `rateLimits.primary/secondary`，各为 `RateLimitWindow { usedPercent, windowDurationMins?, resetsAt? }`（出处 `research/offline-evidence.md` RateLimitWindow/RateLimitSnapshot 节）。按 `windowDurationMins === 10080` 选周窗口，不预设 primary/secondary 含义（V07 实测 primary=10080）；剩余 = 100 − usedPercent，夹到 0–100 后向下取整。`resetsAt` V07 已实测为秒。
- 订阅判定：`account/read` 的 `account.type`；只有 `chatgpt` 视为订阅，`apiKey/amazonBedrock/gcp` → not-subscription（N13）。账号对象含邮箱，只取 `type`，不记录、不上屏其他字段。
- 更新：`account/rateLimits/updated` 是稀疏滚动更新（V07）；只合并同来源同窗口的已给字段，缺席字段保留旧值，跨窗口不继承。

**Claude**（SDK 公开方法，出处 `T:3442`、响应 `T:4729`）

- 读：`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })`；`rate_limits.seven_day.utilization`（注释明确 0–100）与 `resets_at`（ISO 8601）。`rate_limits_available === false` 或 `subscription_type === null` 或无 `seven_day` → not-subscription（N13）。
- `rate_limit_event`（`T:6389`）字段单位未注明（V07），**只作为重新读取的触发器**，不当作快照值。
- 有活动会话时在该会话的 `Query` 上读；无活动会话时是否为读额度单独起无消息进程见 §8 D3。方法名本身声明为实验性，方法缺失或抛错 → unavailable（N11），不影响会话。

**刷新策略**（两边相同，均为插件内部节流，不是产品承诺）

- 触发：模型菜单打开、底部摘要挂载、本来源回合结算后、Codex 更新通知、Claude 限流事件。
- 限频：同一来源两次主动读取至少间隔 60 秒；更新通知不受限（不发请求）。
- 不复制 Cindy 的 180 秒定时轮询；没有定时器。

**过期判定**（只用可证明的依据）

| 状态                    | 判据                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| available               | 有成功快照，`now < resetsAt`（无 resetsAt 时仅看下一条），且快照来源仍可刷新：Codex 为产生它的宿主代仍在可用态（订阅着更新），或最近一次主动读取成功 |
| stale（N12）            | 有旧快照，但 `now ≥ resetsAt`（窗口已滚动，旧值按定义失效）；或产生它的 Codex 代已退役且重新读取失败；或最近一次主动读取失败                         |
| unavailable（N11）      | 从未成功读取，或读取失败且没有任何旧快照                                                                                                             |
| not-subscription（N13） | 见上，各来源的订阅判定                                                                                                                               |

单纯的「过了多久」不作为过期依据：两边都没有给出官方有效期，按时长判过期等于编造。代价是 Claude 侧在没有限流事件时数值可能落后于用户在别处的用量，N10「更新于」如实给出采集时刻；列为风险 R8。

### 3.6 原生 thread/session 标识的归位

- 前提取决于 P1：若 P1 让每个被持有的引擎会话对应一个外部任务记录，则「绑定 → taskId → `providerSessionId`」已是单一事实来源，P2 只补两件事：复原时经 `readExternalBinding` 的作用域校验（`session-binding.ts:58-65`）再取任务上的原生 id；在任务记录旁记下产生该 id 的可执行文件摘要代，摘要变化（重新授权）后仍允许 `resume`，但写一条审计。
- 若 P1 改为不经任务记录的绑定，则原生 id 迁入绑定文档（新增可选字段 `native: { id, digestGeneration }`），并删除任务侧的写入，保持唯一来源。
- 两种都不在绑定与任务上各存一份。最终选哪种跟随 P1 的绑定形状，由指挥与 P1 对齐后定，不需用户裁决。

## 4. 切片（按可独立提交排序）

每个切片都要：Red → Green → Refactor → Wire；受影响包测试；核心逻辑做变异检验；只用已批准文字。「需等额度」表示该切片的**真实 CLI 验收**要等 Codex 额度恢复，代码与回放测试不需要。

| #     | 切片               | 内容                                                                                                                                                                                         | 依赖                                                | 可独立验收的结果                                                                                    | 需等 Codex 额度                 |
| ----- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------- |
| P2-1  | 事件归一           | `ProviderEvent` 增 `thinking/tool/usage`；Codex/Claude 现有适配器直接产出；`presentation.ts` 先认新事件、再走旧翻译；旧日志重放不变                                                          | 无（现有每轮进程下即可）                            | 同一录制回放，新旧两条路径产出的转录帧逐字节相同；旧任务日志重放不变                                | 否                              |
| P2-2  | 输出累加器         | 节流合并、完成去重函数，替换 `presentation.ts:409`、`:140-141` 的追加逻辑；`mergeProviderDelta` 合并同 itemId 的 outputDelta                                                                 | P2-1                                                | 重复原文不再出现；会话日志里进度事件条数按窗口收敛                                                  | 否                              |
| P2-3  | 清单与进程端口     | Claude SDK 启动前缀与所需环境键；`spawnClaudeCodeProcess` 同步桥；Codex 常驻启动请求（按 D1 结果）                                                                                           | D1；P1 的权限档映射                                 | 经**平台声明式端口**真实启动 SDK 驱动的本机 Claude 并完成一次无消息握手；摘要变化时按 P0-A 分类拒绝 | Claude 部分否；Codex 部分是     |
| P2-4  | Claude 持久会话    | `claude-session.ts`：每会话 Query、持久输入、`interrupt`、`resume`、进程退出结算、关闭；引擎会话轮次接入；原生 id 按 §3.6                                                                    | P1 入口（annotation→claim→holdSession）；P2-1、P2-3 | 同一会话三轮只一个 CLI 进程；中断后可继续；杀进程后下一条输入 `resume` 续接且不重放                 | 否                              |
| P2-5  | Claude 实时输出    | `getTaskOutput` 轮询、锚点增量、降级                                                                                                                                                         | P2-2、P2-4                                          | 两段输出命令：首段在命令退出前出现在 ProcessShell；方法缺失时完成后整段显示、无额外文字             | 否                              |
| P2-6  | Codex 常驻宿主     | `codex-host.ts`/`codex-thread.ts`：状态机、代、路由、中断不杀进程、退役结算、`thread/resume`、`unsubscribe`；原生请求按 thread 路由（默认 P1 拒绝）；模型目录迁入；带桥/摘要路径保留每轮进程 | P1 入口与模型目录；P2-1、P2-3                       | 两工作区三会话一个进程；停一个不影响其余；EOF 后下一条输入续接、副作用计数不增加                    | 是（真实冒烟与 V02 无重放证明） |
| P2-7  | Codex 实时输出分支 | 按 V06 对照结果与 D2 落地分支 A 或回报分支 B                                                                                                                                                 | P2-2、P2-6；D2                                      | 分支 A：首段先于退出；分支 B：不实现，交用户重裁                                                    | 是                              |
| P2-8  | 平台额度契约与界面 | §3.1 契约、Q01 组头、Q02 摘要与详情（新文件承载，不扩 `AppComposer.tsx`）；中性甲乙夹具                                                                                                      | P1 模型来源贡献契约；无插件依赖                     | 四种状态 × 亮暗 × 窄窗 × 减少动态效果在浏览器夹具中逐项对照获批初稿；键盘可开详情并返回；三处互斥   | 否                              |
| P2-9  | Codex 额度         | 宿主上的读取、稀疏合并、订阅判定、过期判定，贡献快照                                                                                                                                         | P2-6、P2-8                                          | 回放：稀疏更新、跨窗口不继承、resetsAt 过后转 N12、apiKey 转 N13、退役后转 N12                      | 是（真实读取与更新通知）        |
| P2-10 | Claude 额度        | SDK 用量方法、限流事件触发重读、订阅判定                                                                                                                                                     | P2-4、P2-8；D3                                      | 回放与真机：数值与 CLI 自身显示一致；方法缺失转 N11                                                 | 否                              |
| P2-11 | 合并验收           | 真机亮暗窄、两引擎全链路、受影响检查、Sumi 检查与评审                                                                                                                                        | 以上全部；P3 未完成前越界仍拒绝                     | 见 §6                                                                                               | Codex 部分是                    |

建议并行：P2-1→P2-2 一条线；P2-8 与之并行（只依赖 P1 契约）；Claude 线 P2-3(Claude)→P2-4→P2-5→P2-10 在 12-03 前可完成；Codex 线 P2-6 代码与回放测试可在 12-03 前完成，真实验收与 P2-7、P2-9 的真实部分排在额度恢复后。

与 P1/P3 的接口约定：

- 从 P1 取：引擎会话的持有与输入入口、权限档到原生参数的映射、版本/能力检查结论、模型来源贡献契约、P1 的「越界暂停后拒绝」实现。
- 交给 P3：Codex 宿主按 `threadId` 路由的原生请求处理器接口（含代号 `g`）与 Claude `canUseTool` 的同一处理器接口；P2 默认实现即 P1 的拒绝；退役/关闭时把在途原生请求按取消结算的钩子。

## 5. 录制回放契约测试与变异计划

### 5.1 回放夹具

`research/recordings/` 是脱敏结构录制：保留方法名、字段结构、数值、匿名关联 id，自由文本只剩长度与两个标记布尔值。回放夹具按录制的**顺序、方法、字段形状、id 关联**生成，自由文本由夹具构造器用合成字符串填充（长度与标记位与录制一致），不提交任何原始 CLI 输出。夹具放在 `plugin/test/fixtures/engine/`，由测试内的构造函数从录制派生，录制文件指纹写进夹具头以便追溯。

| 录制                                                                     | 用于                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `codex-multi-1796132811214.jsonl`                                        | 三 thread 交错通知路由；中断一个 thread 后其余正常完成        |
| `codex-recovery-1796131667437.jsonl`                                     | EOF 后新代 `thread/resume`，只发新输入                        |
| `codex-stream-1796132766086.jsonl`                                       | unified exec 路径零增量：完成时 `aggregatedOutput` 只显示一次 |
| `codex-catalog-1796131557528.jsonl`                                      | `account/rateLimits/read` 与 `model/list` 形状                |
| `codex-approval-*`、`codex-timeout-*`、`codex-duplicate-*`               | 原生请求路由到 thread 处理器，默认拒绝；旧代/未知 thread 拒绝 |
| `claude-stream-1796133520809.jsonl`、`claude-stream-1796133549726.jsonl` | `task_started` → 轮询 → 首段先于完成                          |
| `claude-stream-1796132842901.jsonl`                                      | 无轮询基线：完成后整段一次                                    |
| `claude-catalog-1796132881724.jsonl`                                     | 用量响应形状与订阅判定                                        |
| `claude-cancel-1796132928580.jsonl`、`claude-resume-1796131689810.jsonl` | 经监督器取消；`resume` 续接                                   |

假进程沿用 `plugin/test/fake-process.ts` 的形状，另写一个按 JSON-RPC 方法应答的假 app-server（含按 thread 交错推送、制造 EOF、制造请求超时）。

### 5.2 契约用例（行为层，不断言文案与颜色）

- 宿主：同进程多 thread 路由；未知 thread/旧代通知丢弃；中断只发 `turn/interrupt` 且进程仍在；退役只发生一次，所有挂起请求与活动轮次各结算一次；新代 `resume` 后发出的 `turn/start` 只含新输入；带桥轮次不进宿主。
- Claude 会话：多轮同一进程；中断后下一轮继续；进程退出后下一轮新建 Query 且带 `resume`；不经桥的启动被拒绝。
- 输出：两段输出在完成前产出两帧 `tool.progress`；完成去重四种情形（前缀、锚点、包含、不相交）；节流只合并不丢字节；轮询降级后完成时整段出现一次。
- 额度：稀疏合并只动已给字段；跨窗口/跨来源不继承；`resetsAt` 过后转 stale；退役后转 stale；读取失败有旧值转 stale、无旧值转 unavailable；非订阅转 not-subscription；已用→剩余换算与夹取。
- 平台（P2-8）：中性甲乙来源；菜单开时组头有、摘要无；详情开时触发器不含百分比；四种状态各对应一个状态判据（data 属性），不只靠颜色。

### 5.3 变异计划（改坏一处 → 跑用例 → 记红几条 → 逐字节还原）

| 编号 | 改坏的实现                                     | 应被哪组用例杀死                      |
| ---- | ---------------------------------------------- | ------------------------------------- |
| M1   | 宿主路由忽略 `threadId`，通知广播给所有 thread | 多 thread 交错                        |
| M2   | 去掉代号比对                                   | 旧代迟到通知/请求                     |
| M3   | 新代恢复后重发上一条输入                       | 恢复不重放（`turn/start` 次数与内容） |
| M4   | 取消改回 `child.stop()`                        | 中断不影响其他 thread                 |
| M5   | 退役守卫去掉，允许二次退役                     | 每个挂起请求只结算一次                |
| M6   | 去重改为无条件追加                             | 完成去重四情形                        |
| M7   | 轮询增量改为按长度差切片（不用锚点）           | 跨 8 KiB 跳段、重复尾部               |
| M8   | 轮询出错后继续轮询                             | 降级后停止轮询且完成整段一次          |
| M9   | 稀疏更新把缺席字段当清空                       | 稀疏合并                              |
| M10  | 剩余直接用 usedPercent                         | 换算                                  |
| M11  | `resetsAt` 过后仍判 available                  | 过期判定                              |
| M12  | 平台在菜单打开时不隐藏底部摘要                 | 三处互斥                              |

杀不死的如实记录，并把断言挪到有区分力的层（例如从帧计数挪到 `turn/start` 入参），不放宽。

## 6. 浏览器与真机验收点

浏览器夹具（P2-8，平台中性；P2-5 插件卡片不涉及新界面）：

- Q01：菜单打开，有效快照来源组头出现 N07 与额度条；无快照来源不出现任何额度元素（缺省态不摆标记）。
- Q02：菜单关闭，底部只显示当前来源；点击或键盘打开详情，详情含 N08、N07、条、N09、N10；触发器显示 N08 不重复百分比；Esc 关闭后焦点回到触发器。
- N11/N12/N13 分别替代百分比，不出现 0%。
- 亮/暗、宽/430px 窄窗、标准/减少动态效果八档截图，与 `assets/s05-quota-v3-*`、`s05-quota-collapsed-v3-*` 逐项对照；浏览器截图只作设计对照，不当真机证据。

真机（桌面原生窗口，构建对应提交；macOS 冷编译需按 CLAUDE.md 设 `SDKROOT` 绕过链接器问题）：

- O01（对照 `assets/s04-output-v3-*`）：受控两段输出命令，首段出现在既有工具行详情时命令尚未结束；第二段追加到同一行；结束后不出现重复原文；上一轮处理记录折叠不受影响。Claude 侧当日可做；Codex 侧在 12-03 后且按 D2 分支。
- 中断：运行中停止一个会话，同一宿主下另两个会话继续完成（Codex，12-03 后）；Claude 中断后同一会话可继续。
- 崩溃恢复：结束 app-server 进程（Codex，12-03 后）或该会话 CLI 进程（Claude），被影响轮次显示失败，下一条输入续接原生会话，工作区副作用计数不增加。
- 进程数：三会话两工作区，Codex 只有一个 app-server 进程（按 D1 方案可能为每工作区一个）；Claude 每会话一个。
- 额度：两来源真实数值与各 CLI 自身显示一致（Codex 12-03 后）；非订阅登录显示 N13（如有可用的非订阅登录环境，否则如实记缺证）。
- 证据：亮/暗/窄截图经 `sumi pr-report --attach` 附上；浏览器夹具不冒充真机。

## 7. 风险

| #   | 风险                                                                                                                | 处置                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| R1  | Claude `getTaskOutput` 是 SDK 运行时未声明方法，升级可能改名或移除                                                  | 能力探测 + 降级（已裁决）；版本矩阵记录实测组合；升级后跑 P2-5 回放与一次真机 |
| R2  | Codex unified exec 下无增量；关闭它改变执行语义且使现有审批证据失效                                                 | D2；分支 A 必须重跑 V01                                                       |
| R3  | 共享 app-server 的故障半径：一次崩溃或无响应影响该用户全部 Codex 会话                                               | 退役只一次、结算全部、按需重启；无响应阈值保守；真机覆盖                      |
| R4  | 平台声明式端口过滤 SDK 自加的环境变量；参数前缀不匹配；参数总长上限 16 KiB                                          | P2-3 先做无消息握手实测；需要的键逐个加进清单并写理由；超限拒绝启动而非截断   |
| R5  | SDK 缺省路径会找随包二进制；传命令名的行为未实测                                                                    | P2-3 实测；失败即阻断回报，不改用 SDK 自带启动（design §3.4）                 |
| R6  | 桥令牌按进程环境传递，带桥轮次无法共用常驻进程                                                                      | 带桥 @/团队成员/摘要路径保持每轮进程，在回执中写明                            |
| R7  | 每个进度帧落盘导致会话日志膨胀                                                                                      | P2-2 节流合并                                                                 |
| R8  | Claude 额度没有推送，数值会落后于用户在别处的用量；只显示周窗口，5 小时窗口耗尽时用户看到的周剩余不能解释为何被限流 | N10 如实给采集时刻；5 小时窗口不在已批准表达内，如需展示另行送审              |
| R9  | Claude 每会话一个常驻 CLI 进程，会话多时进程多                                                                      | D4                                                                            |
| R10 | 跨工作区单进程时，平台只在启动时核对一次工作区                                                                      | D1                                                                            |
| R11 | CLI 升级导致摘要变化：旧代必须退役、重新授权后新代 `resume` 能否成功未验证                                          | 退役路径覆盖；真机升级场景记为待补证据                                        |
| R12 | Windows：SDK 同步桥与进程树回收未验证，探针拒绝在 Windows 运行                                                      | P2 验收只声称 macOS；Windows 记缺证                                           |
| R13 | Claude 尾部输出合并 stdout/stderr 且含转义序列                                                                      | 按纯文本追加，不解析；与 Codex 一样不编造流归属                               |
| R14 | `AppComposer.tsx` 已 1328 行                                                                                        | Q02 放新组件文件                                                              |
| R15 | `thread/unsubscribe` 语义未实测，关闭会话后 thread 是否仍占资源未知                                                 | 12-03 后 V02 补测；未证实前关闭会话只释放本地句柄                             |

## 8. 需要用户决定的事项

- **D1 Codex 常驻进程跨工作区的启动目录与授权。** 平台进程授权不分工作区，工作区只在启动时核对一次，且只支持 `user-home` 与 `workspace` 两种启动目录。选项：(a) 新增一个以用户主目录启动的运行请求，单进程服务全部工作区——用户需要重新授权一次，之后各 thread 的工作区由插件按 P1 的引擎×工作区授权核对，平台不再逐工作区把关；(b) 每用户×工作区一个 app-server——平台逐工作区把关，进程数等于活跃工作区数，与「单个常驻」字面不同。倾向 (b)，安全边界不变；需用户定。
- **D2 Codex 实时输出与 unified exec。** 12-03 对照后：若关闭 unified exec 能拿到增量，是否接受「模型无法再向长驻/交互进程写 stdin」的执行语义变化来换实时输出；若不接受或关闭后仍无增量，Codex 是否也采用「执行中、结束后显示完整输出」的降级（当前补充裁决只覆盖 Claude），以及是否需要另审说明文字。
- **D3 Claude 无活动会话时的额度读取。** 是否允许为读额度单独起一个无消息 Claude 进程（受监督，约 3 秒，打开模型菜单时触发、至少间隔 60 秒）；不允许则无活动会话时显示 N11 或沿用旧快照的 N12。
- **D4 空闲回收。** Claude 每会话一个常驻 CLI 进程、Codex 一个常驻 app-server：是否在无活动若干分钟后关闭、下次输入透明 `resume` 重建（阈值只作内部策略，不作产品承诺）；不回收则进程随插件存续。
- **D5 原生会话无法恢复时。** 现有路径会用 Topos 记录重建上下文并新建原生会话（`codex-session.ts:21-31`）；design §3.3 要求「报告中断，不静默新建」。引擎会话选哪种？若选报告中断，需要新文案送审。
- **D6 diff 是否仍属 P2。** `tasks.md` P2 含 diff，本次范围未含，V09 已证明 Claude 侧不能可靠归因；确认是否延后。
