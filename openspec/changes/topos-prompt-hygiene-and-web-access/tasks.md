# 任务

每一包一个 worktree、一条分支、一个 PR；顺序按依赖排。每条改动都走 Red → Green →
Refactor → Wire，改字类任务的 Red 是「装配矩阵用例」或「重复句闸」先红。

## 1. 守卫先行（`@topos/core`、`tools/eslint-plugin-topos`）

- [x] 1.1 `when` 取反已存在（`!标志`）；**不加段落级条件语法**（`section.ts:261` 既有裁决），
      条件句一律拆成独立小节文件
- [x] 1.2 `{{runtimeInventory}}` 的说明文字已收进变量（`agent-env.ts`）；`{{tomorrow}}` **不加**——58 节示例日期改用 `YYYY-MM-DD` 占位，不需要新变量
- [x] 1.3 装配矩阵用例：能力块开关 × 角色，断言提示词里的工具名都在工具表里、节引用都存在。
      落在验收包一份（`topos-plugin-acceptance/test/prompt/assembly-matrix.test.ts`，按 desktop / cli
      两个发行 profile 各跑一遍；最初放在 host / cli 的测试树里，撞上平台包与插件隔离的门禁后搬走），
      **不在 core**——core 没有插件，一张只有核心节的矩阵什么都验不出。形态是**静态矩阵**：
      正文与 `assemblePrompt` 是真的，工具表取 manifest 的 `declares.tools`（运行时
      `materializedTool` 的上界），标志按 `catalog-plugin-prompts.ts` / `teamPromptFlags` /
      `child.ts` 的规则推——真装配要先全量构建各插件的 `dist`，矩阵上万格做不起。
      同一份用例顺带承担内部词闸的 md 那一半（词表从 `eslint-plugin-topos` 取）。
- [x] 1.4 ESLint 规则 `no-internal-jargon-in-model-text`（词表住在规则里：
      `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`）；经 `.eslintrc.base.cjs` 的
      `src/**` override 接进全部包，档位 `error`（各包 lint 本就 `--max-warnings=0`）。
      只扫字面量（含模板与 `+` 拼接），不做数据流：先存常量再引用的回执看不见
- [x] 1.5 体量闸按包落地（core `section-budget.test.ts`、work / subagent / team / automation / skill 各自的阈值用例）；跨包总量闸不做（测试不得跨包读目录常量）。重复句闸由各包 `domain-neutral` / `prompt-hygiene` 的词表与反驳句式正则承担
- [x] 1.6 变异检验：删掉任一装配条件，1.3 必须红；记录红了几条——2026-10-15：往
      `50-work.md` 塞 `work_fly` → 工具名那条多红 4 行（四个角色各一）；删掉
      `69-team-member.md` 的 `when: teamMember` → 「每一格都装得出来」那条红
      （`MISSING_VAR`：团队缺席时 `teamName` 没有提供方）；撤掉基础配置里的规则接入 →
      `plugin-memory` 的两处命中消失

## 2. 提示词节改字（按包分 PR，依赖 1）

- [x] 2.1 core 八节（7537 → 5128 字节；41 节只留只读语义，交付那一半由 62 节接住）+ host `05-persona.md`（删器官句、引号统一为「」）
- [x] 2.2 work 两节（50 节 2709 → 1114 字节；51 节按代码事实重写：登记受阻 → 向用户说明 → 同意后 in_progress）
- [x] 2.3 wiki（五处理由段删、标题与 `wiki_init` 事实改）、skills（未改正文）、memory（加 `reason` 用法）
- [x] 2.4 automation（58 节 5.3KB → 2.5KB；示例日期改 `YYYY-MM-DD` 占位）：节改字 + `automation-templates.ts` 全部模板改自足指令、`weekday` 0..6、
      加「模板全部通过校验」用例 + schema 拆 `CREATE_OPTIONAL_FIELDS` / `UPDATE_OPTIONAL_FIELDS`
- [x] 2.5 subagent（66 节 3747 → 1742 字节；确认闸段拆成 `67-subagent-ask.md`，`when: subagentAsk`，标志在 `attach` 里按 `options.ask` 赋值；派生运行把 `plugin.topos_plugin_work` / `plugin.topos_plugin_subagent` / `subagentAsk` 覆盖为假）：节改字 + `expertRoster` 兜底 + `subagentAsk` 标志 + 工具描述去「十比一」
- [x] 2.6 team：`teamAdmin = admin !== undefined && team === undefined`，管理面工具同判据；`blackboard_write` 按角色出描述；三节 10074 → 6249 字节；名单渲染自解释；**裁决：名单渲染进节**（`{{teamAdminTeams}}` / `{{teamAdminExperts}}`），不加 `team_list`。对 `subagent_start` 的禁令拆成 `68-team-subagent.md`，用本包自有标志 `teamSubagent`（见 design §1.6）；成员派生运行按白名单关 `plugin.topos_plugin_work`、恒关 `plugin.topos_plugin_subagent`
- [x] 2.7 workflow：`{{workflowRoster}}`（run contribution 报数）；工具描述改四标记的真实效力
- [x] 2.8 artifact：节改字；`contents` / `name` 描述按 draft / publish 分开；回执压缩。**裁决：不建 `63-artifacts-readonly.md`**——目录按插件 active 装、`artifacts` 是 run 标志、`when` 不支持与，`when: readOnly` 的节会在产物块关着时照常渲染；改为在 62 节写「这两件工具不受只读运行的写入限制」（与 62 同条件为真）
- [x] 2.9 context：70 节第二段并入 `blob_read` 截断附注（`spillNoteOf` 带工具名与 `locator=`；`blob_read` 的 `outputLimit` 从同一份 spill 配置传入）
- [x] 2.10 external-agent：反引号、硬换行；`agent` / `project` / `task_id` 参数补描述；
      授权被拒返回明确失败文本（`tools.ts` 在工具返回层包一层 `trackingDenial`，管理器账本不动；
      另：`conversation-context.ts` 前言按 `mode` 出两句，`message-tools.ts`「宿主审批」改「用户授权」）

## 3. 工具描述与回执（依赖 1）

- [x] 3.1 core（审批 `reason` 拆字段见下方「3.1 补记」）：`request.ts` 前缀；`pipeline.ts:220`；`fs-read.ts` runtime 描述；
      `fs-write` / `fs-edit` / `fs-scope` 的 `scope` 按可写根有无进 schema；`bash.ts`
      PowerShell 描述压缩与「不存在」改「不是 PowerShell 命令」；`guard.ts` /
      `runtime-access.ts` 拒绝文本只留事实；审批 `reason` 拆 `modelText` / `userText`；
      `researcher.json`、`reviewer.json`、`chief-editor.json`
- [x] 3.2 work / team / workflow：`toolFailure` 文本删理由；删「改派」「重新指派」；
      操作名改可调用形态；`admin-tools.ts` 冒号说明与回执
