# Q1 UX 初稿索引

初稿 v1 · 2026-11-26 · 待指挥审阅。共13张离线 HTML，覆盖9个差距单元。**这是设计稿，不是产品实现或真机验收。** 每张默认打开空态，追加 `?state=main&scheme=dark` 查看暗色主态；支持 `state=empty|loading|error` 与 `scheme=light|dark`，未指定 scheme 时跟随系统。

顶部为评审控制条，不属于产品界面；“主态”中的数据明确标记为设计夹具，文字来自本轮需求，不复用 Cindy/旧原型的样本任务、金额、设备、模型、版本和统计。初稿不读取用户任务，不请求服务，不实际发送、恢复、复制或调用模型。按钮点击仅给出设计预览说明；真实结果由顶部状态入口切换查看。

## 屏幕映射

下列路径均相对本索引；Cindy R = `/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/`。原场景参照仅说明壳/布局来源，不表示旧场景新增能力已完成。新增功能统一使用 Q1 编号。

| 编号 / HTML                                      | 功能          | 主态与空态                              | Cindy 机制与截图参照                                                                                                                                 | v6 场景参照       |
| ------------------------------------------------ | ------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Q1-01 [修正消息](history-actions.html)           | G01-A         | 原地编辑/动作菜单；无历史消息           | R `components/chat/{UserMessageEditBox,useDeleteMessage}.tsx/.ts`；`home-dark.png` 仅壳布局                                                          | 002/003/005       |
| Q1-02 [任务分支](branch-tree.html)               | G01-B         | 任务族树与当前任务；无分支              | R `features/cc-agent/SessionBranchTreeDialog.tsx`、`components/chat/useForkAtMessage.ts`；`home-dark.png` 仅壳                                       | 002；新增功能     |
| Q1-03 [回退预览](rewind-preview.html)            | G01-C         | 影响文件与确认；仅回退对话              | R `components/chat/RewindPreviewDialog.tsx`；没有对应实机图                                                                                          | 002/007；新增功能 |
| Q1-04 [持续目标](goal-mode.html)                 | G02           | 目标表单、上限、暂停；未配置模型        | M `goal-host/controller.ts`、D `goal-mode.md`；`home-dark.png` 仅壳                                                                                  | 003；新增功能     |
| Q1-05 [长对话定位](conversation-navigation.html) | G03 导航      | 提问轨/目录、定位；无提问               | R `components/chat/MessageNavRail.tsx`；`home-dark.png` 仅密度                                                                                       | 002；新增功能     |
| Q1-06 [图片预览](message-image.html)             | G03 图像      | 回答/块范围与主题；选区为空             | R `components/chat/useCopyAsImage.tsx`；没有对应实机图                                                                                               | 002；新增功能     |
| Q1-07 [任务控制](task-controls.html)             | G04 偏好/贡献 | 通知开关与贡献配置；没有控制贡献        | R `features/cc-agent/sidebar/{SessionTaskMenu,TaskRuntimePluginsDialog}.tsx`；`settings-general-dark.png` 通知行节奏                                 | 011               |
| Q1-08 [中断恢复](interrupted-tasks.html)         | G04 恢复      | 460px多选、未知回执不可继续；无中断任务 | R `features/cc-agent/InterruptedTasksResumeDialog.tsx`；没有对应实机图                                                                               | 005；新增功能     |
| Q1-09 [任务正文搜索](history-search.html)        | G05           | 命中片段/定位/降级；待输入关键词        | M `localDb/chatHistorySearch.ts`、`embedders/chat-history-embedder.ts`；`home-dark.png` 搜索入口                                                     | 002；新增功能     |
| Q1-10 [收件箱](task-inbox.html)                  | G06           | 四区、稍后/完成/取回；无待处理          | R `features/cc-agent/sidebar/{TaskInbox,SessionSnoozeAction}.tsx`；`home-dark.png` 切换入口/任务行尺寸                                               | 新增功能          |
| Q1-11 [任务组织](task-organization.html)         | G07           | 标签、视图、导航；无标签                | R `features/task-tags/TaskTags.tsx`；M `sidebarSettingsStoreCore.ts`；`home-dark.png` 侧栏                                                           | 新增功能          |
| Q1-12 [辅助模型](assistance-settings.html)       | G27           | 各用途/备用/检查；真实未连接            | R `components/settings/{AuxiliaryModelSection,SubagentModelSection,TipsSection,WorktreeModelNamingCell}.tsx`；`settings-general-dark.png` 设置行几何 | 023               |
| Q1-13 [显示语言](language-settings.html)         | G33           | 跟随系统/语言/有效语言；资源未就绪      | R `components/settings/LanguageSection.tsx`；`settings-general-dark.png` 语言分区                                                                    | 011               |

