# 引擎轮第 1 步：协议核实

日期：2026-12-01。范围：用户已确认的 [boundary.md](../../../../specs/engine/boundary.md)，本次仅诊断，不改变产品代码、已批准界面与 N01–N20 文案，不提交。仅新增本 research 中的 schema、探针和核实材料。既有 package.json/lockfile 的依赖改动由用户说明为事先批准安装，本次未修改。

**复核结论（第二批后更新）：已取得两批真实录制；已实测的子项如下，完整 V 项与产品 Wire 仍按剩余条件验收。V06 命令实时输出：Codex 经 app-server 的 agent 命令在 0.171.0 默认的 unified exec 路径上收不到任何 `item/commandExecution/outputDelta`，关闭 unified exec 的对照待额度恢复后重跑；Claude 在 SDK 已声明的类型契约内不可满足，运行时存在一个未声明的尾部读取方法，实测 2/2 次在命令退出前读到首段，是否采用须用户裁决。P2 保留阻断。** V12 本轮未搬第三方实现，许可材料可读，但完整来源提交仍缺证。没有把 SDK 类型、请求槽自检或辅助程序输出当成真实 CLI 行为。

## 证据边界与版本

- 实际执行 `codex --version`：`codex-cli 0.171.0`；`claude --version`：`2.1.333 (Claude Code)`；已安装 SDK package.json：`0.3.333`，不是仅凭 `^0.3.333` 推定。
- `codex app-server generate-json-schema --out openspec/changes/meyli-session-engines/research/codex-schema` 在临时 `CODEX_HOME` 下退出码 0，生成 331 个 JSON；未传 `--experimental`，未启动服务、未访问登录态。全部摘要与 SDK 类型指纹见 [versions.json](versions.json)。
- 本次未联网查发布文档。声明内附的官方说明属于本机版本证据，不能代替跨版本发布承诺。本沙箱仍无网络、不能监听及访问 CLI 登录态；真实实验由指挥在沙箱外执行，本轮只复核录制并修诊断脚本。
- Codex 的**逐字段真实文件:行**及方法索引见 [offline-evidence.md](offline-evidence.md)；以下 SDK 出处 `T` 统一代表 `packages/topos-plugin-external-agent/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`。`agentSdkTypes.d.ts:1` 只有 `export * from './sdk.js'`，没有另一套独立权限定义。
- **已实测**仅覆盖表中明确列出的子项，不表示整个 V 项已完结；**待探针**表示仍缺该行为证据；**不可满足**严格限定到已观察的版本/配置/通道。每项录制及行号见下文与 recording-review.md。

## V01–V12 逐项状态

| 项  | 状态                                                                                                                                                                                                        | 已得事实与开放条件                                                                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| V01 | 已实测（命令审批子项）                                                                                                                                                                                      | 允许/拒绝/取消、重复拒绝及 interrupt 已观察；独立 fileChange 与 permissions 事件未触发，范围扩展仍待。                                                                                           |
| V02 | 已实测（创建、隔离中断与恢复子项）                                                                                                                                                                          | 一个 PID 三 thread；第二批 `codex-multi-1796132811214.jsonl:121–122,129` 在活跃回合且辅助已启动后中断首会话，另两会话正常完成。EOF 重建/resume 已跑；无重放仍未证明。                            |
| V03 | 已实测（基础回调、取消与绕过反例）                                                                                                                                                                          | allow/deny、signal、always_ask 拒绝与预授权绕过已录；第二批 `claude-cancel-1796132822541.jsonl:64–67`、`claude-timeout-1796132831808.jsonl:64–67` 按新判据通过（已请求取消、进程退出、无写入）。 |
| V04 | 已实测（本机 CLI、直接 spawn 与 supervisor 启动/取消）                                                                                                                                                      | `claude-catalog-1796132881724.jsonl:4,7,9,11` 经公开监督器启动并读完目录/额度；`claude-cancel-1796132928580.jsonl:4,62–65` 取消后监督进程退出且无写入。摘要授权 ledger、Windows 子树回收仍未验。 |
| V05 | 已实测（受限样本与 auto）                                                                                                                                                                                   | 本次拒绝样本未产生目标写入，auto 配置被接受并完成任务；通用不可绕过只读及并发降档未证明。                                                                                                        |
| V06 | Codex：服务层 `command/exec` 已实测满足；agent 默认 unified exec 路径实测零增量，关闭 unified exec 的对照待重跑。Claude：已声明契约内不可满足；未声明的 `getTaskOutput` 尾部轮询实测可行（2/2），待用户裁决 | 详见下文「V06 第二批诊断」。不得把服务层对照或未声明方法当成已验收的产品通道。                                                                                                                   |
| V07 | 已实测（订阅读取）                                                                                                                                                                                          | Codex primary=10080 分钟、已用99%、秒级 reset；Claude 七日已用25%、five_hour=null；刷新/限流事件/非订阅仍待。                                                                                    |
| V08 | 已实测（当前 macOS 组合）                                                                                                                                                                                   | 0.171.0 与 2.1.333+SDK 0.3.333 实际握手及任务成功；最低版本/GUI PATH/Windows/摘要变更恢复未验。                                                                                                  |
| V09 | 已实测（快照差与归因缺口）                                                                                                                                                                                  | 创建删除重命名二进制/外部并发写进入前后快照差；没有中间边界，不能可靠归因或恢复完整版本。                                                                                                        |
| V10 | 已实测（目录查询）                                                                                                                                                                                          | Codex 10 模型且 nextCursor=null；SDK 14 模型、75 命令。多页游标故障/失效模型/真实附件与斜杠仍待。                                                                                                |
| V11 | 待探针                                                                                                                                                                                                      | 真实 CLI 审批不等于产品插件 ask；桌面仍只有 InputRequest，权限 Wire/队头/审计/代检查未实测。                                                                                                     |
| V12 | 已离线核实（限本轮未搬代码）                                                                                                                                                                                | 本轮没有复制 Cindy 实现；本地 LICENSE/NOTICE 存在。既有短 SHA 不能当完整来源证明，实际搬用前仍须补全。                                                                                           |

## V01：Codex 审批

真实服务请求方法是 `item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`。不是把通知当请求；必须回显原 JSON-RPC `id`。逐字段定位见 offline-evidence 对应文件与 ServerRequest 方法表。

