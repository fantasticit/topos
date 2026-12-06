# 会话管理、导航与桌面原生体验：Topos 与 Cindy 的差距

路径缩写：

- T-app = /Users/custw/Documents/code/topos/packages/topos-app/src
- T-rs = /Users/custw/Documents/code/topos/packages/topos-desktop/src-tauri
- C = /private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy/apps/desktop/src

条目按用户体感影响从高到低排列。只读调研，没有运行任何一方的程序，所以启动速度、首屏这类需要实测的项没有下结论。

---

## 1. 系统通知点了不能直达任务，也没有声音｜有但明显差｜后台任务跑完或等待确认时，用户点通知只能把应用叫到前台，回来以后还得自己在侧栏里找是哪一条；通知不响，用户低头做别的事时容易错过

- **Cindy**：通知对象挂了 `click` 回调，直接 `openMainWindowSession(sessionId)` 打开对应任务（C/main/notificationService.ts:581, 1048-1050）。按事件种类决定响不响（`silent: !keepSystemSound && shouldSilenceTaskNotification(kind)`，:1021），另有 agent-island 的声音兜底（C/main/agent-island/soundFallback.ts）。用户在应用里处理完交互后，对应的待确认通知会被收回（`dismissSessionInteractionNotifications`，:208）。
- **Topos**：macOS 走 UNUserNotificationCenter，委托只实现了 `willPresentNotification`，没有实现 `didReceiveNotificationResponse`（T-rs/src/macos_notifications.rs:24-37）。请求的 identifier 是随机 UUID，content 只设置了 title/body，没有 userInfo、没有 sound（:76-86），所以点通知时拿不到 sessionId。非 macOS 平台用 tauri 通知插件，同样只设置 title/body（T-rs/src/background_notifications.rs:257-266）。前端那条投递路径的载荷也只有 `{title, body}`（T-app/platform/desktop/notify.ts:23-26）。「主窗口打开指定任务」的通道其实已经有了（T-rs/src/open-task.rs:11-27，菜单栏摘要窗在用），只是通知没接到这条通道上。
- **改进方向**：通知带上 sessionId/workspaceId，补 `didReceiveNotificationResponse`（Windows 走 toast 激活参数），复用 `open_task`；完成和等待确认这两类通知要响声，并能在设置里关闭。

## 2. 没有 Dock / 任务栏角标，也没有「未读完成」标记｜缺失｜多条任务并行时，用户看不出哪几条已经跑完、还没去看。任务一旦回到 idle，侧栏状态图标直接消失，和「从来没跑过」的任务长得一样

- **Cindy**：`markSessionNeedsAttention` / `clearSessionAttention` 维护一个需要关注的会话集合（C/main/appBadgeService.ts:122-179）。macOS 用 `app.dock.setBadge(count)`（:252），Windows 用覆盖图标（C/main/windowsBadgeIcon.ts），Linux 闪烁（:232）。侧栏行上有 `hasAttentionNotification` 红点（C/renderer/features/cc-agent/sidebar/SessionItem.tsx:491-531，C/renderer/components/sidebar/AttentionDot.tsx），行菜单里有「标为已读」（SessionTaskMenu.tsx:393-396）。
- **Topos**：Rust 侧全文没有 badge / set_badge / request_user_attention 一类调用（在 T-rs/src 下 grep 为空）。行状态只在活动态时画图标，`idle` 时直接返回 null（T-app/features/conversation/ui/SessionStatus.tsx:25-27），而「刚跑完没看」和「本来就闲着」在列表上没有区别。
- **改进方向**：在宿主侧（或前端）维护「完成或等待确认后还没打开过」的集合，驱动侧栏行上的未读标记和 Dock/任务栏角标，打开任务时清掉。

## 3. 侧栏任务行只能归档：没有右键菜单，不能重命名、置顶、删除｜有但明显差｜对列表做任何整理（改名、钉住常用任务、删掉垃圾任务）都要先点进任务，再去顶栏的「…」里找；置顶用户根本做不到

