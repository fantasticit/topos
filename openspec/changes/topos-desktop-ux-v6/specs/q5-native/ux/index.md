# Q5 原生壳与生命周期 · 真实组件初稿

2026-11-27。状态：第一轮截图审阅后修订版，待指挥再次截图评审；不是已确认设计，也不是产品能力接线。旧的9份独立 HTML 已删除，由本 gallery 替代。

## 打开方式

在现有应用 Vite 服务打开 `/gallery/q5-native-preview.html`。缺省进入执行资源、有数据、亮色。下表路由均相对此服务；可直接添加 `&scheme=dark`。右下角可收起的小面板提供本地样例说明、场景、状态与亮暗切换，不占应用壳布局；资源监视器视图避让底部操作条。它不属于产品界面。

通用状态参数：`state=ready`（缺省有数据）、`empty`、`loading`、`error`、`disconnected`。样例仅存在 gallery 的 React 内存中，不发现宿主、不调用真实 RPC、原生端口或真实存储；没有新增产品路由或接入真实能力。本轮按审阅修正共用设置壳的首焦点与外观语义图标。请求、进程、用量为本地确定性样例，不可搬入生产。外部服务始终显示未连接；额外 Dock 图标仍未提供。

## 界面、位置与参照

| 编号 / 功能                           | Gallery 入口                                         | 实际上下文与 Cindy 参照                                                                                                                                                                                                                                                                |
| ------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q5-UX-01 · G26/G47 离开与重启         | `/gallery/q5-native-preview.html?view=leave`         | 真实任务壳、消息与输入器之上的共享 AppModal。默认未发送草稿；`reason=running` 展示运行中任务，只可返回/隐藏；`intent=restart` 展示重启意图。参照 Cindy `features/skillhub/SkillhubDetailView.tsx` 离开确认与 main/windowConfirmationBridge；截图无全局退出模态，沿用产品已有共享弹窗。 |
| Q5-UX-02 · G13 分屏与内容移窗         | `/gallery/q5-native-preview.html?view=split`         | 真实工作栏下左右工作面；右侧图标组切换布局、移窗及重置，antd 分屏可拖动，右侧文档满高且可滚动。Cindy `layout/{LayoutRoot,PanelDragController}.tsx` 及独立窗口控制器；没有对应实机截图，不声称还原了未知截图。                                                                          |
| Q5-UX-03 · G36 执行资源               | `/gallery/q5-native-preview.html?view=resources`     | 真实 SettingsShell → 通用 → 执行资源。参照 `components/settings/AgentResourceSection.tsx` 三字段组合预设、并发输入与优先级；`settings-general-dark.png` 的组外标题、单层行、右侧控件密度。                                                                                             |
| Q5-UX-04 · G39 Dock 外观              | `/gallery/q5-native-preview.html?view=appearance`    | SettingsShell → 外观 → Dock 图标，44px 图像、选中描边与文字。参照 `components/settings/DockIconPicker.tsx`、`settings-appearance-dark.png`。只使用仓内已授权默认品牌头像作为选择器示意；不复制其他品牌图，也不声称已有额外 Dock 资源。                                                 |
| Q5-UX-05 · G46/G47/G48 通知与应用行为 | `/gallery/q5-native-preview.html?view=notifications` | SettingsShell → 通用，通知与应用行为两组。参照 Cindy SettingsView 的通知、菜单栏、切回防误触行及 `settings-general-dark.png`。系统通知只导航，不提供批准。                                                                                                                             |
| Q5-UX-06 · G48 菜单栏摘要             | `/gallery/q5-native-preview.html?view=summary`       | 独立中性桌面与 macOS 菜单栏示意，320px弹出面板不挂在应用窗口里。尺寸参照 `native/menubar/macos-menubar-helper.swift` 的窄版宽度；数据分组参照 `main/menubar/{snapshot,collect,service}.ts`。无展开实机截图；Windows 托盘消费同一摘要结构。                                             |
| Q5-UX-07 · G49/G46 任务状态浮窗       | `/gallery/q5-native-preview.html?view=task-window`   | 主任务窗口之上的400px跨平台矩形浮窗；任务列表、完整只读命令依据、拒绝/允许一次。参照 `AgentIslandSection.tsx` 与 `settings-agent-island-dark.png`，浮窗容器沿用当前产品矩形窗口方向，不复制岛形/刘海。设置变体：`&panel=settings`；对照 v6 142 亮暗图。                                |
| Q5-UX-08 · G50 资源监视器             | `/gallery/q5-native-preview.html?view=monitor`       | 真实任务右侧工作面；整行鼠标/键盘选择，仅选中受控命令后出现底部无红框危险操作，保留二次确认。参照 `features/right-sidebar/plugins/resource-usage/ResourceUsageBody.tsx` 的表头/列表/底部动作；没有对应实机截图。失败保留旧样本并禁用结束，应用自身只读；窄窗表格局部滚动。             |
| Q5-UX-09 · G53 应用隐私遮罩           | `/gallery/q5-native-preview.html?view=privacy`       | 真实任务壳之上的真实 PrivacyScreen，恢复输入被吞并；仅应用遮罩，不是系统锁屏。设置变体：`&panel=settings`。参照 `components/settings/AwayFromComputerSection.tsx`，设置密度参考 `settings-general-dark.png`；对照 v6 171 亮暗图，颜色采用当前中性主题。                                |