- [x] 3.3 subagent：删「中断」；`start` 回执压缩；`registry.ts:485` 删「可重新发起」
- [x] 3.4 skill（`create-topos-plugin/SKILL.md` 已随统一插件边界重写，清单点名的过时行均不存在，只补了 surface slot 闭集漏的 `conversation-inspector` 并加 ≤ 20KB 体量闸；`create-desktop-pet` 技能不在仓里，划掉）：`install-tool.ts` 落点与来源三处统一；`tool.ts` 删「系统提示词里没有」；
      `install.ts:267` 删「显式覆盖」；`create-topos-plugin/SKILL.md` 按 design §1.4 压缩
      与纠错；`create-desktop-pet/SKILL.md:161` 改为告知用户
- [x] 3.5 wiki：`layout.ts` 缺省 SCHEMA 开头；`wiki_organize` 描述写明判据；`tools.ts:110`
      删「拿不到模型」
- [x] 3.6 memory：检索结果行带来源；`scope` 四值解释；`limit` 缺省与截断提示；`:287` 改措辞
- [x] 3.7 app-theme、image-*、desktop-pet、mcp、connectors、host：按审查清单逐条
      （回执复用确认问句；「插件页」在命令行宿主下的措辞；`weixin` 附件失败不当用户消息；
      `connector_send` 描述与包裹文本只留一种说法；MCP `instructions` 并进工具描述）- `connector_send` 现住 `@topos/plugin-assistant-channels`。**裁决与清单相反**：产物不会
      回传到绑定的消息会话（最终答复只带 `tool.result` 上的 `attachments`，`artifact_publish`
      不产 attachments），因此发文件给对方只有发往 `current` 目标这一条路，描述里删掉了
      `artifact_publish` 那句；「桌面端确认」改「用户确认」（命令行也装）- `weixin` 附件失败：`InboundMessage` 新增 `systemNote`，正文留空、物化时另起一段 - `budget.ts` 的码仍是 `invalid-input`（见该函数注释：码表里没有「没执行、与参数无关、
      等一等再来」且不计预算、不终止的码）；文字已改 - desktop-pet 整包已删（`2fbf60a88`），无事可做；`plugin-mcp/result.ts` 无需改动

### 3.1 补记：独立评审后续项（`fix/core-followups`）

- **审批文字拆两份**：`Verdict` / `ApprovalOutcome` 新增 `modelText`（进工具结果：「本次操作未执行：
  <原因>。重试无效，请<下一步>」）与 `userText`（进安全审计记录，面向用户的措辞）。**`reason` 保留**、
  标 `@deprecated`、恒等于 `modelText`——`ApprovalOutcome` 不在协议帧里（会话事件
  `approval.resolved` 与审计条目都不带它），但它是 `@topos/core` 的公开类型、插件在用
  （`exportArtifact`），删字段或改含义都是破坏性变更。`userText` 的落点是审计条目
  `approval.resolved` 的 `actionSummary`（`<工具>：<userText>`），界面「安全中心」的列表与详情
  只换了这一格的内容来源，布局不动；会话事件不加字段（协议不动）。应答时附的 `reason`
  两份都带：`userText` 写成「<固定句>说明：<附言>」，`modelText` 在固定句后带「应答说明」。
  **`modelText` / `userText` 是 `ApprovalOutcome` 上新增的两个必填字段**：对仓外自己构造
  `ApprovalOutcome` 的生产方是破坏性的（类型检查不过）；仓内没有外部生产方——构造点全在
  core 的 `security/`，插件只读。`userText` 按 `control/rules/user-facing-copy.md` 写：说清是谁
  （「您」/「当前客户端」，不写「应答方」「授权通道」），下一步只指向界面上真实存在的动作
  （在对话中再次提出该请求、重新打开应用、「设置 → 安全中心 → 审批规则」）；从前四处
  「设置 → 诊断检查本地存储」指向不存在的检查项，已删。用例按结构判据守：`userText` 不含
  「应答方」「授权通道」「应答通道」「宿主」「诊断」。
- **只读回执**：`READ_ONLY_ADVICE` 删除，回执压成一句「本次运行是只读的（沙箱模式 X），
  <事实>；要改文件，请告知用户把本次运行改为可写模式。」；「换路径 / 换写法无效、别再重试」只留在
  41 节，41 节删掉与回执重复的那句下一步（「请让用户把本次运行改为可写模式」）。**取舍**：
  这句只在回执里说，代价是只读运行里模型对既有文件的**第一次**写入必然失败一次，读到回执
  才知道该告诉用户；换来的是同一句话不在两处各说一遍。41 节仍明说「工作区里已有的文件你改
  不了」，多数情况下模型不会去试。41 节与 `guardWriteMode` 同一个谓词（`allowsWrite`），
  回执不必自带规则。用例：`read-only-prompt.test.ts`「只读回执不复述 41 节」（一句话 + 无分句命中 41 节）。
- **截断附注唯一来源是 `spillNoteOf`**：core 的 `TRUNCATION_MARKER` 改为只说事实「……[内容已截断]」
  （不点 `locator`、不点工具名——core 没有回读工具）；`spillText` 加 `marker: false`，core 另导出
  `truncatedHeadOf`，上下文插件两条路（落盘成功 / 失败）都只贴自己的附注，`SPILL_FAILED_NOTE` 自带
  「输出已截断」。不装上下文插件时唯一的调用方是作业输出（`plugin-work/job.ts`），它照旧拿带标记的预览。
- **内部词词表**：各包测试经 `createRequire(...)('eslint-plugin-topos/internal-jargon-patterns.cjs')`
  取事实源，包特有的词写成「事实源 + 本包追加」的显式并集（共 16 个文件，含 host 人格节、
  assistant-channels 外发工具、host 子进程回执三处小表）。⊆ 关系由构造保证，不另写一致性用例。
- **只读交付用例**：接线验收在 `plugin-acceptance/test/host/artifact-read-only-publish-wire.test.ts`——
  经子代理插件真实的派生路径起只读专家（`requirement-analyst`）调 `artifact_publish`，断言成功且进
  资料库；无人值守的只读主运行那一格写成 `it.fails`，指向 `openspec/changes/topos-readonly-write-boundary/`，
  修好后翻红提醒摘掉。`plugin-artifact/test/artifact-read-only.test.ts` 改名「派生运行的只读档位」，
  只作工具层单元（可写根手工配，守不住接线）。

## 4. MCP 按需加载（`@topos/plugin-mcp`；design §2.3 网关形态）

- [x] 4.1 `McpServerConfig.toolLoading`（缺省 `deferred`）：类型、`config.ts` 读取、`draft.ts` /
      `manage.ts` / `cli-command.ts`（`--tool-loading`）/ `redact.ts` / 界面命令与类型贯穿；
      `import.ts` 无需改动（外部 `mcpServers` 格式没有这一格，导入项按缺省读）；界面保存
      不带该格时保留原值
- [x] 4.2 `runtime.ts`：deferred 服务器在 `selectionOf` / `reconciliationOf` 里只出网关工具
      `mcp_<serverId>`；网关归属登记到服务器；`firstCollision` 覆盖网关名
