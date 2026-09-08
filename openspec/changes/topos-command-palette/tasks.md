# 任务

## 一、UX 初稿与 spec（本次提交）

- [x] 出 UX 初稿八屏，随仓存放于 `assets/`：默认态、混合搜索结果、命令范围、
      加载／无结果／失败、行内动作与破坏性确认、深色外观、窄窗口、键位与可访问性
- [x] 保留可编辑设计源（`assets/ux-*.html` ＋ `assets/ux.css` ＋ `assets/render-ux.mjs`），
      图片可由脚本确定性重出
- [x] 出图时校验：等字体就绪、比对 `scrollWidth` 与视口宽度（窄窗口比的是 430 宽的窗口本身），
      横向溢出即报错不出图
- [x] `design.md` 记录十二条裁决、数据来源表、状态矩阵与未决问题
- [x] `specs/command-palette/spec.md` 写成行为场景，并内嵌对应屏幕编号
- [x] 稿子里的示例数据全部虚构，不含真实凭据、私人路径或任何审计原始入参

**本节完成后单独成一个提交，界面实现在其后。**

## 二、等待确认（未决，见 `design.md` 第六节）

- [ ] Q1 默认键位 `⌘K`，以及与既有 `⌘F`（对话内搜索）的分工是否需要在面板里提示
- [x] Q2 任务正文检索：**已裁决——首版不做**（2026-09-08）。UX-02 与 UX-04 已在提交前改到位：
      删去「在任务正文中搜索」一行，三态改挂到跨工作区搜索上。初稿未进入过 git 历史，不另立 v2。
- [ ] Q3 「开始新对话」这条既有标签要不要一并改成「开始新任务」（属本 change 之外的文案修正）
- [ ] Q4 桌面壳的最小窗口宽度是否会落到 430，决定 UX-07 是否在首版范围内

**其余三条未定的问题不阻塞实现**：Q1 按 `⌘K` 落稿，Q3 留在本 change 之外，Q4 只影响 UX-07
是否算首版验收项。任何一条被推翻时，先改图与 spec 再改实现。

## 三、界面实现（Red → Green → Refactor → Wire）

- [x] `AppShortcuts` 增加 `openCommandPalette`（缺省 `modifier|KeyK`），进 `SHORTCUT_COMMANDS`
      与改键冲突检测
- [x] 面板骨架：`useOpenOverlay` 登记进浮层账本，应用级快捷键在打开期间让位（用例守着
      「面板开着按 `Esc` 不掐掉正在执行的任务」）
- [x] 结果模型：四类来源的取数与固定分组排序（`session.list` / 界面命令表 /
      `library.search-all` / `workspace.list`）
- [x] 键盘层：方向键、`↵`／`⌘↵`、`⌘↑`／`⌘↓`、`→`／`←`、`Tab`、退格退出命令范围、
      `⌘⇧A` 扩大范围、`Esc` 逐层退出
- [x] 状态层：加载、无结果、失败、禁用行、破坏性确认
- [x] 无障碍：combobox / listbox / option 语义，`aria-activedescendant`，礼貌级播报，
      关闭后焦点归位
- [x] Wire：`AppWorkspace → WorkspaceOverlays → WorkspacePalette`，三条接线用例守着
      （`test/integration/command-palette-wire.test.tsx`）

### 实现落点

