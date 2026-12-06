# 差距调研：首次运行、模型供应商配置、设置与错误恢复（Topos vs Cindy）

范围：只比本地能做的部分。Cindy 托管账号、计费、云端能力不在比较范围内。路径缩写如下：

- T = /Users/custw/Documents/code/topos/packages
- C = /private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy/apps/desktop/src
- CP = /private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy/packages

按用户体感影响排序。格式：标题｜判定｜用户体感后果｜Cindy 做法+证据｜Topos 现状+证据｜改进方向

---

### 1. 模型调用失败时，对话里只有一行原始报错，没有修复入口

- 判定：有，但明显差
- 用户体感后果：密钥失效、余额不足、限流、连不上时，对话里出现一块红色 Alert，正文通常是端点返回的英文原文（如 `401 Incorrect API key provided…`、`Connection error. …（ECONNRESET）`）。没有「去设置修改密钥」「换个模型」「重试」任何按钮，用户不知道下一步该做什么。
- Cindy 做法+证据：`shared/providerErrors.ts` 是共享分类器，产出 AUTH_INVALID、AUTH_FORBIDDEN、RATE_LIMITED、QUOTA_EXCEEDED、MODEL_NOT_FOUND、ENDPOINT_NOT_FOUND、CONTEXT_TOO_LONG、WIRE_INCOMPATIBLE、TIMEOUT、CERT_ERROR 等结构化码（C/shared/providerErrors.ts:24-56、173-214）。`ErrorBanner` 按码取本地化文案（C/renderer/components/chat/ErrorBanner.tsx:675-908），同时给出动作：「前往设置」直接深链到对应供应商的连接页（:178-186，`/settings?tab=providers&connect=<id>`）、重试（:583 `safeRetryText`）、重选模型（:569 `reselectModel` 时隐藏重试），以及「诊断」（:168 `onDiagnose`）。
- Topos 现状+证据：core 已经分好类（T/topos-core/src/model/retry.ts:80-104、127-150，类别包括 auth、rate-limit、context-overflow 等），但这些类别没有送到界面。转录层只取 `error.message` 当正文、`code` 放进 `data-notice-code`（T/topos-app/src/features/conversation/model/transcript/notice-fields.ts:80-90）；`NoticeRow` 只画一个没有 action 的 antd Alert（T/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx:1006-1044）。消息正文是 SDK 原文脱敏后的结果，没有中文映射（T/topos-core/src/model/openai/errors.ts:153-205）。`@topos/doctor` 的 `failureRemedyOf` 能把失败说成人话，但只接进了诊断页的回放卡片（T/topos-app/src/features/diagnostics/model/run-inspect-view.ts:27、90-102），对话流里没有用上。
- 改进方向：把 core 的失败类别连同来源 id 带进 `error` 帧；对话里的错误块按类别给出中文说明，并配一个主动作（修改密钥/去设置、换模型、重试）。

### 2. 「余额不足」被当成限流，重试 5 次后才失败

- 判定：有，但明显差（机制错误）
- 用户体感后果：OpenAI 形状的端点在余额耗尽时返回 429 + `insufficient_quota`。Topos 会按退避等待并重试 5 次，用户先看到一串重试提示，最后拿到一句英文报错，始终没人告诉他「去充值」。DeepSeek 一类返回 402 时直接落到 fatal，同样是原文。
- Cindy 做法+证据：先读计费码，再看状态码。命中 billingCode 时判为 `QUOTA_EXCEEDED`，且 `retryable: false`（C/shared/providerErrors.ts:194），之后才轮到 429 判限流（:200）。402 单独有带状态码上下文的识别（:149-151、:214）。
- Topos 现状+证据：`CODE_CATEGORIES` 没有登记 `insufficient_quota`（T/topos-core/src/model/retry.ts:80-104），于是按状态码走到 `status === 429 → 'rate-limit'`（:131-133），策略是 `backoff, maxRetries: 5`（:49）。402 不在 `categoryForStatus` 的任何分支里，最后落进 `fatal`（:127-150）。失败类别表里没有 quota 或 billing 这一项（T/topos-core/src/model/types.ts:77-90）。
- 改进方向：在 core 分类表加一个「额度耗尽」类别（登记 `insufficient_quota`，以及带状态码上下文的 402），设为不重试，并接到第 1 条的修复动作上。

