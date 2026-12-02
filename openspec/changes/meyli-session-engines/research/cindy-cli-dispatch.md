# Cindy 如何调度 Claude Code / Codex —— 调研与 Topos（梅莉）对照

- Cindy 源码：`/tmp/topos-cindy-ux-reference`，提交 `d0d6a9d3`，根 `package.json` 写明 `"license": "Apache-2.0"`。下文 Cindy 路径都相对这个仓库根目录。
- Topos 现状：仓库 `packages/`（HEAD `ed753b11f`）。下文 Topos 路径都相对 `packages/`。
- 标注规则：**[证据]** 表示读到了原文；**[推断]** 表示根据代码或文档推出，但没有直接看到；**[未确认]** 表示没读到。

---

## 0. 先给结论（最重要的三条）

1. **Cindy 的心智模型和我们的路线不一样：「模型优先、引擎从属」，不是「执行引擎作为一个提供方」。**
   - 用户只选模型。每一行固定显示三元组 `[引擎图标] 深度 [⚡]`，引擎（Claude Code / Codex / Pi，Cindy 叫 harness）按「来源 → 推荐引擎」自动配好（`openai→codex`、`anthropic→claude-code`），可以在配置浮层里改。
   - 截图里那个「类似芯片的小图标」就是引擎图标；`A\ Opus 5.5 ▪ 中` 中的 `▪` 也是引擎图标。
   - 「Anthropic 79%」里的 Anthropic 是**订阅账号来源**，它的凭证来自本机 CLI 的登录；Claude Code 本身并不作为一个提供方出现。
   - 证据：`docs/product-rules/model-selector-unified.md:17`（一句话定位）、`:94`（pill 形态 `[厂商图标] 模型名 · [引擎图标] 深度 [⚡]`）、`:104-106`（行三元组「所有行同构、永远显示」）、`:225-227`（推荐引擎推导规则）。
2. **两个 CLI 的驱动方式不同。**
   - Codex：一个常驻的 `codex app-server` 子进程，走 stdio NDJSON JSON-RPC，多个会话按 thread 复用同一个进程。
   - Claude Code：用 `@anthropic-ai/claude-agent-sdk` 的 `query()`，以流式输入（AsyncQueue）保持**每个会话一个常驻 CLI 进程**，审批经 SDK 的 `canUseTool` 回调回到界面。
   - Cindy **不用系统 PATH 上的 CLI**。它自己下载并锁定版本：claude-code 2.1.321、codex 0.159.2，并做 sha256 校验。
3. **额度的数据源全部是 CLI 的官方接口，不碰凭证。**
   - Claude：起一次 `claude -p --input-format stream-json --output-format stream-json`，发 `control_request get_usage`。会话进行中再用 SDK 的 `rate_limit_event` 增量补。
   - Codex：起一次 `codex app-server`，调 `account/rateLimits/read`。会话进行中订阅 `account/rateLimits/updated`。另有 ChatGPT 网页接口 `wham/usage` 作为另一路数据源。
   - 「79%」是**多个账号的周窗口剩余百分比按账号等权求平均**，不是总可用量。

---

## (a) Cindy 机制总结（附证据）

### a1. 架构：怎么启动和驱动

**Claude Code（SDK 路线，进程按会话常驻）**

- 依赖：`packages/maker-core/package.json` 中的 `"@anthropic-ai/claude-agent-sdk": "0.3.321"`、`"@anthropic-ai/sdk": "^0.93.0"`。
- 入口：`packages/maker-core/src/agents/claude-code/index.ts:35-38` import `query as sdkQuery`。本地 Query 在 `:4555-4746` 构造。关键选项如下：
  - `prompt: inputQueue`（AsyncQueue，流式输入，`:2068`、`:4555`）：多轮复用同一个 Query，也就是同一个 CLI 进程。[证据]
  - `pathToClaudeCodeExecutable: binaryPath`：指向 Cindy 自己管理的二进制。
  - `cwd: opts.workingDir`、`additionalDirectories`、`permissionMode`、`includePartialMessages: true`、`model`、`effort`、`thinking: {type:'adaptive', display:'summarized'}`（`:2926-2928`）。
  - `resume` / `sessionId` / `resumeSessionAt` / `forkSession`。
  - `canUseTool`、`settingSources: ['user','project','local']`、`settings`（flag settings 层，`:4706`）、`hooks`、`mcpServers`、`spawnClaudeCodeProcess`。
- 自定义 spawn：`claude-code/local-process-spawn.ts:21-79` 复刻了 SDK 的本地 spawn，以便登记 pid、观察退出、排空 stderr。
- 运行中切换：文件头 `index.ts:12-13` 写着 `Query.setModel` / `applyFlagSettings({ effortLevel })` / `Query.setPermissionMode`。
- 空闲回收：默认 30 分钟，`apps/desktop/src/main/maker-host/claudeIdleReleaseSettingsCore.ts:6`。
- SSH 远端另有一条路：`packages/maker-cc-manager`，它是包了同一个 SDK 的 NDJSON RPC 守护进程（`package.json` description）。

**Codex（app-server 路线，按目标常驻，多会话复用）**

- `packages/maker-core/src/agents/codex/app-server/host.ts:1-24` 的注释写着：「1 个 CodexAgent 实例只 spawn 1 个 codex app-server，每个 session 对应一个 thread，入站通知按 threadId 路由」「懒启动……跟 app 进程同生命周期，不随 session 数升降」。
- 宿主按目标分：本地是 `'local'`，SSH 是 `remote:<id>`。见 `codex/index.ts:1773-1782`。
- 传输：`codex/app-server/stdioTransport.ts:1-9` spawn `codex app-server`，按行读 stdout 并分发，stderr 也逐行处理。参数是 `['app-server', ...extraArgs]`（`:74-75`）。退出时先给 stdin EOF，1.5 秒后 SIGTERM，再 1 秒后 SIGKILL（`:43-46`）。
- JSON-RPC 客户端：`app-server/client.ts:1-20`。没有 `jsonrpc` 字段；单行上限是 16Mi 个 UTF-16 码元。
- 协议方法表在 `app-server/protocol.ts:1253-1293`，包括：
  - 线程：`thread/start`、`thread/resume`、`thread/fork`、`thread/compact/start`
  - 回合：`turn/start`、`turn/steer`、`turn/interrupt`
  - 账号与模型：`account/rateLimits/read`、`model/list`、`config/read`
  - 审批（服务端发起的请求）：`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`、`item/tool/requestUserInput`
