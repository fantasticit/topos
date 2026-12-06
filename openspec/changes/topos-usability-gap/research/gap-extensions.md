# 扩展能力与产物：Topos vs Cindy 差距（只读调研，2026-12-05）

路径约定：`T/` = `/Users/custw/Documents/code/topos/packages/`；`C/` = `/private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy/apps/desktop/src/`。
全部结论来自静态读码，没有真机运行。引擎会话（本机 Claude Code / Codex）至今没有真实跑通一轮（见 memory `engine-round-status`），凡是“引擎会话里会怎样”的判断都只到代码层。

按用户体感影响排序：

---

## 1. 浏览器操作默认关闭；用的是独立资料目录，没有用户的登录态；只自动认 Chrome / Chromium

判定：明显差

用户体感后果：新用户让它“去某网站查一下或者操作一下”，要么没有这个工具（插件默认关闭），要么开出一个全新的、什么都没登录的 Chrome 窗口，需要登录的站点全部卡在登录页。用 Edge、Brave 或 Arc 的用户会看到“未检测到浏览器”，只能自己去填路径。

Cindy 做法 + 证据：浏览器是内置能力，有三个后端：侧栏 webview（`C/main/mcp-integrations/browser-backend/rsb-webview-backend.ts:1-20`）、托管专用浏览器加真实资料快照（`C/main/mcp-integrations/browser-real-profile/index.ts:1-25`，会列出本机已装的 Chromium 系浏览器并识别系统默认浏览器）、通过随包扩展接管用户自己的 Chrome / Edge 并沿用登录态（`C/main/mcp-integrations/browser-backend/user-browser-backend.ts:1-17`）。

Topos 现状 + 证据：`T/topos-plugin-browser-automation/package.json:74` 写的是 `"defaultEnabled": false`。驱动层是 `chromium.launchPersistentContext(input.profileDir, …)`，用插件自己的资料目录（`T/topos-plugin-browser-automation/src/kernel/playwright-driver.ts:242`）。候选浏览器只列 Chrome 和 Chromium，代码注释原文是“Edge / Brave 等没有依据，不列入”（`src/locate.ts:10-11`）。

改进方向：默认启用；自动探测 Edge、Brave 等 Chromium 系浏览器；再加一条“沿用我的浏览器登录态”的后端（导入资料快照，或者走扩展）。

## 2. 智能体操作浏览器时，用户在应用里看不到，模型也看不到页面（没有截图）

判定：缺失

用户体感后果：智能体在应用外的另一个窗口里点来点去，对话里只有一行行工具调用记录。页面要靠视觉判断的时候（验证码、图表、布局错乱），模型只能读文字快照，于是猜错、反复重试。右侧面板的“浏览器”页签和智能体操作的不是同一个浏览器，而且很多站点不允许被 iframe 嵌入，打开就失败。

Cindy 做法 + 证据：智能体直接驱动右侧栏里的 webview 页签，用户在应用里实时看到它在做什么（`C/main/mcp-integrations/browser-backend/rsb-webview-backend.ts:2-12`，`C/renderer/features/right-sidebar/plugins/web-browser`）。动作集里有 screenshot、pdf、console、evaluate、dialog、drag（`C/../../../packages/browser-control-runtime/src`，用 grep 统计动作名得到）。

Topos 现状 + 证据：动作只有 open、navigate、tabs、close、snapshot、act、read、wait、upload、handoff（`T/topos-plugin-browser-automation/src/tool/input.ts:45-71`）。act 的子步骤是 click、type、press、select、hover、scroll、upload（`src/kernel/types.ts:101-112`）。插件里 grep `screenshot` 零命中。右侧面板的浏览器页签是带 sandbox 的 `<iframe>`，5 秒超时判失败（`T/topos-app/src/features/conversation/ui/preview/PagePreviewPane.tsx:18,134`），只在用户自己输入地址时出现（`T/topos-app/src/app/composition/ConversationInspector.tsx:339-351`），和浏览器自动化插件没有任何连接。