### 3. 失败之后没有一键重试，模型组也不会自动换源

- 判定：缺失
- 用户体感后果：一轮因为限流、超时或某个来源挂掉而失败后，用户只能复制原话重新发，或者走「编辑最后一条 → 重新发送」。配了模型组也没用：组只在发送那一刻挑一次成员，运行中某个成员 401 或 429 不会切到下一个。
- Cindy 做法+证据：ErrorBanner 带重试（C/renderer/components/chat/ErrorBanner.tsx:22-32、583）。模型组的产品规则明确写了「重试与换源」：智能路由接手后会尝试其他来源，候选耗尽才恢复手动操作（CP/../docs/product-rules/model-groups.md:8；实现见 C/main/maker-ipc/sessionRuntimeFallback.ts:1-40 `pickSessionRuntimeFallback`，以及 `recordFailedSessionRuntimeFallbackCandidate`）。
- Topos 现状+证据：消息菜单只有 复制为图片、从这里分叉、回退、删除（T/topos-app/src/features/conversation/ui/transcript/MessageHistoryActions.tsx:165-178；`HistoryOperation` 的定义见 T/topos-app/src/features/conversation/model/history-actions.ts:28），没有「重试本轮」。`pickModelGroup` 是发送前的纯静态挑选，判据只有 disabled、missing、incompatible、credential（T/topos-host/src/model-groups.ts:34-47、51-103），运行时失败不会回流到这里。
- 改进方向：错误块加「重试」（重发同一输入）；模型组在 auth、rate-limit、overloaded 类失败时自动换到下一个可用成员，并在对话里说明换成了谁。

### 4. 只支持 OpenAI 兼容协议，预设少且缺少主流 Coding Plan

- 判定：缺失
- 用户体感后果：用户手上是 Anthropic 官方 Key、Gemini Key，或者国内常见的 Kimi Code、GLM Coding Plan、百炼 Coding、火山 Coding Plan、MiniMax（多数走 Anthropic Messages 端点）时，在 Topos 里要么填不进去，要么填进去也调不通。
- Cindy 做法+证据：支持 4 种 wire：`anthropic-messages`、`openai-responses`、`openai-chat`、`google-generative-ai`（C/renderer/components/settings/LocalProviderImportButton.tsx:24-29）。`providers.json` 里有 42 个预设，覆盖 deepseek、zhipu cn/global、kimi cn/global/code、minimax cn/global、bailian coding/token plan、google-gemini-api、lmstudio、llamacpp、vllm、litellm、volcengine coding/agent plan、tencentcloud coding plan、siliconflow、stepfun 等（CP/model-providers/catalog/providers.json 的 `presets`）。
- Topos 现状+证据：通道协议的类型只有 `'openai-compatible' | 'local-client'`（T/topos-core/src/composition/model-profiles.ts:23），`topos-core/src/model/` 下只有 `openai/` 这一个传输实现。界面预设 9 个，全部是 OpenAI 兼容地址（T/topos-app/src/features/models/model/model-providers.ts:17-91）。两个保存入口都把协议写死成 `'openai-compatible'`（T/topos-app/src/features/models/ui/provider-editor.tsx:68；model-add-dialog.tsx:137）。Anthropic 模型目前只能借道本机 Claude Code 客户端使用。
- 改进方向：core 增加 Anthropic Messages 传输（优先级最高，能顺带覆盖 Claude 官方和一批 Coding Plan），再按地区补齐 Coding Plan 与 Gemini 预设。

### 5. API 密钥并没有被真正验证