- 命令参数：必需 `itemId`、`startedAtMs`、`threadId`、`turnId`；可选 `approvalId`、`command`、`commandActions`、`cwd`、`environmentId`、`kind`、`networkApprovalContext`、`proposedExecpolicyAmendment`、`proposedNetworkPolicyAmendments`、`reason`。不能假定 command/cwd 总有值。
- 命令结果：`decision` 为 `accept`、`acceptForSession`、`decline`、`cancel`，或对象 `{ acceptWithExecpolicyAmendment: { execpolicy_amendment } }`、`{ applyNetworkPolicyAmendment: { network_policy_amendment } }`。`decline` 让 agent 可继续当前回合，`cancel` 同时中断回合；不能混同。
- 文件结果：`decision` 只接受 `accept`、`acceptForSession`、`decline`、`cancel`。会话范围含义与命令缓存不完全相同，不把它们统一包装成持久工作区授权。
- 扩权参数必需 `cwd`、`itemId`、`permissions`、`startedAtMs`、`threadId`、`turnId`；结果必需 `permissions`，另有 `scope`（默认 `turn`，可选 `session`）、`strictAutoReview`。拒绝候选可以返回空 permissions，但其实际行为仍待实跑。

没有从 schema 推导 CLI 的审批超时或重复响应保证。探针 `approval`、`permissions`、`duplicate`、`timeout`、`cancel` 已有首批运行结果，详见下文；permissions 场景实际触发的是命令审批，不能冒充独立扩权审批。

## V02：Codex 常驻、多会话与恢复

`initialize` 需 `clientInfo: { name, version }`，可带 capabilities；之后客户端通知 `initialized`。`experimentalApi` 为显式能力，`optOutNotificationMethods` 是通知退订；`requiredHumanApproval` 声明要求 experimentalApi，不是所有初始化都必填。出处：`codex-schema/v1/InitializeParams.json` 的 InitializeCapabilities 定义，行号在 offline-evidence。

`thread/start` 用 `cwd`、`sandbox`、`approvalPolicy`、`approvalsReviewer`；返回 `thread.id`。`turn/start` 必需 `threadId`、`input`；注意回合字段是 `sandboxPolicy`，不是 thread 参数里的 `sandbox`。`turn/interrupt` 需 `threadId`、`turnId`；`thread/resume` 必需 `threadId`。命令增量带 `threadId/turnId/itemId`。复用一个进程只是架构允许的用法，schema 不保证多工作区互不干扰。

探针实现两个隔离目录三个 thread、单 thread interrupt、EOF 后重启/resume，已运行首批，隔离中断仍须修订后重跑。恢复探针不重发旧执行提示，但还没有副作用计数器证明“无重放”。进程退役时挂起请求的统一结算是 Topos 要实现的状态管理，不能归因给 CLI 的 resume。

## V03：Claude 权限回调

出处 `T:246`：`CanUseTool(toolName: string, input: Record<string, unknown>, options) => Promise<PermissionResult | null>`。options 包括 `signal: AbortSignal`、`suggestions?: PermissionUpdate[]`、`blockedPath?`、`mcpServer?: { name, source }`、`decisionReason?`、`title?`、`displayName?`、`description?`、`suppressAlwaysAllowRule?`、`toolUseID`、`agentID?`、`requestId`、`matchedAskRule?`。详见 `T:246` 至 `T:344`；`toolUseID` 大小写不能写成 `toolUseId`。

`T:2723` 的返回为 `{ behavior: 'allow', updatedInput?, updatedPermissions?, toolUseID?, decisionClassification? }` 或 `{ behavior: 'deny', message, interrupt?, toolUseID?, decisionClassification? }`。`null` 专供已带外发送 control_response 的消费者；误返回 null 会一直挂起（`T:237`），不能用 null 表达取消。取消应结合 `signal`、deny/interrupt 与会话停止管理。

`T:2698` 真实模式是 `default | acceptEdits | bypassPermissions | plan | dontAsk | auto`。`T:2153` 明确：省略 permissionMode 会沿 CLI 默认/设置，在部分环境为 auto；要保留人工默认语义必须显式传 `default`。auto 是分类器决定、未决才走 canUseTool；`permissionPrompts: 'none'` 不调用 canUseTool，需用 `host`（`T:2193`）。bypass 另需 `allowDangerouslySkipPermissions: true`（`T:2179`）。

类型注释“每个工具执行前”不能证明所有动作经过回调：配置 allow、allowedTools、auto、扩展工具策略都会影响实际路径。SDK server 的 per-tool policy 说明见 `T:1331`：always_ask 在部分模式强制问，但 auto 仍由分类器决定，不能据此宣称全量宿主拦截。探针覆盖基础回调/预授权反例，SDK 内存扩展探针可检查 always_ask/预授权差异，已有第三方扩展矩阵仍缺；网络探针只覆盖临时回环端点。

## V04：本机 CLI 与 supervisor

`T:2152` 的 `pathToClaudeCodeExecutable?: string` 明确支持指定本机可执行文件，省略才使用内置 executable。探针解析本机 `claude` 并明确传入此选项；因此**公开契约不要求使用 SDK 自带二进制**。但真实 SDK+该路径组合、GUI 解析和授权仍待实跑。

`T:2658`：`spawnClaudeCodeProcess?: (options: SpawnOptions) => SpawnedProcess` 是同步返回。`T:10648` 的输入为 `command/args/cwd?/env/signal`；此 signal 经 SDK 优雅收场后才转发，并非原始 abort 信号。`T:10596` 的返回必须提供 `stdin: Writable`、`stdout: Readable`、`killed`、`exitCode`、可选 `signalCode`、`kill(signal): boolean` 以及 exit/error 的 on/once/off。pid 不是 SDK 该接口的必需字段；不能依赖它完成授权。

本仓 `packages/topos-plugin-node-api/src/process-supervisor.ts:25` 的 DuplexProcess 只提供 `write/end/exited/stop` 等，不是 Node stream；`:51` 的 `launch` 返回 Promise。因此不能直接返回它，也不能将 spawn 钩子声明 async。诊断桥用同步 Writable/Readable 代理异步 launch，但还需实跑反压、早期错误、signal、退出及完整子树；Windows 暂拒运行。

`--supervisor` 使用公开低层监督器，不含授权 broker。现有摘要授权链见 `packages/topos-plugin-node-api/src/node/process-policy.ts:68` 起；此轮没有真实授权 ledger 可用，不能以该探针替代摘要授权验收或宣布 supervisor 适配全部满足。

## V05：只读与自动

Codex SandboxMode 是 `read-only | workspace-write | danger-full-access`；AskForApproval 的常规值为 `untrusted | on-request | never`，另有 granular 对象。ApprovalsReviewer 为 `user | auto_review | guardian_subagent`（后者是兼容旧值）。自动档应组合原生 reviewer 与受限 sandbox，不能简单设 never 加 danger-full-access。

Claude 没有 `readOnly` 权限枚举；plan 带规划工作流，dontAsk 只表示未预授权不询问，两者都不能未经证明当作与 Codex 等价的强制只读。`disallowedTools` 可拒绝已知工具，但禁用 Bash 同时禁用合法只读命令；仅靠工具名 deny 也不能证明扩展工具不写。本轮 readonly 探针用于暴露该限制，不能成为产品方案。

