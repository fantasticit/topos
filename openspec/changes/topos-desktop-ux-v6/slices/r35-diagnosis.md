# R35 诊断交接：任务切换、终端关闭、归档裁剪

本轮只诊断，不改产品代码、不加依赖、不改守卫、不提交。已运行 `boundary confirm specs/r35/boundary.md`，输出「边界约定：已确认」。按 systematic-debugging 先追调用链，再做单变量对照；没有进入产品实现。诊断基线：`codex/ux6-r35`，HEAD `4ce3991405f066ddc6b56c670761bb36395ae0b2`。已阅读 `CLAUDE.md`、`control/rules/development.md`、项目架构与相关测试规则，并核对 R31 完整提交 `c0e014b5692d1df76e5fb335792f3a227a793046`。

## 结论与证据强度

| 真机症状                             | 本轮结论                                                                                                   | R31 key 假设                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 点击其他任务没有反应、页面卡住       | **未复现，根因未确认。** 真实 App 与真实 TaskSessionProvider 的两项 jsdom 用例均通过；不能据此宣称真机正常 | 未证实。恢复旧 key 后同样通过，不能由差异推出卡死原因   |
| 已中断终端报“不属于当前任务”，× 无效 | **已复现同类故障，确认后端恢复清单与关闭入口的生命周期契约不一致**                                         | 对这条复现已证伪：无需切换任务即出现，旧 key 对照仍失败 |
| 归档图标右半边被裁掉                 | **未复现，根因未确认。** 已追到真实宽度链并提供增强探针；沙箱监听端口被拒，没有浏览器几何数据              | 没有证据证明与 key 同源                                 |

不能把三项写成“都由 R31 不重建导致”。本轮证明终端故障可以独立发生；另外两项是否有关联仍待真机证据。用户截图是症状报告，本轮没有取得其原始 DOM、RPC 时序或原生进程现场。

## 1. 任务切换：排查与未复现范围

### 实际入口与作用域

- `packages/topos-app/src/app/shell/AppSidebar.tsx:477`：普通列表行经 `selectWorkspaceSession` 派发 `select-session`；跨工作区还调用工作区选择。不要把普通列表误当成 `TaskRuntime.open` 路径；后者主要由任务管理视图等调用。
- `packages/topos-app/src/app/composition/use-guarded-navigation.ts:16`、`:68`：任务导航经过窗口编辑保护。需要区分“导航被保护拒绝”与“导航已切换但正文保留旧内容”。
- `packages/topos-app/src/app/composition/AppWorkspace.tsx:152`：订阅 hook 在 TaskSessionProvider 的**上游**；R31 原来的 key 也不会重建这个订阅 hook。`packages/topos-app/src/features/conversation/application/use-session-attach.ts:28` 起按 service 身份记订阅账，sessionId 变化会订新目标，同一 service 同一 session 不重复 attach。
- `packages/topos-app/src/app/composition/AppWorkspace.tsx:484`：正文是否就绪由 `readySessions` 决定；`live-state.ts:406` 起仅收到带 `pending` 字段的 `status` 才加入该集合。
- `packages/topos-app/src/app/composition/use-ready-conversation.ts:13`：同工作区目标尚未就绪时保留旧快照。`ConversationWorkspace.tsx` 的 `data-conversation-switch-pending` 容器会设置 `inert`。这是“状态已切走、正文看似没切”的**可达机制**，不是已确认的真机根因。需抓目标 attach 与收尾 status 来判断。
- 宿主 `packages/topos-host/src/listen.ts:554` 先 await 历史回放，再 attach；`host.ts:380` 起 attach，`:409` 调 `finishSessionAttach`；`session-frames.ts:195` 起在会话存在时发送带 pending 的收尾 status。本轮没有真实宿主回放时序，不能宣称这里丢包或阻塞。

### R31 涉及的下游逐项核对