- **Cindy**：行上有右键菜单和双击重命名（C/renderer/features/cc-agent/sidebar/SessionItem.tsx:769-777, 1124, 1143）。菜单项包括置顶/取消置顶、稍后提醒、重命名、静音通知、标为已读、在新窗口打开、移到项目、归档、删除，每一项都显示快捷键（SessionTaskMenu.tsx:310-316, 344-475）。
- **Topos**：行组件只有一个归档按钮（T-app/features/conversation/ui/SidebarSessionRow.tsx:47-60），没有 onContextMenu。重命名只在任务页工具栏的「任务操作」菜单里，而且要弹框（T-app/features/conversation/ui/tasks/TaskActions.tsx:38-51, 69）。`pinned` 只能由插件通过 presentation 下发（T-app/platform/host/contracts/session-presentation.ts:26），用户没有操作入口；全仓 app 里没有「置顶」这个用户动作（grep 为空）。永久删除只在「设置 → 已归档任务」里（T-app/features/archived/ui/ArchivedTasksPane.tsx:141）。
- **改进方向**：给 SidebarSessionRow 加右键菜单和双击行内改名，复用已有的 `session.rename`；增加用户级置顶（需要宿主持久化）。

## 4. 任务标题只是第一句用户消息的原文，没有自动摘要标题｜有但明显差｜侧栏里满是被截断的长句、开头相同的指令（「帮我看下…」），很难一眼认出是哪条任务

- **Cindy**：首轮结束后用模型生成标题，用户改过的标题不会被覆盖（C/main/maker-ipc/sessionAutoTitle.ts，sessionAutoTitleCore.ts，`persistSessionTitleIfStillDraft`）。
- **Topos**：标题按四档回退：插件给的 title → 日志里第一句用户消息 → 转录里第一句 → preview（T-app/features/conversation/model/session-title.ts:39-60）。宿主侧同样只取第一句（T-app 注释指向 topos-host/src/session-logs.js 的 `titledSessions`，T-host/src/session-list.ts:102）。宿主和 core 里没有找到任何标题生成逻辑。
- **改进方向**：首轮完成后在宿主里用当前模型（或小模型）生成一个短标题，写进会话元数据；用户手动改过的标题不再覆盖。

## 5. 正文搜索藏得深，主搜索只匹配标题｜有但明显差｜用户记得「那次聊过 xxx」却搜不到；真正的全文搜索要进某个任务的「…」菜单才能找到

- **Cindy**：侧栏常驻搜索框，关键词（FTS）和语义（向量）混合检索，结果带命中片段高亮（C/renderer/features/cc-agent/sidebar/ConversationSearchBox.tsx:1752-1769, 2143-2151），可以按项目筛选范围。
- **Topos**：命令面板（侧栏「搜索」按钮和 Cmd+K）的任务分区只对标题做匹配（T-app/features/command-palette/model/palette-results.ts:212-216）。宿主其实已经有 `history.search` 正文搜索（topos-host/src/q1-task-rpc.ts），但界面入口只有任务页「任务操作」菜单里的「搜索任务正文」（T-app/features/conversation/ui/tasks/TaskActions.tsx:80，TaskManagementDialog.tsx:269-277）。而且这一项只在 management 上下文存在时才出现（TaskActions.tsx:73）。
- **改进方向**：命令面板在标题匹配之外再调用 `history.search`，单独开一个「正文」分区并显示命中片段，把那个深层入口去掉。

## 6. 主窗口大小和位置不记忆｜缺失｜每次启动都回到 1280×800 默认尺寸，外接屏或分屏的用户每次都要重新拖

- **Cindy**：`electron-window-state` 持久化主窗口的 bounds 和最大化状态（C/main/bootstrap-electron.ts:152, 5339），另有最大化恢复和工作区越界修正（C/main/mainWindowMaximizeRecovery.ts，mainWindowWorkAreaBounds.ts）。
- **Topos**：初始尺寸写死在 T-rs/tauri.conf.json:20-21。Cargo 依赖里没有 tauri-plugin-window-state（T-rs/Cargo.toml:29-56）。`Moved/Resized` 事件只为内容窗记位置（T-rs/src/lib.rs:2035，content-placement.rs），主窗口只有「拉回可见区域」的救援逻辑（lib.rs:1801-1831），没有保存。
- **改进方向**：接入 tauri-plugin-window-state（或在 lifecycle 里自己存 bounds 和最大化状态），恢复时复用现有的 window_rescue 越界校验。

## 7. 宿主断连时只有一行静态的「未连接」｜有但明显差｜后台服务挂了或正在重启时，用户只看到顶栏一个「未连接」，不知道是在重连、要不要等、草稿会不会丢，也没有重试按钮