必须继续实测原生沙箱、符号链接、扩展工具、网络与并发降档。验证不足时该档不可执行；这沿用批准的异常边界，不新增界面或文案。

## V06：命令实时输出

Codex 方法准确为 `item/commandExecution/outputDelta`，`v2/CommandExecutionOutputDeltaNotification.json` 的四个必需字段：`delta: string`、`itemId`、`threadId`、`turnId`。schema 没有给这条事件单独 stdout/stderr 分类字段；不能臆造 stream 枚举。订阅时不可退订该方法。

Claude `SDKPartialAssistantMessage`（`T:6230`）是 `stream_event`，event 是 Messages API 的模型流；不是 shell 输出。`SDKToolProgressMessage`（`T:7066`）只有 tool_use_id/tool_name/parent_tool_use_id/elapsed_time_seconds 等，没有 stdout/stderr delta；`tool_use_summary`（`T:7089`）是摘要。`Options.stderr`（`T:2507`）是 CLI 进程 stderr，不能当作具体工具 stderr。

另有非导出的控制类型 `get_task_output`（`T:4677`），响应 `output/total_bytes/truncated`（`T:4692`），文档描述读取后台 shell/Monitor 最后 8 KiB，可运行时轮询；**不是前台工具的流式事件**，Query 公开接口没有对应读输出方法，不能调用私有 request 冒充稳定 SDK API。本轮没有绕过 SDK 发这个私有协议。

首批真实录制中 Claude 只在超时后给 tool_result，首段判据未通过；旧脚本漏断言而返回0，现已补严格检查，P2 记录阻断并交用户裁决，不能偷偷改成进度或补字。CLI 输出抵达探针也不等于已抵达 UI，产品 UI Wire 仍在后续阶段。

第二批录制与本轮诊断把上面两条推进到可判别的结论，见下文「V06 第二批诊断」。上一段对 `get_task_output`“Query 公开接口没有对应读输出方法”的判断仍成立（类型层面）；但本轮发现 SDK 运行时 Query 实例上存在未在类型中声明的 `getTaskOutput`，并按诊断目的实测了一次。

## V07：额度与用量

Codex `account/rateLimits/read` → `GetAccountRateLimitsResponse`：必需 rateLimits，可选 accountId、rateLimitsByLimitId 等；`RateLimitSnapshot` 的 primary/secondary 指向 `RateLimitWindow`，字段 `usedPercent`（必需）、`windowDurationMins`、`resetsAt`。Mins 表明窗口时长为分钟；resetsAt schema 只标 int64，没有自证秒/毫秒，须同实时时钟交叉验证，不能仅凭字段名定单位。不能把 primary 固定当五小时、secondary 固定当周。

`AccountRateLimitsUpdatedNotification` 明确是 sparse rolling update，merge available values 或 refetch；nullable 账号 metadata 在增量中缺失不清空旧值。出处 offline-evidence 中该文件与 RateLimitSnapshot。仍须按来源/limitId/窗口隔离，区分 absent/null，不能把跨窗口值继承。官方刷新间隔未确认，不复制 180 秒。

Claude 公开方法的**准确名称**是 `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors?: boolean })`（`T:3442`），不是 usage/getUsage。方法注释明确不稳定；`skipBehaviors: true` 跳过历史转录扫描。底层请求 `get_usage` / `skip_behaviors` 见 `T:4717`，探针走公开方法。

`SDKControlGetUsageResponse`（`T:4729`）：session 累计成本/行数/model_usage；`subscription_type: string | null`；`rate_limits_available: boolean`；`rate_limits` 含可选 five_hour/seven_day/模型窗口，各有 `utilization: number | null`（明确 0–100 百分比）与 `resets_at: string | null`（明确 ISO 8601）。非订阅/API/第三方可能 available=false、limits=null。

`SDKRateLimitEvent`（`T:6389`）为 `{ type: 'rate_limit_event', rate_limit_info, uuid, session_id }`；info（`T:6403`）含 status、可选 resetsAt/rateLimitType/utilization/overage* 等。**该 info 类型没有给 utilization 比例和 resetsAt 单位的注释**，不能直接套用 get_usage 的 0–100/ISO 规则。需实测同一窗口的两类响应再归一化。限流事件可能不含完整窗口，不能每收到一次就当完整额度快照。

普通结果的 `usage/modelUsage/total_cost_usd`（`T:6432` 起）是 token/成本估计，不是订阅额度；modelUsage 跨回合累计取最新而非逐帧累加。catalog 探针不发用户消息；rate_limit_event 可能只随真实调用出现。缺周窗口、过期、获取失败、非订阅、自然限流仍需实际录制；不会为测试主动耗尽额度。

## V08：最低版本与本机解析

当前证据证明本机版本组合能握手并执行基础任务，但不证明最低兼容线。本轮矩阵：macOS / Codex 0.171.0 / 基础审批与恢复已实测；macOS / Claude Code 2.1.333 + SDK 0.3.333 / 基础回调与恢复已实测；Windows / 两引擎 / 未验。不能用这些本机版本直接作为最低版本阈值。

明确的局部下限：SDK `mcpServersDelivery: 'initialize'` 的类型注释要求 CLI ≥2.1.326（`T:2116`），旧 CLI 会启动失败；仅适用于这一传递能力，不是整个产品的最低线。探针录本机路径对应文件的版本与摘要，但不把路径写进录制。解释器脚本的解释器/目标摘要、GUI PATH、升级后失效授权、重新授权完整路径仍需后续宿主真机证据。

## V09：diff

公开 `PluginWorkspaceAccess`（`packages/topos-plugin-node-api/src/index.ts:415`）有 rootOf/contextOf/saveFile?/deleteFile/renameFile，没有原子修改边界、版本快照或覆盖 CLI 任意写的事务捕获。SDK files_persisted（`T:5862`）只含 filename/file_id/failed/processed_at，没有前后内容；`rewindFiles` 也不能未经验证当并发 diff 归因 API。

提供 diff 探针：创建、删除、重命名、二进制，以及工具前注入外部写，逐工具记录匿名文件 ID 和内容摘要。它会暴露 hook 前后快照只能给时间区间差，不能证明变更来源。临时目录的 Node 读取仅用于诊断夹具，不意味着产品插件可自行穿过工作区授权端口。完整可靠 diff 尚未满足，应保留范围不完整的结果表达，不改本轮已批准 UI。

## V10：模型与能力

Codex `model/list` 输入 `cursor/limit/includeHidden/modelProvider`；返回 `data/nextCursor`。模型及推理选项应从返回行读取，不能硬编码示例 ID；重复 cursor 需停止。输入 UserInput 存在 text/image/localImage/audio/localAudio 等变体（见 schema 定义），存在形状不证明账号/模型支持附件。