改进方向：先补 screenshot 动作，以图片结果返回给模型；再把智能体当前操作的页面镜像进右侧浏览器页签（至少给实时截图流），让用户在应用里就能看到、也能接管。

## 3. “个性化”里的默认工作指令与回答语言，不会进入本机引擎会话

判定：有但明显差（按代码静态追踪，未真机验证）

用户体感后果：用户在 设置 → 个性化 写了“用中文回答、先给结论”，在 Claude Code / Codex 会话里完全不生效，只有内置模型的会话认。用户会觉得设置是摆设。

Cindy 做法 + 证据：个性化的 `userPrompt` 是宿主级设置，存在 maker 的应用偏好里（`C/main/host-settings/personalization.ts:33-73`），由驱动引擎的 maker 统一读取。注入到各引擎系统提示的具体位置**未逐行确认**。

Topos 现状 + 证据：偏好文本只做成提示词变量 `userTaskPreferences`（`T/topos-host/src/task-preferences.ts:75-96`），只在平台自己的 agent 运行接线里注入（`T/topos-host/src/preference-run-wiring.ts:13-27`，调用方只有 `run-wiring.ts:393`）。引擎会话交接只带人格和插件上下文（`T/topos-host/src/session-input-claim.ts:158-160`）。引擎侧的 `instructions` 只取人格（`T/topos-plugin-local-engines/src/provider-execution.ts:40`），Claude 追加到 `systemPrompt.append`（`providers/claude-session.ts:169`），Codex 传成 `developerInstructions`（`providers/codex-params.ts:196`）。全仓 grep `userTaskPreferences` / `taskPreferenceText`，在引擎插件里零命中。

改进方向：把偏好文本当作一份 session-context（或者并进 instructions）交给引擎会话。记忆召回已经走了这条路，可以照着接。

## 4. 用户本机已经配好的 Claude Code MCP 服务器，在 Topos 的引擎会话里被屏蔽；也没有“从其它工具一键导入”

判定：有但明显差

用户体感后果：用户在 Claude Code 里配好的 MCP（`~/.claude.json`、项目 `.mcp.json`），在 Topos 里用 Claude 引擎时全部消失，只能打开那份 JSON 自己复制粘贴进 Topos。

Cindy 做法 + 证据：引擎原生配置照常加载。Cindy 自己加的服务和 Claude 原生配置撞名时，弹提示让用户选“Cindy / Claude / 两者都要”（`C/renderer/components/settings/McpDuplicateNotice.tsx:12-37`，`C/main/maker-host/mcpDuplicatePreferencesCore.ts:40`）。Cindy 只在额度查询的一次性调用里用 `--strict-mcp-config`（`C/main/maker-host/claude-native-cli.ts:378-385`）。

Topos 现状 + 证据：一旦挂上工具桥，就设 `strictMcpConfig: true`（`T/topos-plugin-local-engines/src/providers/claude-session.ts:185-190`），这个选项会忽略用户自己的 MCP 配置。Codex 侧用 `mcp_servers` 覆盖写入（`providers/codex-params.ts:130-142`），用户原有的服务能不能保留**未确认**。导入只支持粘贴 `{"mcpServers": …}`（`T/topos-plugin-mcp/src/import.ts:22-30`，`surface/ui/McpImporter.tsx:93-98`）。插件里 grep `claude_desktop_config`、`.cursor/mcp`、`.claude.json` 零命中。

改进方向：在 MCP 页加“从 Claude Code / Claude Desktop / Cursor / Codex 导入”，自动读出各家配置让用户勾选；或者引擎会话不再用 strict 模式，改为同名去重。

## 5. 技能分成两套目录，互相看不见

判定：有但明显差

用户体感后果：用户在 `~/.claude/skills`、`~/.agents/skills` 里已有的技能，不出现在 Topos 的“技能”页，也不在 `/` 补全里。反过来，Topos 装的技能放在 `<home>/users/<uid>/skills`，用户在 Claude Code 里直接用也找不到。用户会以为技能没装上。

