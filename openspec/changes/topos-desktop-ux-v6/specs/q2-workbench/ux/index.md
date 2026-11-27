# Q2 UX 初稿索引与检查回执

12 张自包含 HTML，覆盖 11 个 G 项（G66 分为文档/邮件两个界面）。这是一份事前设计交付，不是功能实现或实机验收。所有 CSS、JS、图标均内联，不联网、不使用样本金额/版本/设备/任务/邮件/差异或模型结果。

打开任一 HTML 后，用顶部“主题”和“状态”切换；也可使用 `?scheme=dark&state=empty`。支持 `scheme=light|dark`、`state=main|empty|loading|error`。主态是本机配置/编辑工作面；没有能力时明确不可用，不伪造运行中终端或已生成内容。正文中的按钮仅说明设计意图，不调用产品接口；壳导航只作版式参照，跨稿跳转使用本索引。

| 初稿 / 功能                                              | 暗色主态                                       | Cindy 参照与证据边界                                                                                                                                                               |
| -------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [工作区资料](workspace-development.html) · Q2-08 / G08   | [暗色](workspace-development.html?scheme=dark) | `settings-personalization-dark.png` 的设置壳；`main/projectInfoCore.ts`、`worktree/resourceSafety.ts`、`git-snapshot/gitSnapshotCoordinator.ts` 推导开发分区，无对应工作区实机截图 |
| [交互终端](terminal.html) · Q2-10 / G10                  | [暗色](terminal.html?scheme=dark)              | `home-dark.png` 的任务壳；`renderer/features/right-sidebar/plugins/terminal/TerminalTabBody.tsx` 推导检查器，未见终端实机截图                                                      |
| [改动审查](git-review.html) · Q2-11 / G11                | [暗色](git-review.html?scheme=dark)            | `home-dark.png` 壳、`right-sidebar/plugins/review/` 与 `main/git-review/stageOps.ts`；具体审查分栏由源码推导                                                                       |
| [侧边追问](side-inquiry.html) · Q2-12 / G12              | [暗色](side-inquiry.html?scheme=dark)          | `home-dark.png` 壳；`right-sidebar/plugins/side-chat/SideChatTabBody.tsx`、`background-tasks/listSessionTasks.ts` 推导，无追问实机截图                                             |
| [脚本自动化](automation-script.html) · Q2-19 / G19       | [暗色](automation-script.html?scheme=dark)     | `scheduled-dark.png` 自动化壳；`scheduler/components/PreRunPluginFields.tsx`；设计包 light-049/dark-049 与 overlays.js 的创建字段，颜色按 R0 覆盖                                  |
| [外部事件触发](webhook-trigger.html) · Q2-20 / G20       | [暗色](webhook-trigger.html?scheme=dark)       | `scheduled-dark.png` 的自动化壳；`main/scheduler-host/webhook/ingress.ts`、`remote.ts` 推导未连接配置，未见事件设置实机截图                                                        |
| [模板与任务绑定](automation-bindings.html) · Q2-21 / G21 | [暗色](automation-bindings.html?scheme=dark)   | `scheduled-dark.png`；`scheduler/components/TemplateGallery.tsx`、`BoundSessionCard.tsx` 推导，模板不搬样本                                                                        |
| [开发偏好](developer-settings.html) · Q2-37 / G37        | [暗色](developer-settings.html?scheme=dark)    | `settings-personalization-dark.png` 的行/组；`settings/TerminalShellSection.tsx`、`LinkOpenSection.tsx`、`LspBetaCell.tsx`，截图未覆盖这些屏外字段                                 |
| [SSH 本机配置](ssh-configuration.html) · Q2-56 / G56     | [暗色](ssh-configuration.html?scheme=dark)     | `settings-personalization-dark.png` 设置壳；`settings/SshKeySetupDialog.tsx`、`main/remote-ssh/ssh-keys.ts` 推导；“管理公钥”可打开仅预览的模态表单，无 SSH 实机截图                |
| [文档制作](document-workshop.html) · Q2-66D / G66-D      | [暗色](document-workshop.html?scheme=dark)     | `home-dark.png` 壳；`main/doc-tools/docsOutputWriter.ts`、`htmlPdfRenderer.ts` 推导编辑/预览；无文档制作实机截图                                                                   |
| [邮件预览与草稿](mail-draft.html) · Q2-66M / G66-M       | [暗色](mail-draft.html?scheme=dark)            | `home-dark.png` 壳；`right-sidebar/plugins/mail-preview/MailCardBody.tsx`、`MailConversationView.tsx` 推导；无邮件实机截图，账号保持未连接                                         |
| [整理为技能](skill-learning.html) · Q2-68 / G68          | [暗色](skill-learning.html?scheme=dark)        | `home-dark.png` 壳；`renderer/features/learn/LearnReviewPanel.tsx`、`main/learn-host/staging.ts`、`apply.ts` 推导，没有已生成提案或学习审阅实机截图                                |