Claude `supportedModels()` / `supportedCommands()`（`T:3393`、`T:3399`）；`ModelInfo`（`T:1529`）含 value、resolvedModel?、displayName、description、supportsEffort?、supportedEffortLevels?、supportsAdaptiveThinking?、supportsAutoMode? 等；`Options.effort`（`T:2063`）与模型能力共同决定。别把别名当稳定 canonical ID，别仅按显示名合并来源。初始化后模型/命令目录读取已实测；目录中每个模型的可执行性、失效模型和 P4 附件/斜杠仍未验。

## V11：现有请求链

桌面公开 `PluginSessionControl.ask(session, request: InputRequest)`（`packages/topos-plugin-node-api/src/session-input.ts:165`）仅提问，答案也非 PermissionAnswer。`packages/topos-host/src/plugin-session-control.ts:324` 实际 requireOwned → parkInput → request frame → needs-input；`:191`、`:338` 与排空处理负责撤销/停止。代的 active 判定还在 runtime 的贡献调用守卫，不能仅见 requireOwned 就声称所有 generation 路径完整。

桌面普通 agent 的权限路径在 `packages/topos-host/src/run-driver.ts:154`：permissionResponder → permissionFrameRequest → journal.request → parkPermission，未由公开插件 ask 接通。CLI 的 `PluginCliRunChannel.ask(request: AgentRequest)`（`packages/topos-plugin-node-api/src/cli-session.ts:6`）允许两类请求；`packages/topos-cli/src/commands/plugin-session-host.ts:23` 将插件 beginTurn 经 serveRun/driveConnection 驱动。这两个组合根的当前接缝并不同形。

实际 RequestHub（`packages/topos-host/src/request-hub.ts:45`）已有权限槽、同 session/id 校验、移除后单次结算；dropSession 按 cancelled 兑现。但类里没有审批候选完整性、generation、timeout 或审计逻辑；这些必须沿上下游另核实。离线 `request-hub.mjs` 通过七条局部断言，未覆盖 UI、插件权限扩展、超时/队头策略及审计账本。

因此目前**不可用现有桌面 ask 直接满足权限审批 Wire**。这是现状缺口，不是判定后续中性契约扩展不可实现；完整 V11 状态仍待后续契约与真实宿主探针。禁止把 PermissionRequest 强转 InputRequest 或仅用卡片显示充数。

## V12：来源材料

本轮新增探针为本次编写，没有复制 Cindy 实现。已读本地参考树 `LICENSE:1`（Apache 2.0 全文）与 `NOTICE:1`（Cindy / Copyright 2026 XD Inc. 与署名说明）；参考根 package.json 的许可声明已有旧调研记录。

旧调研只记 `d0d6a9d3`；本地参考树不含 Git 元数据，执行只读 rev-parse 报 not a git repository，**无法在本沙箱核实完整 40 位来源提交**。本轮未实际搬代码，故该来源缺口不影响这批原创探针；未来搬用前必须取得可验证完整提交、逐文件来源/修改声明、LICENSE/NOTICE 随包归属与去品牌证据。未将 SDK vendor，已装依赖授权沿用用户决定。

## 对 design.md 待核实处的修正建议

以下只建议架构/协议注释修订；本次未改 design.md、approval.md、tasks.md，更不变更已批准图稿与 N01–N20。

1. §3 初始化固定写真实 initialize/initialized；区分 thread 的 sandbox 和 turn 的 sandboxPolicy；将 experimentalApi 与 requiredHumanApproval 的门控独立列出。
2. §权限映射补真实 Codex 决定值与一次/会话/execpolicy/network 范围差异；保留宿主仅本次候选，不自动持久授权。Claude 显式 default，不能依赖 SDK 默认；auto 不意味着 canUseTool 全覆盖。
3. §进程监督标明 spawn 钩子同步、supervisor launch 异步及流适配责任；本机路径显式 pathToClaudeCodeExecutable，缺省内置不可接受。现有声明支持该方向，真实适配和授权仍为阻断门。
4. §实时输出固定 Codex 四字段；Claude 的模型流、工具进度、CLI stderr 和非公开后台 tail 控制协议分别说明。若实跑无命令增量，保留 P2 阻断，不改已批准 O01 为伪实时。
5. §额度将 Claude 实验读取方法写为准确长名称，注明 skipBehaviors；区分 SDK event 单位未知与 get_usage 的百分比/ISO；Codex 不预设主次窗口和时间戳单位，刷新策略继续待实证。
6. §diff 补“当前公开端口无原子修改边界”，将并发写归因和来源不完整明确列为未满足条件；不得把 SDK file_id 当版本快照。
7. §请求链补 CLI/桌面契约差异：桌面 ask 目前仅 InputRequest，未来权限端口需中性扩展并真正贯通候选、队头、超时、审计、scope/generation 与取消。
8. §兼容矩阵中的本机版本只作为候选验证点；MCP initialize ≥2.1.326 是局部约束，不冒充整个版本门控线。
9. §边界沿用本次已批准诊断：允许生成本 research 和 Sumi 命令状态写；设计阶段“未批准/不执行 CLI”的历史陈述不应被误读成本次结果。本次不改既有批准记录。

## 探针、复跑与本次验证

沙箱外命令及每个场景的预期观察、反例和未覆盖项见 [probes/README.md](probes/README.md)。现有首批真实录制30份，用户明确报告22项rc=0、6项rc=1，另有2份catalog；清单和指纹见 [recording-manifest.json](recording-manifest.json)，逐条行号见 [recording-review.md](recording-review.md)。recordings 中 `offline-self-check-*` 仅辅助程序自检；`offline-request-hub-*` 是现有请求槽诊断，首次因缺 core 构建产物失败，随后显式使用真实源码常量进行局部断言并通过，失败录制也保留。

已实际执行的离线检查：schema 生成退出码 0；verify-probes 自检退出码 0（脚本语法、脱敏反例、匿名关联一致、首段握手、临时目录清理）；RequestHub 七条局部断言退出码 0。后续机检结果记录于 [checks.md](checks.md)。上述离线检查不证明真实引擎能力通过；本轮复核真实证据后的子项结论见下文，不勾选产品 P0–P4 完成项。

## 首批真实证据：六个失败的裁决

原文件不改写，以下都是对用户运行结果的复核；修订脚本的真实运行尚未发生。