- `initialize` 时声明 `experimentalApi: true`（`apps/desktop/src/main/subscription-accounts/nativeCli.ts:394-398`）。
- 多种 `-c` 覆盖：`cli_auth_credentials_store="ephemeral"`、`sqlite_home`、`model_provider` 等（`codex/index.ts:2035`、`:3334-3348`、`:3414`）。

**session / thread 续接**

- Claude：
  - SDK 的 `resume: <sdkSessionId>`。新会话在第一次 HTTP 请求之前就预先绑定 `sessionId: randomUUID()`（`index.ts:4541-4543`、`:4590-4591`）。
  - `resume` 失效时自愈：只在第一轮还没被真实内容证明成功前允许；fresh 重建时只重放本轮那一份输入，不重复落库（`index.ts:3355-3372`，判据在 `invalid-resume.ts`）。
- Codex：
  - `thread/start` 返回 thread id；之后 `thread/resume` 重新订阅（`codex/index.ts:7541`、`:7710`、`:8179`、`:8240`）。
  - 会话关闭时发 `thread/unsubscribe`，app-server 进程继续活着（`host.ts:12-14`）。
  - `thread/rollback` 在 0.156 起被移除，改走 fork（`codex/version-gates.ts:15-22`）。

### a2. 模型下拉：本机 CLI 怎么成为提供方，模型列表从哪来，思考档位怎么映射

- **呈现方式**（`docs/product-rules/model-selector-unified.md`）：
  - 布局：搜索框贴顶 → 左侧 rail（最近 / ★ / 全部 / 各供应商图标）→ 右侧按供应商分组的列表 → 底部「＋配置模型」（`:101`）。
  - 每行：厂商图标 · 模型名 · 价格档 · ☆ · 常驻三元组 `[引擎图标] 深度 [⚡]`（`:104-106`）。
  - 供应商图标下方是 22×3px 的横线，表示**周限额剩余比例**：剩余 <30% 用警示色，≤10% 用严重色（`:120`；实现在 `renderer/components/status/QuotaBar.tsx:32-35`，阈值来自 `@cindy/maker-shared/quota-level`）。
  - 实现文件：`renderer/components/new-chat/UnifiedModelRail.tsx`（rail 与额度条，`:306-327`、`:387-393`）、`UnifiedModelPanel.tsx`、`UnifiedModelRow.tsx`、`unifiedModelSelection.ts`（引擎与 AgentKind 互换，`:37-44`）。
- **提供方是什么**：
  - 供应商是 OpenAI / Anthropic 订阅账号、API Key、网关等；引擎是 cc / codex / pi。
  - 「本机 CLI 登录」是 Anthropic 和 OpenAI 订阅来源的**凭证通道**：Claude 用 CLI 自己的凭证库（`nativeCliAuth`）；Codex 用 Cindy 管理的 CODEX_HOME，或经确认后链接 `~/.codex/auth.json`。
  - 推荐引擎推导：`model-selector-unified.md:225-227`，「推荐引擎 = 生效来源 provider 的主 root（`MODEL_PLANE_POLICIES`：openai→codex、anthropic→claude-code）」。
- **模型列表来源**：
  - Claude：
    - 空闲 Query 调 SDK 的 `supportedModels()`，不发消息（`claude-code/index.ts:1088-1162`）。会话首个 Query 建立后也会顺手上报一次（`:864-919`）。
    - 宿主另有 HTTP 加磁盘缓存互补（注释 `:870`）。
    - 目录兜底：`packages/model-providers/catalog/providers.json`（`index.ts:852-854`）。
  - Codex：
    - `model/list` 分页读取，最多 100 页，防止 cursor 死循环（`codex/app-server/list-models.ts:1-21`）。返回项带 `supportedReasoningEfforts` / `defaultReasoningEffort` / `serviceTiers`（`protocol.ts:118-134`）。
    - 每次探测单独起一个 `codex app-server`（`subscription-accounts/nativeCli.ts:310-320`）。
    - 归一化后落盘到 `model-discovery/codex-pool-<slot>.json`，带账号键（`subscription-accounts/codexModelSnapshot.ts`）。
- **思考档位映射**：
  - Claude：档位为 `low|medium|high|xhigh|max`（`claude-code/index.ts:856-862`）。SDK 选项 `effort`，运行中改用 `applyFlagSettings({ effortLevel })`；`max` 被拒时回落（`:545-563`）。按模型支持的档位收窄（`:1003-1035`）。
  - Codex：`turn/start` 的 `effort`（`protocol.ts:324-325`，thread/start 不接受这个字段），并恒传 `summary: 'auto'` 以拿到推理摘要（`:326-331`）。
  - 默认档位：cc 用 `medium`，codex 和 pi 用 `high`（`apps/desktop/src/renderer/state/newMakerDraft.ts:241-273`）。截图中的「中」与 cc 的默认值吻合。

### a3. 额度显示（79% 与「剩余」）

- **Claude 订阅**（`apps/desktop/src/main/maker-host/claude-native-cli.ts:280-410`）：
  - 启动方式：`claude -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --setting-sources user`。
  - 写入 `control_request initialize`，然后写 `control_request {subtype:'get_usage', skip_behaviors:true}`，读回 `control_response.response.rate_limits`。
  - 注释明说：「CLI 用自己的登录查询，Cindy 不接触凭证；不发用户消息，不产生模型调用」「`get_usage` 是 CLI 标注为 Experimental 的控制请求」。
  - 节流 180 秒；失败时从 5 分钟开始指数退避，封顶 30 分钟（`main/usage/claudeSubscriptionUsageRefresh.ts:1-40`）。
  - 会话中的实时增量：SDK `rate_limit_event`，只对本机订阅会话转发（`claude-code/index.ts:885-905`、`:5953`；落库在 `main/maker-ipc/usage.ts:504`）。
  - 解析器：`apps/desktop/src/shared/claudeSubscriptionUsage.ts:120`（`parseClaudeOAuthUsageResponse`）、`:258`（`parseClaudeSdkRateLimitInfo`）、`:330`（合并）。
