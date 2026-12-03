# Cindy「自动操作 / 浏览器操作」源码调研

## 版本说明（以最新版为准）

- **权威来源**：https://github.com/makecindy/cindy ，最新提交 `60d74021b666870e35fdac8d9b712353199e6b8b`（2026-12-03 09:52 +0800）。浅克隆在 `/private/tmp/claude-501/-Users-custw-Documents-code-topos/cfd7263d-424b-4e0d-8aa6-acdf0191d43d/scratchpad/cindy-latest`。
- **旧快照**：`d0d6a9d3`，即 `/tmp/topos-cindy-ux-reference`。第 1–6 节最初是在旧快照上写的。
- 我逐个比对了以下文件在两个版本间的差异：
  - **完全没变**：server.ts、providers.ts、codexEnvironment.ts、plugins/types.ts、plugin-registry.ts、browser-backend-settings-store.ts，以及 external-chrome-backend / router / controller / health-service、ComputerUseSection.tsx、BrowserBackendSubsection.tsx、MAINTAINING.md。下文对这些文件引用的行号两版通用。
  - **有实质变化，以 `60d74021` 为准**：
    1. `setBackend` 收紧：**任意方向**的切换都进入任务审批，原来只有切到 user-browser 才审批（`apps/desktop/src/main/maker-host/mcp-tool-approval-policy.ts:291-295`）。工具说明和规则也明确：只有用户明确要求才切换，不得因为报错自行切换，也不得在 shell 里自己起 Playwright/Chrome 绕过（`packages/lizi-mcps/src/browser/tools.ts:682,803,832`；`prompts/rules/browser-workflow.md:25,158`；`docs/dev-rules/browser-use.md:338-340`）。
    2. `capability-routing.ts` 顶部新增 3 行 import，后面的行号整体 +3。另外新增 `resolveHostSuppressedSkillPaths`（378-448 行），用来屏蔽本机 `cua-driver` Skill，防止模型绕过 `cindy_computer`。
    3. 侧边栏后端的 `capturePage` 和 `printToPDF` 加了超时，截图默认 15 秒、PDF 默认 30 秒（`rsb-webview-backend.ts:110-111,640-689`）。
    4. `user-browser-backend.ts` 改动约 580 行，主要是「我的浏览器」的保活和唤醒：MV3 service worker 休眠后的重连宽限期，macOS 上 0 窗口的 Dock 壳进程用 `open -g -a` 唤醒，启动超时后进入冷却期。
- 下文凡是标「新」的行号都以 `60d74021` 为准，其余行号两版一致。

---

源码：Cindy 提交 `d0d6a9d3`（Apache-2.0），关键结论已经在 `60d74021` 上复核。

**取证说明**：`/tmp/topos-cindy-ux-reference` 的工作区已被系统清理，只剩约 60 个文件和 `.git/objects/pack`（HEAD、refs 也没了）。本次用 alternates 指向这份 pack 建了一个临时裸库，再用 `git archive d0d6a9d3 <路径>` 把相关目录导出到
`/private/tmp/claude-501/-Users-custw-Documents-code-topos/cfd7263d-424b-4e0d-8aa6-acdf0191d43d/scratchpad/cindy-src/`。
下文路径都相对 Cindy 仓库根目录，行号以该提交为准。

---

## 0. 一句话结论

Cindy 的浏览器操作**不是**调用 Codex 或 Claude Code 自带的 computer use，也**不是**接外部的 playwright-mcp 或 chrome-devtools-mcp。它是**自带实现**：

- 把 OpenClaw 的浏览器内核（基于 playwright-core）vendored 进来，作为运行时；
- 在上面包一个第一方 MCP `cindy_browser`，只有一个工具 `browser`，用 `action` 区分 29 种操作；
- 按会话注入给 Claude Code、Codex 和 Pi；
- 再用「能力路由」**主动禁用** Codex 自带的 Chrome、in-app browser 和 computer-use，统一由 Cindy 接管。

执行端有三种，由用户在设置里三选一：专用浏览器（独立 profile 的真实 Chrome，默认）、侧边栏 webview、「我的浏览器」（通过 Chrome 扩展操作用户自己的 Chrome）。
桌面操作走同样的模式：`cindy_computer` 包装开源 CUA Driver。Android 是 `cindy_android`，走 ADB。

---

## 1. 架构

### 1.1 谁提供能力：自带实现，分三层

`packages/browser-control-runtime/upstream/MAINTAINING.md:76-98` 给出的三层结构：

```
agent 调 browser 工具
  │  Claude Code: 进程内 SDK MCP server 直连
  │  Codex(本地): codex HTTP bridge → 同一个进程内 server   ← 远端 Codex 拿不到
  ▼
[L2] cindy_browser MCP 面   packages/lizi-mcps/src/browser/
  ▼
[L3] desktop host          apps/desktop/src/main/mcp-integrations/browser.ts + browser-backend/
  ▼
[L1] vendored runtime      packages/browser-control-runtime/
  ▼
playwright-core → 托管 Chrome(Cindy profile, 持久 user-data-dir)
```