- [x] 4.3 网关工具：`describe` 返回点名工具的描述与脱敏 schema；`call` 复用 `toolOf` 的内部
      `Tool` 执行；`security.target(input)` 按内部工具产出匹配器；未知 `tool` / 缺 `action` 的
      拒绝回执写明可选名字
- [x] 4.4 `boundary.ts` 对网关工具的审批判定与 `eager` 工具一致（服务器级 ask/trusted、工作区
      放行表）
- [x] 4.5 专家白名单点到 deferred 服务器的内部工具名时放行其网关（`expertScoped` 映射或在
      MCP 侧提供名字→网关的解析），有用例
- [x] 4.6 用例：缺省 deferred；`eager` 回到每件一个；网关描述含全部名字且体量 ≪ 全文；
      describe / call / 拒绝；审批映射；验收包 `mcp-derived-runtime-wire` 等按新形态改判据
- [x] 4.7 变异检验（实测记录）：网关不登记归属 → `gateway.test.ts` 的归属断言红 1
      （`serverIdForTool` / `approvalForTool`；`boundary.test.ts` 用的是假运行时，不受影响，
      因此另加了一条真运行时 + `mcpBoundaryGuard` 的组合用例守 call 要审批 / describe 放行）；
      `call` 不经内部 `Tool` 直接调 `session.callTool` → 「与直接调用逐字相同且已脱敏」红 1；
      网关不声明 `whitelistAliases` → 验收包 `mcp-derived-runtime-wire` 红 1；探测改回按工具表
      名字判 → `preparation.test.ts` 新用例红 1
- [x] 4.8 界面「工具加载」一格：另起 `topos-mcp-tool-loading-ui`（初稿先于实现单独提交）。
      编辑器「高级选项」第一格「按需加载 / 全部加载」，卡片只在全部加载时摆一格，详情两种都写；
      没写过、也没改过就不带这一格保存
- [x] 4.9 验收：用报告那份 Notion 配置（49 件）实测每步工具定义字符数，写进「验收记录」；
      脚本 `assets/mcp-tool-budget.mjs`（先构建 `@topos/plugin-mcp` 的 dist 再在仓库根运行）

### 4 的实现裁决（与 design §2.3 文字不同之处）

- **白名单映射落在 `expert/resolve.ts`，不在 `expertScoped`。** 名字匹配其实有两处：
  `resolveExpertConfig` 的「声明了未注册的工具」校验（`subagent_start` / 成员装配 / `expert_create`
  都先过它），与 `instantiateExpertTools` 的出口裁剪；只改 `expertScoped` 过不了第一处。做法是
  `Tool.whitelistAliases?: readonly string[]`（core 新增可选字段）：网关把各件内部工具的真名
  `mcp__<id>__<tool>` 声明为别名，`instantiateExpertTools` 认别名（真名优先、同一件只出现一次），
  `whitelistToolNamesOf(tools)` 给出「白名单能点到的名字」供校验用——`ToolExtensionContext.knownToolNames()`、
  子代理 `createSubagentSuite`、团队 `member.ts` 三处由它取代 `tools.map(name)`。
- **网关的 `describe` 不进服务器级 `ask` 审批。** 它只读连接时已取回的说明与入参，不碰服务器，
  等价于 eager 形态下免审批就在工具表里的文字；`call` 与直接调用同一判定、同一个匹配器
  （`mcpApprovalMatcher(server, 'mcp__<id>__<tool>')`，eager 时代留下的授权规则照样命中）。
  `McpRuntime` 为此多一个 `isGatewayTool(tool)`。
- **连接测试与探测固定按 eager 打开。** `mcp test` / `mcp.test` / `mcp.activate` 要把服务器
  的全部工具连说明一起列出来，强制 `toolLoading: 'eager'` 打开一次性连接；运行前探测
  （`preparation.ts`）改按 `runtime.servers[].tools`（服务器报告的工具名）判需求是否满足。
- **`toolLoading` 不进连接摘要**（`mcpServerConnectionDigest`）：改它不作废工作区授权、不把
  服务器停用。
- **模型写的名字是服务器给的名字**（索引里每行一个，如 `search`），真名 `mcp__<id>__search`
  也认。`describe` 的输出就是内部 `Tool` 的 `description` 与 `inputSchema` 原文（已脱敏）。

## 5. `@topos/plugin-web`

- [x] 5.1 新包骨架 `packages/topos-plugin-web`；`CAPABILITY_BLOCKS` 已退役，改为登记进发行清单
      `distribution/topos-plugin-bundles.json` 的 `cli` / `desktop` 两个 profile（sidecar 铺包与
      `sidecar-bundle.test.ts` 的插件清单都从这里派生，不另列）；`no-prompt-section.test.ts`、
      领域无关跳闸 `test/domain-neutral.test.ts`（扫两件工具定义与结果固定句，词表逐字搬自
      `@topos/plugin-automation`）。**裁决**：模型槽 `topos.web.search` 不标 `optional`——标了
      `optional` 宿主就不生成 needsConfig，「网页搜索不会出现」这件事在插件页上没人说
- [x] 5.2 core：`untrustedContentNote()`（`tools/untrusted-content.ts`，经 `@topos/core/extension`
      转出）。MCP 结果包裹改用它：有文本块时以它开头、单独成段（含服务器报错的文本）；只有附件
      时不加、不额外造文本块。**连接器消息包裹不动**：那句说的是「这是用户经外部渠道发来的请求」，
      与「外部资料不当指令」语义相反，套同一句会把用户的请求降格为资料
- [x] 5.3 `web_fetch`：`validate.ts`（URL / 地址判定 / fake-ip）→ `route.ts`（代理 / NO_PROXY /
      直连固定地址）→ `fetch.ts`（GET、同源重定向 5 跳、5 MB、30 秒、字符集含 HTML meta 回退）
      → `convert.ts`（深度检查、删几类标签与标记层面声明的隐藏、turndown + gfm，worker 内跑，见 5.12）
      → `fetch-tool.ts`（输出与上限）。fake-ip 报错的指引见 5.10；配置落点是 `config.json` 的
      `extensions["topos.web"]`（插件配置界面尚无这几项，见「后续」）
- [x] 5.4 服务商接口与注册表（`runtime.ts` 的 `SEARCH_PROVIDERS`，按 `topos.web.search.provider`
      选）；DeepSeek 服务商（`provider-deepseek.ts`：凭据来自绑定档案；端点由渠道 origin 推出，
      `topos.web.search.baseUrl` 可覆盖；结果块解析与引文关联；无结果块报错；每次请求一条
      `search-request` 审计）。**裁决**：渠道不是 DeepSeek 且无覆盖值时**不装** `web_search`，
      而不是装上再报错；design 里「needsConfig 写明只支持 DeepSeek」~~需要插件自定义 needsConfig
      的宿主口子，今天没有~~——**更正**：通用就绪口子 `declares.readiness` 已由
      `topos-plugin-readiness-status` 落地，本插件已接入，见 5.14