- **Codex**：
  - `account/rateLimits/read`，遇到 401 加 token_expired 时先 `account/read {refreshToken:true}` 再重试（`codex/app-server/account-rate-limits.ts:1-24`）。
  - 一次性读取：`subscription-accounts/nativeCli.ts:155-199`（`account/read` 加 `account/rateLimits/read`）。
  - 会话中：订阅 `account/rateLimits/updated`（`host.ts:100`）。这是稀疏滚动更新，需要合并（`main/usageBroadcasterCore.ts:484`、`:771`）。
  - 另一路：`https://chatgpt.com/backend-api/wham/usage`（`main/usage/codexWebUsage.ts:8`），读 Cindy 自管 codex-home 的 `auth.json` 中的 access token（`maker-host/auth-adapters.ts:225-235`）。
- **79% 是什么**：`model-selector-unified.md:44-50`：「多个账号的周余量在来源分组标题旁只显示一次剩余百分比 N%（平均值）……平均值是已知周剩余百分比按账号等权计算，不是精确总可用量」。rail 小横线也用这个值（`UnifiedModelRail.tsx:387-393`，文案 `quotaCard.weeklyLabel · 剩余 N%`）。
- **底部状态行「…天 剩余 79%」**：[推断] 来自同一份周窗口快照加 `formatQuotaResetCountdown`（`renderer/components/status/usageCardModel.ts:59`）。状态栏 chip 的具体组件文件 [未确认]。

### a4. 事件流

- 统一事件类型（`packages/maker-core/src/types/events.ts:30-47`）：`text`、`thinking`、`tool_use`、`tool_result`、`tool_result_full`、`agent_task_update`、`image`、`account_usage`、`turn_diff`、`interaction_request`、`interaction_dismissed`、`plan_mode_changed`、`status`、`compact_boundary`、`session_id`、`done`、`error`（是否结束 turn 由 `isTerminal` 显式表达）。
- **Codex**：
  - `codex/translator.ts` 把 app-server v2 通知翻译成上述事件。item 类型分派在 `:683-738`：agentMessage、reasoning、commandExecution、mcpToolCall、dynamicToolCall、collabAgentToolCall、webSearch、fileChange、plan、imageView、imageGeneration、contextCompaction、subAgentActivity 等。
  - 订阅白名单在 `host.ts:85-116`：含 `item/agentMessage/delta`、`item/reasoning/summaryTextDelta`、`turn/diff/updated`、`thread/tokenUsage/updated`、`account/rateLimits/updated`、`serverRequest/resolved`。
  - **注意：`item/commandExecution/outputDelta` 和 `item/fileChange/outputDelta` 被主动退订**（`host.ts:118-120`），命令输出取 item 完成时的 `aggregatedOutput`（`translator.ts:2089`）。也就是说 **Cindy 不做命令实时输出**。
  - 文件 diff：`turn/diff/updated` 映射为 `turn_diff` 事件（`codex/index.ts:4035-4043`）。
- **Claude**：
  - `claude-code/translator.ts:787` 的 `translateSdkMessage` 按 SDK 消息类型分派（`:824-1017`）：`system`（init 带 session_id `:1106`、status、api_retry `:1133`、compact_boundary `:1221`、task_*）、`assistant`、`user`（tool_result）、`stream_event`（partial）、`tool_use_summary`、`tool_progress`、`result`（用量）、`rate_limit_event`、`control_response`、`command_lifecycle`。
- **Claude 的 diff**：
  - Codex 有原生的 `turn/diff/updated`，Claude 没有。
  - 宿主侧有与引擎无关的「本轮变更集」：在派发时刻开始捕获，按写时复制保存改前和改后的内容，上限 200 个文件、24MiB IO（`apps/desktop/src/main/turn-change-set/dispatchBoundary.ts:14-28`、`store.ts:18-40`）。
  - [推断] Claude 的文件 diff 主要靠这套机制，加上 Edit/Write 工具的 input 渲染。`maker-core` 依赖 `diff@^8`，用途 [未确认]。

### a5. 权限与审批

- **默认权限档是 `auto`**（新草稿种子默认，cc / codex / pi 都是，`newMakerDraft.ts:248`、`:258`、`:269`）。可选档：cc 为 `ask|acceptEdits|auto|bypassPermissions`，codex 和 pi 为 `ask|auto|bypassPermissions`（`:283-288`）。
- **Codex 映射**（`codex/index.ts:662-700`）：
  - `ask` → `approvalPolicy:'on-request'` + `sandbox:'workspace-write'` + `approvalsReviewer:'user'`
  - `auto` → 同上，但 `approvalsReviewer:'auto_review'`（Codex 原生自动审查）；旧版协议回落到人工
  - `bypassPermissions` → `never` + `danger-full-access`
  - thread/start 用 `sandbox`（kebab 枚举），turn/start 用 `sandboxPolicy`（tag union），两者不对称（`:744-777`）
  - 只读引用目录用命名 permission profile（`:702-703`）
- **Codex 审批回到界面**：
  - 服务端请求 `item/commandExecution/requestApproval` / `item/fileChange/requestApproval` → `awaitApprovalDecision(...)`，生成 `{kind:'permission', toolName:'exec'|'file_change', title:'Allow Codex to run this command?', suggestions:acceptForSession...}` → 映射回 `accept|decline|cancel`（`codex/index.ts:10026-10125`、`:779-782`）。
  - 孤儿 turn 或已缓冲 turn 的审批直接拒（`:10031-10034`）。
  - 进入交互时会话状态为 `thread/status/changed`（waiting on approval）。
- **Claude 映射**（`claude-code/index.ts:3274-3280`）：`ask` → SDK `default`；`auto` → 官方 OAuth 路由下用 CC 原生 `auto` 分类器，第三方路由回落 `default` 并由 Cindy 的轻量审查兜底；`acceptEdits` 和 `bypassPermissions` 原样传。另有 `allowDangerouslySkipPermissions: !reviewMode`（`:4708`）。
- **Claude 审批回到界面**：
  - SDK `canUseTool` 回调分三路：AskUserQuestion → `ask_user_question`；ExitPlanMode → `plan_review`；其他 → `permission`。经 `dispatchInteraction` 发出 `interaction_request` 事件（`index.ts:2540-2560`）。
  - 没有 interactionResolver 时 fail-closed 拒绝（`:2679`）。
  - [推断] SDK 底层是 CLI 的 stdio 控制协议（`--permission-prompt-tool stdio` 加 `can_use_tool` 控制请求），这一点在本仓库里看不到。