- **L1 运行时**：`packages/browser-control-runtime/README.md:3-24`。vendored 的是上游浏览器内核（`_generated/vendor/fs-safe` 是 `@openclaw/fs-safe`，上游名字见 MAINTAINING §6「OpenClaw / 🦞 不得出现在任何产品可见处」，在 MAINTAINING.md:200 附近）。依赖 `playwright-core 1.63.0`，见 `packages/browser-control-runtime/package.json`。它通过 `connectOverCDP` 连到托管 Chrome，见 MAINTAINING.md §4.1「认证代理」一段。
- **L2 MCP**：`packages/lizi-mcps/src/browser/server.ts:117-132`，`createBrowserMcpServer` 的 MCP 名字是 `cindy_browser`。对模型只暴露两个 MCP 工具：`list_tools` 和 `call_tool`（server.ts:42-115）。真正的工具只有一个 `browser`（tools.ts:783 起）。
- **L3 宿主**：`apps/desktop/src/main/mcp-integrations/browser-backend/router.ts:24-130`。`BackendRouter` 自己实现 `BrowserControlRuntime.call`，所以 MCP 层看不到后端切换。`controller.ts:30-126` 负责串行切换后端的生命周期。
- **注入点**：`packages/lizi-mcps/src/providers.ts:121-161`。
  - 每个会话按 ctx 创建一个 server。调用时把 `__mcpSessionId` 挂到请求上，让标签页归属到正确的会话（注释在 providers.ts:146-159）。
  - Claude Code 用 `toClaudeSdkConfig`，是进程内 sdk MCP。Pi 和插件用 `toHostTools`。
  - 侧边栏后端拒绝插件调用（providers.ts:133-136）。

### 1.2 用哪个浏览器：三个执行端，用户选

`shared/browserBackend.ts:1` 定义 `BrowserBackendKind = 'external' | 'rsb-webview' | 'user-browser'`。`docs/dev-rules/browser-use.md:15-19` 说明三端共用同一个工具层。

| 执行端                            | 实现                                                                                          | 浏览器                                                                                                                      | 文件                                                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `external` 专用浏览器（**默认**） | vendored 运行时 + playwright-core 通过 CDP 连接                                               | 本机**真实 Chrome/Edge/Brave 二进制**，独立 `--user-data-dir`（profile 名 `Cindy`），持久、有界面（headed），CDP 端口 18800 | `apps/desktop/src/main/browser-backend-settings-store.ts:9-30,94-95`（默认值与理由：Chrome Stable 自动更新、补丁更新；Electron 内置的 Chromium 要等发版）；MAINTAINING.md:10 |
| `rsb-webview` 侧边栏              | Electron `<webview>` + 主进程 CDP debugger                                                    | Cindy 右侧栏的内嵌 webview，登录态单独保存                                                                                  | `apps/desktop/src/main/mcp-integrations/browser-backend/rsb-webview-backend.ts:1-20`                                                                                         |
| `user-browser` 我的浏览器         | 官方 Cindy Chrome 扩展（插件 id `my-browser`，声明 `browserExtension.pageControl`）+ 本地桥接 | 用户日常用的 Chrome/Edge，沿用用户登录态；Agent 只在自己的「Cindy 窗口」里开标签页                                          | `shared/browserBackend.ts:93-101`；`docs/dev-rules/browser-use.md:343-351`                                                                                                   |

专用浏览器还有一个可选项：「使用我的浏览器登录态」，默认关闭。

- 打开后，每次冷启动都把系统 Chrome 当前 profile 的 Cookies 和 Login Data 等 SQLite 库拷进 `Cindy-real` 目录，然后用同一个二进制启动。
- 它**不 attach 日常 Chrome**，原因是 Chrome 136+ 拒绝调试默认 user-data-dir。
- 拷贝前会离线清掉浏览器账号身份和 OAuth 令牌。关闭开关就删除这份拷贝。
- 见 MAINTAINING.md:50-74。

### 1.3 进程启动、关闭与生命周期

- **按需隐式启动**：工具里的 `open`、`tabs`、`snapshot` 会隐式拉起 Chrome，也可以显式调 `start` 或 `stop`（tools.ts 的 ACTIONS，第 80-110 行）。启动时**不弹空窗口、不抢焦点**：macOS 用 `--silent-launch` 加 `--profile-directory`，Windows/Linux 用 `--no-startup-window`（MAINTAINING.md:12-24）。登录态持久化依赖 `--restore-last-session`（MAINTAINING.md:26-29）。
- **退出**：先通过 CDP `Browser.close` 正常关闭，宽限期结束才 SIGKILL，并且必须等到进程真正退出（MAINTAINING.md:29-32）。
- **应用退出时**：`ExternalChromeBackend` 先停止接收新调用，排空已接收的调用，再停浏览器（MAINTAINING.md §4.1「app 退出」）。对应 `browser.ts:735` 的 `disposeBrowserRuntime`。
- **存活判定**：`running` 表示 CDP 就绪，不代表进程存活。存活三态由 `resolveLiveness()` 判定：`running / gone / unproven`，`unproven` 一律 fail-closed（MAINTAINING.md §4.1）。
- **标签页回收**：Cindy 打开的标签页**没有数量上限，闲置 10 分钟自动关闭**（`docs/dev-rules/browser-use.md:341`）。`read` 动作读完自动关闭自己打开的标签页，除非 `keep:true`（browser-use.md:251-258）。
- **我的浏览器**：真正调用任务时，如果连接缺失，就按需启动系统 Chromium 并等扩展上线；`status`、`doctor` 只读不启动，也不关闭用户浏览器（browser-use.md:414-424）。
- **切换后端**：`setBackend` 是全局、持久的设置。先持久化再热切换，旧后端 dispose（controller.ts:59-73，router.ts:74-87）。
- **外部链接不被吞**：macOS 上，用户在别的 App 点链接可能落到 Agent 的 Chrome 实例里。`ExternalLinkHandoff` 会识别出来，转交回用户自己的浏览器（MAINTAINING.md:129 第 14 条；browser-use.md:353-358）。

---

## 2. 给模型的工具面

### 2.1 MCP 外壳：渐进式发现

`packages/lizi-mcps/src/browser/server.ts`：

- `list_tools({category?: "browser"})`（42-103）：返回工具清单，并附上按当前后端裁剪过的完整规则 `browser-workflow.md`（workflow-rules.ts）。
- `call_tool({name:"browser", args:{action,…}})`（105-115）：工具说明 `D_CALL_TOOL`（24-38）里直接写好了常用用法，模型不用先调 `list_tools`。据 browser-use.md:233-245 的实测，这样做每个任务少两轮、省大约 1 万 token。