- 判定：有，但明显差
- 用户体感后果：填错 Key 也可能「添加成功」，到第一次对话才炸，而炸出来的就是第 1 条那种原文报错。
- Cindy 做法+证据：「测试连接」会发一次最小生成请求：Anthropic 发 `POST /v1/messages` 且 `max_tokens: 1`，Responses 和 Chat 各有对应形态（C/main/maker-host/provider-diagnostics.ts:14、198-290、767-798）。它能识别 PROBE_NO_OUTPUT、PROBE_REFUSED、计费码，保存或编辑连接时会自动跑（C/renderer/components/settings/ProviderConnectionDialog.tsx:1595-1667）。
- Topos 现状+证据：唯一的「验证」是读一次 `/models`（T/topos-host/src/model-catalog-rpc.ts:63-81）。读取失败（含 401）时，只要本地目录里认识这个提供商的模型，就降级返回已知模型 id，加一个 `degraded` 提示（:77-80）。界面把它显示成「无法读取…的模型列表」，用户仍然可以勾选保存（T/topos-app/src/features/models/ui/model-pick-step.tsx:375-405）。像 OpenRouter 这类 `/models` 本来就公开的端点，错误的 Key 也能顺利读到列表。
- 改进方向：添加和编辑来源时，对所选默认模型发一次 1 token 的生成探测。401、402、403 时阻止保存，并原地提示改密钥。

### 6. 两套添加流程分叉：引导和设置里行为不一致

- 判定：有，但明显差
- 用户体感后果：首次引导里是「连接并读取模型」一步到位，还能选本机 Codex 或 Claude Code。从设置页添加 API 供应商时，却是一个只「保存供应商」的表单：不测连接、不读模型、也没有本机客户端选项。用户保存后还得自己找到「刷新模型」才有模型可用。
- Cindy 做法+证据：引导卡片、设置页、错误横幅都导航到同一个向导（`/settings?tab=providers&connect=<id>`，C/renderer/components/onboarding/ConnectProviderCard.tsx:56-57；AddProviderWizard 分三步：选择、凭据、勾选模型，见 C/renderer/components/settings/AddProviderWizard.tsx:2241-2340、2337+）。
- Topos 现状+证据：引导走 `ModelCenter → ModelAddDialog`，带 `useLocalProviders`，连接后立刻 probe 读目录（T/topos-app/src/app/onboarding/Onboarding.tsx:236；T/topos-app/src/features/models/ui/model-add-dialog.tsx:45、66-80）。设置页走 `ProviderAddDialog → ProviderEditor`（T/topos-app/src/features/models/ui/contributed-providers.tsx:112-125），提交时只调 `model.channel.upsert`，文案自己也承认「保存后可在供应商详情中读取模型并检查连接」（T/topos-app/src/features/models/ui/provider-editor.tsx:61-84、173）。`ProviderChoices` 不含本机客户端（T/topos-app/src/features/models/ui/ProviderChoices.tsx:16-36）。设置页里已有来源时 `ModelCenter` 总带 `channelId`，添加对话框会跳过第 1 步（ModelCenter.tsx:215），所以从设置页加不了本机 Codex 或 Claude Code（未确认是否有插件另外贡献了入口）。
- 改进方向：两边合成一个向导：选提供商 → 填凭据并探测 → 勾选模型并设默认。设置页和引导共用。

### 7. API 来源在侧栏永远显示「连接尚未验证」