- **沙箱与工作目录**：
  - Claude 用 `cwd: opts.workingDir` 加 `additionalDirectories`（`:4569-4574`）。会检查工作区 `.claude/settings` 是否改写了上游、鉴权或 TLS（`claude-code/workspace-settings-guard.ts`，在 `:1113-1117` 用于探测）。
  - Codex 的 cwd 和沙箱见上；附加可写根经 `sandboxPolicy.workspaceWrite.writableRoots` 传入。

### a6. 登录与配置

- **CLI 来源：Cindy 自带并锁定版本，不读 PATH。**
  - `tools/claude/latest.json` 锁 `@anthropic-ai/claude-code@2.1.321`，`tools/codex/latest.json` 锁 `0.159.2`。
  - 运行时下载到 userData 的 `<root>/<version>/`，带 `.verified` 标记，并选不低于 manifest 版本的最高版本（`apps/desktop/src/main/agent-binaries/local-version-selection.ts:1-60`、`manifest.ts:22-36`）。
  - 开发模式从 `apps/<vendorBinDir>/<platform>/` 取（`dev-fallback.ts`）。
- **Claude 登录检测**：
  - `claude auth status --json`，加 `--text` 只作显示辅助（`packages/maker-core/src/agents/claude-code/cli-login-status.ts:1-80`）。只把 Claude.ai 订阅算作已登录；Console key、Bedrock 等算作 `notSubscription`。
  - 读取结果缓存，失败后 30 秒内不重试（`claude-native-cli.ts:47-50`、`:197-262`）。
  - 登录用 CLI 自己的登录流程，超时 5 分钟（`:49`、`:413+`）。
- **Claude 配置沿用**：
  - 默认账号不设 `CLAUDE_CONFIG_DIR`，与终端共用凭证库（`claude-native-cli.ts:98-107`）。额外账号才指定目录。
  - 会话 `settingSources: ['user','project','local']`，即读取 `~/.claude` 与项目设置（`claude-code/index.ts:4697-4699`）。再叠一层 SDK flag settings，优先级最高。
  - 代理：GUI 启动拿不到 shell 环境，所以按系统代理或 PAC 解析后设 `HTTPS_PROXY`，必要时经本机 CONNECT 桥（`claude-native-cli.ts:57-93`）。
- **Codex 登录**：
  - 默认用 **Cindy 自管的** `CODEX_HOME = userData/codex-home`（`maker-host/codex-home-path.ts:4-7`）。
  - 与 `~/.codex/auth.json` 之间可做硬链共享（`codex-shared-auth.ts`、`codex-auth-link.ts`）；外部 profile 由用户显式选择（`subscription-accounts/existingLogins.ts`）。
  - 运行时用 `cli_auth_credentials_store="ephemeral"` 加 app-server 的「外部 ChatGPT 认证」把 token 注入内存（`codex/app-server/external-auth.ts:1-40`）。
  - 状态读取：`account/read`，`account.type === 'chatgpt'` 判为已登录（`nativeCli.ts:140-150`）。
  - 技能与规则：把 `~/.codex/skills`、`~/.agents/skills` 链接进自管 home（`maker-host/codex-global-skills.ts`）。

### a7. 中断、错误、崩溃恢复、版本兼容

- **中断**：
  - Claude 用 `q.interrupt()`（`claude-code/index.ts:3687`）。上游静默超过阈值时由 watchdog 发 interrupt，再关闭并按 resume 点重建（`:3494-3520`、`:3613-3620`）。
  - Codex 用 `turn/interrupt {threadId, turnId}`（`codex/index.ts:3666`、`:9150`、`:11192`）。
- **崩溃与无响应**：
  - Codex：两次 `turn/interrupt` 都没有 ack，就判定整个 app-server 无响应，退役 host，下次懒创建新进程并 `thread/resume`（`codex/index.ts:9960-9988`；`retireHostKey` 在多处调用）。
  - Codex 的 stdio 传输处理 EOF、强杀和输出排空（`stdioTransport.ts:43-46`）。
  - Claude：进程退出事件记录 signal，区分是否主动 abort（`local-process-spawn.ts:56-70`）；resume 失效按 a1 所述自愈。
  - 主进程另有孤儿清理：`apps/desktop/src/main/claude-orphan-reaper.ts`、`codex-tool-tree-reaper.ts`。
- **版本兼容**：
  - 首先靠锁定二进制版本。
  - 其次，Codex 按 `initialize` 返回的 userAgent 做特性门控（`codex/version-gates.ts:1-76`：approvalsReviewer ≥0.144.6、能力路由 ≥0.145、excludeTurns ≥0.125、rollback 在 0.156 以后不可用）。
  - 外部认证注释写明「升级前要过真实二进制契约测试」（`external-auth.ts:1-5`）。另有按版本归档的审查策略文档 `codex/native-auto-review-policy-0.145.0.md`、`-0.153.4.md`。
  - Claude 对 `get_usage` 的形状变化按失败退避处理，不把读不懂当成「没有额度」（`claude-native-cli.ts:375-405`）。

### a8. 依赖与许可证

| 依赖                                                   | 版本                | 许可证                                                         | 证据                                                  |
| ------------------------------------------------------ | ------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| `@anthropic-ai/claude-agent-sdk`                       | 0.3.321（精确锁定） | **专有：`LicenseRef-Anthropic-Commercial-Terms`**              | `docs/legal/notices/THIRD-PARTY-RESTRICTED.txt:37-42` |
| `@anthropic-ai/sdk`                                    | ^0.93.0             | [未确认]（Cindy notices 未查到条目；上游通常是 MIT，需要核实） | `packages/maker-core/package.json`                    |
| `@anthropic-ai/claude-code`（运行时下载的 CLI 二进制） | 2.1.321             | 专有（Anthropic 商业条款）[推断，与 SDK 同类]                  | `tools/claude/latest.json`                            |
| OpenAI Codex CLI（运行时下载的二进制）                 | 0.159.2             | **Apache-2.0**                                                 | `docs/legal/notices/desktop-macos.txt:616-620`        |
| `@openai/codex-sdk`                                    | **没有使用**        | —                                                              | 全仓库 package.json 都没有引用                        |
| `diff`                                                 | ^8.0.4              | [未确认]                                                       | `packages/maker-core/package.json`                    |
| Cindy 自身                                             | —                   | Apache-2.0，NOTICE 为「Cindy / Copyright 2026 XD Inc.」        | `NOTICE:1-2`、根 `package.json`                       |