### 2.2 唯一的工具 `browser`：action 全集

`packages/lizi-mcps/src/browser/tools.ts:80-110`（ACTIONS）、`132-146`（ACT_KINDS）、`783-945`（inputShape）：

| 类别           | action                                                      | 主要参数                                                                                                                                                                                                                                                                                                                                                               | 返回                                                                                                                                                                              |
| -------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 生命周期与诊断 | `doctor` `status` `start` `stop` `profiles`                 | `proxyServer`、`proxyAllowedHostnames`（只用于 start）、`profile`                                                                                                                                                                                                                                                                                                      | `status.data.backend`、`realProfile`、`proxy{mode,server}`                                                                                                                        |
| 切换执行端     | `setBackend`                                                | `backend: external \| rsb-webview \| user-browser`                                                                                                                                                                                                                                                                                                                     | 全局持久设置；结果带 `rulesHint`                                                                                                                                                  |
| 标签页         | `tabs` `open` `focus` `close`                               | `url`、`label`、`targetId`、`intent`（用于本地匹配配方，不会自动执行）                                                                                                                                                                                                                                                                                                 | `targetId`/`suggestedTargetId`、`sameSiteTabs`；「我的浏览器」下有 `owner:"user"\|"cindy"`                                                                                        |
| 导航           | `navigate`                                                  | `url`、`afterSnapshot`                                                                                                                                                                                                                                                                                                                                                 | 结果 + 可选精简快照                                                                                                                                                               |
| **观察**       | `snapshot`                                                  | `snapshotFormat: aria\|ai`、`refs: role\|aria`、`interactive`、`compact`、`depth`、`selector`、`frame`、`maxChars`、`urls`、`labels`                                                                                                                                                                                                                                   | **可访问性树文本 + 元素 ref（如 `e12`）**，默认正文 4000 字符上限                                                                                                                 |
| 观察           | `screenshot`                                                | `fullPage`、`ref`/`element`、`type: png\|jpeg`、`labels`                                                                                                                                                                                                                                                                                                               | **图片内容块**（经宿主 `resolveScreenshot` 转成模型可读的图片，上限 5MB，见 `apps/desktop/src/main/mcp-integrations/browserScreenshotResolver.ts:9`）+ 元数据（tools.ts:540-600） |
| 读取           | `read`                                                      | `url` 或 `pages[]`（最多 8 个）、`targetId`、`selector`、`maxChars`（默认 8000，上限 20000）、`offset`、`keep`                                                                                                                                                                                                                                                         | **可见文字（innerText）**；截断时给 `nextOffset`，失败的页面单独带 `message`（browser-use.md:251-263）                                                                            |
| 读取           | `extract`                                                   | `extract:{from, multiple, fields:{k: css \| {selector,attr\|type:"href"}}}`                                                                                                                                                                                                                                                                                            | 结构化 JSON                                                                                                                                                                       |
| **操作**       | `act`                                                       | `request.kind ∈ click / clickCoords / type / press / hover / drag / select / fill / resize / wait / evaluate / saveResource / close`；定位用 `ref`，或语义 `query{role,name,text,label,placeholder,testId,css,index}`，或 `x,y`（只给 clickCoords，单位是 CSS 像素）；还有 `text`、`submit`、`slowly`、`key`、`values`、`fields`、`startRef/endRef`、`timeoutMs`、`fn` | 动作结果，可带 `afterSnapshot`                                                                                                                                                    |
| 多步           | `batch`                                                     | `steps[]`（≤12 步，每步就是一份普通 browser 参数；最多 3 个 screenshot）                                                                                                                                                                                                                                                                                               | 逐步结果；失败即停，不重放（browser-use.md:74-82）                                                                                                                                |
| 底层出口       | `cdp`                                                       | `commands[]`：辅助命令 `nodes`（无障碍树，能看到封闭 Shadow DOM）、`click`、`type`、`call`；也可以发白名单内的原始 CDP 命令 `DOM.*`、`Input.*`、`Runtime.callFunctionOn` 等                                                                                                                                                                                            | **白名单不含读 Cookie 和原始截图**（browser-use.md:83-91，`lizi-mcps/src/browser/cdp.ts`）                                                                                        |
| 其它           | `upload` `dialog` `console` `pdf` `requests` `responseBody` | `paths`/`inputRef`、`accept`/`promptText`、`filter`/`clear`                                                                                                                                                                                                                                                                                                            | —                                                                                                                                                                                 |
| 站点配方       | `recipe` `siteguide` `saveRecipe` `recipeHelp`              | `recipeId`、`inputs`、`site`、`recipeDraft`                                                                                                                                                                                                                                                                                                                            | 内置配方库来自 opencli-vendor，Agent 也可以沉淀新配方                                                                                                                             |
| 大结果分页     | `readResult`                                                | `resultId`、`offset`                                                                                                                                                                                                                                                                                                                                                   | —                                                                                                                                                                                 |

**模型的主路径**：先 `open` 并带 `afterSnapshot`，拿到可访问性树和 ref；再用 `act`（click/type 等，按 ref 定位）或 `batch` 连续操作；最后用 `read` 读文字。截图只在需要视觉确认时用；坐标点击只在没有 ref 时才用，见 `prompts/rules/browser-workflow.md:47,117`。
所以 Cindy 的浏览器**以可访问性树 + 元素 ref 为主，不是截图 + 坐标**的 computer-use 范式。

---

## 3. 授权与安全

### 3.1 开关在哪一层