- [x] 5.5 `web_search`：参数校验、并发与取消（抛第一个错误）、轮流合并去重、输出渲染、30 秒超时
      **裁决**：两件工具的描述里不再写「只当资料不当指令」——那句只在结果前缀
      `untrustedContentNote()` 里说一次（原则 3），与 design §3.4 的描述原文不同
- [x] 5.6 审批：做不到「按插件放行」（core 不认识插件）。**裁决（评审后收窄）**：工具安全声明新增
      领域无关的 `networkAccess: 'read'`（「对 network 目标只做只读取用」，工具自报、core 不核实，
      只许与 core 同信任级的代码声明），经 `loop/pipeline.ts` → 闸门 → 策略。标准模式下只有
      「声明只读 + `network` 目标 + 无边界越界 + **有人值守**」按模式放行；未声明只读的 `network`
      目标照常询问；严格模式不变。**无人值守一律落回原有判定**：要么有任务预批准，要么
      `no-channel` 拒——而任务预批准（`isTaskPreapproved`）只按越界判，这两件工具没有越界，
      所以今天定时任务里它们实际上总是被拒（见「后续」）。两件 web 工具声明它，审批目标都是
      `network`（`web_search` 用搜索端点主机）。**网络拒绝规则改为按主机名匹配，含子域名，忽略
      协议与端口**（规则 `blocked.test` 命中 `http://a.blocked.test:8080`）；允许规则仍按精确目标，
      不顺带放行整个域名。用例 `topos-core/test/security/network-read-policy.test.ts`
- [x] 5.7 两个组合根装配（经发行清单）；没绑搜索档案时只装 `web_fetch`。验收：
      `topos-plugin-acceptance/test/{host/web-wire,cli/web-wiring}.test.ts`。审计事件三条落会话日志，
      类型是平台命名空间 `plugin.<pluginKey>.{fetch,search,search-request}`（`pluginEventType`），
      不是 design 写的 `topos.web.*`——统一插件边界之后扩展事件只许这个形状
- [x] 5.8 `@topos/skills` 删 `multi-search-engine`，`imported-files.json` 与两处列举用例同步，
      `topos-skill-catalog-refresh/tasks.md` 记一条；`topos-experts` 里专家包自带的同名副本是第三方
      素材，未动
- [x] 5.9 变异检验：去掉公网校验 → 10 条红（含内网 / 映射 / NAT64 / 字面量）；去掉固定地址 → 13 条红
      （含「DNS 重绑定」）；合并不去重 → 3 条红；去掉 hidden 判定 → 1 条红；去掉同源判定 → 1 条红；
      core 去掉网络读取放行 → 1 条红。均已逐字节还原

- [x] 5.10 系统代理（上线前提）：`system-proxy.ts` 在插件配置与环境变量都没给代理时读系统设置——
      macOS `scutil --proxy`，Windows `reg query HKCU\…\Internet Settings`，Linux 只认环境变量；
      子进程经注入的 runner，进程内缓存 30 秒。**优先级：插件配置 `topos.web.proxy` > 环境变量 >
      系统设置**，取第一个给出地址的来源，例外表不跨来源拼。PAC 不支持：只有 PAC 时 fake-ip 拦截
      与网络失败的报错写明「检测到自动代理配置脚本，暂不支持；请在插件配置中填写代理地址」。
      fake-ip 报错改为指向 `topos.web.proxy` 与 `allowFakeIp`。变异：去掉系统设置那一档 → 3 条红
- [x] 5.11 MCP 结果前缀（见 5.2）。变异：去掉前缀 → 4 条红
- [x] 5.12 评审修正一（`feat/web` 同分支）。HTML 转换不再卡主线程：解析前做一道便宜的初筛
      （线性扫描；`<div/>` 照样算打开，闭合标签只关栈里同名元素，多余的不减深度），解析后在 DOM
      上**迭代**量深度，两道都过才交给 turndown，整段转换在 worker 线程里跑、硬超时 10 秒——实测
      domino 解析两万层 `<div/>` 本身就要 13 秒以上，worker 不是可选项。代理路径也先本机解析，任一
      地址非公网即拒；`localhost` / `*.localhost` 一律拒；主机名去掉末尾点再判。搜索端点覆盖只收
      https，渠道不是 DeepSeek 时还要 `topos.web.search.allowNonDeepseekChannel: true`。NAT64 按前缀
      长度取内嵌地址（`64:ff9b::/96` 取末 32 位，`64:ff9b:1::/48` 按 RFC 6052 的 /48 位置跳过 u
      字节），其余 `rfc6052` 段判为非公网。`convert` 文件头改为如实描述（只删几类标签与标记层面
      声明的隐藏）。变异：转换改回同步 → 2 红；初筛对不同名闭合标签也减深度 → 1 红；代理路径去掉
      本机解析 → 4 红；无人值守也放行 → 1 红；不要求只读声明 → 2 红；拒绝规则改回精确比 → 1 红
- [x] 5.13 评审修正二。转换资源：送转换前截到 1 MB 并标 `truncated`；进程内信号量同时最多 2 个
      转换线程（等线程真的退出才放下一个）；线程堆上限 256 MB；接取消信号，取消即终止线程。
      产物路径用例 `test/convert-dist.test.ts`（现编 `dist` 再转、超时后再转）。worker 代码只用动态
      `import()`，开发环境需 Node ≥ 22.18（包内 README）。经代理且本机解析全是公网地址时，让代理
      CONNECT 到已校验的 IP，Host / SNI 用原主机名；design §3.5 改正与代码不一致的三处并加「代理
      路径的残余风险」。变异：去掉信号量 → 1 红；不先截断 → 1 红；代理路径不钉 IP → 2 红；NAT64 /48 取值偏一个字节 → 1 红（新增的 `64:ff9b:1:c000:1:100::` 那条，旧用例杀不死）

后续（本切片未做）：

- [x] 插件配置界面缺 `allowFakeIp`、搜索端点覆盖、代理地址（`topos.web.proxy`）三项，目前只能改
      `config.json` 的 `extensions["topos.web"]`；按 `control/rules/ux-design-workflow.md` 先出 UX 初稿再实现。
      `web_search` 结果卡片同样未做
      → 已实现（初稿经用户确认，2026-10-16），见 `openspec/changes/topos-web-config-ui/`；同一 change 按裁决 Q2
      让网页搜索也经代理