## 组件与交互边界

- 复用 `AppShell`、`AppSidebar`、`WorkspaceHeader`、`AppComposer`、`MarkdownBody`、`SettingsShell`、共享 `SettingsGroup/SettingsRow/AppModal` 与 `PrivacyScreen`。新增初稿区域由 antd 表格、列表、分段、数字输入、选择、开关、提示和按钮构成。没有复制壳布局或覆盖 antd 内部 DOM。
- 设置导航来自真实 `settingsNavOf`；通用与外观分别显示本片内容，任务浮窗及隐私可从同一路由切设置上下文。无网络服务一律不模拟连接成功。
- 离开确认的空态不声称有草稿；加载和检查失败不允许继续交接；运行中只提供隐藏。动作仅改变预览内存，不触发系统退出。
- 执行资源预设组合更新字段，自定义取消预设高亮；保存反馈仅作用于本次预览。模型/线程参数不读取当前机器。
- 资源监视器结束确认只针对所选受控命令；应用自身不可结束。确认仅移除样例行，不终止任何真实进程。
- 提醒依据与批准结果由明确的本地状态决定，不解析文案；复杂请求仍返回原任务。此初稿不消耗生产请求票据。
- 减少动态效果关闭补间；弹出表面实底，不靠透明度表达层次。字体和颜色消费现有主题 token。430px 时沿用真实紧凑应用壳和设置壳行为，工具条换行、表格局部滚动。

## 评审与验证

已看 Cindy 通用、外观、浮窗设置三张暗色实机图，及 v6 142/171 的亮暗图；读取对应 renderer 组件、原生菜单栏宽度与原型字段。没有伪造 Cindy 缺失的展开截图。

已逐张查看第一轮 `device/gal/q5-46` 至 `q5-56` 的22张亮暗1280×800截图及 report.tsv，页面错误列为空；第一轮视觉审阅判定返工，不能当作通过证据。当前修订仍待指挥重新截取亮暗、窄窗及异常态，更不是 Tauri 真机验收。原生图标、菜单栏/托盘、跨屏窗口、首帧隐私与恢复焦点仍需界面实现后验证。命令与结果记在 `slices/q5-native.md` 的 gallery 阶段回执。

## 第一轮审阅修订

- 控制移至右下角浮动面板，可收起；应用壳与设置壳铺满视口。去掉额外注入的“梅莉”标题，避免压住真实侧栏新建入口。
- 输入器明确传入工作区显示名称“客户端迭代”，不再回退显示内部标识；任务名与正文保持中文工作内容。
- 共用 SettingsShell 初始聚焦搜索输入，不再聚焦返回按钮；共用设置图标映射补齐外观的调色盘图标。Q5 对话框聚焦有意义的按钮，预览内仅键盘导航呈现焦点环。
- 菜单栏摘要改为独立中性桌面及 macOS 菜单栏示意，320px面板不再叠在应用窗口上。分屏操作压缩为工作栏右侧图标组，用户消息气泡右对齐，右侧文档表面满高且内容可滚动。
- 资源监视器移除单选圆圈与默认红框动作；支持点击、Enter/空格选行，选中底中性且保留正文色。仅选中受控命令时显示底部无边框危险操作，二次确认后才移除样例进程。
- 使用常规 `vite.config.ts` 对 gallery HTML 进行生产构建，输出至临时目录，不新增专用配置或启动监听端口；构建与静态导入链通过。此验证不等于重新浏览器截图通过。