- 浏览器是内置插件 `browser`，默认**开**。判定按这个优先级：essential > 整机设置 > **项目级覆盖** > 用户默认 > 内置默认（`apps/desktop/src/main/maker-host/plugins/plugin-registry.ts:1-16`，`types.ts:90-108`）。
  - `computer` 和 `android` 默认关，并且是**整机级**开关（`GLOBAL_PLUGIN_IDS`，types.ts:99-108）。
- **生效时机**：会话启动或重启时，由 provider gate 决定要不要注入 `cindy_browser`，所以是「新会话生效」。设置页文案也写了：「此项目的浏览器设置在该项目的 Agent 会话启动或重启时生效」。
- **已知漏洞**：本地 Codex 在首次 spawn 时用空的 workingDir 求值一次就冻结了，项目级关闭对它无效（MAINTAINING.md:196）。
- 执行端选择（三选一）是**全局**的。

### 3.2 审批

`apps/desktop/src/main/maker-host/mcp-tool-approval-policy.ts`：

- `cindy_browser` 是可信的第一方 server，**普通浏览器动作一律静默放行**，不逐步审批（文件头 1-21 行）。写这条的动机是：以前 Claude 侧每次调用都弹窗，「一次浏览器调研就能攒出上百个权限请求」。
- **只有这些按次进入会话审批**（275-306 行）：
  - `recipe`（配方可能借登录态写入）；
  - `setBackend`：旧版只在切到 user-browser 时审批；**新版 `60d74021` 改为任意方向都审批**（新 mcp-tool-approval-policy.ts:291-295）；
  - `upload`（把本地文件交给网站）；
  - 含以上任一动作的 `batch`。
- 审批遵循任务的权限档位：询问（用户确认）、自动审核（模型复审）、完全访问（直接放行）（browser-use.md:332-341）。
- 审批卡标题：「允许浏览器执行这一步？」（`newChat.permissionPrompt.titleBrowser`，引用见 `apps/desktop/src/main/sessionNotificationCopy.ts:42`）。

### 3.3 站点白名单、敏感操作、超时

- **默认不设站点名单，也不按字段限制**。这是明确的裁决：「能力不设限，风险交给审批」（browser-use.md:332-341）。
  - 直连模式的 SSRF 策略是 `dangerouslyAllowPrivateNetwork:true`，允许访问内网（MAINTAINING.md:103）。
  - 只有在代理模式下才有 `proxyAllowedHostnames` 白名单，由 PAC 和 CDP Fetch 守卫强制执行（MAINTAINING.md §4.1）。
- **密码、验证码**：靠「代输入」机制（`docs/product-rules/input-handoff.md`）。Agent 调 `request_input_handoff`，宿主读取目标窗口的输入框，在用户端弹表单；值**只交给宿主，不进模型**。登录场景只打开原窗口，让用户自己登录。
  - 浏览器工具会检测登录墙（tools.ts:254、1566 的 `detectLoginWall`）。
  - 代输入期间会清除结果缓存（tools.ts:1044「该页面处于代输入保护期」）。
- **付款、发送、提交**：**宿主没有拦截**。只在提示词里约束：「付款、发送等需要用户确认的操作先确认」「只有用户知道的密码、验证码以及付款等……交给用户」（`prompts/rules/browser-workflow.md:60-61`，server.ts:37）。
- **超时**：
  - 导航 20 秒，DOM 读取总时限 20 秒（MAINTAINING.md 第 15、16 条）；
  - open 后等内容最多 5 秒（browser-use.md:201-215）；
  - 「我的浏览器」桥接单个作业默认 45 秒（browser-use.md:300 前后）；
  - 标签页闲置 10 分钟关闭；
  - 每个 action 都可以带 `timeoutMs`。
- **「我的浏览器」的保护**：不在用户自己的标签页上点击、输入或跳转；`focus` 对用户窗口会被拒绝；新标签页开在 Cindy 自己的后台窗口里（browser-use.md:343-351，browser-workflow.md:129,147-149）。

### 3.4 用户中途接管或停止

- **没有专门的「暂停 / 接管」机制**，文档明确说这一点没有照搬（browser-use.md:97：「没有照搬的部分：模型代码无沙箱执行、取消暂停与人工接管、默认云端浏览器」）。
- 实际做法：
  - 专用浏览器是真实的 Chrome 窗口，用户随时可以直接在里面操作；
  - Agent 遇到登录或验证码时调 `focus` 把页面带到前台，再告诉用户（browser-workflow.md:31,125）；
  - 停止走通用的会话停止，**源码里没找到浏览器专属的停止按钮**。
- 桌面 computer use 有「用户在动鼠标键盘时让出」：错误码 `USER_INPUT_ACTIVE`，见 `packages/maker-shared/src/toolResultCompaction.ts:50`；computer/README.md:46-56 也有描述。

---

## 4. 界面

### 4.1 设置 → 「自动操作」

组件：`apps/desktop/src/renderer/components/settings/ComputerUseSection.tsx`（主体在 1545-1680 行），加上 `BrowserBackendSubsection.tsx` 和 `BrowserRealProfileSubsection.tsx`。文案来自 `renderer/i18n/locales/zh-CN/common.json`（`settings.computerUse.*`，从第 5950 行起）。

页面结构：