- 判定：有，但明显差
- 用户体感后果：配好且能用的 DeepSeek 来源，在侧栏一直是虚线圈和「已配置，连接尚未验证」。真正坏掉的来源（Key 过期）看起来也是同一个样子，用户分不出哪个能用。
- Cindy 做法+证据：每个供应商都有 `connected` 状态，引导是否显示也以「零已连接来源」为判据（C/renderer/hooks/useProviderOnboarding.ts 头注释；AddProviderWizard.tsx:608 `providers.filter((p) => p.connected)`）。
- Topos 现状+证据：侧栏状态来自 `connections[channel.id]`（T/topos-app/src/features/models/ui/ModelsSettingsPage.tsx:184、313-330），而 `reportConnection` 只传给了插件贡献的 `ContributedProviderDetail`（:239）。API 来源的读取结果存在 `ModelCenter` 自己的局部 state `reads` 里（ModelCenter.tsx:74、80-85），既没有回传，也没有持久化，刷新后就丢了。
- 改进方向：宿主侧记下每个来源最近一次探测或调用的结果（时间、成功与否、失败类别）作为唯一事实源，侧栏和详情都读它。

### 8. 「从本机应用导入」名不副实：Codex 和 Claude Code 实际导不进来

- 判定：有，但明显差
- 用户体感后果：菜单里看得到「从本机应用导入」，扫描结果里 Codex 显示「配置格式暂不支持」，Claude Code 显示「当前模型协议暂不支持」，实际只有 OpenCode 的 OpenAI 兼容项能导入。没有 cc-switch。首次引导里也没有导入入口。
- Cindy 做法+证据：解析 Codex 的 `config.toml` 和 `auth.json`（C/main/provider-import/local/sources.ts:270-330、464-473，用 smol-toml），Claude Code 的 settings 环境变量映射成 anthropic-messages（:230-243、436），cc-switch 读 sqlite 数据库（:548-633）。另有 Alma、OpenCode。导入入口在设置页（LocalProviderImportButton.tsx:17-23）。
- Topos 现状+证据：来源定义里，`codex` 只声明了 opaque 格式文件，没有 mapping（T/../distribution/topos-model-import-sources.json，codex 条目），于是落进 `unsupported-format` 分支（T/topos-host/src/local-model-import.ts:91-95）。`claude-code` 是 summary 型 mapping，只要读到端点、模型或凭据中任一项就判 `unsupported-protocol`（:103-112），根因是第 4 条（没有 anthropic 协议）。入口只在设置页的「管理连接」菜单里（T/topos-app/src/features/models/ui/ModelsSettingsPage.tsx:88），引导里没有。
- 改进方向：补齐 Anthropic 协议后打通 Claude Code 映射，补上 Codex TOML 解析和 cc-switch，并把「从本机导入」放进首次引导的模型步骤。

### 9. 首次引导的模型步骤：空态没有行动按钮，唯一按钮叫「刷新模型」

- 判定：有，但明显差
- 用户体感后果：第一次打开到第三步，看到的是「添加第一个模型」的空态说明，但空态里没有按钮。右上角唯一的按钮带加号，文字却是「刷新模型」，用户不会想到要点它来添加。
- Cindy 做法+证据：零可用模型时，新会话首屏放一张「连接供应商」卡：推荐行、主列表、「我有 API key」，每行写明点了之后会发生什么（C/renderer/components/onboarding/ConnectProviderCard.tsx:1-16、60-77、97-125）。卡片不挡住界面，可关闭。
- Topos 现状+证据：引导模型步直接嵌入整个 `ModelCenter`（T/topos-app/src/app/onboarding/Onboarding.tsx:229-242）。模型为空时只渲染 `EmptyState`，只传了 title 和 description，没有 action（T/topos-app/src/features/models/ui/ModelCenter.tsx:217-222）。按钮文字是「刷新模型」（:208-215）。
- 改进方向：引导模型步改为直接展示提供商选择网格和「从本机导入」，空态带主按钮；按钮文字和动作要一致。

### 10. 不探测本机 Codex 和 Claude Code 的安装与登录态