Cindy 做法 + 证据：技能页直接消费引擎自己的定制项发现结果（Claude Code 的全局与项目范围），所以盘上已有的技能自动出现（`C/main/skillhub/scanner.ts:6-18`）。技能装到项目的 `.agents/skills/<name>`（`C/renderer/features/skillhub/lib/installTargetPaths.ts:31-35`）。同名技能在多个位置时都保留，用户可以切换（`C/renderer/features/skillhub/components/MarketLocalSkills.tsx:11-28`）。

Topos 现状 + 证据：技能目录是插件私有的 `<dataDir>/skills`（`T/topos-plugin-skill/src/user-skills.ts:2-5`）和工作区 `skills/`（`src/source.ts:1-3,21-22`）。插件里没有扫描 `~/.claude`、`~/.agents` 的代码（只在注释里提到它们是“错误落点”，`src/install.ts:15`）。对话里用 `/` 触发技能本身可用：`package.json` 的 mentionSources 是 `trigger: "slash"`，`src/external-input.ts:12-48` 会把引用改写成技能文件路径。

改进方向：把 `~/.claude/skills`、`~/.agents/skills` 和项目里的 `.agents/skills`、`.claude/skills` 作为只读来源并进技能列表，和 `/` 补全共用一份数据。

## 6. MCP 卡片的连接状态不持久，运行时失败不会回写到卡片

判定：有但差（Topos 在 stdio 支持、JSON 导入、连接测试和工具清单上比 Cindy 强）

用户体感后果：重开设置页后每张卡都是“尚未验证”。某个服务在对话中途连不上时，只在对话里出一条警告，设置页仍显示“已启用”，用户不知道该修哪个。

Cindy 做法 + 证据：自定义 MCP 只支持远程 http/sse，没有连接测试（`C/renderer/components/settings/McpServerDialog.tsx:4-11,98`）。这一项 Cindy 并不强，列出来只是因为 Topos 自己的短板。

Topos 现状 + 证据：测试结果只存在组件 state 里（`T/topos-plugin-mcp/src/surface/ui/McpCenter.tsx:73,105,203`）。卡片状态只有启用和未启用两档（`surface/ui/McpServerCard.tsx:112-114,238-246`）。运行时隔离只发一条对话提示，文字是“MCP 服务器 X 已隔离：…”（`src/run.ts:101-111`）。

改进方向：宿主记住每个服务最近一次的连接或运行时诊断，卡片直接显示“连接失败 · 原因 · 重试”。

## 7. 远程 MCP 不支持 SSE，通用远程服务也没有 OAuth

判定：有但差

用户体感后果：不少仍只提供 SSE 的服务直接导入失败。需要 OAuth 的官方远程 MCP，只有平台预置了连接器的那几家能用，其它只能手填 Bearer。

Cindy 做法 + 证据：自定义服务支持 http 和 sse 两种传输（`C/renderer/components/settings/McpServerDialog.tsx:98,261-271`）。OAuth 在 Cindy 自定义服务里同样只有 token；用户在引擎原生配置里加的 OAuth 服务由引擎自己处理（推断，未逐行确认）。

Topos 现状 + 证据：导入时 SSE 直接报错，提示“不支持已弃用的 HTTP+SSE 传输”（`T/topos-plugin-mcp/src/import.ts:60-63`）。HTTP 连接只支持静态 headers 和 bearer（`src/sdk-connection.ts:99-105`）。OAuth 只存在于连接器注册表（`src/connectors/registry.ts`），也就是预置连接器专用。

改进方向：补上 SSE 传输的兼容；通用 Streamable HTTP 服务接入 MCP 标准 OAuth 授权流程。

## 8. 文件预览缺表格和 Word，也没有“用默认应用打开”

判定：有但差（PPTX 预览 Topos 更好）

用户体感后果：智能体生成的 xlsx / docx 在应用里只显示“无法预览”，只能下载或打开所在文件夹，再自己双击，多了两步。

Cindy 做法 + 证据：工作目录浏览器有 `XlsxPreview.tsx`、`SpreadsheetTable.tsx`、`PdfPreview.tsx`、`DrawioPreview.tsx`，还有“用系统打开 / 系统快速预览”（`C/renderer/features/cc-agent/workdir-browse/OpenInSystemActions.tsx:1-20`）。主进程有 `C/main/spreadsheetPreview.ts`。