| 下游                       | 当前代码与证据                                                                                                                                                                             | 结论边界                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 编辑、重发状态             | `TaskSession.tsx:122` 使用 scopeKey；`HistoryEditor.tsx:48` 起用 scope 与 generation 清编辑状态，旧回调不能写新 scope                                                                      | 保留子树已由 R31 设计明确；没有找到无条件循环更新证据                                                      |
| 会话请求与请求代次         | `task-session-context.ts:28` 起只在 bridge/workspace/session 变化时递增 generation，`:56` 的 active 校验闭包代次；`use-task-resource.ts:25` 起 load 绑定 active，effect 会重新读取新作用域 | 新增真实 Provider 测试证明旧 A 回执失效，B 完成后 busy=false；本路径未复现永久 loading                     |
| 全局活动与列表顺序         | `TaskManagement.tsx:25`、`:30` 与 `TaskSidebar.tsx:31` 使用 connection 作用域                                                                                                              | 切任务不清空全局快照，修复不得回退这项行为                                                                 |
| 右侧 conversation-tab 插件 | `ConversationPluginTab.tsx:39` 已按 workspace/session/digest 给 PluginSurfaceHost 局部 key；终端 `terminal-workspace.tsx:232` 也按 workspace/session 给 Workspace key                      | “终端必定残留旧任务状态”与现有两层局部 key 不符；未在真实插件装载链复现残留                                |
| 终端插件挂载               | `surface-basis.tsx:113` 在挂载时读取 conversation.current；PluginSurfaceHost 的平台端口经 ref 转发最新 props，嵌入模块本身不会因普通 props 更新重挂                                        | 必须保留 session-tab 局部 key。若绕开该 wrapper 自行复用插件根，首次读取的会话可能滞留，但不是本轮确认路径 |
| 其他右侧保留面板           | `InspectorSections.tsx:317` 的内层 key 仅含重载代次与摘要；外围保留身份需按各 surface 的既有分类判断                                                                                       | 未用真实目录/模块逐项动态验收，不能笼统加整树 key                                                          |
| 历史刷新                   | `TaskSession.tsx:54` 的 dirty 在 Provider 中，effect 带 workspace/session/phase/rows/replace 依赖和 cleanup 活性检查                                                                       | dirty 原本就位于旧 key 上游；不能把它说成 R31 去 key 后才不重置                                            |
| 建议弹层                   | `TaskRecommendation.tsx:13` 的 suggestion/busy/error 是本地状态；`:18` 的 cleanup 取消旧请求并增代，但未显式清 busy/suggestion，旧请求 finally 又受 active 限制                            | 静态审计发现作用域残留风险，**未复现为本次切换卡死**，不可据此扩大实现范围                                 |

### 新增复现尝试与结果

1. `packages/topos-app/test/features/conversation/ui/tasks/r35-session-scope.test.tsx`：真实 TaskRuntimeProvider → TaskSessionProvider → useTaskRequest/useTaskResource/HistoryResendStatus；A 请求未完成时切 B，再交付 A/B 两个结果。断言当前任务是 B、A active=false、B 结果生效、busy=false，渲染与 effect 数小于明确上限。当前输出 `R35_SCOPE {"renders":4,"effects":4,"calls":5}`，1 passed。
2. `packages/topos-app/test/app/composition/r35-navigation-diagnosis.test.tsx`：真实 App（内部包含真实 Provider），从真实侧栏依次点击 s1 → s2 → s3 → s1，检查真实 attach 目标、正文 `data-session-id` 与每次提交次数上限。FakeHost 仅替代传输，显式提供正确的 `status/pending` 收尾。当前一轮输出 `R35_APP {"commits":49,"attached":["s1","s2","s3"]}`，1 passed；提交总数可随 React 异步批次小幅变化，验收不绑定精确次数。

这两项是**通过的复现尝试**，不能伪装成已复现卡死的失败测试。范围限制：普通空闲会话、合成宿主应答，没有真实外部 Agent/渠道的运行与历史回放，也没有真机原生 webview。它们不能穷尽所有 effect，也不能证明全应用不会出现循环。

调试途中曾漏发 status 的 type 字段，导致夹具保留旧正文；修正夹具后通过。这不是产品故障证据，已排除。没有用更短的超时或放宽断言掩盖产品失败。

## 2. 终端：已确认根因与失败证据

### 根因调用链

1. `packages/topos-plugin-terminal/src/control.ts:54` 起的 owners 注册表只在内存里；描述符由 `scopedDocuments(context, 'terminal-sessions')` 持久化。
2. `control.ts:255` 的 terminal.list 遍历持久化描述符；找不到 live entry 时，把持久化 starting/running 映射成 interrupted（`:263`）。因此后台重启或控制器重建后，“已中断”记录仍能显示。
3. `control.ts:297` 的所有实例操作（包括 terminal.close）却只从 owners 中找 id。entry 缺失与 workspace/session 不匹配共用 `:303` 的 `NOT_FOUND / 终端不属于当前任务，请重新打开。`。
4. `packages/topos-plugin-terminal/src/surface/terminal-workspace.tsx:85` 的 close 先 await control 成功，`:92` 才从 React 标签列表删除。NOT_FOUND 被 useOperation 收成 error，标签保留，正文显示这条错误。

所以该报错**不证明终端真的属于另一个任务**：内存里没有该实例，也会报同一句。复现里所有请求均为 workspace=w/session=a，没有切换。