- 判定：有，但明显差
- 用户体感后果：本机客户端选项总会列出来，用户点了才得到「未找到本机 Codex」或「尚未登录」。已登录的用户也没有被优先推荐，而那正是最省事的接入路径。
- Cindy 做法+证据：`scanLocalCli` 得到 installed 和 loggedIn，已登录的置顶并打「已检测到」标记（C/renderer/components/onboarding/ConnectProviderCard.tsx:97-111；AddProviderWizard.tsx:609-626 `pickWizardRecommend`）。本机 Ollama 也会按内存和已装模型数推荐（wizardRecommend.ts）。
- Topos 现状+证据：`LOCAL_CLIENTS` 是静态常量，原样返回（T/topos-model-catalog/src/local-model-process.ts:8-15；T/topos-host/src/local-model-provider.ts:43-45），失败要等执行后才知道（local-model-process.ts:29-40）。插件来源有探测（contributed-providers.tsx:31-53），本机客户端没有。
- 改进方向：`model.catalog.local-providers` 返回 installed 和 signedIn 状态，已就绪的排在前面并标明。

### 11. 预设里写了文档链接，但界面没有「获取 API 密钥」入口

- 判定：缺失（数据写了，没接线）
- 用户体感后果：新用户不知道去哪里申请 Key，只能自己去搜。
- Cindy 做法+证据：凭据步骤显示 `providerSetupLink(sel.preset)` 外链（C/renderer/components/settings/AddProviderWizard.tsx:2259-2268）。
- Topos 现状+证据：`ModelProvider.docsUrl` 在 5 个预设上有值（T/topos-app/src/features/models/model/model-providers.ts:10、24、32、40、48、56），但 models 目录下的 UI 没有任何地方读取它。全仓的 `docsUrl` 读取只出现在插件连接页（T/topos-app/src/features/capabilities/ui/PluginConnection.tsx:196-243），那是另一个类型。
- 改进方向：在凭据输入框旁加「获取 API 密钥」外链，链到控制台的 Key 页面，不要链到文档首页。

### 12. 自定义地址只做格式校验，不识别服务类型

- 判定：缺失
- 用户体感后果：用户填 LM Studio、vLLM、LiteLLM 或中转站地址时，要自己判断认证方式和路径，填错时报的只是「读取失败」。
- Cindy 做法+证据：`detectProviderDeployment` 对根地址做有上限的只读探测（如 `/lmstudio-greeting`、`/props`、`/version`、`/health/readiness/details`），自动识别部署类型并补全模型信息（C/main/maker-host/provider-detection.ts:6-15、36-50）。
- Topos 现状+证据：只用 `baseUrlProblemOf` 判断能否解析、是否 http(s)（T/topos-app/src/features/models/model/model-providers.ts:150-160）。也没有自动补 `/v1` 之类的处理（未发现）。
- 改进方向：「自定义」路径失败时探测常见本地或中转形态，给出「看起来是 LM Studio，已改用 …/v1」这类可一键采纳的建议。

### 13. 设置搜索只到页面一级

- 判定：有，但明显差
- 用户体感后果：搜「API 密钥」「Codex」「代理」「快捷键里的某一项」这类具体设置项时搜不到，或者只能跳到一个大页面，再自己去找。
- Cindy 做法+证据：每个设置模块都有一个 `*.settings-search.ts` 旁挂文件，声明条目级的 title、description、keywords、aliases 和 targetId，用 glob 自动收集；搜索做 NFKC 归一化，支持中英双语和中文分词（C/renderer/components/settings/settingsSearchCatalog.ts:16-50；ProvidersSection.settings-search.ts:5-35，其中 aliases 含 'CC Switch'、'Codex'）。
- Topos 现状+证据：只对页面注册信息里的 title、description、keywords 做子串匹配（T/topos-app/src/app/composition/SettingsShell.tsx:128-139；T/topos-app/src/shared/lib/settings-page.ts:14-25）。定位到页内小节靠硬编码正则，只覆盖 auxiliary 和 usage 两页（T/topos-app/src/app/composition/settings-target.ts:22-44）。
- 改进方向：设置页注册时同时声明条目级搜索项（含锚点），搜索结果直达并高亮对应控件。