注意：Cindy 源文件**没有** SPDX 或 Apache 文件头（抽查 `codex/app-server/*.ts` 未见 `SPDX` 或 `Licensed under`），只有根目录的 LICENSE 和 NOTICE。

---

## (b) 逐项对照表

| 项               | Cindy 做法                                                                                                              | Topos 现状                                                                                                                                                                             | 差距                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 入口心智         | 模型优先；引擎是每行的常驻三元组，按来源推荐，可改（`model-selector-unified.md:17,104,225`）                            | 两条割裂的入口：下拉里的「本机客户端」是纯文本模型（`topos-model-catalog/src/local-model-transport.ts`）；真正执行走 @ 派发（`topos-plugin-external-agent`）。计划里是「执行引擎分组」 | 心智不同，需要用户拍板（见 f1）                                                           |
| CLI 来源         | 自带并锁定版本、下载、sha256、`.verified`                                                                               | 系统 PATH（manifest `nativeCapabilities.executables[].source:"system"`），授权按可执行文件 sha256 固定                                                                                 | CLI 升级会让授权失效（计划 P0 已提到）；Cindy 用锁定版本规避了这个问题                    |
| Codex 驱动       | 常驻 app-server，多 thread 复用，懒启动、与应用同生命周期                                                               | 每轮 `supervisor.launch(['app-server'])`，轮结束 `child.stop()`（`providers/codex.ts:147-235`）                                                                                        | 要改成常驻（计划 P2 已含）                                                                |
| Codex initialize | `experimentalApi: true`                                                                                                 | `experimentalApi: false`（`codex.ts:67-70`）                                                                                                                                           | 外部认证、approvalsReviewer、runtimeWorkspaceRoots 等需要 experimental [推断]             |
| Claude 驱动      | SDK `query()` + 流式输入，按会话常驻，空闲 30 分钟回收                                                                  | 每轮 `claude -p --output-format stream-json ...`，stdin 写一次 prompt 后 `end()`（`providers/claude.ts:203-207`）                                                                      | 要改成 `--input-format stream-json` 常驻（计划 P2 已含），并实现控制协议                  |
| 续接             | Claude 用 `resume` 加预绑 sessionId，失效时 fresh 重放本轮；Codex 用 `thread/resume`，失败走 fork                       | Claude `--resume <id>`（`arguments.ts:31-33`）；Codex `thread/resume`，失败可回落 `thread/start`（`codex-session.ts`）                                                                 | 基本对齐；缺「预绑 sessionId」和「只重放本轮」的细节                                      |
| 权限默认         | `auto`（Codex 原生 auto_review / Claude 原生 Auto 分类器）                                                              | `approvalPolicy:'never'`，默认 `danger-full-access`（`codex.ts:31-37`、`:71`）；Claude 默认 `bypassPermissions` + `--permission-prompts none`（`arguments.ts:5-27`、`:47-52`）         | 用户裁决是「工作区可写、越界询问」，对应 Cindy 的 `ask` 档，不是 Cindy 的默认档 `auto`    |
| 审批回界面       | Codex 服务端请求 → 交互请求 → 界面；Claude `canUseTool` → 交互请求                                                      | 没有审批回路；`PluginSessionControl.ask` 只接 `InputRequest`（`topos-plugin-node-api/src/session-input.ts:165`）                                                                       | 计划 P3                                                                                   |
| 事件             | 17 类语义事件，translator 单点翻译                                                                                      | `ProviderEvent` 只有 session / text / observation / error / terminal（`ports.ts:53-63`），工具和思考全塞进 observation                                                                 | 计划 P2                                                                                   |
| 命令实时输出     | **没有做**（退订了 outputDelta，只取 aggregatedOutput）                                                                 | 也没有                                                                                                                                                                                 | 计划把它列为「支持」，Cindy 的证据是可以不做（见 e）                                      |
| 文件 diff        | Codex 用 `turn/diff/updated`；宿主另有与引擎无关的变更集捕获                                                            | 没有                                                                                                                                                                                   | 计划 P2「Claude diff 需自算」可以参照宿主变更集的思路                                     |
| 模型列表         | Claude SDK `supportedModels()`；Codex `model/list` 分页加账号快照                                                       | Claude 发 `control_request initialize` 后读 `response.models`；Codex `model/list` 只取一页 `limit:100`（`local-model-transport.ts:136-180`）                                           | 列表源一致 [推断：SDK 的 supportedModels 就是 initialize 返回的 models]；缺分页上限和缓存 |
| Claude 鉴权      | 用订阅 OAuth（CLI 凭证库）；`settingSources` 包含 user                                                                  | 本机文本模型用 `--bare --safe-mode`，描述写着「使用 API 密钥或推理提供商配置」（`local-model-process.ts:8-15`、`local-model-transport.ts:41-54`）                                      | `--bare` 用不了订阅登录 [推断，依据 Topos 自己的描述]，与「像在 Claude Code 里用」相悖    |
| 思考档位         | Claude 用 `effort` 加运行中 `applyFlagSettings`；Codex 用 `turn/start.effort`，默认取 `defaultReasoningEffort`          | Claude `--effort`；Codex 按 `model/list` 的 `defaultReasoningEffort` 回退（`codex.ts:274-303`）                                                                                        | 基本对齐；缺运行中切换                                                                    |
| 额度             | Claude `get_usage` 加 `rate_limit_event`；Codex `account/rateLimits/read` 加 `/updated`；按账号等权平均，阈值 30% / 10% | 完全没有（external-agent 和 model-catalog 中 grep `rate_limit                                                                                                                          | rateLimits                                                                                | get_usage` 零命中） | 新能力；平台要有中性原语承载 |
| 中断             | Claude `q.interrupt()`；Codex `turn/interrupt`，两次没有 ack 就退役进程                                                 | Codex `turn/interrupt` 等 2 秒后 `child.stop()`；Claude 直接杀进程（`claude.ts:196-198`）                                                                                              | Claude 要改成控制协议中断，否则杀进程会丢掉常驻状态                                       |
| 版本兼容         | 锁定版本加 userAgent 门控加真实二进制契约测试                                                                           | 没有门控                                                                                                                                                                               | 用系统 CLI 时必须做 userAgent 门控                                                        |
| 平台中立         | 不适用（单体应用）                                                                                                      | `topos-model-catalog`（host 依赖它，不是插件）里写死了 `LOCAL_CLIENTS` 和 claude / codex 参数                                                                                          | 计划已登记为治理债务                                                                      |

