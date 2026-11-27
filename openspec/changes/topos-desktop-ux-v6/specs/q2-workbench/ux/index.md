# Q2 图册初稿 · 第一轮返工

状态：初稿已通过指挥第二轮审阅；产品接线已完成，设备验收待复验。12 个主界面覆盖 11 个 G 项，G66 分文档与邮件。原独立 HTML 和 owner HTML 已删除，场景样例归属各 owner 的 JSON。

## 启动与状态切换

```sh
pnpm --filter @topos/app dev
```

使用应用常规 Vite 开发服。所有入口经过应用内 HTML 的 React 前导注入，无需专用配置或工作区绝对 URL。默认展示有数据主态；右下角浮动面板提供本地样例说明、场景、状态和主题切换。壳占满视口高度。

URL 可追加 `&scheme=dark`，或 `&state=empty|loading|error|unconnected`。脚本、绑定、事件与 SSH 可追加 `&dialog=edit` 审阅弹窗。事件、SSH、邮件的主态仍明确未连接。全部交互仅改变本地内存样例，不执行命令、不调用网络、不写真实存储。

## 全部入口

| 功能                         | 常规入口                                                                                                                                                        | owner 样例                                                               | 位置与 Cindy 对照                                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q2-08 / G08 · 工作区资料     | [主态](/gallery/surface-design-preview.html?entry=workspace-development) · [暗色](/gallery/surface-design-preview.html?entry=workspace-development&scheme=dark) | `packages/topos-plugin-development/gallery/workspace-development.json`   | 设置壳；`features/cc-agent/sidebar/ProjectSettingsDialog.tsx`；隔离目录与安全点结构来自 `main/worktree/` 和 `main/git-snapshot/`。无专用实机截图。                       |
| Q2-10 / G10 · 交互终端       | [主态](/gallery/surface-design-preview.html?entry=terminal) · [暗色](/gallery/surface-design-preview.html?entry=terminal&scheme=dark)                           | `packages/topos-plugin-terminal/gallery/terminal.json`                   | 任务右侧工作面；`features/right-sidebar/plugins/terminal/TerminalTabBody.tsx`；以 `home-dark.png` 校对任务壳，未见终端实机截图。                                         |
| Q2-11 / G11 · 改动审查       | [主态](/gallery/surface-design-preview.html?entry=git-review) · [暗色](/gallery/surface-design-preview.html?entry=git-review&scheme=dark)                       | `packages/topos-plugin-development/gallery/git-review.json`              | 任务右侧工作面；`features/right-sidebar/plugins/review/ReviewTabBody.tsx` 与 `DiffViewer/`；文件列表、差异、暂存与提交分区来自源码。                                     |
| Q2-12 / G12 · 侧边追问       | [主态](/gallery/surface-design-preview.html?entry=side-inquiry) · [暗色](/gallery/surface-design-preview.html?entry=side-inquiry&scheme=dark)                   | `packages/topos-plugin-side-inquiry/gallery/side-inquiry.json`           | 任务右侧工作面；`features/right-sidebar/plugins/side-chat/SideChatTabBody.tsx`；来源、独立上下文与引用动作来自源码。                                                     |
| Q2-19 / G19 · 脚本自动化     | [主态](/gallery/surface-design-preview.html?entry=automation-script) · [暗色](/gallery/surface-design-preview.html?entry=automation-script&scheme=dark)         | `packages/topos-plugin-automation/gallery/automation-script.json`        | `scheduled-dark.png` 列表/详情；`features/scheduler/components/PreRunPluginFields.tsx`；编辑框对照设计包 049 亮暗图，颜色按 R0 中性主题覆盖。                            |
| Q2-20 / G20 · 外部事件草稿   | [主态](/gallery/surface-design-preview.html?entry=webhook-trigger) · [暗色](/gallery/surface-design-preview.html?entry=webhook-trigger&scheme=dark)             | `packages/topos-plugin-automation/gallery/webhook-trigger.json`          | `scheduled-dark.png` 自动化上下文；`main/scheduler-host/webhook/` 推导筛选字段。本期仅本机草稿，主态仍显示未连接。                                                       |
| Q2-21 / G21 · 模板与任务绑定 | [主态](/gallery/surface-design-preview.html?entry=automation-bindings) · [暗色](/gallery/surface-design-preview.html?entry=automation-bindings&scheme=dark)     | `packages/topos-plugin-automation/gallery/automation-bindings.json`      | `scheduled-dark.png`；`features/scheduler/components/TemplateGallery.tsx`、`BoundSessionCard.tsx`，保留归档暂停与忙碌跳过的说明。                                        |
| Q2-37 / G37 · 开发偏好       | [主态](/gallery/surface-design-preview.html?entry=developer-settings) · [暗色](/gallery/surface-design-preview.html?entry=developer-settings&scheme=dark)       | `packages/topos-plugin-terminal/gallery/developer-settings.json`         | `settings-general-dark.png` / `settings-personalization-dark.png` 的设置密度；`components/settings/TerminalShellSection.tsx`、`LinkOpenSection.tsx`、`LspBetaCell.tsx`。 |
| Q2-56 / G56 · SSH 本机配置   | [主态](/gallery/surface-design-preview.html?entry=ssh-configuration) · [暗色](/gallery/surface-design-preview.html?entry=ssh-configuration&scheme=dark)         | `packages/topos-plugin-ssh/gallery/ssh-configuration.json`               | 设置壳；`components/settings/SshKeySetupDialog.tsx`，公钥弹窗宽 640px；没有 SSH 实机截图，不虚构连接或主机指纹。                                                         |
| Q2-66D / G66-D · 文档制作    | [主态](/gallery/surface-design-preview.html?entry=document-workshop) · [暗色](/gallery/surface-design-preview.html?entry=document-workshop&scheme=dark)         | `packages/topos-plugin-document-workshop/gallery/document-workshop.json` | 任务右侧工作面；`main/doc-tools/docsOutputWriter.ts`、`htmlPdfRenderer.ts` 推导源编辑/预览分区；无专用实机截图。                                                         |
| Q2-66M / G66-M · 邮件草稿    | [主态](/gallery/surface-design-preview.html?entry=mail-draft) · [暗色](/gallery/surface-design-preview.html?entry=mail-draft&scheme=dark)                       | `packages/topos-connector-netease-mail/gallery/mail-draft.json`          | 任务右侧工作面；`features/right-sidebar/plugins/mail-preview/MailCardBody.tsx`、`MailConversationView.tsx`；主态有草稿，发送保持不可用。                                 |
| Q2-68 / G68 · 整理为技能     | [主态](/gallery/surface-design-preview.html?entry=skill-learning) · [暗色](/gallery/surface-design-preview.html?entry=skill-learning&scheme=dark)               | `packages/topos-plugin-learning/gallery/skill-learning.json`             | `features/learn/LearnReviewPanel.tsx`，560px 审阅面、文件集合、差异与应用确认；无专用实机截图。                                                                          |