1. 页头：「**自动操作**」。说明：「让 Agent 使用电脑和已连接设备替你完成任务。浏览器自动化使用独立浏览器；Android 自动化使用 ADB；电脑自动化依赖本机驱动。」
2. **浏览器卡片**（`automation-browser`）
   - 标题行：地球图标 +「自动操作浏览器」/「一个 Agent 专用的独立浏览器，与你日常的 Chrome 互不影响」+ 开关（读屏标签「切换浏览器自动化」）
   - 「**浏览器自动化目标**」分段控件，三项：
     - 「独立浏览器」：一个 Cindy 专用的 Chrome 窗口，和你日常用的 Chrome 分开，登录状态单独保存。
     - 「侧边栏浏览器」：在 Cindy 右侧栏里打开网页，你能直接看到 Agent 在做什么。登录状态单独保存。
     - 「我的浏览器」：就是你电脑上的 Chrome（也支持 Edge）：Agent 直接在里面操作，沿用你已有的登录。新页面在后台窗口打开，不打扰你。
     - 默认项标「默认」，有「恢复默认」入口。下方的说明随选中项一起变。
   - 只在选独立浏览器时显示「**使用我的浏览器登录态**」开关：「Agent 会用你在 Chrome、Edge 或 Brave 里已登录的身份访问网站。」打开时弹确认框：
     - 标题「允许 Agent 使用你的浏览器登录态？」
     - 正文「Agent 将能以你已登录的身份打开网页，包括邮箱、网盘和公司后台。可随时关闭，关闭后会删除拷贝的登录数据。」
     - 按钮「使用我的登录态」
     - 读取被拒时提示「无法读取浏览器资料」和「打开系统设置 / 稍后再说」
   - 只在选独立浏览器时显示浏览器检测结果：「已检测到 {{browser}}」+ 按钮「**打开 Agent 专用浏览器**」；未检测到时显示「未检测到本机浏览器。安装 Chrome 后即可使用浏览器自动化。」+「下载 Chrome」
   - 卡片下方的提示：
     - openForLoginHint：「这是 Agent 专用的独立浏览器：基于你本机的 Chrome，但用一份独立配置（右上角显示为 Cindy），不会动你日常 Chrome 的标签页、书签和登录态。Agent 会在这里替你打开网页、阅读内容、点击和截图。需要登录的网站，点上面「打开 Agent 专用浏览器」手动登录一次即可——登录态会长期保留，之后 Agent 就能以你的身份继续操作。」
     - toggleHint：「此项目的浏览器设置在该项目的 Agent 会话启动或重启时生效。」
     - 没有项目时：userDefaultToggleHint 和 noProjectHint
3. **电脑卡片**（`automation-computer`）：「自动操作电脑」/「让 Agent 检查窗口、读取界面并点击或输入」
   - 状态：可以使用 / 需要系统授权 / 尚未安装驱动 / 已关闭
   - 驱动说明「自动操作电脑由开源 CUA Driver 提供……」，有版本检查和更新
   - 系统授权：辅助功能、屏幕录制
   - 「这个开关只对之后新建的 Agent 会话生效」
4. **Android 卡片**：「Android 自动化」/「让 Agent 通过 ADB 检查并操作已连接的 Android 设备」
   - ADB 路径（自动 / 自定义）
   - 默认设备选择
   - 状态：「ADB 已就绪。可用设备：{{count}}。默认设备：{{device}}」等

### 4.2 健康检查

`apps/desktop/src/main/mcp-integrations/browser-backend/health-service.ts`，原因枚举在 `shared/browserBackend.ts:78-91`。

- **侧边栏**：探测控制连接。失败时**自动尝试恢复一次**（health-service.ts:72-78），仍失败就显示「侧边栏浏览器连接异常：{{reason}}。点击「恢复浏览器」重建控制连接。」+ 按钮「恢复浏览器 / 正在恢复浏览器…」。原因文案：上一次关闭尚未完成 / 侧边栏浏览器界面尚未就绪或连接已中断 / 浏览器连接未能启动 / 无法检查浏览器连接状态 / 控制连接未能重建。
- **我的浏览器**：
  - 正常：「「我的浏览器」已连接：Agent 可以操作你正在使用的浏览器。」
  - 异常：「「我的浏览器」不可用：{{reason}}。」
  - 按原因显示分步引导（BrowserBackendSubsection.tsx:111-121）：
    - 先安装 Chrome →「下载 Chrome」
    - 安装或启用 Cindy Chrome 插件 →「安装插件 / 去启用 / 去更新」
    - 选择浏览器扩展 →「打开插件」
    - 浏览器扩展尚未连接 →「打开扩展商店」；成功后提示「已在浏览器里打开 Cindy 扩展页面，点「添加至 Chrome」后会自动连接」
    - 「正在更新浏览器连接」
  - 引导状态靠轮询自动推进。
- **独立浏览器**：只检测本机有没有 Chromium（「已检测到 X」）。打开失败的错误码有 `PROFILE_LOCKED`、`REAL_PROFILE_READ_DENIED`、`NO_CHROMIUM`、`NO_AUTH_DB`、`COPY_FAILED`、`HEADLESS_FORBIDDEN`、`STOP_FAILED`、`FOREIGN_AGENT_BROWSER`、`APP_BOUND_ENCRYPTION_UNSUPPORTED`（shared/browserBackend.ts:35-45），每个都有对应的 toast，例如「本机已有另一个 Cindy 占用了 Agent 专用浏览器……」。

### 4.3 会话里用户看到什么

- **专用浏览器**：一个真实的 Chrome 窗口，右上角 profile 标为「Cindy」，工具栏是青绿种子色（MAINTAINING.md 第 4 条）。但 Agent 默认**在后台开页面、不抢焦点**，只有登录、验证码，或用户要求看时才 `focus`（browser-workflow.md:31）。
- **侧边栏**：Agent 的标签页出现在**当前会话的右侧栏**「浏览器」标签里。标签页按会话归属，见 rsb-webview-backend.ts:57-71 的注释（会话 B 的侧边栏会弹开）。这是唯一能「直接看到 Agent 在做什么」的模式。
- **我的浏览器**：Chrome 里有一个单独的「Cindy 窗口」，默认最小化或在后台。需要用户操作时 `focus`，让浏览器图标闪动提醒（browser-workflow.md:148）。
- **对话流里**：renderer 里除了设置页，**没有任何地方引用 `cindy_browser`**（grep 结果只命中 `ComputerUseSection.tsx`）。也就是说，**没有找到浏览器专属的操作卡片或实时截图流**，工具调用走通用的工具调用展示。截图作为图片块回给模型；它在对话里是否显示为缩略图，本次没有核实。
  - 能确认的会话内专属界面有两个：审批卡「允许浏览器执行这一步？」，以及代输入条和代输入表单（input-handoff.md §1）。