另一个同类缺口：`control.ts:223` 活实例关闭只停止进程；描述符仍在 list 中，没有“用户已关闭”持久状态。即使解决当前 UI 移除问题，仅在前端删标签，重新挂载还会读回来。

### 新增失败用例

`packages/topos-plugin-terminal/test/surface/r35-interrupted-close.test.tsx` 使用 jsdom + 真实 TerminalPane、真实 createTerminalControl 与真实 scopedDocuments/ProcessContext。`test/r35-control-fixture.ts` 仅替换进程启动/退出边界；新建第二个真实控制器模拟内存注册表丢失，文档存储不变。xterm 渲染器被替换；中断态本来不创建活动终端渲染器。

```text
R35_TERMINAL {"openedState":"running","listedState":"interrupted","outcomes":[{"method":"terminal.close","code":"NOT_FOUND"}]}
关闭标签行为断言：expected length 0, received 1
R35_CLOSED_LIST [{"state":"exited"}]
关闭后再次列举行为断言：仍包含已关闭实例 id
Test Files 1 failed (1), Tests 2 failed (2)
```

第一条复现用户可见的关闭失败；第二条证明持久清单生命周期缺口。它们有意保持失败，交给实现代理转绿，未使用文案/CSS 断言。未测试真实 PTY/操作系统进程；不能把它们当作真机终端全部验收。

正式终端包配置消费 dist，本工作区缺少依赖构建产物。初跑停在模块解析阶段；尝试构建 plugin-ui-api 又因 plugin-contract 类型产物缺失失败。随后新增 `tools/r35-vitest.config.ts`，使用本次源码别名运行上述测试，不改正式配置、不加依赖、不 mock control/store。报告中的失败数据均来自实际执行到行为断言的源码配置运行。

## 3. 单变量对照：仅恢复 R31 的 key

临时只将 `TaskSession.tsx` 的 `scopeKey={` 替换为 `key={`，两个属性表达式内容完全不变；跑完后用 finally 写回原始 bytes。

| 对照                               | 当前 scopeKey                         | 临时旧 key                            |
| ---------------------------------- | ------------------------------------- | ------------------------------------- |
| 真实 Provider 请求代次测试         | passed；renders=4，effects=4，calls=5 | passed；renders=5，effects=5，calls=5 |
| 真实 App 连续切换                  | passed；commits=49，attach=s1/s2/s3   | passed；commits=51，attach=s1/s2/s3   |
| 中断终端关闭（对照当时第一条用例） | failed；NOT_FOUND；标签仍为 1         | failed；NOT_FOUND；标签仍为 1         |

终端用例在插件包独立挂载 TerminalPane，不消费 TaskSessionProvider，因此旧 key 无法影响它；这个对照的意义是证明**存在独立于外层树生命周期的确定缺陷**，不是证明真实 App 的所有终端路径都已验收。第二条“已关闭实例重列”是在此对照后新增；未声称它也跑过旧 key。

`TaskSession.tsx` 对照前后 SHA-256 均为 `d92239a1bc075aedada3df5f468c40bc105d073e887f363d642b15884a9938e3`，并已检查产品源码没有 Git diff。

## 4. 归档裁剪：真实宽度来源与缺失证据

真实列表链路如下，不是 R31 的单行模拟：

```text
AppShell Layout.Sider width=SIDEBAR_WIDTH(260)
→ antd sider children
→ AppSidebar nav.sider（左右 padding 各 12，overflow:hidden）
→ section.section（column flex）
→ div.scroll[data-sidebar-scroll]（overflow-y:auto / overflow-x:hidden）
→ taskSectionBody
→ SidebarWorkspaceGroups / workspaceGroups / workspaceGroup
→ workspaceTasks（padding-left:18）
→ hoverRow（width:100%、border-box、min-width:0、overflow:hidden）
→ row button（flex:1 1 0%、min-width:0、width:100%、末端动作预留）
   + sibling rowAction（absolute right:0、32px）
```

文件位置：`AppShell.tsx:24`、`:86`；`AppSidebar.tsx:352`、`:362`；`SidebarWorkspaceGroups.tsx:168`；`shared/ui/sidebar.module.css:2`、`:26`、`:115`、`:227`、`:335`、`:426`、`:439`、`:473`、`:477`、`:703`。

没有滚动条占位与额外边框时，260 − 24 − 18 = **218px** 是分组任务行的预期可用宽度；220 档则为 178px。实际值须从浏览器量，不能当已测量数字。非 workspace 分组没有那 18px 缩进。`SidebarTaskGroups` 是另一条分组分支，也要区分。