Cindy 源码根：`/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/`（表中 `main/` 路径相对于其上级 `src/`）；截图根：`/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad/device/cindy/`。已用看图能力核对自动化和通用设置截图，以及设计包 light-049 / dark-049；没有声称查看不存在的专用实机截图。

## 真实组件与边界

- 应用组合复用 `AppShell`、`AppSidebar`、`AppWorkbar`、`ConversationWorkspace`、`SettingsShell`、`CollectionShell`。任务正文由真实转录组件渲染；右侧为所属 owner 的预览内容。
- 控件复用 antd；设置分组/行复用 `@topos/ui/v6.js`；差异复用真实 `DiffView`。没有复制 R1 的壳 DOM、主题色表或另建视觉主题。字号用主题 token，支持减少动态/透明。
- `packages/topos-app/gallery/surface-design-preview.tsx` 是图册专用的通用启动模块。owner JSON 提供预览数据；平台只解释通用字段、分组、表格、页签、差异与弹窗，不包含任何具体插件 id、标题或业务分支。此组合不是产品插件装配协议，不注册产品页面，也不导入 owner 能力。
- 设置壳保持 260px 导航和 920px 阅读轨道；公钥弹窗 640px，自动化编辑框 760px，技能审阅工作面 560px。窄窗沿用壳的收起行为，任务工作面优先显示；集合列表/详情改顺序布局。浏览器实际效果待审。