---

## (c) 可以直接搬的代码清单

总体前提：

- **Cindy 的 Apache-2.0 代码可以搬。`@anthropic-ai/claude-agent-sdk` 不行**：它是专有许可，不能 vendor；作为 npm 依赖引入要先由用户决定（见 f）。
- Topos 插件不能直接 `child_process.spawn`，只能经 `ProcessSupervisor.launch`（`ports.ts`）。所以凡是 spawn 相关的代码，都要改写成基于 `DuplexProcess` 的版本。

| #   | Cindy 文件:行                                                          | 内容                                                                                                  | 搬到 Topos                                                                                                              | 改动量                                                                                                                                                                                    |
| --- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `packages/maker-core/src/agents/codex/app-server/protocol.ts:1-1300`   | app-server v2 的 TS 类型与 `Method` 表（`:1253-1293`）                                                | `topos-plugin-external-agent/src/providers/codex-protocol.ts`                                                           | 低：纯类型。只取用得到的子集，避免超过单文件 500 行上限，需要拆成多个文件                                                                                                                 |
| C2  | `.../app-server/client.ts:1-1019`                                      | JSON-RPC 客户端：请求关联、ServerRequest 路由、超长行处置、close 时拒绝所有挂起请求                   | 替换 `providers/json-rpc.ts`（现有 84 行）                                                                              | 中：把 `Logger` 换成插件 logger；拆文件                                                                                                                                                   |
| C3  | `.../app-server/transport.ts:1-79`                                     | Transport 接口                                                                                        | 同上                                                                                                                    | 低                                                                                                                                                                                        |
| C4  | `.../app-server/stdioTransport.ts:1-302`                               | 首个订阅者注册前缓冲行、EOF → TERM → KILL 三段退出、输出排空                                          | 只取其中的**逻辑**，改写成基于 `DuplexProcess` 的传输                                                                   | 中高：spawn 部分不能搬                                                                                                                                                                    |
| C5  | `.../app-server/host.ts:85-126`                                        | `SUBSCRIBED_METHODS` / `NOTIFICATIONS_TO_OPT_OUT` 两张表与注释                                        | Codex 常驻宿主                                                                                                          | 低                                                                                                                                                                                        |
| C6  | `.../app-server/host.ts:1-24` 的设计，以及路由与 buffer 部分           | 单进程多 thread 的路由、`thread/started` 竞态的缓冲                                                   | 新文件 `providers/codex-host.ts`                                                                                        | 高：2138 行，只摘机制                                                                                                                                                                     |
| C7  | `.../app-server/list-models.ts:1-21`                                   | 分页加防 cursor 循环                                                                                  | external-agent 的模型列表；或者替换 `topos-model-catalog/src/local-model-transport.ts:155-180`（但那里是平台侧，见 d1） | 低：几乎原样                                                                                                                                                                              |
| C8  | `.../app-server/account-rate-limits.ts:1-24`                           | 额度读取，401 加 token_expired 时刷新重试                                                             | external-agent                                                                                                          | 低                                                                                                                                                                                        |
| C9  | `.../codex/version-gates.ts:1-76`                                      | userAgent 版本门控                                                                                    | external-agent                                                                                                          | 低。**用系统 CLI 时这份更重要**                                                                                                                                                           |
| C10 | `.../codex/index.ts:662-700`、`:744-782`                               | `mapPermissionToCodex` / `sandboxModeToPolicy` / `mapBehaviorToApproval`                              | 替换 `providers/codex.ts:31-58` 的 `codexSandbox`                                                                       | 低。档位名改成 Topos 的三档加询问                                                                                                                                                         |
| C11 | `.../codex/index.ts:10026-10125`                                       | 命令与文件变更审批 → 交互请求的字段组装                                                               | P3 审批回路                                                                                                             | 中：依赖 Cindy 的交互模型，只取字段映射                                                                                                                                                   |
| C12 | `apps/desktop/src/main/subscription-accounts/nativeCli.ts:290-401`     | 「起一次 app-server → initialize → initialized → 串行发若干请求 → 收齐就结束」的一次性 RPC            | external-agent 的状态、额度、模型探测                                                                                   | 中：spawn 换成 supervisor                                                                                                                                                                 |
| C13 | `apps/desktop/src/main/maker-host/claude-native-cli.ts:280-405`        | **不依赖 SDK** 的 stream-json 控制协议示例：`control_request initialize` 加 `get_usage`，以及响应解析 | external-agent 的 Claude 额度读取                                                                                       | 中：spawn 换成 supervisor；需要在 manifest 授权前缀里加 `-p --input-format stream-json ...`（现有前缀 `-p --output-format stream-json` 且 `allowTrailing:true`，参数顺序需要配合 [推断]） |
| C14 | `packages/maker-core/src/agents/claude-code/cli-login-status.ts:1-167` | `claude auth status --json` 解析，订阅与非订阅的分类                                                  | external-agent 的就绪检测（替换或补强现有 profile-check）                                                               | 低：只依赖 node                                                                                                                                                                           |
| C15 | `apps/desktop/src/shared/claudeSubscriptionUsage.ts:120-330`           | `get_usage` / SDK `rate_limit_event` / unified headers 三源解析与合并                                 | external-agent                                                                                                          | 中：493 行，需要拆                                                                                                                                                                        |
| C16 | `apps/desktop/src/main/usage/claudeSubscriptionUsageRefresh.ts:1-199`  | 依赖注入的「先读缓存，后台节流刷新，失败指数退避」读取器                                              | external-agent                                                                                                          | 低                                                                                                                                                                                        |
| C17 | `packages/maker-core/src/agents/shared/async-queue.ts:1-68`            | 流式输入队列                                                                                          | Claude 常驻进程的 stdin 写入队列                                                                                        | 低                                                                                                                                                                                        |
| C18 | `packages/maker-core/src/agents/claude-code/invalid-resume.ts:1-50`    | resume 失效判据                                                                                       | external-agent                                                                                                          | 低                                                                                                                                                                                        |
| C19 | `docs/product-rules/model-selector-unified.md:44-50`、`:94-120`        | 额度汇总口径（等权平均、只取周窗口、过期不显示）、额度条规格                                          | **只搬规格，不搬代码**；写入对应 change 的 UX 设计                                                                      | 不适用                                                                                                                                                                                    |