Topos 现状 + 证据：支持的预览类型是 `html | image | markdown | text | pdf | pptx | audio | video | degraded`（`T/topos-ui/src/shared/file-preview/model/file-preview.ts:15`）。预览栏只有下载、打开文件位置、关闭三个动作（`T/topos-ui/src/shared/file-preview/ui/FilePreviewPane.tsx:60,143-173`）。桌面端只有 `open_directory`，只能打开目录（`T/topos-desktop/src-tauri/src/file-dialogs.rs:89-107`）。

改进方向：加一个“用默认应用打开”的文件级动作；xlsx 和 csv 用表格渲染。

## 9. 浏览器每碰到一个新站点都要审批

判定：有但差（安全上更稳，体感更卡）

用户体感后果：一次跨三四个站点的调研任务，要连续点好几次“允许”。无人值守时会直接卡住。

Cindy 做法 + 证据：接管用户自己的浏览器时不设站点名单（文件头注释记录了 2026-10-30 的决定，`C/main/mcp-integrations/browser-backend/user-browser-backend.ts:13`）。

Topos 现状 + 证据：每次执行都按审批放行的 origin 收窄（`T/topos-plugin-browser-automation/src/tool/browser-tool.ts:238-245`），另有站点授权管理页 `src/surface/SiteGrants.tsx`。

改进方向：只读动作（open、snapshot、read）默认放行，写动作（act、upload）才按站点审批。

## 10. 定时任务：失败没有专门的系统通知，触发方式只有时间一种

判定：有但差（立即运行、运行记录、执行输出、错过次数留痕都有，和 Cindy 持平）

用户体感后果：应用在后台时，脚本类任务失败没有系统通知，要自己打开“运行记录”才知道。“有新 PR 时自动跑一次”这类事件触发做不到。

Cindy 做法 + 证据：任务失败时发系统通知，通知里带失败原因分类（`C/main/scheduler-host/notifier.desktop.ts:25-37`）。触发方式除定时外还有 GitHub / GitLab webhook 和插件事件（`C/renderer/features/scheduler/components/WebhookTriggerPanel.tsx`、`GithubItemFields.tsx`、`PluginEventSourceFields.tsx`）。

Topos 现状 + 证据：自动化插件里 grep `notification.deliver` 零命中。应用的系统通知只看会话状态跃迁，而且跳过“之前不存在”的会话（`T/topos-app/src/app/composition/notify-policy.ts:90-112`，`:98`）。所以自动化新建的会话第一次就直接失败、或者脚本类运行，是否会通知**未确认**，按代码推断不会。触发类型只有 `CalendarTrigger | IntervalTrigger | OnceTrigger`（`T/topos-plugin-automation/src/schedule.ts:121`）。“立即运行”和运行记录见 `src/surface/ui/AutomationPane.tsx:354,395-470`。

改进方向：运行结束是失败时，经平台通知原语发一条带原因的系统通知。事件触发留作后续。

## 11. 平台工具（MCP、浏览器、记忆）在引擎会话里能不能用，只到代码层，没有实测

判定：未确认

用户体感后果：如果工具桥实际没把这些工具交给引擎，第 1、2、4 条的问题会变成“完全不可用”。

Cindy 做法 + 证据：所有能力都以 MCP 工具注入每个引擎（`openspec/changes/topos-browser-automation/research/cindy-topos-gap.md:226` 的既有结论）。

Topos 现状 + 证据：工具桥已经接上。Claude 走 `claudeToolBridge(tools, turn.tools)`（`T/topos-plugin-local-engines/src/providers/claude-session.ts:280`，`claude-tools.ts:48-63`）。Codex 走 HTTP 端点（`providers/codex-params.ts:130-142`）。工具清单取自 `host.tools(session).list()`（`src/node/session-input/engine-tools.ts`）。但旧调研文档第 236 行仍写着“没有 `mcpServers`”，已经过时；两款引擎都没有真实跑通一轮。

改进方向：在真机上跑一轮，让引擎调用一个 MCP 工具和一次浏览器 open，把结果记成回执。