## 第一轮修复与核验

- 修改前已逐张查看 Q2-15 至 Q2-26 的 24 张亮暗截图，均全白；report.tsv 均记录 React preamble 错误。现统一由应用内常规入口加载通用预览模块，消除原 `/@fs/` HTML 导致的前导缺失。
- 右下控制面板、满高壳、中文任务与工作区名称、设置语义图标、中性集合选中态均已调整。终端仍在任务右侧工作面，输出区随面板伸展；集合移除过大的最小高度。
- 公共设置壳初始焦点改至搜索输入，关闭后仍恢复原入口；图册弹窗初焦编辑字段或主操作，保留键盘可见焦点。
- 使用常规 `vite.config.ts` 构建当前 HTML 入口，退出 0，产物在 `/tmp/q2-review-build`；静态导入链和 12 个场景 JSON 核对通过。构建不代表像素验收。
- 受影响包 typecheck/lint、实际组件亮暗挂载与焦点/导航回归、边界用例和 Sumi 的最终结果见回执。没有改依赖或锁文件，没有真实能力接线。
- **新版截图待指挥重截**：此前沙箱监听与浏览器启动均被拒绝，本轮遵循构建和静态核对的替代方案。仍需核对亮暗 1280×800、窄窗、滚动、弹窗与焦点，不声称视觉审阅通过。

当前 HEAD 已为指挥要求的 `866fbbeac`；合并命令因 git 元数据无写权限退出，未重试。
完整命令与结果见 [切片回执](../../../slices/q2-workbench.md)。

## 实现 B 的实际入口与偏离（2026-11-27）

初稿已由指挥第二轮审阅通过（gal2）。gallery 完整保留，不被产品源码引用。

- 脚本：侧栏「自动化」→新建/编辑→执行方式→本机脚本；运行记录→执行输出→刷新/取消。
- 模板/绑定：自动化→本机配置→本机模板；新建/编辑→执行方式→运行目标。
- 外部事件：自动化→本机配置→外部事件，始终未连接，只保存事件名称草稿。
- 偏离：模板与事件沿用现有自动化页签；不复制样例记录。能力层只支持事件名称，不呈现原稿中尚无能力的目录条件、后续动作与启用事件。脚本与绑定合并入真实编辑弹窗，避免双份编辑状态。页头补齐产品边距，说明改为中性文字。
- 其余 9 个界面尚未实现：7 个 owner 能力包缺少界面依赖声明；共用约束禁止未经批准新增依赖。授权问题已提出，未收到答复，没有擅自修改依赖。

实际接线、未完成项、测试与待真机复验详见 [实现 B 回执](../../../slices/q2-workbench-ui.md)。

## 解除阻塞后的产品入口（2026-11-27）

上一节的依赖阻塞已由指挥授权解除。9 个剩余初稿均已有 owner 产品界面；gallery 保留，不被产品导入。

| 初稿                  | 产品入口                                        |
| --------------------- | ----------------------------------------------- |
| workspace-development | 设置→偏好→工作区资料                            |
| terminal              | 打开任务→工作栏「打开侧边栏」→终端              |
| git-review            | 任务→打开侧边栏→改动审查                        |
| side-inquiry          | 任务→打开侧边栏→侧边追问                        |
| developer-settings    | 设置→偏好→开发偏好（Shell）；设置→偏好→代码智能 |
| ssh-configuration     | 设置→偏好→SSH 本机配置                          |
| document-workshop     | 任务→打开侧边栏→文档制作                        |
| mail-draft            | 任务→打开侧边栏→邮件草稿                        |
| skill-learning        | 任务→打开侧边栏→整理为技能                      |

已对照 gal2 对应亮暗图。任务侧使用真实 conversation-inspector，设置使用现有 pane 贡献，不自造导航。终端为真实 PTY 的文本模式；工作区元数据、链接偏好沿用原 owner；没有能力的 PDF、邮件附件/发送、远程 SSH 操作均不伪造。代码智能按 ownership 从开发偏好拆成其独立设置项。来源由用户明确粘贴，不暗读其他任务。完整接口、实现偏离、92 条定向验证与设备待验清单见 [实施回执](../../../slices/q2-workbench-ui.md)。