`SidebarSessionRow.tsx:93` 起增加可选来源轨道，`:109` 走 MentionText 芯片，`:114` 起有时间列；`sidebar.module.css:543` 标题 min-width=0 + overflow:hidden，`:551` 固定时间宽，`:848` 来源槽 18px。外部 Agent 胶囊与渠道图标会改变内部占用，但**仅凭这些 CSS 不能推出外层归档图标必然溢出**。同样不能把 scrollWidth 大于 clientWidth 直接等同于图标被裁，须比较 glyph 与每一层裁剪区域，并核对命中点。

新增：

- `tools/r35-surface.fixture.tsx` / `.html`：复用真实 AppShell、AppSidebar、TaskSessionProvider、TaskSidebar；40 行含普通文本、两种外部 Agent 胶囊、来源图标行。来源图标是内嵌合成图，验证同一 18px 槽位；不是用户真实插件资产。外部 Agent 名称仅在 tools 夹具，不进入平台产品源码。夹具保留 R31 的活动快照机制。
- `tools/r35-probe.mjs`：默认 Chromium，支持 WebKit；亮/暗 × 260/220；逐行记录初始、hover、Tab/scrollIntoView、点击、水平滚轮；每个祖先的 scrollWidth/clientWidth/scrollLeft、矩形、client 裁剪边界、overflow、gutter、padding、flex、transform，以及归档按钮和 SVG 的裁剪与右端命中。输出 JSON 与截图到临时目录。使用两个 animation frame 等待提交，不以墙钟 sleep 判定布局。

本轮启动探针实际得到 `listen EPERM: operation not permitted 127.0.0.1:5173`。Vite 未启动、浏览器未启动，runs=[]。**没有几何证据、没有截图、没有复现结论**。脚本已做语法检查，但浏览器分支仍待沙箱外运行，可能需要修正夹具的运行期问题。

## 5. 推荐修复范围（供实现代理）

1. **保留 R31 的 scopeKey 及 connection 作用域活动快照，不恢复整树 key。** 排序仍由真实 activityAt 等事实驱动，打开任务不应清空快照或改变顺序。保留 `r31-sidebar-order.test.tsx` 与对应浏览器用例作为约束。
2. **已证实的最小修复落在终端插件自身。** 为 close 明确处理“内存 live entry”与“本用户持久描述符但进程已丢失”两种状态。后者只允许关闭本用户、匹配 workspace/session/generation 且访问仍有效的记录，不能把所有 NOT_FOUND 吞掉。持久化用户关闭事实，并让 list 不再恢复该标签；活实例 close 同样记录关闭事实。`scopedDocuments` 公开接口只有 read/list/write（`packages/topos-plugin-node-api/src/scoped-documents.ts:50`），没有 delete；可在插件 Descriptor 增加关闭标记并用现有修订写入，不自拼底层存储路径、不擅自给平台加删除接口。并发与重复 close 必须确定为幂等或明确冲突，保留跨用户/任务/代次隔离。
3. `terminal-workspace.tsx:85` 的成功后移除语义可保留；不要以“前端强制隐藏所有错误标签”代替后端生命周期修复，也不要只改错误文案。
4. **任务切换暂不推荐产品补丁。** 真机先区分导航未派发、被编辑保护拒绝、目标已选择但 ready 未到、还是主线程循环；找到具体 owner 后只在其局部显式重置 session 状态、取消旧代请求/订阅或补齐就绪错误收尾。上游全局缓存继续存活。
5. **归档裁剪暂不推荐 CSS 补丁。** 先用探针找第一个宽度超出祖先 client 区或 scrollLeft 变化的位置，再修该约束。不得再仅靠增加 overflow:hidden 宣称修复，也不得为了夹具变绿修改主题或守卫。

## 6. 实现验收清单与变异方案

| 范围     | 必须验收的行为                                                                                                               | 变异应杀死什么                                                                                                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 任务切换 | 同工作区 A→B→C→A；当前 state、请求作用域、正文任务身份一致；延迟/乱序回执不写错任务；effect/提交数有界                       | 让 active 永远为 true，应由旧请求 active=false 断言杀死；另将旧 A 回执延后到 B 完成后交付，单独破坏资源代次隔离时应由结果归属断言杀死；本轮未执行这些变异 |
| 切换就绪 | 真宿主回放完成发 status/pending，目标正文解除 inert；失败/断连有可恢复路径；空任务、长历史、外部执行与渠道任务分别覆盖       | 丢弃目标 status/pending，应在真实入口的目标呈现/恢复断言失败，不能只测 hook 派生值                                                                        |
| R31 排序 | 查看任务不清活动快照、列表顺序不动；新消息才更新活动次序；默认与窄侧栏                                                       | scopeKey 改 key 应杀死 R31 的节点保留/快照测试；这与本轮切换未复现是不同断言                                                                              |
| 中断终端 | 新控制器恢复描述符，× 成功消失；重新挂载/list 不恢复已关闭标签；重复关闭与并发重试有明确语义                                 | 去掉持久恢复 close 分支，本轮第一条必须重新失败                                                                                                           |
| 活终端   | close 停止并等退出落盘；重列不恢复；关闭一个不影响其他实例；切任务不误停后台进程                                             | 不写关闭事实或忽略 list 过滤，本轮第二条应重新失败                                                                                                        |
| 终端隔离 | 错 workspace、session、generation、user，任务已删除/授权撤销；错误不得被笼统吞掉                                             | 删除某一项身份检查，对应隔离用例必须失败；跑现有 control/interactive-pty 验收                                                                             |
| 归档按钮 | 真实 sidebar 每个裁剪祖先、SVG 完整性、右半命中与点击；普通/胶囊/渠道行，亮暗、260/220、默认/常驻滚动条、hover/键盘/横向滚动 | 在夹具给行人工增加 12px 宽作正控制，探针必须记录裁剪；明确它是正控制，不能冒充旧缺陷复现                                                                  |