- [x] 5.14 就绪自报（`topos-plugin-readiness-status` 2.2，分支 `fix/web-followups`）：清单
      `declares.readiness.status = web.readiness`，`src/readiness.ts` 只读 `config.json`（模型文档 +
      `extensions["topos.web"]`），不发网络请求、不读系统代理。**裁决**：判据是 `runtime.ts` 新抽出的
      `searchServiceOf(binding, settings)`——工具贡献按它装不装 `web_search`，就绪自报按它答，两处同一个
      函数（端点推导 `deepSeekSearchEndpointOf` 改为同时给出推不出的原因）。分档：未指派档案 → 答就绪
      （平台已按模型槽生成「尚未指定『网页搜索』」，再说一遍是同一件事出现两次）；渠道不是 DeepSeek
      → 指向本插件「配置」里「网页搜索」改选 DeepSeek 渠道档案（核实过：卡片「配置」二级页今天只有
      模型一节，没有端点覆盖项）；端点覆盖不是 https、服务商名无效各一句，指向用户配置文件
      `config.json` 的 `topos.web.search.baseUrl` / `.provider`（界面没有这两项，见「后续」第一条）。
      三句都说明「抓取网页」不受影响。端点推导只吃档案（`SearchProviderEntry.endpoint(profile, …)`），
      就绪自报只把档案传进 `searchServiceOf`，密钥不进判据。用例 `test/readiness.test.ts` 7 条、
      `test/provider-deepseek.test.ts` 端点推导两条改为直接测原因分档；验收
      `topos-plugin-acceptance/test/host/web-readiness-wire.test.ts`（指派 DeepSeek 无提示 → 别的渠道
      出现且等于插件自报那句 → 改回消失）。变异：恒答就绪 → 2 红；未指派也提示 → 1 红；原因映射错
      → 1 红；推导把覆盖无效报成渠道不支持 → 2 红；`searchServiceOf` 推不出端点也当可用 → 3 红
      （装工具 1 + 就绪 2，证明两处共用）；清单去掉 `readiness` → 验收 1 红。均已逐字节还原
- [x] 5.15 NAT64 网络自定前缀（`src/nat64.ts`）：按 RFC 7050 解析 `ipv4only.arpa` 的 AAAA，在 RFC 6052
      六个嵌入位置（/32 /40 /48 /56 /64 /96，跳过 u 字节且要求它为 0）找 192.0.0.170 / .171 推出前缀；
      resolver 可注入（缺省 `dns.lookup` family 6，与抓取同一条解析路），2 秒超时，成功缓存 10 分钟、
      失败只记 30 秒，失败 / 超时 / 无 AAAA 静默回落空表（只剩两个固定前缀）。`routeFor` **按需**取：
      待判地址里有 IPv6 才探测（IPv4 字面量与只解析到 IPv4 的主机不多等一次 DNS），经
      `DialPolicy.nat64Prefixes` 交给 `classifyAddress`。**裁决（防旁路）**：推出的前缀**只用于更严**——
      落在里面的地址照常判一次、再按内嵌 IPv4 判一次，取更严；它不参与「还原后放行」（那只给两个固定
      前缀）。于是被攻击者控制的 DNS 把任意段答成前缀，最多让那一段部分地址多被拒；代价是 ULA 等非
      全球单播的自定前缀下，合成地址仍按原样被拒（与改动前一致，不放宽）。用例 `test/nat64.test.ts`
      12 条。变异：去掉更严判定 → 3 红；改成按内嵌地址放行 → 1 红（攻击者前缀那条）；选路从不探测
      → 3 红；每次都探测 → 1 红；不查 u 字节 → 1 红；不缓存 → 1 红；缓存永不过期 → 1 红；失败也按
      10 分钟缓存 → 1 红。均已还原
- [x] 5.16 代理例外表 CIDR（`src/no-proxy-cidr.ts`，接进 `route.ts` 的 `noProxyMatches`）：IPv4 CIDR
      含 macOS 缩写段（`169.254/16`、`10/8` 右侧补零）、IPv6 CIDR（方括号可有可无），IPv4 映射的 IPv6
      字面量按内嵌地址对 IPv4 CIDR；只对 IP 字面量主机生效，域名不为此解析；写坏的条目（段 / 前缀越界、
      非数字）不当 CIDR，交回主机名规则。**坑**：缩写段不能直接交给 `ipaddr.js`，它按 `inet_aton` 把
      `169.254` 读成 `169.0.0.254`；主机串同理只认规范点分四段。用例 `test/no-proxy-cidr.test.ts` 6 条
      （判据落在 `proxyFor`）。变异：例外表不看 CIDR → 4 红；缩写段交给 `ipaddr` 解析 → 1 红；主机串
      宽松解析 → 1 红。均已还原
- [x] 5.17 IPv4 兼容写法旁路（分支 `fix/web-ipv4-compatible`）：已废弃的 `::a.b.c.d`（`::/96`）在
      `ipaddr.js` 里不属于任何特殊段、`range()` 答 `unicast`，于是 `::7f00:1`（WHATWG 把
      `[::127.0.0.1]` 规范化成它）、`::a9fe:a9fe`（元数据地址）被当公网放行，`web_fetch` 可借此绕过
      回环 / 内网 / 元数据拦截。**裁决：整段拒，且把规则立成「未还原成 IPv4 的 IPv6 只认全球单播段
      2000::/3」**（`validate.ts` 的 `GLOBAL_UNICAST_V6`，接在 `verdictOf`），不只给 `::/96` 打补丁。
      理由：①不选「按内嵌 IPv4 再判」——IPv4 兼容写法已被 RFC 4291 §2.5.5.1 废弃，正当公网服务不会
      用它；还原后放行 `::808:808` 只会多一条要维护的旁路，而这个地址在各系统上到底连到哪里依实现
      而定，不值得为它去推演；②`ipaddr.js` 把一切不认识的段叫 `unicast`，`::/8` 里 `::/96` 以外的
      部分（如 `::1:0:0`）与未分配的 `4000::/2`、`e000::/4` 同样会被放行——白名单比逐段黑名单少一类
      「库没列出来」的漏洞；③不误伤：IANA IPv6 地址空间登记表里分配出去的全球单播全部在 2000::/3 内
      （RFC 4291 §2.4 只说「其余皆全球单播」，2000::/3 这个边界出自 IANA 登记表），两端
      （`2000::1`、`3fff:ffff::1`）与常见公网地址有用例钉着放行。IPv4 映射与两个 NAT64 固定前缀在
      `verdictOf` 之前已还原成 IPv4，不受这条影响。
      **点分写法的坑（独立评审发现）**：Node 的 `dns.lookup` 把 `::/96` 写成点分（`::808:808` →
      `::8.8.8.8`，经 `net.SocketAddress` 实测），而 `ipaddr.js` 2.5.0 把 `::a.b.c.d` 误读成 IPv4 映射
      `::ffff:a.b.c.d`——只加 2000::/3 时，解析结果 `::8.8.8.8` 被当映射地址还原成 8.8.8.8 放行（内嵌内网
      的仍被拒，不构成 SSRF，但「整段拒」在 DNS 路径上不成立）。修法：`classifyAddress` 对 IPv6 串先经
      WHATWG URL 规范化（`parseAddress`）再交给 `ipaddr.IPv6.parse`；规范化失败按拒绝处理。字面量路径
      本来就经 WHATWG 规范化，不受影响。
      **其余内嵌 IPv4 形式逐一核对（结论）**：IPv4 映射 `::ffff:0:0/96`——已覆盖，按内嵌地址判（既有）；
      IPv4 转换 `::ffff:0:0:0/96`（RFC 2765 / 6145）——`ipaddr.js` 归 `rfc6145`，整段拒（既有，补用例）；
      6to4 `2002::/16`——归 `6to4`，整段拒（既有，补用例；RFC 7526 废弃的是 192.88.99.0/24 任播中继，
      不是地址本身，所以这是接受极少量误伤的取舍）；
      Teredo `2001::/32`——归 `teredo`，整段拒（既有，补用例；同为接受极少量误伤）；NAT64 `64:ff9b::/96`、`64:ff9b:1::/48`
      与探测到的自定前缀——已覆盖（5.12、5.15）；其余 `rfc6052` 段整段拒（既有）。**不处理**：ISATAP
      （接口标识 `0:5efe:a.b.c.d` / `200:5efe:a.b.c.d`，挂在任意全球前缀下；链路本地的 `fe80::5efe:…`
      已按链路本地拒）——若攻击者用的正是本站的全球前缀，报文会到本站 ISATAP 路由器再解封装进内网，
      但这与「内网主机本身持有全球 IPv6 地址」是同一类，按地址判定本来就挡不住；按接口标识拒还会误伤
      恰好长成这样的正当地址。
      **两条路径都覆盖**：字面量、直连解析结果、走代理前的本机解析结果都经 `classifyAddress`；
      `test/route.test.ts`「IPv4 兼容地址 %s：字面量、直连解析、代理前解析三条路都拒」逐条走四格
      （字面量直连 / 字面量配代理 / 解析直连 / 解析配代理）。判定层用例在 `test/validate.test.ts`
      「IPv4 兼容写法（::/96）整段拒」「点分写法的 IPv4 兼容地址与十六进制写法同判」「全球单播段
      （2000::/3）以外……一律拒」「其余内嵌 IPv4 的形式」；选路用例含解析结果为 `::8.8.8.8` 的一格。
      变异：去掉 2000::/3 判定 → 4 红；段收窄成 `2000::/4` → 1 红（`3fff:ffff::1` 放行那条）；段放宽成
      `2000::/2`（按掩码即 `::/2`，含 `::/8`）→ 4 红；判定误挂到 IPv4 → 13 红；`routeFor` 跳过字面量
      判定 → 3 红；代理前不判解析结果 → 5 红（以上为加点分用例之前的计数，评审独立复现一致）；去掉
      规范化、直接 `ipaddr.parse` → 2 红（点分判定那条与选路 `::8.8.8.8` 那格）。均已逐字节还原。
      未改：`no-proxy-cidr.ts` 对字面量主机也用 `ipaddr.js`，但它只决定是否绕过代理，不是公网判定，
      且主机串来自已经 WHATWG 规范化的 URL