### 14. 用量统计只有 token，没有费用

- 判定：有，但明显差（优先级低）
- 用户体感后果：自带 Key 的用户最关心的是「花了多少钱」，Topos 只给 token 数和缓存命中率。
- Cindy 做法+证据：模型有展示价格，可以按模型覆盖价格（CP/model-providers/src/modelDisplayPricing.ts；C/renderer/components/settings/ModelPriceOverrideDialog.tsx；ModelAdvancedDrawer.tsx:1286）。
- Topos 现状+证据：`UsageCenter.tsx` 和 `profile-stats.ts` 里没有检出费用或价格字段（T/topos-app/src/features/diagnostics/ui/UsageCenter.tsx:250-335 只有 token 和缓存命中率）。是否在别处有费用估算：未确认。
- 改进方向：目录知识里带上单价（可由用户覆盖），用量页按来源和模型给出估算费用，并标注是估算。

### 15. Topos 持平或更好的部分（不需要追）

- 模型能力识别：**Topos 更好**。读取目录时用 topos-model-catalog 的知识快照补全上下文长度、输入模态、思考能力和发布日期，估算值有明确标注，用途分组也说明了推断来源（T/topos-app/src/features/models/ui/model-pick-step.tsx:78-110；T/topos-host/src/model-catalog-rpc.ts:96-120）。
- 上下文超长：**Topos 更好**。core 自动「裁剪历史再试一次」，413 也算在内（T/topos-core/src/model/retry.ts:52、140-147），不需要用户操作。Cindy 只做识别和提示（providerErrors.ts 的 CONTEXT_TOO_LONG）。
- 首次引导按缺项只走需要的步骤、跳过意图持久化：**持平**（T/topos-app/src/app/onboarding/onboarding-steps.ts:36-51；Cindy 的 firstRunGuideStore.ts:148-166 也是按适用性挑步骤）。
- 没配模型时发送：**持平**。输入框有「配置模型」直达（T/topos-app/src/features/conversation/ui/composer/ModelRequiredNotice.tsx:20-27）。
- 诊断导出：**持平**。快照预览、按任务或运行选择、可丢弃（T/topos-app/src/features/diagnostics/ui/DiagnosticsExportDialog.tsx）；Cindy 是 log-upload 和 crash-diagnosis。
- 删除模型或来源前列出引用：Topos 有 `ModelRemovalDialog` 的 references 预览（ModelCenter.tsx:89-102）。Cindy 的对应能力未核对。

另记一处小问题：来源详情页固定显示「允许被远程调用 / 远程服务未连接，当前供应商仅供本机使用」（T/topos-app/src/features/models/ui/ModelCenter.tsx:174-179），这段文字是静态的，不随任何状态变化，可能误导用户。

---

## 最该先修的 3 条

1. **失败恢复闭环（第 1、2、3 条）**：core 已经分好类，但类别没送到界面。先把类别和来源 id 带进 `error` 帧；对话错误块配中文说明和主动作（改密钥/去设置、换模型、重试）；把 `insufficient_quota` 和 402 归为不重试的「额度耗尽」。这是「用不起来」最直接的体感来源，改动集中在 core 分类表、转录行和 NoticeRow。
2. **合并添加流程并做真探测（第 5、6、7、9 条）**：引导和设置共用一个「选提供商 → 填 Key 并做 1 token 生成探测 → 勾选模型并设默认」的向导；探测结果由宿主持久化，作为来源状态的唯一事实源。这能同时消掉「填错 Key 也能保存」「侧栏永远未验证」「设置页加不了本机客户端」「引导里按钮叫刷新模型」四个问题。
3. **补 Anthropic Messages 协议（第 4、8 条）**：只有 OpenAI 兼容协议，直接挡掉 Claude 官方 Key、多数国内 Coding Plan，以及 Claude Code 和 cc-switch 的配置导入。这是一项 core 传输层工作量，做完后预设扩充和本机导入才有意义。