本轮做的是旧 key 单变量对照，没有实施候选修复，因此没有“修复转绿”或“修复被变异杀死”的证据。实现代理必须逐字节还原临时变异，记录红灯数量，不以此文档代替验收。

## 7. 沙箱外命令与继续取证

以下均从仓库根运行，不安装依赖、不提交。

```sh
# 应用复现尝试，当前预期 2 passed
pnpm --filter @topos/app exec vitest run test/app/composition/r35-navigation-diagnosis.test.tsx test/features/conversation/ui/tasks/r35-session-scope.test.tsx

# 终端真实源码行为复现，当前预期 2 failed；实现后两项均应通过
pnpm --filter @topos/app exec vitest run --config ../../tools/r35-vitest.config.ts

# 真实侧栏几何，产物默认 /tmp/topos-r35-probe.json 与 /tmp/r35-*.png
node tools/r35-probe.mjs
R35_BROWSER=webkit R35_OUTPUT=/tmp/topos-r35-webkit.json node tools/r35-probe.mjs

# 若已有可访问的真实开发页面，复用其 DOM 而非合成夹具（仍会启动本地 Vite）
R35_URL=http://127.0.0.1:1420 node tools/r35-probe.mjs

# 原 R31 约束继续保留
node --test tools/r31-browser.test.mjs

# 桌面开发真机；SDK 环境临时选择按项目已知环境欠账执行
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop dev
```

真实页面须已处于有任务行的状态。R35_URL 模式只是量已有页面，不保证装载的是该 worktree，也不自动登录或进入指定任务；保存构建提交与窗口状态。Chromium/WebKit 夹具结果不能代替 Tauri 真机结果。运行脚本需 Node 支持直接加载 `.ts`（本轮 Node 24.21.0）。

真机切换失败时，请指挥在开发者工具逐边界记录：

1. 点击的 task/workspace，是否派发 select-session，NavigationGuard 的 locked/pending/running 状态；不收集对话正文或密钥。
2. 当前 state.currentSessionId、TaskSessionContext.ref、正文 data-session-id、data-conversation-switch-pending 与 inert 是否一致。
3. attach 目标和接收的 status/pending；若 attach 已发但没有收尾，定位 replayHistory 是否完成、宿主会话是否存在与连接是否重建。也记录是否曾清 readySessions 但订阅账仍认为已订阅。
4. 若主线程持续占用，录 Performance/React Profiler，保存首个重复更新堆栈与重复 effect 的实际依赖值；不能凭“页面不动”断言死循环。
5. 终端失败保存脱敏的 terminal.list 状态、是否有 live entry、关闭参数的任务与代次对应关系；本轮报错对“内存不存在”和“任务不匹配”不能区分。
6. 几何探针 JSON、两种滚动条偏好下的真机截图，尤其归档 SVG 右半命中点。不得用合成截图补写“已复现”。

## 8. 交付状态

保留三组诊断测试（应用两项、终端两项）、终端进程边界夹具、源码测试配置、浏览器探针及其真实侧栏夹具。产品文件对照已还原；无提交。本轮没有启动实现代理，后续代理应从本文件与失败用例独立开始，避免把头号假设当成既定结论。

## 9. 交付校验

- Sumi delta：`PASS check#r20261201084700806-c1d698`，边界已确认。其 protected-paths 提示来自相对基线的既有集成差异；本轮 Git 工作区没有 control、包清单或产品文件的修改。delta 不运行这些故意保留失败的诊断用例，不代表终端行为已通过。
- 新增 TS/TSX/MJS 文件定向 ESLint：退出码 0；新增交付文件 Prettier 检查通过；探针 `node --check` 退出码 0。
- 最终应用用例 2 passed；终端两条故障行为用例仍为 2 failed。
- 产品源码 `git diff --exit-code -- packages/topos-app/src packages/topos-plugin-terminal/src` 退出码 0；TaskSession 对照前后 SHA-256 一致。诊断文档不含本机用户名或家目录路径。