- 变异检验期间 `convert.test.ts` 的「超大页先截到上限再转」偶发超时（机器负载均值 > 100，1 MB 转换
  贴着 10 秒硬超时，见下方第六条），单独跑稳定通过，与本切片无关
- 代理路径的残余风险（design §3.5「代理路径的残余风险」）：fake-ip 环境下本机解析形同虚设，经代理
  仍可到达内网与代理所在机器的 127.0.0.1；本机解析失败即交给代理，可被对两边分别作答的 DNS 利用；
  交给代理解析时两次解析之间可重绑定。只能靠代理自身规则
- [x] 定时任务在标准模式下用不了网页工具：任务预批准是 `allowedViolations: []`，而
      `isTaskPreapproved` 要求有越界才判得出，这两件工具没有越界，无人值守时一律 `no-channel` 拒。
      方向：定时任务的预批准增加「只读网络取用」一类
      → 用户裁决（2026-10-16）按任务勾选放开，设计与 UX 初稿见 `openspec/changes/topos-automation-network-read/`
      （已经用户确认（2026-10-16））。**已由该 change 实现**：任务开启「允许读取网页」后，预批准带
      `networkAccess: 'read'`，标准模式下声明只读的网络取用无人值守放行，来源 `task-preapproval`
- 转换对大量平级兄弟节点是平方复杂度（turndown 逐个拼接输出）：1 MB 全是平级 `<p>` 实测约 9 秒，
  贴着 10 秒硬超时；常见结构的 1 MB 页面约 1.3 秒
- [x] T2 铺设性能复核（2026-10-16）：交接时的「每个插件连同运行时依赖复制一遍」前提
      已不符合当前 `stageGraph`：相同来源经 canonical 顶层落点复用。真实 desktop 清单计得
      351 个落点、304 个不同来源；额外 47 个为非 canonical 落点，具体成因待细分。本机分段计时：生成约
      0.41 秒、插件包复制约 1.29 秒、依赖图约 0.30 秒、依赖复制约 2.79 秒。
      尝试在重复来源间硬链接，真实铺设反而从约 5.92 秒增至 6.27–10.77 秒，已撤回；
      不把负优化带进产线。补一条双消费者共享依赖只复制一次的用例；`control-contract`
      超时由 90 秒收至 60 秒（2026-10-17 返工：空闲时约 15–19 秒，门禁并行时曾约 28 秒，高负载时可能翻倍）。完整用例本机三次约 14.79、16.77、18.60 秒（后两次为此前版本）；
      R2 返工后本机直接用例两次分别约 20.65 秒、42.19 秒（后一次与其他开发任务并行，非受控压力基准），均在 60 秒内。
      本机对拍记录：产物 20,585 个文件的路径和 SHA-256 与原铺设逐项相同，catalog JSON 逐字节相同。
      R2 超时参数接线变异：把显式超时暂改为 1 毫秒，`control-contract` 1 条超时变红；随后 `cmp` 逐字节还原，SHA-256 为 `1f7f280c5689fe76353b6d9edb2407c49be2b9eab9158a7b369e9096bb89ce58`。
      变异：禁用 canonical 顶层落点，新用例 1 红；`cmp` 与 SHA-256
      （`f15dfbf5e4dafe95c7a687fe9a3a3f880d5a420ca0852ee9b94742b0ddb42563`）确认实现还原。
      清单继续增长仍需监控，本轮没有产线加速改动。