- **Cindy**：浮动横幅分四种状态：连接中、恢复中、重试中、需要配对，带 spinner、说明「草稿会保留」，还有「重试」按钮。恢复后强制刷新会话列表（C/renderer/components/HostConnectionNotice.tsx，`HostConnectionBanner`、`observer.retry()`、`sessionsStore.forceRefreshAll`）。
- **Topos**：工作栏状态区在断连时显示一个图标加「未连接」（T-app/app/shell/AppWorkbar.tsx:131-140）；插件页上是一行「未连接到后台服务」（T-app/app/composition/WorkspaceHeader.tsx:44-48）。两处都没有重连进度，也没有操作入口。Rust 侧有 `supervise` 重启循环（T-rs/src/daemon.rs:6），但重启状态没有传到界面。只有首屏引导失败时才会说「正在重新连接；若仍无法载入请退出重开」（T-app/app/bootstrap/bootstrap-recovery.ts）。
- **改进方向**：把 daemon 的监督状态（重启中 / 第 N 次重试 / 失败）推给前端，换成带「重试」和「草稿已保留」说明的横幅。

## 8. 不能在新窗口打开任务｜缺失｜想并排看两条并行任务，或者把一条长任务拖到另一块屏上盯着，都做不到

- **Cindy**：二级窗口是完整的 MainLayout，用 `bootSession` 直接定位到会话，还预热了备用窗口来降低打开延迟（C/main/secondary-windows.ts:7, 365-385, 418）。行菜单有「在新窗口打开」并配了快捷键（SessionTaskMenu.tsx:461，shared/appShortcuts.ts 的 `open-task-new-window`）。
- **Topos**：多窗口只有两种：插件 surface 的内容窗（T-rs/src/content-window.rs:6-12，T-app/platform/desktop/content-window.ts）和菜单栏摘要窗（T-rs/src/summary-window.rs）。app 里没有「新窗口打开任务」的入口（grep「新窗口」只在 content-window 的错误文案里出现）。
- **改进方向**：复用内容窗的建窗流程，加一个 `?session=` 启动参数，只渲染该任务的转录视图。

## 9. 快捷键覆盖面窄，没有「跳到下一条需要关注的任务」｜有但明显差｜重度用户还是得靠鼠标对任务做归档、改名、置顶等操作；多任务并行时没法一键跳到正在等确认的那条

- **Cindy**：大约 60 个可改键的快捷键，包括 session-next-attention、Cmd+1…9 跳到第 N 条、归档、删除、置顶、重命名、静音、复制链接、新窗口打开，还有快捷键速查表（C/shared/appShortcuts.ts:219-339, 289, 762；C/renderer/components/shortcuts/ShortcutCheatSheetDialog.tsx）。
- **Topos**：12 个快捷键，任务相关的只有新建、上一条、下一条（T-app/features/preferences/model/app-shortcuts.ts:26-42），没有针对任务的动作快捷键，也没有速查表。
- **改进方向**：补齐「下一条待确认/已完成」「归档」「重命名」「Cmd+1…9」这几个高频快捷键，把它们显示在行菜单里。

## 10. 没有深链接（URL scheme）｜缺失｜外部工具、文档、IM 消息都不能一键把人带到某个任务、某个设置页

- **Cindy**：`cindy://session/<id>`、`cindy://project/<dir>`、`cindy://settings/...`、`cindy://plugins/<id>` 等，冷启动和第二实例的 argv 都能处理（C/main/deepLink.ts:4-18, 241-245, 710；C/main/windowsDeepLinkHandoff.ts）。
- **Topos**：只接入了 tauri-plugin-single-instance（T-rs/src/lib.rs:1901），回调里 argv 被丢弃（`|app, _argv, _cwd|`）。没有 deep-link 插件（T-rs/Cargo.toml）。
- **改进方向**：接 tauri-plugin-deep-link，先支持 `topos://session/<workspace>/<session>`，复用 `open_task`。

## 11. 已归档任务的入口太深｜有但明显差｜误归档后，6 秒撤销窗口一过，用户就得去「设置」里找