## 10. 运行中切换不生效

本节补充用户的新真机证据，并更新前文“切换未复现”的结论。诊断基线现为 `74a25a2be5d00ed046a93639b2b26bdc1558a74e`（包含 R35 产品修复）。本轮仍只诊断，没有修改产品代码、守卫或依赖，没有提交。

### 10.1 已复现的根因，以及现场尚缺的一项判据

**已复现：正在运行并持续收帧的 A，切换到仅有磁盘历史、尚未进入宿主内存表的 B 时，选中状态已经变为 B，attach 已完成且历史帧已交付，但前端始终保留 A 的正文和顶部任务标题。**

断点是“attach 就绪”契约，不是点击失效或运行锁：

1. `packages/topos-host/src/session-list.ts:89` 从磁盘恢复列表项，没有把这些任务加入 `host.sessions`；所以 B 能在侧栏出现，而内存记录仍不存在。
2. `packages/topos-host/src/host.ts:420` 的 replayHistory 正常读取并交付 B 的历史帧；随后 `host.ts:409` 调用 finishSessionAttach。
3. `packages/topos-host/src/session-frames.ts:202` 读取内存表，`:203` 只在记录存在时发带 pending 的 status。**磁盘任务会直接跳过这段，历史已回放也没有就绪收尾。**
4. `packages/topos-app/src/app/composition/live-state.ts:406` 起只在带 pending 的 status 中更新 readySessions；replay frames 不会把 B 标成就绪。
5. `packages/topos-app/src/app/composition/AppWorkspace.tsx:484` 据此持续传 conversationReady=false；`use-ready-conversation.ts:13` 至 `:24` 因同工作区切换而持续返回 A 的 visible 快照。
6. `ConversationWorkspace.tsx:332` 至 `:340` 同时保留 A 的整份视图 props（包括头部闭包），并设置 `data-conversation-switch-pending=true`、`inert=true`。因此正文和顶部任务标题一起不切，侧栏仍然可交互。
7. R31 在 `TaskSession.tsx:122` 将包住这棵子树的 key 改为 scopeKey，使 `useReadyConversation` 的 A 快照得以存活。此前整树重挂载把 visible 初始化为 B，掩盖了宿主缺失收尾的缺陷。

**真机归因边界：**截图未说明被点击的目标是否仅在磁盘上，也没有 attach/status 抓包。因此本轮确认的是一个与现场表现一致、且有 R30/当前单变量对照的真实缺陷；还不能证明现场所有目标都走此路径。仅仅“当前任务 running”不足以触发本轮故障：目标正常给出就绪收尾时，运行中切换用例通过。不要把新证据改写成“所有运行任务都会被锁住”。

### 10.2 新增复现与逐边界记录

应用用例：`packages/topos-app/test/app/composition/r35-running-navigation.test.tsx`。挂真实 App、TaskSessionProvider、侧栏、正文和 NavigationGuard。旁路包装两个公开函数只记录输入/输出，仍执行原始 `useGuardedAppDispatch` 与 reducer；spy 只记录真实 acquireFreeze/release，不替换其行为。

A 初始相位为 running，收到 run.started 后持续收到真实 journal 编码的 message.delta：点击前 3 帧、点击与目标回放期间 5 帧、回放后 3 帧。帧与点击按确定性交错驱动，不用固定 sleep。传输边界替换为 FakeHost，目标收尾分别有三种模式：正常、暂缓后释放、只回放历史帧且不发 status。第三种并非臆造丢包，已由下述真实宿主用例证明是现行协议输出。

当前代码的关键记录（省略递增 revision 和启动动作）：

```json
{
  "mode": "disk-only",
  "requested": [{ "type": "select-session", "sessionId": "b" }],
  "reduced": [{ "type": "select-session", "requested": "b", "before": "a", "after": "b" }],
  "final": {
    "state": "b",
    "titleSession": "a",
    "body": "a",
    "switchPending": "true",
    "locked": false,
    "dialogs": 0,
    "attached": ["a", "b"],
    "completed": ["a", "b"]
  },
  "freezes": ["acquire", "release"]
}
```

此处 titleSession 读取真实 `[data-workbar-thread]` 的 data-session-id，不以标题文案断言任务身份。edits 的 dirty/composing 均为 false、pendingWrites=0。dialogs 只统计真实“离开编辑？”导航确认框；首次调试曾误把引导退出动画中的其他 dialog 计入，已校正，不将那两条夹具断言失败冒充产品失败。