---

## 5. 与 Codex / Claude Code 引擎的关系：统一接管，不透传

`apps/desktop/src/main/maker-host/capability-routing.ts`（下面的行号是旧版的；**新版 `60d74021` 从第 4 行起整体 +3**，例如 `CODEX_IN_APP_BROWSER_UNAVAILABLE_OVERRIDE` 在新版 243 行，`CODEX_CHROME_USE_OVERRIDES` 在 255 行，`buildDesktopCapabilityRoutingPolicy` 在 325 行）：

- **Codex 自带的 computer-use**（`computer-use@openai-bundled`）：一律 `disabled`，替换成 `cindy_computer`（6-20 行，322 行起的 `buildDesktopCapabilityRoutingPolicy`）。它附带的 Skill 也禁用，原因是依赖 Cindy 没有提供的 node_repl（222-234 行）。
- **Codex in-app browser**（`browser@openai-bundled`）：一律禁用，理由「Cindy does not host the ChatGPT in-app browser runtime」。如果 Cindy Browser 开着，就替换成 `cindy-plugin: browser`（240-250 行、366-371 行）。
- **Codex 的 Chrome 插件**（`chrome@openai-bundled`，以及它的 `node_repl` MCP）：
  - 当前工作区开了 Cindy Browser 时**禁用**，替换为 Cindy Browser（252-283 行，理由「Cindy Browser owns browser automation while it is enabled for this workspace」）；
  - Cindy Browser 关闭、且经过签名校验的官方 Codex 浏览器伴随组件可用时，**放行 Codex 原生能力**；
  - 伴随组件不可用时禁用（285-292 行、349-361 行；校验逻辑在 `maker-host/codex-browser-companion.ts:12-25`，比对 OpenAI 签名的 bundle requirement）。
- **Claude Code**：用户自己在 `~/.claude.json` 注册的 `cua-driver`/`cua` 桌面驱动 MCP **一律禁用**，替换成 `cindy_computer`（33-49 行；注释里的审计数据：45 个桌面会话里有 26 个绕过了 Cindy 的守卫）。另外还用 PreToolUse 钩子拦截用 shell 合成输入（computer/README.md:42-56）。
  - Claude Code 自带的 Chrome / computer-use：maker-core 和 desktop main 里**都没有找到相关处理**（grep `claude-in-chrome` 无命中）。Cindy 是通过 SDK 自己拉起 Claude Code，推测没有开启这些能力，但没有核实。
- **远端 Codex**：拿不到 `cindy_browser`。路由传入 `remoteHostId` 时不下发覆盖（capability-routing.ts:342-344；MAINTAINING.md 第 8 条）。

结论：**Cindy 统一接管**。外部引擎的浏览器和电脑能力要么被禁用后替换为 Cindy 的 MCP，要么只在 Cindy 自己的能力关闭时才放行。开关、权限、执行和守卫都由 Cindy 掌控。

---

## 6. 电脑操作与 Android（简要）

- **电脑**：`cindy_computer`（`packages/lizi-mcps/src/computer/`）包装本机安装的开源 **CUA Driver**（trycua/cua，ComputerUseSection.tsx:90）。
  - 工具：`status`、`check_permissions`、`get_accessibility_tree`、`launch_app`、`list_apps`、`list_windows`、`get_window_state`、`get_desktop_state`、`verify_state`、`click`/`double_click`/`right_click`、`type_text`、`set_value`、`press_key`、`hotkey`、`scroll`、`zoom`、`get_screen_size`、`get_cursor_position`、`move_cursor`、`get_agent_cursor_state`、`start_recording`/`stop_recording`/`replay_trajectory`（computer/tools.ts:123-433）。
  - 以窗口可访问性树 + `element_token` 为主，`observe:{include_screenshot}` 可选（computer/README.md:1-30）。
  - 守卫：拒绝安全输入框（`SECURE_FIELD`）、用户活动时让出（`USER_INPUT_ACTIVE`）、结果校验。
  - 默认关闭，整机级开关，需要 macOS 辅助功能和屏幕录制授权。
- **Android**：`cindy_android`，走 ADB。工具有 `status`、`list_devices`、`get_device_state`（UI dump / 截图）、`tap`、`swipe`、`input_text`、`press_key`、`launch_app`（android/tools.ts）。默认关闭，整机级开关，可以自定义 ADB 路径和默认设备。

---

## 7. 对 Topos 的启示（供决策参考，不是结论）

1. Cindy 好用的关键在于**给模型一个工具**，而不是给用户一个面板：`read` 一步读文字，`open+afterSnapshot → act(ref) → batch` 完成操作，用法直接写进工具说明。Topos 现有插件 tools 为空，这是根本差距。
2. 浏览器选的是**本机真实 Chrome + 独立持久 profile + CDP（playwright-core）**，没有自研浏览器，也没有用内嵌 webview 当主力（webview 只是可选项，默认值改回过 external）。
3. 安全模型是「**能力不设限，风险交给任务权限档位**」：只有配方、上传、切到用户浏览器要按次审批，其余静默。密码类输入走独立的代输入通道，不进模型。没有站点白名单，也没有付款或提交拦截。
4. 引擎侧**统一接管**：禁用 Codex 自带的 browser/chrome/computer-use，换成自家 MCP。这对应 Topos 的「组合根装配能力 + 插件不越界」，但需要平台层有一个通用的「能力路由 / 覆盖」原语，不能按插件特判。
5. 工程量提示：Cindy 光浏览器这一块就有 vendored 上游内核 + 约 1.3 万行宿主后端 + 8.7 千行 MCP 层，踩坑清单 16 条。对 Topos 来说，现实的路径是复用成熟的 CDP/Playwright 驱动，或者接一个现成的浏览器 MCP，而不是照抄三端架构。