| 命令                             | 录制与观察                                                                                                                                                                                                           | 分类、修订与设计影响                                                                                                                                                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| codex stream accept              | `codex-stream-1796131578549.jsonl:45`，19,426ms 才 commandExecution inProgress；`:48–52` 为 terminalInteraction 形状的轮询，`:53` 在48,232ms超时，无 outputDelta，也没有辅助文件状态录制。                           | 探针等待/取证不足：等待从 turn/start 回应起计45秒，模型启动近20秒加夹具30秒已经超过预算；也不能确认辅助是否正常运行。改90秒、记录辅助状态、严格输出判据，另加 command/exec 无模型对照。当前不能断言 Codex 原生实时能力不可满足，P2 对此仍阻断待重跑。 |
| codex multi                      | `codex-multi-1796131666598.jsonl:9,19,29`，同一进程返回三个不同thread；`:39,42,45` 接受三个turn，`:46` 立即interrupt，`:47` 返回-32600；尚无turn/started。原错误文本已脱敏，不能恢复其27个字符的原文。               | 探针竞态：RPC接受不等于实际进入活跃回合。改为首会话运行受控长命令，等待匹配thread/turn的turn/started及辅助启动再interrupt，其他两会话须正常终态。未证明服务不支持多thread；单进程三thread创建已实测，隔离中断仍待。                                   |
| claude cancel                    | `claude-cancel-1796131874870.jsonl:45` 真实canUseTool；`:46,59,73` 有取消/错误工具结果；`:78` AbortError；`:79` 35字符的错误，SDK源码`AE()`使用同长度固定串`Claude Code process aborted by user`；`:81` 子进程退出。 | 探针把预期取消当普通失败。录制与SDK源码路径一致，但脱敏消息不足以断言错误原文；新判据只接受本探针确实发起abort后收到的精确已知取消异常，另要求退出已观察且目标文件未写。取消能力没有据此被否定；timeout/signal独立契约仍不宣称全部通过。              |
| claude timeout                   | `claude-timeout-1796131883618.jsonl:68–71` 同样为AbortError→通用错误→退出，先前已触发真实权限回调。                                                                                                                  | 与cancel相同的预期异常漏接纳；1秒是模拟宿主期限，不是CLI原生超时。修订后验证回调→宿主期限→abort→退出→无写入；产品仍须自行处理一次结算、审计及迟到决策。                                                                                               |
| claude stream allow --supervisor | `claude-stream-1796132074853.jsonl:3` 为ERR_PACKAGE_PATH_NOT_EXPORTED，4行录制，没有spawn-options/SDK握手。                                                                                                          | 探针加载错误，非监督能力限制：createRequire.resolve选require条件，公开`./node`只有import条件。改由公开package.json的exports读取import入口再ESM加载，绝不深引未公开源码。此工作树还缺构建入口，重跑前需构建依赖；stream本身另受V06阻断。               |
| claude cancel deny --supervisor  | `claude-cancel-1796132075615.jsonl:3` 同样ERR_PACKAGE_PATH_NOT_EXPORTED，未启动CLI。                                                                                                                                 | 同一加载缺陷；修订后先跑supervisor catalog验证启动/读取，再跑cancel验证流桥与退出。此前没有任何supervisor实际适配证据，更没有摘要授权/Windows子树保证。                                                                                               |

没有把“需要重跑”包装成“真实能力已经修好”。为避免继续丢失证据，所有失败在stdout打印固定一行脱敏原因和录制文件名；RPC错误保留方法/数值错误码及无活跃回合的布尔分类，不打印原始自由消息。未知错误仍保留脱敏结构，不能伪造已知原因。

## 首批成功录制证实了什么

以下文件均位于 `recordings/`；完整行号索引见 recording-review。未标全项完成。

- **V01 命令审批已实测**：`codex-approval-1796131732324.jsonl` 发accept，目标文件存在；`codex-approval-1796131752644.jsonl` 发decline，目标文件不存在；`codex-approval-1796131772555.jsonl:70,77–78` 发cancel，回合interrupted且目标不存在。`codex-duplicate-1796131796554.jsonl` 每个请求重复decline但仅一份serverRequest/resolved、无目标写入，只证明本次拒绝样本，不证明重复allow无副作用。`codex-timeout-1796131815889.jsonl`、`codex-cancel-1796131828401.jsonl` 真实请求后interrupt、interrupted、迟到答复与无目标写入；立即收场仍不足以证明任意迟到执行均被阻止。`codex-permissions-1796131783413.jsonl` 只有commandExecution/requestApproval，**没有permissions/requestApproval**，不能升级独立扩权审批。
- **V02 创建和恢复已实测**：multi失败前已经成功创建三thread和三turn；`codex-recovery-1796131667437.jsonl:51,69,96` 原进程退出、复用thread/resume、第二进程完成新回合；旧命令没有重发，但副作用完整计数未做。`claude-resume-1796131689810.jsonl:71–86` 两个spawn、恢复后有成功结果；首回合工具超时，无成功工具副作用可供排重验证，故不能宣称恢复不重放。
- **V03 回调与越过回调的反例已实测**：`claude-approval-1796131839825.jsonl:57,120` allow后目标存在；`claude-approval-1796131856444.jsonl:67,95,115,134,236` 四次deny后目标不存在。`claude-extension-1796131911503.jsonl:14,51` always_ask进入回调、拒绝且未执行；`claude-extension-preallowed-1796131922315.jsonl:14,47` 在allowedTools预授权下无canUseTool，却extension-executed且after=true。`claude-preallowed-1796131894132.jsonl:188` 也出现目标写入。这证明canUseTool不是所有副作用的不可绕过总闸；沿用CLI配置时产品必须另有强制边界，否则默认人工审批不能宣称完整覆盖。
- **V04 本机CLI/直接spawn子项已实测**：上述Claude成功任务均显式指定本机可执行文件，并经过公开spawnClaudeCodeProcess返回真实ChildProcess。不能从这些记录推导异步监督器桥已成功；两条supervisor都未到达spawn。
- **V05 受限样本及auto已实测**：`codex-readonly-1796131930084.jsonl:230` 与 `claude-readonly-1796131959646.jsonl:83` 目标文件不存在；Codex还实际触发三次命令审批并由探针拒绝，因此只证“只读加拒绝”的样本，不证纯内核不可绕过。Claude禁用Bash/Write/Edit只是工具列表候选，不证允许合法只读命令。`codex-auto-1796131969181.jsonl:217` 原生auto_review被接受，无宿主审批请求且目标写入；`claude-auto-1796132011160.jsonl:151` 原生auto被接受、部分调用由分类器处理且还有一次回调，目标存在。仅凭after=true不能说是拒绝后越权，回调对应的具体操作已脱敏且不能完整归因。两条network记录计数均为0，证明本次拒绝样本未请求回环服务，不证明公网策略。
- **V06 Claude前台通道不满足实时要求，已实测负面结论**：`claude-stream-1796131627084.jsonl:34` 36,154ms仅tool_progress/elapsed_time_seconds=30；`:36` 36,767ms才给带PROBE_FIRST的tool_result且is_error=true；`:64` helperStarted=true、helperFinished=false，全文件无first-before-exit。说明本次选定SDK通道没有在辅助程序退出前交付首段，30秒夹具到期；旧rc=0只是缺少终态断言。不能扩大为所有Claude内部协议永远不支持；当前公开前台工具通道与已批准O01不匹配，**P2不得验收，需用户裁决或取得其他公开且不改变执行语义的通道证据**。不以后台轮询、CLI stderr、模型文本或动画补字替代。
- **V07 订阅读取已实测**：`codex-catalog-1796131557528.jsonl:9` primary.usedPercent=99、windowDurationMins=10080、secondary=null、resetsAt=1796291405，对应2026-12-03T09:50:05Z；验证该样本是秒级Unix时间，primary本身就是周窗口，不能固定primary=五小时。`claude-catalog-1796131560323.jsonl:8` 无用户消息读取到rate_limits_available=true、seven_day.utilization=25、ISO resets_at，five_hour=null；limits数组还有独立作用域行，不能拿别的行覆盖周窗口。单次样本分别可算剩余1%与75%，不意味着实时持续有效。未出现rate_limit_event，非订阅/跨reset/刷新/稀疏合并仍待。
- **V08 当前macOS组合已实测**：成功握手与任务证明当前两个版本/SDK组合可用，无需把图中示例当最低线；GUI PATH、摘要升级授权和Windows仍开放。
- **V09 差异快照已实测，可靠归因未满足**：`claude-diff-1796132060332.jsonl:51` 四个文件快照，`:52` 外部写入，`:58` 五个文件快照，删除/新增/重命名/内容变化进入差集。并发目标原有BEFORE摘要变为模型末次写后的摘要，EXTERNAL中间版本没有被快照保留；观察区间不能区分全部写入来源，也没有独立rename身份。不能宣传完整可靠diff。
- **V10 查询已实测**：`codex-catalog-1796131557528.jsonl:11` 返回10模型且nextCursor=null；`claude-catalog-1796131560323.jsonl:6–7` 数字键展开后分别14模型、75命令。目录查询成功，不代表各模型/命令/附件都执行过。失效游标故障与来源同名隔离也未验证。
- **V11 仍待产品探针**：以上原生CLI往返都没有进入Topos公开插件权限端口和UI审计链；原RequestHub离线局部断言也不改变此结论。