## 12. 本轮产出的文件与版本

判定：Topos 更好（附一个未确认的口子）

用户体感后果：正向。产物挂在产出它的那一轮下面，可以预览、定位，还有版本链。

Cindy 做法 + 证据：每轮结尾有“本轮产出文件”卡，来源是 Write、file-change 等工具记录，以及在本轮时间窗内由命令生成的文件；没有版本链（`C/renderer/components/chat/GeneratedFilesCard.tsx:3-31`）。

Topos 现状 + 证据：文件行进入转录，归属到产出它的那一轮，用 `replaces` 串成版本（`T/topos-app/src/features/conversation/model/transcript/transcript-file-block.ts:1-12`，`ui/transcript/FileShelf.tsx`）。引擎产出的文件经资料库插件入库并串版本（`T/topos-plugin-local-engines/src/file-library.ts:1-10`）。口子：文件来源取自工具入参里的路径（`src/tool-activity.ts:14,44`），shell 命令生成的文件会不会入库**未确认**。

改进方向：补上 shell 生成文件的捕获，方法是本轮时间窗内的 mtime 扫描，与 Cindy 相同。

## 13. 右侧面板（文件、终端、改动审查）

判定：基本持平；可定制性 Cindy 更好

用户体感后果：日常够用，但不能拖拽、分组或分屏。

Cindy 做法 + 证据：页签可以拖拽、分组、动态注册（`C/renderer/features/right-sidebar/TabDragController.tsx`、`tabGroups.ts`、`registry.ts`）。

Topos 现状 + 证据：固定页签：文件、插件页签（改动审查、团队、工作区命令终端）、浏览器、文件预览（`T/topos-app/src/app/composition/ConversationInspector.tsx:308-351`）。

改进方向：暂缓，优先处理上面几条。

## 14. 记忆

判定：Topos 持平或更好（没有深入对照 Cindy 的记忆实现）

Cindy 做法 + 证据：个性化设置页里有记忆开关，记作 `makerMemoryEnabled`（`C/main/host-settings/startup.ts:7`，`C/renderer/components/settings/PersonalizationSettings.settings-search.ts`）。

Topos 现状 + 证据：有记忆中心、提案审阅和召回（`T/topos-plugin-memory/src/surface/ui/MemoryCenter.tsx`）。召回经 session-context 贡献送进引擎会话（`src/plugin.ts:49`，`T/topos-host/src/session-input-claim.ts:159`）。

改进方向：无。

## 15. 技能市场、安装与对话内触发

判定：持平

Cindy 做法 + 证据：SkillHub 市场与发布（`C/renderer/features/skillhub/*`）；输入框里用 `/` 触发技能（`C/renderer/components/new-chat/ChatInput.tsx:4944-5009`）。

Topos 现状 + 证据：两个技能市场源 skillhub.cn 和 clawhub（`T/topos-plugin-skill/src/hub-sources.ts:17,24`）；支持 zip、tar 压缩包和文件夹导入（`src/surface/SkillImportDialog.tsx:93,157-163`）；对话内可用 `skill_install` 安装；`/` 触发（`package.json` mentionSources）。

改进方向：无（缺口见第 5 条）。

---

## 最该先修的 3 条

1. **浏览器能力（第 1、2 条合并）**：默认启用，补 screenshot，至少能自动发现 Edge 和 Brave，并提供沿用用户登录态的路径。这是“它能不能替我上网办事”的门槛，现在新用户第一次尝试几乎必然碰壁。
2. **让用户已有的配置在 Topos 里直接生效（第 4、5 条）**：引擎会话不再用 strict 屏蔽用户自己的 MCP，或者提供一键导入；技能列表并入 `~/.claude/skills` 与 `.agents/skills`。“我在别处配好的东西到这里全没了”是用户说“没 Cindy 好用”最直接的原因。
3. **个性化指令进入引擎会话（第 3 条）**：改动小（照记忆召回的 session-context 路子接），但现在等于设置项对主力路径无效。修之前先在真机上跑通第 11 条，确认工具桥确实把工具交给了引擎。