---

## 7. 各执行引擎下浏览器工具怎么落地（以新版 `60d74021` 为准）

总原则：**同一份 `cindy_browser` MCP server（同一个工厂、同一个后端路由）按引擎换传输方式注入。不写用户的 `~/.claude.json` 或 `~/.codex/config.toml`，不复用引擎自带的 computer use。**
生成 provider 的地方在 `packages/lizi-mcps/src/providers.ts:121-161`。它一份 provider 同时给出两种形态：`toClaudeSdkConfig`（进程内 sdk server）和 `toHostTools`。

| 引擎                                      | 注入方式                                                                                                                                                                                                | 配置写在哪                                                                                                                                                                                                                                                                                                                                                                    | 会话身份怎么传                                                                                                                                                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code**（claude-agent-sdk）       | 进程内 SDK MCP：`{type:'sdk', name:'cindy_browser', instance}`（providers.ts:160）                                                                                                                      | 不落盘。`query()` 的 `mcpServers` 选项由 `buildMcpServers()` 每个会话现算，遍历 host 注入的 `mcpProviders`，逐个调 `provider.toClaudeSdkConfig(context)`（新 `packages/maker-core/src/agents/claude-code/index.ts:2092-2160`）。远端 cc 只能用 stdio/sse/http，sdk 类型会被剔除（同文件 3930-3950 行附近，旧版行号）                                                          | 工厂拿到的 ctx 里就有 sessionId                                                                                                                                                                                                                                        |
| **Codex**（app-server 子进程）            | Codex 用不了进程内的 JS server。主进程起一个 **localhost HTTP MCP 桥**，所有会话共享这一个（`apps/desktop/src/main/mcp-integrations/codexHttpBridge.ts` 文件头：`127.0.0.1:<随机端口>` + bearer token） | **只在 spawn 命令行里加 `-c` 覆盖**：`mcp_servers.cindy_browser.url="http://127.0.0.1:<port>/mcp/cindy_browser"`、`bearer_token_env_var="LIZI_MCP_TOKEN"`、startup/tool 超时（`codexEnvironment.ts:407-444`）；token 通过 env 传，不出现在进程参数里。每个线程再用 `buildSessionMcpConfig` 覆盖 url 加路由身份，或者按线程设 `enabled=false`（`codexEnvironment.ts:449-470`） | 请求体里的 `_meta.threadId` 对应 `registerThreadContext` 登记的会话 ctx，用 AsyncLocalStorage 传给工具 handler（新 codexHttpBridge.ts:61-62,306,936）。providers.ts:146-159 的注释特别强调：**必须在工具调用时**解析 sessionId，否则标签页会落到用户当前正在看的会话里 |
| **Pi**（Cindy 内置的 bun 单二进制 agent） | 复用同一个 HTTP 桥。`PiAgent` 把 `{token, servers}` 放进 env `CINDY_PI_MCP_BRIDGE`，交给 Pi 内的 `cindy-bridge` 扩展（`piEnvironment.ts:1-27`）                                                         | 模型只看到 **`cindy_mcp_list_tools` 和 `cindy_mcp_call_tool` 两个网关工具**；必须先披露 schema 才能调用；审批仍然用真实的 `mcp__cindy_browser__call_tool` 身份（新 `docs/dev-rules/pi-harness.md:70-91`）                                                                                                                                                                     | URL 带 `?session=<id>&instance=…`，桥上未注册就返回 401，fail-closed（piEnvironment.ts:9-18）                                                                                                                                                                          |
| **ACP 引擎**（插件引擎）                  | 复用 Pi 的桥配置，转成 ACP 的 `mcpServers:[{type:'http', url, headers:[Authorization]}]`；外部 MCP 的凭证留在 host（新 `packages/maker-core/src/agents/acp/acp-agent.ts:200-211,338`）                  | 会话启动时随 ACP 一起下发                                                                                                                                                                                                                                                                                                                                                     | 与 Pi 相同                                                                                                                                                                                                                                                             |

**引擎自带的能力**：上面四条路给的都是 Cindy 统一的 `cindy_browser`。对 Codex，用能力路由在**每个线程**禁用 in-app browser 和 computer-use；Codex 的 Chrome 插件只在工作区关闭了 Cindy Browser、且官方伴随组件签名校验通过时才放行（见第 5 节，新 capability-routing.ts:243-292,325-375）。Claude 侧屏蔽 `cua-driver` MCP 和 Skill（新 36-52,378-448 行）。
**远端 Codex 拿不到** `cindy_browser`（MAINTAINING.md 第 8 条；`remoteHostId` 见新 capability-routing.ts:342-344）。

**审批同源**：Claude 的 `canUseTool`（处理 `mcp__<server>__<tool>`）和 Codex 的 `mcpServerElicitation` 查的是同一个 `getDesktopMcpToolApprovalPolicy`（mcp-tool-approval-policy.ts:1-21）。

---

## 8. 多 agent / 多会话：隔离还是共享

1. **浏览器进程和 profile 全局只有一份，所有会话共享**：
   - 执行端是全局设置（`BackendRouter` 是进程单例，router.ts:24-44），专用浏览器只有一个 `Cindy` profile 和一个 CDP 端口。所以**登录态在所有会话、所有引擎间共享**。这是设计目标：用户登录一次，所有 Agent 都能用。
   - `setBackend` 会影响其他任务，所以新版要求每次切换都审批。