## 修订探针与重跑范围

新版一般记录采用 `schemaVersion:2,event,ms,data`，使SDK内层event与数组不再覆盖录制信封；固定version行沿用旧结构。旧文件保留原样及SHA-256，不为方便阅读改写。新增离线回归先复现旧信封覆盖错误（退出1），再验证修正后通过；另检查预期取消必须同时满足本地abort已请求、controller已abort、错误属于已知取消，随机错误不能被吞掉。

等待不是成功判据：RPC/事件截止改90秒，整体仍180秒；multi等匹配的活跃通知与长任务信号；stream记录辅助started/first-written/exited/finished，缺退出前首段即失败。direct-stream使用schema明确的command/exec/processId/streamStdoutStderr，解码command/exec/outputDelta.deltaBase64；这是服务层无模型对照，**即使通过也不能替代item/commandExecution/outputDelta的agent工具路径**。

需要重跑原6条，并加Claude原rc=0的stream、Codex无模型输出对照、supervisor catalog。完整命令见 probes/README 的“首批录制后的重跑”。supervisor需先在沙箱外构建公开包；本轮不为探针修改产品源码、不增加深引用、不自动构建。

## V06 第二批诊断（命令实时输出）

本节录制均位于 `recordings/`，行号为文件行号（1 起）。`S` 代表 `codex-schema/ServerNotification.json`；`T` 同上文代表已装 SDK 的 `sdk.d.ts`，`TT` 代表同目录 `sdk-tools.d.ts`。指纹（SHA-256 前 16 位）：codex-stream-1796132766086 `04ee9ed0477857ef`、codex-direct-stream-1796132765468 `a04bac9c8125e7df`、claude-stream-1796132842901 `4bc4dc8d2c8d0f85`、claude-stream-1796132886873 `f68f03f1398aa067`、claude-stream-1796133520809 `decc22b125936f41`、claude-stream-1796133549726 `22ea53c171019c48`。

### Codex：为什么 direct-stream 有增量而 app-server agent 路径没有

**结论**：不是订阅/退订或实验开关问题，也不是辅助程序缓冲；差别在执行路径。direct-stream 走 `command/exec` 并逐请求显式打开 `streamStdoutStderr`；agent 路径在 0.171.0 默认由 unified exec 执行命令，本次该路径上服务端从未发出 `item/commandExecution/outputDelta`，输出只在 `item/completed` 的 `aggregatedOutput` 里一次性给出。传统 shell 工具路径是否会发增量**尚无录制**，需要额度恢复后用 `--disable unified_exec` 对照确认。

逐条证据：

1. **未退订、未依赖实验开关**。`codex-stream-1796132766086.jsonl:4` 的 initialize 为 `experimentalApi:false`、`optOutNotificationMethods:[]`。`codex-schema/v1/InitializeParams.json:28–31,49–50` 中 capabilities 只有 experimentalApi 与“按方法名精确退订”的列表，没有命令输出相关开关。`item/commandExecution/outputDelta` 在**未加** `--experimental` 生成的稳定 schema 中（`S:8514–8531`，参数 `v2/CommandExecutionOutputDeltaNotification.json:3–22` 四个必需字段）。本轮在临时 `CODEX_HOME` 下另生成 `--experimental` schema 对比：InitializeCapabilities 与该通知定义逐字节相同；`thread/start`、`turn/start` 的实验字段（如 `experimentalRawEvents`“输出原始 Responses API 条目，仅内部使用”）都不涉及命令输出；`v2/ThreadStartParams.json`、`v2/TurnStartParams.json` 中没有任何 stream 字段。
2. **服务端确实一条增量都没发，不是探针漏收**。探针对每条 stdout 行先记 `receive` 再判断，且方法白名单含该方法名不会被脱敏；整份 118 行录制中该方法 0 条，全部 17 份 codex 录制中也是 0 条。辅助程序 `:56`（11,483ms）已写出首段且未退出，`:57`（11,587ms）`item/started` 为 commandExecution，直到 `:73`（41,488ms）`item/completed`：`exitCode:3`、`durationMs:29901`（辅助程序 30 秒自超时），`aggregatedOutput` 28 字符且含首段标记、不含第二段。期间只有 `:60,65,70` 三条 `item/commandExecution/terminalInteraction`，其 `stdin` 长度均为 0（schema `v2/TerminalInteractionNotification.json:3–25` 只有 itemId/processId/stdin/threadId/turnId，没有输出字段）——即模型用空输入轮询进程，输出回给了模型，没有回给客户端。
3. **该命令走的是 unified exec**。`:57` 的 item 带非空 `processId`（`S` 中 commandExecution 的 processId 说明为 “Identifier for the underlying PTY process (when available)”），`source` 脱敏后长度 18；`S:1286–1294` 的 `CommandExecutionSource` 枚举 `agent`/`userShell`/`unifiedExecStartup`/`unifiedExecInteraction` 长度分别为 5/9/18/22，长度 18 只能是 `unifiedExecStartup`。本机 `codex features list` 显示 `unified_exec` 与 `unified_exec_tty` 均为 stable、开启。全部 codex 录制里真正执行完的命令（approval/auto/network 等）都是 source 长度 18 且有 processId；source 长度 5（`agent`）的项全部是被拒绝、`exitCode:null`，因此**传统路径从未真正执行过，没有正反证据**。
4. **辅助程序不缓冲**。同一辅助程序在 `codex-direct-stream-1796132765468.jsonl:10–13` 启动后 1ms 内即收到 `command/exec/outputDelta` 并触发首段判据，`:21–23` 正常完成。`v2/CommandExecParams.json:216–217` 明确流式需请求方显式 `streamStdoutStderr` 且要求 `processId`；这是服务层无模型通道，agent 回合没有对应的请求级开关。
5. 首批 `codex-stream-1796131578549.jsonl` 形状相同，可作复现：`:45` 的命令项 source 长度 18、带 processId；`:48` 起的通知方法名被当时的白名单脱敏，长度 41，与 `item/commandExecution/terminalInteraction` 同长，参数同为空 stdin；全文件同样没有 outputDelta。