**Apache-2.0 归属要求**（Apache-2.0 第 4 节）：

1. 随分发物附上 Apache-2.0 许可证全文。可以放在 `topos-plugin-external-agent/licenses/`，那里已经有 `agent-product-icons.txt`，这个先例可以沿用。
2. **保留** Cindy 的 NOTICE 内容（「Cindy / Copyright 2026 XD Inc. / This product includes software developed by XD Inc.」），写进我们的 NOTICE 或该插件的 licenses 目录。
3. **被修改的文件要有显著的修改说明**。Cindy 源文件本身没有文件头。建议在每个搬入的文件顶部加三行：「源自 Cindy（https://github.com/makecindy/cindy，提交 d0d6a9d3，路径 …），Apache-2.0，© 2026 XD Inc.；已由 Topos 修改」。
4. 不得使用 Cindy 的商标（Cindy 名称、图标）。
5. 搬进来的代码里有不少 `cindy` 标识（例如 `clientInfo.name:'cindy'`、`cindy/item/omitted` 合成方法名、`cindy-plan-usage` 请求 id），都要改名。
6. Topos 自身的许可证 [未确认]。如果 Topos 不是 Apache 兼容的许可证（例如专有闭源），Apache-2.0 也允许并入，只要满足以上 1-4 条即可。

---

## (d) 不能照搬、需要适配的部分

1. **平台中立性**（`control/rules/plugin-boundary.md`）：
   - Cindy 把 `claude-code` / `codex` 写进 renderer（`unifiedModelSelection.ts:37-44`）、产品规则和主进程。Topos 平台包里不能出现这些词。
   - 引擎图标、档位、权限档、额度都必须由插件经 manifest 声明，平台只渲染中性数据：现有的 `declares.brandIcons`，加上计划新增的 `sessionEngines`。
   - 额度需要一个**新的中性原语**，例如「来源剩余比例 + 重置时间」。按规则它要有至少两个消费者，并且没装插件时也成立；API Key 和网关来源同样可能有余额，这可以作为论证。
2. **模型优先 vs 引擎分组**：
   - Cindy 的「模型行上挂引擎三元组」依赖一个跨来源的统一目录（`model-providers` 的 `Provider.models: Record<AgentKind, CatalogModel[]>`）。
   - Topos 的模型目录与外部 Agent 插件是分开的。要照搬「模型优先」，平台目录就得知道某个模型「可以由某个插件引擎执行」，这正是需要中性化的地方。
   - 「引擎作为分组」可以完全由插件声明，对平台的侵入更小。这是取舍，交给用户拍板。
3. **SDK 不能直接用**：
   - `@anthropic-ai/claude-agent-sdk` 是专有许可，并且会 spawn 自己选定的 CLI（`pathToClaudeCodeExecutable`）。
   - Topos 的进程授权要求所有子进程经 `ProcessSupervisor` 加 sha256 固定的可执行文件授权。即使允许引入 SDK，也要用 `spawnClaudeCodeProcess` 钩子（Cindy 在 `local-process-spawn.ts` 里用过）把 spawn 交回 supervisor。[推断] 可行，但没验证过。
   - 另一条路是自己实现 stream-json 控制协议（C13 证明可以不依赖 SDK 发控制请求）。代价是要自己实现 `can_use_tool`、`interrupt`、`set_model` 等控制请求，这些协议细节 Cindy 仓库里看不到 [未确认]。
4. **CLI 自带 vs 系统 CLI**：
   - Cindy 锁定版本，所以兼容面很窄。Topos 用户裁决的是「沿用 CLI 自带配置，像在 Codex 里用 Codex」，用的是系统 CLI。
   - 因此必须用 userAgent 门控（C9），外加录制回放的契约测试。并且 CLI 一升级 sha256 就会变，授权要能重新授权（计划 P0/P1 已含）。
5. **Codex 凭证隔离**：Cindy 默认用自管 `CODEX_HOME` 加 ephemeral 外部认证，这是为多账号池服务的。Topos 的目标是沿用 `~/.codex`，**不应照搬**这套隔离；Topos 现在就是直接继承环境变量（`providerEnvironment(env)`）。
6. **Electron 与 Tauri**：
   - Cindy 的 `maker-core` 明说「Zero Electron deps」，Codex 和 Claude 的驱动逻辑本身是纯 Node，可以放进 Topos 插件的 Node 运行时。
   - 依赖 Electron 的部分不能搬：`codexWebUsage.ts` 用 `electron.net`；`codex-home-path.ts` 用 `app.getPath`；系统代理 / PAC 解析用 Electron 的 session。Topos 的宿主是 Node，桌面壳是 Tauri（Rust），GUI 启动拿不到 shell 代理的问题同样存在，需要另找解析来源 [推断]。
   - 文件写时复制的变更集在 Topos 里应当放在插件的 dataDir（`declares.storage`），不能自拼路径。
7. **体量与工艺约束**：Cindy 的 `codex/index.ts` 有 17028 行、`claude-code/index.ts` 有 8740 行，Topos 单文件上限 500 行。只能按机制摘取，不能整文件搬。
8. **多账号池、SSH 远端、设备托管、Pi 引擎、Orca**：与本次目标无关，不搬。

---

## (e) 分阶段落地顺序（对齐 P1–P4）与假设核验