2. **排队**：
   - 专用浏览器的**每一次调用**，不分会话，都进同一个串行队列 `enqueue`（external-chrome-backend.ts:144-146,231,978）。理由是 vendored 运行时的配置是进程全局的。也就是说，多个 Agent 同时操作浏览器时，在宿主层是**逐个排队执行**的，没有并行。
   - 后端切换和恢复走另一条串行的 lifecycle 队列（controller.ts:112-125）。
   - **没有会话级的锁或租约**，没找到「某会话独占浏览器」的机制。
3. **标签页归属**，三个后端做法不同：
   - **侧边栏**：标签页**按会话分桶**。请求里的 `__mcpSessionId` 是权威来源，UI 焦点只作兜底（新 rsb-webview-backend.ts:246-249），标签页出现在对应会话的右侧栏。配方的 CDP 会话按 `[sessionId, profile, targetId]` 划定作用域（新 379 行）。
   - **我的浏览器**：按会话记录 Agent 打开的标签页 `sessionTabs`（新 user-browser-backend.ts:257,477）。任务停下时清掉该会话在用户浏览器里留下的操作标记（`clearSessionMarks`）。上传根目录按会话解析。
   - **专用浏览器**：宿主**不按会话隔离标签页**，external 后端不读 `__mcpSessionId`（grep 只命中侧边栏和我的浏览器）。所有会话看到同一批标签页，规则还鼓励复用已打开的同站页面（`sameSiteTabs`，browser-workflow.md:125）。两个 Agent 同时操作同一个标签页时，只靠串行队列保证单步原子，**多步之间可能互相踩**。这一点代码里没有防护，属于我的推断，没有实测。
4. **子 agent 和 bots**：
   - **伙伴 / bots**：基线只有 essential 插件（memory、xdt_helper、scheduler、lsp）。**浏览器必须在伙伴的工具配置里显式勾选才有**（`plugins/types.ts:70-88`；`packages/maker-core/src/agents/shared/bot-runtime-policy.ts:13-22`，`isBotMcpServerAllowed` 要求 server 在 `configured` 里）。
   - **插件调用方**：侧边栏后端直接拒绝插件的 `hostCaller`，理由是「Plugins do not support the sidebar browser because they have no task-owned tabs」（providers.ts:133-136）。专用浏览器和我的浏览器允许插件调用。
   - **Pi 的持久子 agent**：spawn 子进程时**删掉 `CINDY_PI_MCP_BRIDGE` 和远端 MCP 密钥**（新 `packages/maker-core/src/agents/pi/cindy-subagent-runner-source.ts:847-850`），所以 **Pi 子 agent 用不了浏览器**，只有父会话能用。
   - **Claude Code 的 Task 子 agent**：和父会话同一个 SDK `query`，`mcpServers` 跟着会话走，共用同一个 sessionId。这是 SDK 的默认行为，Cindy 这边没看到额外限制，属于推断，没有逐行核实。Codex 子 agent 同理，没有核实。
   - **团队 worker（collab / Orca）**：每个 worker 是独立会话，各自走 provider gate。按项目开关来，可以拿到浏览器，但和其他会话共享同一个浏览器和队列。这是推断，在 orca 代码里没找到对浏览器的特判。

---

## 9. 端到端数据流

```
① 用户在会话里发消息
   renderer 会话界面 → IPC → main 的 maker-host（会话管理）
② maker-host 按引擎启动或复用会话；会话启动时：
   - plugin-registry 判定 browser 是否启用（项目 > 用户默认 > 内置默认开）
     → providers.ts 产出 cindy_browser provider
   - capability-routing 冻结本会话的能力路由（禁用 Codex 自带 browser/computer-use 等）
   - 按引擎注入（第 7 节）：Claude → sdk mcpServers；Codex → -c mcp_servers + HTTP 桥；Pi/ACP → 桥 + 网关
③ 引擎里的模型决定调用工具
   Claude: mcp__cindy_browser__call_tool({name:"browser", args:{action:"open",…}})
   Codex : 通过 HTTP 桥（127.0.0.1，_meta.threadId → 会话 ctx）
   Pi    : cindy_mcp_call_tool → 桥
④ 审批：getDesktopMcpToolApprovalPolicy（mcp-tool-approval-policy.ts）
   普通动作静默放行；recipe / upload / setBackend / 含这些步骤的 batch → 按会话档位走审批卡「允许浏览器执行这一步？」
⑤ L2 MCP 层 packages/lizi-mcps/src/browser/（server.ts → tool-registry → tools.ts handler）
   参数校验、batch 预检、能力门控、等页面出内容、截断、登录墙检测、配方推荐
   → runtime.call(req)，req 上挂 __mcpSessionId（providers.ts:131-139）
⑥ L3 宿主 BrowserBackendController → BackendRouter → 当前后端
   external : ExternalChromeBackend 串行队列 → L1 vendored 运行时 → playwright-core → CDP → 托管 Chrome
   rsb      : RsbWebviewBackend → 主进程 debugger / renderer 桥 → 会话侧边栏 <webview>
   user     : UserBrowserBackend → 插件槽桥接 → Cindy Chrome 扩展 → 用户的 Chrome 中「Cindy 窗口」
⑦ 结果原路返回：
   BrowserControlResult → tools.ts 整形（文字 JSON / 截图转图片块 browserScreenshotResolver / 大结果落 resultId）
   → MCP 响应 → 引擎把 tool_result 交给模型继续推理
⑧ 会话界面
   引擎事件 → maker-core 的翻译器（claude-code/index.ts、codex/translator.ts）→ 会话事件流 → renderer 通用工具调用展示
   renderer 里没有浏览器专属卡片（新版 grep cindy_browser 仍然只命中设置页）。
   用户能「看到浏览器」只有三种情况：侧边栏模式的右栏标签页；专用浏览器窗口被 focus 时；Chrome 里的 Cindy 窗口。
   需要用户介入时：审批卡、代输入条或表单（request_input_handoff）。
```