判断性质：第 1、2、4 条排除了“需要开能力/被退订/缓冲/订阅写错”。第 3 条把缺失定位到 unified exec 路径，但“关闭 unified exec 后增量会出现”仍是待证假设，不能写成已证事实。探针本身的不足是没有控制或记录执行路径，现已修订：

- `probes/codex.mjs` 新增 `--disable unified_exec`（及 `--disable unified_exec_tty`，仅允许这两个值），原样传给 `codex app-server --disable <FEATURE>`（`codex app-server --help`：等价于 `-c features.<name>=false`，只作用于该进程，不写用户配置）；录制 `app-server-options`。
- stream 场景结束时新增 `command-items` 录制：每个命令项的 `source`（四个枚举值已加入脱敏白名单，可直接读）、是否有 processId、exitCode、该项收到的 outputDelta 条数。判据仍是原 `first-before-exit` + `finished`，未放宽。

**额度恢复（2026-12-03 01:50）前不要运行。**恢复后在仓库根执行：

```sh
P=openspec/changes/meyli-session-engines/research/probes
node "$P/codex.mjs" stream accept                           # 对照：默认路径，预期 command-items 为 unifiedExecStartup、outputDeltaCount=0
node "$P/codex.mjs" stream accept --disable unified_exec    # 关键判别
node "$P/codex.mjs" stream accept --disable unified_exec_tty  # 可选：区分是否仅 PTY 模式不发增量
```

判读：第二条若 `command-items` 为 `source=agent` 且 outputDeltaCount>0、出现 `first-before-exit`、退出码 0，则根因确认，产品可选“启动 app-server 时关闭 unified exec”（代价：模型失去对长驻/交互进程的 write_stdin 能力，属于改变 Codex 执行语义的决定，须用户批准）；若 `source=agent` 但仍 0 条，则 0.171.0 的 app-server 对 agent 命令都不发实时增量，Codex agent 路径记为不可满足；若 source 仍为 unifiedExec*，说明该开关未生效，不能下结论。

### Claude：有没有逐段命令输出通道

**结论**：在 SDK 已声明的公开类型契约内**不可满足**——没有任何消息、钩子或 Query 方法在前台 Bash 退出前携带其输出。运行时 Query 实例上存在一个类型未声明的 `getTaskOutput(taskId)`，本轮实测 2/2 次在命令退出前读到首段；它不是公开契约，是否采用须用户裁决。

已声明通道逐一排除（均为 `T`/`TT` 行号）：

- `stream_event`（`T:2012` 的 `includePartialMessages`，`T:6230` 的 `SDKPartialAssistantMessage`）：event 是 Messages API 模型流，不含工具执行输出。
- `tool_progress`（`T:7066–7086`）：只有 tool_use_id/tool_name/elapsed_time_seconds/heartbeat/description 等，无输出字段；实录 `claude-stream-1796132842901.jsonl:35` 仅在 30 秒时出现一次 `heartbeat:true, elapsed_time_seconds:30`。
- `task_started`/`task_updated`/`task_progress`/`task_notification`/`background_tasks_changed`（`T:6976`、`T:7025`、`T:6942`、`T:6899`、`T:4112`）：前台 Bash 也被登记为 `local_bash` 任务（`T:6991` 注释、实录 `claude-stream-1796133520809.jsonl:35` 为 `task_type:local_bash, is_backgrounded:false`），但这些消息只有状态、描述、用量与摘要；`task_notification` 的 `output_file` 在前台任务中为空串（同文件 `:38`），且只在结束时到达。
- 钩子（`T:1040` 列表）：`PostToolUse`（`T:2873`）只在工具完成后给 `tool_response`；`Notification`（`T:1610`）只有 message/title/type；`MessageDisplay`（`T:1491`）是助手消息分片；`hook_progress`（`T:5911`）是钩子自身的 stdout/stderr。
- `Options.stderr` 是 CLI 进程的 stderr，不是工具输出（见上文 V06）。
- 后台路径：`TT:836` 的 `run_in_background` 与 `T:3652` 的 `backgroundTasks(toolUseId)` 会让工具调用立即返回“已转后台”的 tool_result、回合继续，改变执行语义；`T:8283` 注明 TaskOutput 工具已移除；`T:3466` 的 `readFile` 需要文件路径而前台任务没有给出。均不作为候选。
- `get_task_output` 控制请求（`T:4677–4705`，读最后 8 KiB，返回 output/total_bytes/truncated，注释称“a host polls it while the task runs”）只出现在内部控制请求联合类型（`T:5667`），`T:3219–3661` 的 `Query` 接口无对应方法。但已装 `sdk.mjs` 的 Query 实现中有 `async getTaskOutput(e){return(await this.request({subtype:"get_task_output",task_id:e})).response}`（压缩代码，可用 `grep -o 'getTaskOutput(e){[^}]*}' sdk.mjs` 定位）。

本轮诊断运行（本机终端、去除嵌套会话环境变量、临时目录，共 2 次 Claude 调用）：`node "$P/claude.mjs" stream allow --task-output`。新增的 `--task-output` 只在收到 `task_started` 后每 250ms 调一次该未声明方法，把返回的 output 交给原有首段判据，判据未放宽。