| 文件                                                    | 职责                                   |
| ------------------------------------------------------- | -------------------------------------- |
| `features/command-palette/model/palette-types.ts`       | 结果与动作的类型（`PaletteAction`）    |
| `features/command-palette/model/palette-commands.ts`    | 命令表：现有快捷键 ＋ 导航 ＋ 外观     |
| `features/command-palette/model/palette-results.ts`     | 匹配、固定分组、芯片计数、吸底区       |
| `features/command-palette/model/palette-nav.ts`         | 方向键、跨组跳转、`Esc` 逐层           |
| `features/command-palette/model/palette-row-actions.ts` | 行内动作表（按行的类型给）             |
| `features/command-palette/ui/CommandPalette.tsx`        | 状态与外壳                             |
| `features/command-palette/ui/palette-keys.ts`           | 键盘层（纯函数，不持状态）             |
| `features/command-palette/ui/PaletteBody.tsx`           | 结果区、动作表、吸底区                 |
| `features/command-palette/ui/PaletteRows.tsx`           | 行与三种通知块                         |
| `app/composition/WorkspacePalette.tsx`                  | 动作翻译成既有 dispatch / 宿主调用     |
| `app/composition/WorkspaceOverlays.tsx`                 | 浮层装配（顺带给 `AppWorkspace` 减重） |

### 顺带的两处统一（不是新造）

- `relativeSessionTime` / `sessionDateTime` 从 `SidebarSessionRow` 提到
  `features/conversation/model/session-time.ts`：侧边栏与面板列的是同一批任务，
  两处各写一份格式化的下场是同一条任务显示成两个时间。
- `SESSION_PHASE_LABELS` 从 `SessionStatus` 提到 `session-phase.ts`：同一条理由。

### 变异检验（实测）

| 改坏的地方                       | 红了几条 |
| -------------------------------- | -------- |
| 分组顺序：命令排到任务前面       | 6        |
| `Esc` 层级：慢查询排到动作表前面 | 1        |
| 禁用行照样执行                   | 1        |
| 搜索不再按当前工作区收口         | 5        |

四处都杀得死。后两条各只红一条，是因为它们各自只有一条用例守着——它们本来就只该有一条。

## 四、对照验收

- [x] 变异检验：见上表
- [x] 全量回归：`packages/topos-app` 379 份用例 2703 条全绿；`tsc --noEmit` 与
      `eslint src test gallery --max-warnings=0` 均通过
- [ ] 逐屏对照初稿截图检查实现，记录偏差与原因；实现截图标「实现验收」，与「设计」稿分开
- [ ] 亮／暗两档、1440 与 430 两个宽度各截一遍
- [ ] 键盘全流程在真实应用里走一遍：唤起 → 输入 → 选行 → 展开动作 → 归档确认 → 逐层 `Esc`

### 已知的实现与初稿偏差（截图对照之前就已知道的）

1. **UX-03 上画的「放大内容字号」没有实现。** 字号那三条属于 `FIXED_SHORTCUTS`
   （不可改键的固定快捷键），把它们放进命令表会与「键位只读不改、改键去设置」这条说法
   打架。命令表因此是 16 条，不是图上写的 14 条。
2. **面板里的按钮是 antd `Button`，不是原生 `<button>`。** `chrome-button.test.tsx`
   那道机检禁止界面源码手写 `<button>`；稿子上的视觉没变，实现方式变了。
3. **确认块的两个按钮共用结果行的样式**（图上是两条独立的行），行为一致。

## 已知口子

- 任务正文搜不到。宿主没有正文检索方法（`session.list` 只给标题与状态），首版按 D5 明确不做，
  页脚与空态里如实写明"仅按标题匹配"。这是一笔**登记在案的欠账**，不是被忽略的口子。
- 出图脚本依赖 macOS 上的 Chrome 与 `sips`：换平台重出图需要改 `render-ux.mjs` 顶部的路径，
  缺 `sips` 时会保留 2 倍图（体积翻四倍）而不是失败。
- 本 change 只覆盖桌面端。命令行没有同构入口，也没有计划。
- **归档走的是 `session.archive`，成功与否不回显在面板里**——面板在确认后即关闭，
  列表的变化由侧边栏那一侧的既有订阅体现。失败时用户只能从列表没变看出来。
- 跨工作区扩大搜索**每次都重新拉一遍**（`session.list` ＋ `library.search-all`），
  没有缓存。一次面板会话里连按两次会问两遍。