- **Cindy**：行菜单里有归档和取消归档（SessionTaskMenu.tsx:473-474），侧栏筛选里能看到已归档的任务（C/renderer/features/cc-agent/sidebar/SidebarFilterPopover.tsx，未逐行核对）。
- **Topos**：撤销提示做得不错（T-app/features/archived/ui/ArchivedToast.tsx:21-33, 45-60），但长期入口只有「设置 → 已归档任务」。侧栏的阶段筛选不包含已归档（T-app/app/shell/AppSidebar.tsx:149-156，SidebarTaskFilter.tsx）。
- **改进方向**：在侧栏筛选里加「已归档」一项，直接复用 ArchivedTaskRows。

## 12. 托盘和菜单栏｜基本持平｜—

- **Cindy**：有 menubar 快照窗（C/main/menubar/）和 Linux StatusNotifier 托盘（C/main/linuxStatusNotifier.ts）。
- **Topos**：托盘菜单有任务摘要、打开、检查更新、退出（T-rs/src/lib.rs:1859-1880）。摘要窗按光标所在屏幕定位，能调用 `open_task` 打开任务（T-rs/src/summary-window.rs，open-task.rs）。差距在于托盘图标本身不反映「有任务在跑」或「有任务待确认」（tray_icon.rs 只按主题切换图标，T-rs/src/tray_icon.rs:1-18）。
- **改进方向**：托盘图标或 tooltip 显示运行中和待确认的数量（可以和第 2 条共用同一份计数）。

## 13. 命令面板｜持平，部分 Topos 更好｜—

- **Cindy**：用 `>` 前缀切到命令模式，`@` 前缀切到项目，分区为项目、任务、命令（C/renderer/components/shortcuts/CommandPaletteDialog.tsx:76-87, 217-220）。
- **Topos**：分区为快捷操作、最近任务、任务、命令、文件、工作区，跨工作区搜索，行上有二级动作（归档、切换工作区，T-app/features/command-palette/model/palette-results.ts:76-103，palette-row-actions.ts:19-33），还能「以『xxx』开始新任务」（:252）。短板只有一个：任务只按标题匹配（见第 5 条）。

## 14. 应用内更新｜基本持平｜—

- **Cindy**：侧栏有 UpdateBanner（C/renderer/components/sidebar/UpdateBanner.tsx），重启前做安全检查（C/main/updateRelaunchSafety.ts）。
- **Topos**：签名在线更新支持自动检查（T-rs/src/online-update.rs:22-35, 134），侧栏有更新卡片（T-app/features/diagnostics/ui/OnlineUpdateNotice.tsx，挂在 AppSidebar.tsx:401），托盘里可以检查更新。「重启前有任务在跑」这类保护在 Topos 侧没有核对，未确认。

## 15. 后台运行时的应用内提示｜Topos 不差｜—

- **Topos**：有一个应用内的进度通知组件，覆盖其他会话的排队、运行、待确认、结束、失败，带「打开」和「停止」（T-app/app/composition/SessionProgressNotifications.tsx）。还有一个按状态跃迁去重、前台不重复通知的策略（T-app/app/composition/notify-policy.ts）。在桌面端，这个前端策略被禁用，改由 Rust 后台通道投递（AppWorkspace.tsx:179，background_notifications.rs）。所以第 1 条的缺口完全落在 Rust 那条路径上。

---

## 最该先修的 3 条

1. **通知点击直达任务并响铃，同时补上 Dock/任务栏角标和侧栏未读标记**（第 1、2 条）。后台多任务并行是这类产品的核心场景，现在「跑完了 → 知道 → 一下回到那条任务」这条链路在 Topos 上是断的。所需零件（`open_task`、状态跃迁判定、通知通道）都已经有了，主要是接线。
2. **侧栏任务行加右键菜单和双击改名，再加用户级置顶**（第 3 条），**同时做自动摘要标题**（第 4 条）。列表难认、难整理是每天都会碰到的摩擦，`session.rename` 的 RPC 已经存在。
3. **命令面板接入正文搜索**（第 5 条），**同时记住窗口位置和大小**（第 6 条）。正文搜索的宿主能力已经有了，只差入口；窗口状态接一个插件就能补上，属于低成本但每次启动都能感受到的修复。

一行摘要：Topos 的通知、标题、搜索、改名这些底层能力大多已经存在，但没有接到侧栏行、系统通知和 Dock 这些用户最常碰到的触点上。Cindy 好用的地方主要在这些触点的接线，而不是功能本身更多。