应用传输替身中的 completed 表示目标回放处理结束，**不等于就绪 status 已收到**；生产 HostBridge.attach 本身返回 void，没有 Promise 可以代表服务端完成。真实宿主用例通过 await replayHistory 与 await attach 返回来区分这两件事。

在失败现场快照记录之后，同一棵应用树只补发 B 的 `status {phase:'idle', pending:[]}`，不重建、不停止 A，实际记录恢复为 state=B、body=B、pending=false。该诊断干预证明缺少就绪收尾足以解释这条复现；最终行为断言仍检查干预前快照，因此 disk-only 用例**保留红灯**。

宿主用例：`packages/topos-host/test/r35-attach-readiness.test.ts`。真实 ToposHost、真实临时工作区和会话日志：A 在内存且 phase=running，B 只有磁盘日志；真实 listSessions 列出 A/B，B 的内存记录仍不存在。按真实入口顺序调用 replayHistory → attach，得到：

```text
R35_HOST_READY {"running":"running","listed":["a","b"],"targetMemory":false,"targetTypes":["frames"],"ready":false}
Tests 1 failed (1)：期望 attach 收尾给出带 pending 的 status，实际没有
```

宿主测试没有真正运行模型或持续启动命令；运行相位在会话表设定。持续流式交错在应用用例执行。两条证据分别守住宿主输出事实和真实应用消费结果，不声称已做真实 WebSocket 或原生 webview 端到端验收。

### 10.3 三个怀疑的裁决

| 怀疑                                                       | 证据                                                                                                                                                         | 裁决                                                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) running 导致导航守卫锁住，确认框没显示                 | select-session 经过原始守卫进入 reducer，A→B；locked=false，dirty=false，pendingWrites=0；只有一次 acquire/release，导航确认框未出现                         | **本复现排除。** `NavigationGuard.tsx:54` 的 running 是导航动作执行标记，与模型任务 running 不是同一状态；`:83` 在 finally 清除。未直接读取其私有 ref；由原函数、完整 acquire/release 与 reducer 执行证据核对，不伪称取得私有 running/pending 快照 |
| (b) R31 保留子树，旧任务帧把 current 拉回 A                | 点击后持续交付 A 帧，所有后续 reducer 输出仍为 B，没有新的 select-session(A)；`app-flows.ts:548` 的 shouldFollowSession 不在已打开的 transcript 路由追随旧帧 | **“current 被拉回”排除；“旧视图快照保留”证实。** 不是订阅 hook 闭包落在 A，而是 ready 门槛未解除                                                                                                                                                   |
| (c) A 订阅未释放，导致 B attach/replayHistory 卡在 pending | 应用替身的 B 回放处理已结束；真实宿主 replayHistory 与 attach 均返回，B 历史帧已交付；A 的订阅可以同时存在                                                   | **“等待旧订阅释放而挂起”排除；“完成但没有就绪通知”证实。** 不应通过停止 A 或强制退订后台任务来掩盖它                                                                                                                                               |

`use-session-attach.ts:44` 起还会把 B 记入本连接已订集合；同一连接反复点 B 不会自动再 attach。这解释为何继续点击也不会补出缺失信号，但不是本轮新加重试的理由：先补齐完成契约。

### 10.4 R30 与当前对照

R30 完整提交：`7131d4b373fc843ac9f20c4d7db1eae1d37e22c9`。用 git archive 导出独立临时源码目录，复用已安装 node_modules，不改主工作区、不创建分支/提交。应用与宿主测试在各自版本的源码别名配置下运行，未回退到 dist。

| 场景                               | R30（R31 前）                    | 当前 74a25a2be                                    |
| ---------------------------------- | -------------------------------- | ------------------------------------------------- |
| A 持续流式，B 正常 status 收尾     | passed，state/body=B             | passed，state/body=B                              |
| A 持续流式，B 暂缓 status          | passed；收尾前也已显示 B         | passed；收尾前 body=A/pending=true，释放后 B      |
| A 持续流式，B 只给历史 frames      | **passed，body=B/pending=false** | **failed，state=B 但 body/title=A、pending=true** |
| 真实宿主：磁盘 B attach 缺就绪收尾 | **failed，只有 frames**          | **failed，只有 frames**                           |

应用汇总：R30 **3 passed**；当前 **2 passed / 1 failed**。宿主在两个版本各 **1 failed**。

为排除 R31 后其他改动干扰，新增 `tools/r35-running-key.config.ts`：只在 Vite 编译输入将 TaskSession 的 scopeKey 属性替换为旧 key，不写产品源码。当前版本使用该配置 **3 passed**，disk-only 时 state/body=B、pending=false。这只是归因实验，不能作为修复方案；它同时恢复了 R31 已消除的整树重建副作用。