Cindy 截图根目录：`/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad/device/cindy/`。源码根 `C/` 及设计包 `V/` 见 [spec.md](../spec.md)。对应入口、状态、作用域、失败与恢复、接口、行为级验收及拟实施文件全部在 spec 各 G 小节，不以本表代替功能规格。

## 版式与主题

- 尺寸依据 `slices/r0.md` 的 Cindy 源码对照：侧栏 260px、行高 36px、轨道 920px、边距 32px、组圆角 12px、组标题 16px、行名 13px、说明 12px。
- 颜色从 `packages/topos-app/theme-palette.json` 的 semantic 亮暗值生成，每张 HTML 内嵌同一份快照；组件只用 `var(--background/foreground/muted/accent/card/border/brand/subtle)`。未来实现回到现有主题 Provider，不复制 HTML token。
- 自包含 HTML 使用语义控件模拟 antd 尺寸；实际产品实现必须复用 antd 现有控件。这些稿不引入 UI 依赖或新产品 token。
- 设置自然高度排布；工作台有真实任务语境、检查器/列表/详情；窄窗在 760px 以下改顺序布局，260px 侧栏改横向导航，不隐藏关键内容。430px 应能使用，尚需浏览器确认。
- 没有装饰动效、透明材质或动态背景；支持减少动态/减少透明媒体查询。焦点有明确描边，状态不只依赖颜色；暗色首帧在 head 读取 scheme。

## 本轮检查回执

- 已执行边界登记与 Sumi task/context；Sumi task 意图查询退出 0、无正文输出，路径约束由 context 取得；没有再次向用户询问已确认边界。
- 已用看图能力查看 Cindy 的自动化、首页、个性化设置，以及设计包场景 049 的亮暗图；没有声称查看其他专用面板的实机截图。
- Impeccable 静态检测发现标题跳级与字号比例提示：标题跳级已修正为连续层级；字体比例保留指定 Cindy/R0 的紧凑尺寸，不能为满足通用比例建议放大控件。该工具不是布局渲染器。
- 浏览器视觉检查受阻：`ego-browser nodejs` 退出 4，提示 `Failed to start ego lite`；当前沙箱不能提权。备用 CUA 清单返回 `Browsers: Error: The browser access host is unavailable`，没有可用浏览器。没有反复重试或改系统权限，未生成初稿截图；所有稿的实际渲染、暗色、430px 窄窗和模态焦点仍需指挥审阅。
- 本轮按用户要求不运行产品测试、构建、typecheck/lint。交付结构与脚本语法采用只读静态检查；Sumi delta 检查退出 0：`PASS check#r20261127033023269-0e27bf tier=delta`，无 next；5 条 info 是相对基线的受保护路径提示，本轮 `git status --short` 仅出现本目录新增，未修改这些包或 control。

## 指挥审阅路径

先审 [规格](../spec.md) 与 [3 项待裁决](../open-questions.md)，再逐张打开主态/空态及暗色。重点检查自动化创建对照 049、检查器宽度、设置组密度、SSH 公钥弹窗、前置检查选“本机脚本”后显示的参数与超时。不要把主态中未连接能力当作实现完成。

产品实现前需要补实际 HTML 渲染截图并审阅；产品实现后还需 Tauri 真机验证：终端输入/退出、系统授权与打开、Git 钩子/签名、文件竞态、密钥交互和文档渲染隔离。

## 静态交付核对结果

只读结构检查：12 张 HTML，每张四态；外部资源 0、缺失相对链接 0；Node `vm.Script` 只解析内联脚本，24 段语法通过（未执行页面脚本）。`spec.md` 顶层功能章节按 G08、G10、G11、G12、G19、G20、G21、G37、G56、G66、G68 全部存在。`git status --short` 只列本规格目录新增；未 commit/push，未更改依赖或 lockfile。

视觉审核尚未完成：HTML 的主题/窄窗布局和模态焦点只是已写入的设计行为，静态语法通过不能证明这些行为实际呈现正确。对应浏览器阻塞见上文；3 项裁决也尚未由指挥确认。