G03 朗读由 Q4 的真实语音贡献拥有，状态与接口在 spec §6，未另画一个虚构全局播放器。G27 工作分支命名由 Q2 自有设置贡献呈现，不在平台“辅助模型”页固定点名；此处不代替 Q2 的工作台设计。G07 表单/删除确认、G06 自定义唤回的布局约定见 spec，实施前须补对应局部交互稿，不能凭这13张主界面把所有子流程标成已画完。

## 已查看的视觉输入

- Cindy 实机（暗色、已打码）：`/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad/device/cindy/home-dark.png`、同目录 `settings-general-dark.png`。前者提供主导航、任务行和输入区尺寸；后者提供260px设置侧栏、分组间距、标签/说明/控件比例。没有对应功能实机图的页面只能以源码推导，不能声称像素对等。
- 设计包：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/assets/v6/frames/` 下 `light-002.png`、`dark-002.png`、`light-011.png`、`dark-011.png`、`light-023.png`、`dark-023.png`；字段核对 `settings.js`、`settings-dialogs.js` 与 `routes.csv`。
- `packages/topos-app/DESIGN.md` 末尾中性基线、`../../slices/r0.md` 尺寸表覆盖旧绿色配色。HTML 内嵌 `packages/topos-app/src/shared/theme/palette.generated.css` 当次完整快照，所有实际样式消费这些语义 token。自包含/不联网的用户要求覆盖常设规则要求外链 token 的形式，不会把这份设计快照写进产品。

## 交互与降级核对

- 主态、空态、加载、失败四档可从顶部切换；切换亮暗保留当前状态。主态夹具不伪造实际服务结果。
- 所有初稿内联 CSS/脚本，未加载字体、antd CDN、图片或外部服务。实现需改用现有 antd 及共享控件，原生 HTML 只用于设计几何。
- 主内容920px，侧栏260px；≤900px压缩侧栏，≤640px保留正文和顶部导航入口，不挤压气泡；表单换行、路径断词、模态正文可滚动、页脚不挤出视口。
- 中性亮暗根 token；状态用文字/图形表达；焦点轮廓可见；不使用动态装饰或背景透明，减少动态与减少透明都可用。
- 分区不默认折叠以隐藏工作；没有伪装已连接模型、使用量或可朗读服务。输入区建议不会自动发送。

## 核对回执与限制

- 按用户指令未运行产品测试、typecheck、lint、构建、真实模型/嵌入/语音、原生通知/剪贴板或任务操作；没有改产品行为。
- `git diff --check` 执行无输出（退出0）；自包含结构/相对链接/功能编号静态核对见最终检查记录。
- impeccable 机械检测执行一次，报告 `history-search.html` 一处标题跳级；已将通用提示标题改为 h2 并保持原字号。机械检查不等于视觉审阅。
- 尝试用 ego-browser 打开本机稿，返回 `Failed to start ego lite`，macOS XPC 服务不可访问，退出4。之后只读查询连接浏览器清单，返回 `The browser access host is unavailable`。没有反复重试、安装、申请提权或修改系统设置。
- 因浏览器渲染不可用，本轮**没有生成 PNG、没有完成渲染视觉核对**。13张 HTML 源稿可交指挥直接打开；不以静态检查冒充亮暗/窄窗截图通过。需指挥在可用浏览器渲染主态与空态、亮暗各档及430px窄窗，核对长文与英文。正式实施仍需事前截图归档和逐页原生窗口验收。
- 待裁决3项见 [open-questions.md](../open-questions.md)。本稿未被用户确认；所有拟公共接口尚未实现，最终名称须由单一 owner 在实施前冻结。

最终检查记录：自包含结构与相对链接检查为13文件、每文件4态、2配色，错误0；Node `vm.Script` 检查13份内联脚本语法通过；`git diff --check` 无输出。`sumi run check` delta 返回 `PASS check#r20261127033046709-8b8edd`、退出0、无 next；仅列基线既有5项 protected-paths 信息，不修改这些范围外路径。`git status --short` 仅本次 `specs/q1-tasks/` 新目录。以上均为设计产物静态检查，不是产品测试或渲染验证。