| 阶段                    | 建议内容                                                                                                                                                                                                  | 搬用                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| P0 止血                 | 不变（透传真实报错、脚注卡、执行者 ref、授权文案）                                                                                                                                                        | —                      |
| P1 引擎入口             | `sessionEngines` 声明加下拉分组加整会话 hold；**另加**：用 `claude auth status --json` 和 Codex `account/read` 区分「未安装 / 未登录 / 非订阅」三态；用 userAgent 门控把不兼容版本挡在入口                | C14、C9、C12           |
| P2 结构化事件与常驻进程 | Codex 常驻 app-server，**单进程多 thread**（不是每会话一个进程）；Claude 常驻 `--input-format stream-json`，空闲回收；事件扩展；中断走协议；Codex diff 用 `turn/diff/updated`；Claude diff 参照宿主变更集 | C1-C7、C17、C18        |
| P2.5（新增建议）额度    | 中性额度原语加插件实现：Claude `get_usage` 加 `rate_limit_event`，Codex `account/rateLimits/read` 加 `/updated`；只取周窗口；先读缓存，节流加退避                                                         | C8、C13、C15、C16、C19 |
| P3 审批回路             | Codex `on-request` + `workspace-write` + `approvalsReviewer:'user'` 的服务端请求接宿主审批卡；Claude 走控制协议的工具权限请求，或 SDK `canUseTool`                                                        | C10、C11               |
| P4                      | 斜杠命令、附件、切换引擎时交接（Cindy 是「下一条消息发送时交接，较早部分可能压缩」，见 `model-selector-unified.md:180-184`）                                                                              | 只搬规格               |

**计划假设的核验结果：**

| 计划中的假设                                                                                                                | Cindy 的证据                                                                                                                             | 结论                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Codex 用 app-server 常驻                                                                                                    | 是，但**一个进程服务所有会话**（`host.ts:1-14`），不是「每个被 hold 的会话一个常驻进程」                                                 | **部分推翻**：建议改成单进程多 thread                                                                                                                        |
| Claude 用 `-p` stream-json 输入输出常驻                                                                                     | Cindy 用 SDK（底层也是同一个 CLI 子进程加 stream-json）；空闲 30 分钟回收                                                                | **证实**方向可行；用不用 SDK 待决                                                                                                                            |
| 崩溃后回落到每轮进程                                                                                                        | Cindy 没有这样回落，而是退役进程、懒重建、再 `thread/resume`，或 fresh 重放                                                              | **推翻**：回落到每轮进程不是必要的设计                                                                                                                       |
| 命令实时输出属于「支持」                                                                                                    | Cindy **主动退订** `outputDelta`，只用完成后的 `aggregatedOutput`                                                                        | **存疑**：可做，但 Cindy 证明不做也能交付；建议降为「部分」                                                                                                  |
| 「Codex 仅推理摘要」                                                                                                        | Cindy 订阅 `item/reasoning/summaryTextDelta`，恒传 `summary:'auto'`，另有 `item/reasoning/textDelta`（OpenAI 通常为空，`host.ts:97-99`） | **证实**                                                                                                                                                     |
| Claude diff 需自算                                                                                                          | Cindy 用宿主侧与引擎无关的写时复制变更集                                                                                                 | **证实**，并给出了做法                                                                                                                                       |
| 审批协议待用 `generate-json-schema` 核实                                                                                    | Codex 的审批方法、字段、决策值都已在 `protocol.ts` 和 `index.ts:10026-10125` 中给出；`availableDecisions` 中含 `acceptForSession`        | **大部分证实**（Codex）；Claude 控制协议细节仍待核实                                                                                                         |
| 只读 → codex `read-only` / claude `plan`                                                                                    | Cindy 不把 plan 当权限档，plan 是独立开关（`claude-code/index.ts:864`）；Codex 只读只用在内部场景（标题生成、审查）                      | **需调整**：Claude 只读用 `plan` 会改变模型行为（它会提交计划等待批准），不等于只读 [推断]。Topos 现在用 `dontAsk` 加 `--permission-prompts none` 可能更贴切 |
| 工作区可写、越界询问 → codex `workspace-write` 加按需审批；claude `default` 或 `acceptEdits` 加 `--permission-prompts host` | Cindy 的 `ask` 档就是这样：codex `on-request` + `workspace-write`；claude `default`                                                      | **证实**；Cindy 的默认档却是 `auto`（自动审查器），见 f2                                                                                                     |
| 沿用 CLI 自带配置                                                                                                           | Claude 默认共用 `~/.claude`（`settingSources` 包含 user）；Codex 默认**不沿用**，用自管 home 加链接                                      | Claude **证实**；Codex 在 Cindy 里是反例，Topos 的方向不受影响                                                                                               |
| 用量                                                                                                                        | Codex 用 `thread/tokenUsage/updated`（Topos 已有），Claude 用 `result.usage`                                                             | **证实**                                                                                                                                                     |
| 授权粒度「引擎 × 工作区 × 权限档」                                                                                          | Cindy 不存在进程授权概念                                                                                                                 | 无可参照                                                                                                                                                     |

---

## (f) 需要用户拍板的点

1. **下拉的心智**：照 Cindy 做「模型优先，每行挂引擎三元组」，还是保持计划里的「执行引擎作为一个分组」？
   - 前者是 Cindy 的体验，但平台目录需要承认「模型可由插件引擎执行」这个中性概念。
   - 后者对平台的改动更小。
2. **默认权限档**：用户已裁决「工作区可写、越界询问」（对应 Cindy 的 `ask`）。Cindy 的默认是 `auto`（Codex 原生 `auto_review`、Claude 原生 Auto 分类器自动判定越界）。是否提供 `auto` 作为一档可选项？默认值是否维持原裁决？
3. **Claude 驱动方式**：
   - 方案一：引入 `@anthropic-ai/claude-agent-sdk`（专有许可、版本精确锁定、需要处理 spawn 交回 supervisor）。
   - 方案二：自己实现 stream-json 控制协议（无许可风险，要自己维护协议细节）。
4. **CLI 来源**：继续只用系统 PATH 上的 CLI（沿用用户配置，但版本不可控），还是像 Cindy 一样另外提供「内置锁定版本」？这会影响兼容测试的范围和授权模型。
5. **额度显示是否进入本期**：要新增平台中性的「来源额度」原语，以及界面上的额度条和百分比。它不在 P1-P4 的原文范围内。
6. **命令实时输出**：保留为「支持」（订阅 `outputDelta`，带宽和渲染成本更高），还是参照 Cindy 降为「完成后整段显示」？
7. **Codex 进程模型**：单进程多 thread（Cindy 做法，省资源；一个 thread 出问题需要退役整个进程），还是每会话一个进程（隔离好、资源多）？
8. **搬运许可落地方式**：在 external-agent 的 `licenses/` 里放 Apache-2.0 全文加 Cindy NOTICE，并给每个搬入文件加修改声明头。这种做法是否被接受？Topos 自身的许可证是什么？（我这边未确认。）