- [x] 大量平级节点的 HTML 转换性能（T1，#287 返工，2026-10-17）：根因是 Turndown 7.2.4
      `process` 每处理一个兄弟节点就用 `join` 重读累计输出的末尾，V8 下呈超线性；诊断实验见
      `/private/tmp/r1-diagnosis-2026-10-17.md`。先核对上游仍未合并的
      [Turndown #536](https://github.com/mixmark-io/turndown/pull/536)，再用 `pnpm patch`
      仅修 worker 实际加载的 `lib/turndown.cjs.js`：片段存数组，按原规则取前后连续换行数的
      `max`，只修剪末尾片段，最终拼接一次；`postProcess` 保留原状。补丁首部注明原因和上游出处。
      原插件的 `convertFlatParagraphs` 旁路已删除，所有形状走同一条转换路径。
      `pnpm -r why turndown` 表明生产依赖只有 `@topos/plugin-web → turndown 7.2.4`；
      `@topos/plugin-acceptance` 仅通过 web 插件的开发依赖间接持有。
      同机 Node 24.21.0 依次用生产 `convertHtml` 跑原版和补丁版，输入 DOM 建树包含在计时内；
      测量时 R2 推送门禁并行运行，仅作诊断观察，不是测试阈值。原版→补丁版：
      `<ul><li>x</li>` × 100000 为 10040→638 ms、Markdown 599999 字符；
      `<p>x</p>` × 131072 为 10256→765 ms、393214 字符；
      `<p><b>x</b></p>` × 70000 为 4116→816 ms、489998 字符；
      `<div>x</div>` × 85000 为 2705→642 ms、254998 字符。四组 Markdown 长度及 SHA-256 均相同。
      `test/convert-equivalence.json` 是未打补丁的生产 `convertHtml` 固化的 14 组逐字节基准；
      `test/convert-equivalence.test.ts` 覆盖纯文本、行内元素、div、列表、嵌套列表、pre、table、
      blockquote、段间空白、`&nbsp;`、转义、首尾换行、连续空替换和跨片段换行。测试不复制
      `createConverter` 配置。`test/convert-complexity.test.ts` 从实际解析的 CJS 产物临时插桩，
      统计进入旧 `join` 的累计字符串长度；四形状均要求线性上界，不用墙钟断言。
      `test/convert.test.ts` 保留 1 MB 正式 worker 用例，只断言非超时占位串及正文长度。
      四项手工变异运行后 `cmp` 为 0，补丁产物恢复的 SHA-256 均为
      `2e733b7f1e1fa21a5e1b1609ffd21a14722d63bd5101fc5526188d69dc32d3ad`。
      `process` 改回原版逐次 `join`：`test/convert-complexity.test.ts` 红 1 条；
      分隔符 `Math.max` 改为 `Math.min`：`test/convert-equivalence.test.ts` 红 7 条；
      不统计当前输出末尾换行：`test/convert-equivalence.test.ts` 红 5 条；
      撤掉 `patchedDependencies` 并冻结重装：`test/convert-complexity.test.ts` 红 1 条。
      以上路径都接在 `pnpm --filter @topos/plugin-web exec vitest run` 后。第四项恢复
      `package.json`、锁文件并再次冻结安装后，两文件 `cmp` 均为 0；补丁文件 SHA-256
      与锁文件 patch hash 同为 `dc68d6c288f505aaa27da7de9f19b66c118b7c14a88eacb82dbe471fbd5bda48`。
- 插件目录铺设（staging）要把每个插件连同运行时依赖复制一遍，耗时随发行清单增长；加入本插件后
  验收包 `control-contract` 用例实测约 28 秒，已把超时调到 90 秒，根治要靠铺设复用或硬链接

## 6. 识图快链路（`@topos/plugin-image-understanding`、core `Read`）

- [x] 6.1 `image_describe` 多图入参；结果按序号拆回。`paths`（1–6，`path` 仍收）；缺省原图按序作多分片
      一次请求，合计超 20 MiB 才退回联系表（`pngjs` + `jpeg-js`，纯 JS），两条路都有总量上限。
      裁决见 `topos-read-image-block/design.md` §2
- [x] 6.2 `Read` 对图片：主模型 `inputModalities` 含 `image` 时返回图像块。核实结果：`ToolResult`
      只有文本 `output` + 附件定位符，OpenAI 请求装配丢弃一切 `blob` 块，档案模态运行时无人读——
      于是做成「`tool.result` 附件加 `modelVisible`（协议次版本 1）→ 投影成 `blob` 块 → 循环按定位符
      取字节 → 请求装配放进紧跟这批 `tool` 消息的 `user` 消息」，不加事件也不加块种类。
      裁决见 `topos-read-image-block/design.md` §1
- [x] 6.3 删「这是你自己看不到图片时唯一的路」（`describe.ts` 描述重写，`no-prompt-section.test.ts` 钉「不含唯一」）

## 7. 验收

- [ ] 7.1 用报告里同一份技能、同一道题、同一个 MaaS 档案重跑，记录 design §五的五项指标
- [ ] 7.2 结果写进下方「验收记录」

## 验收记录

（待填：日期、系统提示词字符数、步数、时长、搜索与识图耗时）

- **2026-10-15，MCP 按需加载（4.9）**：报告里那台 Notion 服务器不在本机，用同形状的假服务器
  复现——49 件工具、每件描述 4,096 字符、三个入参的 schema（脚本 `assets/mcp-tool-budget.mjs`，可复跑）。
  工具定义按 `{name, description, input_schema}` 序列化后的总量：**eager 215,992 字符
  （UTF-8 618,626 字节），deferred 1,186 字符（1,380 字节）**，即一台服务器从 21.6 万字符降到
  1.2 千字符；描述本身 4,108 → 671 字符（49 行名字索引 + 一句用法）。design §五「工具定义
  ≤ 5 万字符」这一项在 Notion 那一格上已经满足，其余四项待 7.1 重跑。

## 已知口子

- **`workflow_start` 描述无条件承诺「[专家:x] 的步骤交给专家 x 执行」**：在没有子代理执行环境的运行里（团队成员的派生运行会删掉子代理配置键），执行体以「本次运行没有可用的专家执行环境」失败，该步落 failed。影响面小（成员通常不起流程），描述暂不按装配条件拆；若要拆，`workflow_start` 描述按子代理插件在场与否出两段。
- ~~**独立评审留下的后续项**（2026-10-15）~~（全部已处理）：词表多份拷贝、只读回执与 41 节重复、
  两层截断附注、只读交付无用例四项在 `fix/core-followups` 处理，裁决见「3.1 补记」；子运行残留
  `SUBAGENT_CONFIG_KEY` 与 `team-dispatch-prompt.test.ts` 的文案断言见 `topos-derived-run-projection`。
- **只读主运行没有交付落点**（`fix/core-followups` 补用例时撞出）：交付落点
  （`artifactRunContribution` 的 `delegatedWritableRootDirnames`）只经
  `delegatedWritableRootsByMode` 交给**派生运行**；主运行的 `extraWritableRoots` 只有
  `defaultWritableRootsFor`（非 Windows 是整个主目录，Windows 为空），无人值守时
  `narrowPolicyForUnattended` 又把主目录收掉。于是 **Windows 上的只读主运行、以及无人值守的只读
  主运行（自动化缺省就是只读）里 `artifact_publish` 回 `path-outside-workspace`**，62 节「不受只读
  运行的写入限制」与 58 节「缺省只读模式下可写入的只有产物」在这两格不成立。修法方向：两个组合根
  给主运行的 `extraWritableRoots` 并上 `derivedWritableRoots.readOnly`、同时填
  `workspaceConstrainedWritableRoots`（收窄会保留它们）；`materializePluginRunPlatformNeeds` 的
  `required` 只看派生运行，主运行要无条件算落点。由 `openspec/changes/topos-readonly-write-boundary/` 诊断修复；验收包有一条 `it.fails` 等着它。
- **只读运行的 shell 能写整个主目录**（同上撞出，未修）：`writableRootsFor` 对 `read-only` 只是
  `byMode` 为空，`extraWritableRoots` 照加；两个组合根给主运行的额外根是整个主目录（非 Windows），
  工作区通常在主目录里——于是交互档只读运行里，沙箱放行 shell 写工作区，只有 `Write` / `Edit`
  被 `guardWriteMode` 拦。41 节「shell 里的重定向……同样写不进去」在这一格不成立。由 `openspec/changes/topos-readonly-write-boundary/` 修复（只读档
  不再并主目录）。
- ~~**团长派出的子代理子运行会继承团队标志与团队配置键**~~（已修：core 给派生运行一个领域无关的
  投影口 `projectDerivedRunConfig`，团队在运行附件里挂投影器把自己的两个配置键与四枚角色标志从
  非成员的派生运行上摘掉；装配矩阵的子代理角色按父运行单人 / 团长建模。裁决见
  `openspec/changes/topos-derived-run-projection`）。
- **装配矩阵是静态建模**：`child.ts` / `member.ts` 的标志覆盖规则抄在用例里，改了那两处
  代码要同步改矩阵；真装配版（每格一套会话状态 + 各插件 dist）没做。
- **成员的工作项节只在白名单覆盖整套 `work_*` 时渲染**：节的粒度是插件级，部分白名单
  下节里仍会点到成员没有的工具，所以宁可不渲染；部分白名单的成员只靠工具描述。

- **顺带发现、本轮不修的代码缺口**（各自另起 change）：`automation_update` 传
  `workspaceId: null` 可清空必填项；~~`team_create` 不查重直接覆写~~（已修：重名拒绝，64 节合并为
  「同名的专家与团队都不许覆盖」）。
- [x] **工作项闸门三处缺口**（2026-10-15，分支 `fix/work-gates`）：
  - **需审批项直达 `done`**：`gates.ts` 的 `settleProblem` 加审批一格，判据仍是
    `approvalMissing` 一处；从 `in_progress` 收尾不判（进入时已过闸，否则执行体每次收尾都被挡），
    待办 / 未登记审批的受阻 / 建项即 `done` 一律拒，回执点名 `work_update` +
    `blockReason=awaiting-approval:<审批标识>`。51 节与 `workflow_start` 描述同步成「开工或完成」。
    行为变化如实记：**受阻（非审批原因，如等用户、等配额）→ `done` 现在也要先登记审批**，
    此前这条路直接放行。
  - **`approvalNeededFor` 删除，不接线**：它自带一份「哪些跳变要审批」的判定
    （`approvalTarget`），漏的正是 `pending → done`——和施加路径同一个洞的第二份拷贝。
    产线没有「动手前预问」的消费者（审批由模型经 `work_update` 登记），接上只会让两份判据
    继续并存；删掉后唯一判据是 `approvalMissing`，两档共用。
  - **流程 `[专家:x]` 步骤**：停滞的真实路径不是 `unregistered`——子代理插件**登记了**该派发键，
    但 `start` 一调就抛，派发层报 `start-failed`、通用回滚把该步落成 `failed`（验收用例对旧实现
    实测复现）。修法是让子代理插件的执行体真的接手：`adopt.ts` 先解析专家、过同一道派发确认闸，
    再由账本 `adopt` 起专家（重读权威状态，等确认期间被取消 / 重开则不派）；收尾、中断、等待、
    报告投递与 `subagent_start` 同一本账。没改成「实例化时落成别的形态」：子代理插件此前不登记
    的理由只是「`subagent_start` 的项建出来就在跑」，那条由 `dispatch.ts`「建项不派」守着，与接手
    推进进来的项不冲突。
  - **带子步骤的 `[专家:x]` 步骤在解析时拒绝**（已裁决并已修）：专家交回的是一份结论，
    不是一棵子树——子步骤由主会话执行，专家收尾写 `done` 会被 `open-children` 拒、该步停在
    进行中。拒在 `parse.ts`（`workflow_start`、清单、命令行都经它），回执说哪一步、为什么不行、
    怎么改（子步骤上移成同级，或去掉 `[专家]` 标记）。
    兼容代价：已有的这种旧模板会**从流程名单上消失、只留一条诊断**（`node/source.ts` 逐份
    整份解析，不可用的一份进诊断不上榜），`workflow_start` 照名字调它拿到同一句拒绝。
  - **`retry_of` 只重发 `subagent_start` 派出的记录**（父项是子代理容器）：指向流程步骤或
    任何容器外的项一律拒，回执给出路「`work_update` 带 `reopen=true` 重开，再推进即重新派给
    专家」。重开路径**不计** `retry_of` 的两次上限——每次推进都过派发确认闸，用户在场。
    出路写在 `retry_of` 被拒与接手路径确认被拒两处回执里（改 `detail` 后重开再推进）；60 节不点名
    子运行里可能不存在的 `work_update` / `retry_of`（装配矩阵拦下过）。
  - **专家拿到完整任务说明**：`parse.ts` 保留每步标题下的正文（`WorkflowStep.body`），
    `instantiate.ts` 写进工作项 `detail`，正文为空不设；接手器把标题 + `detail` 交给专家。
  - 未做：`work_update` 回执带上派发结局（起没起来、被拒原因）。派发在存储包装层里发生，
    回执要从包装层把结局一路带回工具面，改动面大；今天模型从下一步注入的工作项视图里读到
    该步已 `failed` 与原因。另起。
- **PPTX → PNG 渲染工具**：移交 `openspec/changes/topos-office-render`（`render_document` +
  产线 Office 预览转换器；只探测本机已装的 LibreOffice，未安装时工具不装、原因在「插件」页卡片上）。
- **`web_search` 的 DeepSeek 服务商是「模型替你搜」**：有费用与约 7 秒时延。接结构化
  搜索 API 是后续工作，服务商接口已为此预留。
- **`web_search` 界面卡片没做**：首轮走通用工具结果渲染。
- **MCP 延迟加载的入口工具本身也占工具表**：服务器很多时仍有体量；按服务器分组折叠是
  后续工作。
- ~~**白名单别名把「一件工具」放宽成「整台服务器」**~~ **已收窄**（2026-10-15）：`Tool` 加可选
  `narrowTo(aliases)`，`instantiateExpertTools` 只命中部分别名时调用它；入口按命中集合重造（索引、
  describe、call、审批目标同收窄），真名或全部别名（含通配）仍拿原件；成员表外与缺 `tool` 的 `call` 经 `Tool.precheck` 在审批前失败。裁决与否决的方向见
  `openspec/changes/topos-mcp-alias-narrow/proposal.md`。
  **2026-10-16 回收进插件**：别名与收窄从 core / plugin-runtime 删除，由 MCP 插件按
  `expertToolNames()` 自己裁，见 `openspec/changes/topos-mcp-whitelist-in-plugin/proposal.md`。