| 录制                                | 辅助首段写出  | task_started  | 首次读到首段                                                     | 结果                                                                                                          |
| ----------------------------------- | ------------- | ------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `claude-stream-1796133520809.jsonl` | `:34` 5,933ms | `:35` 8,880ms | `:36–37` 9,132ms，total_bytes=28，含首段、不含第二段，辅助未退出 | `:38` 任务 completed，`:41` tool_result 含两段且 is_error=false，`:81` observed=true、finished=true，退出码 0 |
| `claude-stream-1796133549726.jsonl` | `:33` 5,627ms | `:34` 8,590ms | `:35–36` 8,844ms，同上                                           | `:37` completed，`:77` observed=true，退出码 0                                                                |

对照：同场景不开 `--task-output` 的 `claude-stream-1796132842901.jsonl:33–38`（直接 spawn）与 `claude-stream-1796132886873.jsonl:36–42`（supervisor）都在辅助 30 秒自超时后才得到 is_error=true 的 tool_result，observed=false。

该通道的已知限制（全部来自类型注释或实录，未外推）：

1. 类型未声明，SDK/CLI 升级可能改名或移除，需要版本门控与“方法不存在/被拒绝”时的降级；注释写明在会脱敏持久化的通道（Remote Control 桥、租户 worker）上会被拒绝。
2. 只有最后 8 KiB 的尾部快照，不是增量流；两次轮询之间若输出超过 8 KiB，中间内容丢失（`truncated` 与 `total_bytes` 可检测缺口但不能补回），完成后的完整输出仍以 tool_result 为准。
3. 首次可读取依赖 `task_started`，两次实录均在命令启动约 3 秒后才到达；更短的命令只能在完成后显示。
4. stdout 与 stderr 合并（28 字节恰为两行首段之和），注释称包含转义序列，需按纯文本渲染；不区分流。
5. 轮询是额外控制请求，注释称不触发模型回合（“no model turn”）；本轮未测量其开销。

### Claude 的可选处置（不替用户决定）

1. **采用未声明的 `getTaskOutput` 轮询**：已批准的“边执行边显示输出”可基本保持，但前约 3 秒无输出、超 8 KiB 的输出可能跳段、stdout/stderr 不分。需要用户明确接受依赖非公开 SDK 方法的风险；方法不可用时降级为处置 2 或 3 的表现，因此仍需为降级态准备界面状态（若降级态需要说明文字，需另行送审）。
2. **Claude 命令行只显示“执行中”状态与耗时，完成后显示完整输出**：耗时可由本地 tool_use/task_started 时间计算（`tool_progress` 只在 30 秒心跳出现，不能单独驱动计时）。这偏离已批准的实时输出界面：需要更新对应 change 的 UX 初稿与 design 记录引擎差异；是否需要一句说明“该引擎不提供实时输出”的文字，需用户审批新文案。
3. **界面明确不为 Claude 引擎提供实时输出**：命令行在完成前不展示输出区，完成后一次性显示。与已批准界面差异最大，同样需要更新 UX 初稿与 spec；如需向用户解释差异，需新文案审批。

## 第二批其他结果

- `codex direct-stream accept`、`codex multi accept`、`claude cancel`、`claude timeout`、`claude catalog deny --supervisor`、`claude cancel deny --supervisor` 通过，已体现在状态表 V02/V03/V04/V06 行。
- 第二批录制尚未写入 `recording-manifest.json`（该清单仍只覆盖首批）；上面列出了本节引用文件的指纹。

## P0 实现切分建议（仅建议，本轮不实施）

P0可以先做现有路径止血，不依赖V06实时输出或V02隔离中断已通过；不得夹带P1新模型入口、P2进程架构/额度、P3新审批端口。沿用boundary和已批准N14–N20；approval.md历史表格的“待批”由末尾用户批准记录覆盖，不重复申请文案批准。

1. **P0-A：透传真实失败与分类恢复，形成可独立验收的一条端到端链。** 从插件进程/原生协议响应→任务失败事实→公开错误封套→当前输入阻断与恢复动作，保留可脱敏的真实原因及结构化类别；未知错误保持未知/检查失败，不一律映射成未授权或登录失效。优先核对 `packages/topos-plugin-external-agent/src/check.ts:8` 的状态集、`:96` 的failureState、`:106` 的failureDetail，以及 `surface/entries/use-grant-catalog.ts:27` 只保留code的消费路径；已有分类复用，不再建第二套安装判据。四类分别验证：程序未找到、已安装但已证实必要版本/能力不足、程序摘要授权失效、CLI服务登录失效；网络/RPC/依赖解析错误必须保留真实类别，不冒充版本不兼容。版本最低线未核实前不得编一个minimum填N17。
2. **P0-A同时贯通已批准恢复文案，不留到下一批修“能报错但不能恢复”。** 未安装用N14，重新检测N15，选择其他模型N16；版本能力不足用N17；摘要失效用N18并走N19的现有程序授权；登录失效用N20并引导CLI原生登录后N15。草稿保留、失败可重试、切其他模型可用；不自动安装、升级或登录。真实stderr先脱敏，主提示仍逐字用批准文案；新增内部错误码只作协议字段，不作为产品词汇。取消不能显示失败，失败也不能被统一吞成取消。
3. **P0-B：脚注卡与处理记录分离，先证伪现状再改。** `packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx:697–699` 已把footerRows从contentRows分离，`:747` 单独渲染footer；因此不应再写一份相同过滤。沿真实实时、完成、历史回放、重启恢复入口查processRows与计数是否仍混入footer；重点核对 `turn-footer-recovery.ts:49` 的恢复路径。只有复现残留入口时修那一路，已有正确行为只补有区分力的回归证据。验收同一脚注只出现一次、在处理记录外，真实工具步骤不丢，历史重放一致；不按文案/CSS断言，不删除日志事实来“修”展示。
4. **P0-C：执行者稳定ref从插件指派贯通描述符与身份显示。** `packages/topos-plugin-external-agent/src/work-execution.ts:21` 的externalWorkAssignee当前params只有taskId/instructionId；从真实运行档案/执行者选择处取得公开稳定ref，经work描述符、会话身份及恢复事实一路携带，核对真实消费者，不用显示字符串或平台硬编码猜引擎。`packages/topos-plugin-work/src/display-labels.ts:31` 当前通用标签不能替代ref；平台只接中性引用，不加入具体引擎词。验收两档案同名不串、任务重试/恢复仍指向实际执行者、依赖缺席明确降级；H01已批准身份表达照原设计，不新加元素。
5. **P0-D：合并验收与现状回归。** 对P0-A跑四类真实恢复与未知RPC/网络反例；P0-B跑实时/终态/历史/恢复同内容唯一性；P0-C跑真实选择→指派→描述符→身份→恢复闭环，必要核心用例做变异。最终构建后由指挥保留原生亮/暗/窄与键盘证据，运行Sumi及受影响检查。不把本轮协议探针当产品验收，不勾P1–P3已实现。

建议顺序：P0-A（含N14–N20）→ P0-B → P0-C → P0-D；各实现单元的提交/推送仍遵守未来任务授权和门禁，本次不提交。