R30 对照使用的是首次三场景版本；随后当前用例增加了缺失 status 的救援观测和顶部任务身份观测。向独立目录补同步增强观测时，PreToolUse hook 以“另一项目默认不信任”拒绝 cp，未绕过 hook、未改 trustedProjects，也未再写该目录。原 R30 三场景运行结果有效；没有冒称增强后的最新文件逐字节也在 R30 重跑过。当前与单变量 key 对照均额外运行了救援观测。此限制不改变已完成的同版本三场景对照结论。

### 10.5 最小修复建议与验收要求

**保留 R31 的 scopeKey、connection 作用域快照及按真实活动排序。修的是目标任务的就绪交付，不恢复整树 key、不改导航守卫、不停止旧任务。**

优先在宿主 attach 的收尾路径修契约：对已验证可读的磁盘目标，也明确交付“历史同步完成”的事实；内存存在与否不能决定有没有收尾。最小落点为 `host.ts` 的 replayHistory/attach 与 `session-frames.ts` 的 finishSessionAttach。若复用现有 status+pending，必须保证相位、修订和待决名单都有事实依据，不能为了解锁 UI 把未知状态伪造为 idle/空 pending。若现有 status 语义不能承载，则定义独立的完成/失败信号，客户端在 `live-state.ts` 更新对应任务的 readiness；正常、空历史、读取失败/任务不存在、连接失效均须有明确收场。

不要为了“读历史”调用写入接管流程 ensureTaskSession 抢会话锁；不要把任意一帧、run.finished 或一个超时当作 attach 完成。纯前端“replay frames 一到就 ready”仍漏空历史和失败，不能作为完整修复。`useReadyConversation` 的旧快照策略可以保留，但不能无限等待一个宿主从未承诺会发送的信号。

实现代理验收至少包括：

- 本轮两处红灯转绿：当前 App 的 disk-only 任务切换身份正确，真实宿主对磁盘任务完整收尾。
- 同样覆盖 A 为 idle 的控制场景，确认运行态并非修复的条件特判；运行 A 不受浏览 B 影响，B 不因浏览被创建/接管或更新活动顺序。
- 目标是内存任务、磁盘历史任务、空历史、缺失/损坏历史；快速 B→C、乱序/过期连接回执、重连、切回已订阅目标。
- 默认/身份头部显示的任务与正文、state 一致；切换等待态可见且能从失败恢复。
- 现有 R31 查看顺序、侧栏节点保留与活动快照测试继续通过。
- 变异：去掉磁盘目标收尾，真实宿主用例重新红；忽略收到的完成事实，应用 disk-only 用例重新红；破坏过期 scope/连接隔离，快速切换用例应红。每次记录数量并逐字节还原。

本轮执行的是诊断单变量对照，没有实施候选修复或宣称修复转绿。

### 10.6 复核命令与现场闭环

```sh
# 当前：预期 2 passed / 1 failed，保留故障红灯
pnpm --filter @topos/app exec vitest run test/app/composition/r35-running-navigation.test.tsx

# 真实宿主：预期 1 failed，缺少磁盘目标就绪收尾
pnpm --filter @topos/host exec vitest run test/r35-attach-readiness.test.ts

# 只在编译输入恢复旧 key：预期 3 passed，不作为可交付修复
pnpm --filter @topos/app exec vitest run --config ../../tools/r35-running-key.config.ts test/app/composition/r35-running-navigation.test.tsx -t '目标收尾模式=(ready|delayed|disk-only)'
```

复做 R30 时应在独立的 R30 检出中启动会话，再复制本轮首版诊断用例运行；遵守项目的跨目录 hook 信任规则，不修改守卫或配置来绕过。

指挥只需再补一组真机判据即可判断现场是否同一根因：点击 B 后记录侧栏 data-current、正文/顶部 data-session-id、switch-pending，以及 B 的历史 frames 与 status/pending 是否收到；宿主记录 B 的 sessions.get 是否为空、replayHistory 和 attach 是否返回。若 state 仍是 A 或 B 已收到合法完成信号，则不是本节确认的路径，需要继续查，不得套用此根因。

诊断配置在 R35 实现复核时迁移至 `tools/r35-running-key.config.ts`，避免 import 正式 vitest 配置扩大 app 的 tsc 范围。上述旧 key 命令限定四个正向场景；实现阶段新增的 missing-status 是现版 readiness 门槛的负对照，不适用于旧 key。原始三场景诊断结果保持历史记录，未以当前四场景运行冒充原始证据。
