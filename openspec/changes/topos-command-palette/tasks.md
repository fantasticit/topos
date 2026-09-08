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
- [x] 逐屏对照初稿检查实现，记录偏差与原因（下面两节）
- [x] 亮／暗两档各截一遍；窄窗口那一档改收度量（原因见偏差 4）
- [x] 键盘全流程在真实浏览器里走了一遍：唤起 → 输入 → 选行 → `→` 展开动作 → 归档确认；
      每一步都是靠键盘事件驱动真实组件跑出来的（`assets/capture-impl.mjs`）

### 实现验收物料

**这些是实现之后的截图，不是设计稿**（设计稿是 `ux-*.png`，画在实现之前）。
由 `assets/capture-impl.mjs` 驱动 `packages/topos-app/app.html` 那份整壳预览截出，
假数据、不连宿主。重出：先在 `packages/topos-app` 起 `npx vite --port 5199 --strictPort`，
再 `node assets/capture-impl.mjs`。

| 文件                            | 对应初稿 | 看什么                           |
| ------------------------------- | -------- | -------------------------------- |
| `impl-01-default-light.png`     | UX-01    | 空查询：快捷操作 ＋ 最近任务     |
| `impl-02-search-light.png`      | UX-02    | 混合结果、命中高亮、吸底扩大搜索 |
| `impl-03-row-actions-light.png` | UX-05 上 | 行内动作表                       |
| `impl-04-confirm-light.png`     | UX-05 下 | 归档确认                         |
| `impl-05-commands-light.png`    | UX-03    | 命令范围与三个子分组             |
| `impl-06-empty-light.png`       | UX-04 中 | 无结果的两条出路                 |
| `impl-07-default-dark.png`      | UX-06    | 深色外观                         |
| `impl-08-narrow-metrics.json`   | UX-07    | 窄窗口的度量（见偏差 4）         |

![实现验收：混合搜索结果（亮色）](assets/impl-02-search-light.png)

![实现验收：命令范围（亮色）](assets/impl-05-commands-light.png)

### 实现与初稿的偏差

0. **验收图是返工之前截的**：归档确认那段文案、慢查询的「已用 N 秒」、页脚的 `⌘↵`
   都还是旧样子。重截要在 `packages/topos-app` 起 `npx vite --port 5199 --strictPort`
   之后跑 `node assets/capture-impl.mjs`——这一条留在下面的对照验收里没做完。
1. **UX-03 上画的「放大内容字号」没有实现。** 字号那三条属于 `FIXED_SHORTCUTS`
   （不可改键的固定快捷键），把它们放进命令表会与「键位只读不改、改键去设置」这条说法
   打架。命令表因此是 16 条，不是图上写的 14 条。
2. **行内动作表画在面板下方，不是浮在行右侧。** 键盘上它与结果同属一条移动线（方向键
   在其中上下走），浮层里再浮一层还要算定位与边界；功能与图上一致。
3. **任务状态那一格写「失败」，图上写的是「执行出错」。** 措辞取自
   `SESSION_PHASE_LABELS`——那张表侧边栏也在用，两处必须同一个说法。
4. **窄窗口收的是度量而不是截图**（`impl-08-narrow-metrics.json`）。headless Chrome 的
   合成器在 430 宽这一档与 DOM 那一侧对不上：`getBoundingClientRect` 说面板贴边
   （x=10、宽 410、无横向溢出），截出来的图却是宽屏布局；`setDeviceMetricsOverride`、
   `Browser.setWindowBounds`、启动参数 `--window-size` 三种设法结果一样。存一张会误导
   评审的图不如存下这份度量——它守的正是 UX-07 上那几条：贴边、不缩比例、
   次要说明与主动作提示先隐藏、状态徽标留着、页脚只剩三项、横向不溢出。
5. **面板里的按钮是 antd `Button`，不是原生 `<button>`**（`chrome-button.test.tsx`
   那道机检禁止界面源码手写 `<button>`）。视觉没变，实现方式变了。
6. **顺带给整壳预览补了任务与产物数据**（`gallery/app-preview.tsx`）：`previewBridge`
   从前不答 `session.list` / `library.search`，于是连上之后侧栏写着「任务 (0)」，
   命令面板搜什么都搜不到。那一页的本意就是"用假数据把真实 App 跑起来看全"。

### 独立评审后的返工（2026-09-08）

推送前的独立 reviewer 挖出四条必须改、两条杀不死，以及一条区分力为零的用例。逐条：

1. **归档确认的正文在说谎。** 我写的是「历史记录仍保留在工作区内，可在「工作区」页面
   重新打开」，而 `archiveSession` 实际做的是 `dropJournal` ＋ `events.drop`——**盘上的
   会话目录被拿走，全仓没有任何一处能重新打开**。破坏性动作把不可逆说成可逆是这条
   规则里最重的一种错。改成：「该任务与它的历史记录将从这个工作区中移除，无法恢复；
   正在执行的运行会被中断。需要留档请先在「我的文件」中取走它产出的文件。」
2. **`→` 永久吞掉输入框的光标右移。** 任务组按 D2 永远排第一，于是"选中行有动作表"
   几乎恒为真——用户一搜出任务，输入框里再也不能右移一格。现在只在**光标位于末尾
   且没有选区**时才拦截。
3. **确认态下按 `→` 会把动作表也摊开**，两块同时在 DOM 里；而回车仍先看 `confirming`
   ——用户看着动作表按回车，执行的是归档。键盘层与渲染层**两道都加了短路**，各有一条
   用例守着（删掉任何一道都红）。
4. **「关闭后焦点归位」勾了没做。** spec 与 tasks 都写了，代码里一处都没有。现在记住
   唤起前的 `activeElement`，关闭时还回去。
5. **零命中时头部播报「1 项结果」**：`paletteCounts` 把「以这句话开始新任务」算成了
   一条结果。它是没找到时的出路，不是结果——计数不再算它，空态两处口径这才一致。
6. **「在侧边栏中定位」与「打开任务」落到同一句 dispatch**，两条名字不同、行为一样的
   动作。删掉。**「切换到它所在的工作区」只对别处的任务给**——默认范围就是当前工作区，
   对本工作区的任务它是一条按下去什么都不变的行。
7. 慢查询补上「已用 N 秒，按 Esc 取消」；失败态补上第二条动作「只看当前工作区的结果」；
   换查询时把上一次的失败块收起来；页脚在输入非空时摆出 `⌘↵`；点范围芯片之后把焦点
   还给输入框（否则在 Chromium 上此后键盘全断）。

补的用例（每一条都做过变异确认）：

| 补上之后杀得死的                           | 红了几条 |
| ------------------------------------------ | -------- |
| 取消令牌形同虚设（迟到的结果照样扩大范围） | 1        |
| `close-palette` 把别的浮层也一起关掉       | 1        |
| 浮层开着时应用快捷键不让位                 | 1        |
| 关闭后不还焦点                             | 1        |
| 确认态下照样摊开动作表（键盘层）           | 1        |
| 确认态下照样摊开动作表（渲染层）           | 1        |
| `→` 不看光标位置，一律拦下                 | 1        |
| 计数把「以这句话开始新任务」算进去         | 2        |

**那条区分力为零的用例也换掉了**：「面板打开时应用级快捷键让位」原先用 `Escape` 验，
而裸 `Esc` 落在输入控件里本来就被 `yieldsToTextField` 挡着——把让位那段守卫整个删掉
它照样绿。现在用 `⌘B`（收起侧边栏，看得见、且没有那层豁免），并补了一条"面板关掉之后
同一个 `⌘B` 又管用了"。

### 用户评审后的三处修改（2026-09-08）

评审在真实应用里进行，逐条对着屏幕提的：

1. **两层浮层都居中。** 从前命令面板顶在 12vh、「对话内搜索」用 antd 缺省的 top 100px，
   两层各摆各的位置，用户每次都要重新找焦点在哪儿。现在面板是 `align-items: center`、
   对话内搜索加了 `centered`，两层落在同一处（`impl-09-find-in-conversation.png` 与
   `impl-01-default-light.png` 对着看）。
2. **侧栏那枚放大镜改为唤起命令面板**（`data-session-search-toggle`），带上当前键位提示。
3. **侧栏自己那个「搜索任务」框删掉。** 它只搜"已经列出来的那几条任务的标题"，而面板搜
   任务、命令、我的文件与工作区且不受列表截断影响；两个入口并存时，用户在窄的那个里搜不到
   东西，不会想到还有宽的那个。侧栏因此只剩按状态筛选，那一处的空态文案跟着改成
   「当前筛选条件下没有任务」。

这三条都有用例守着入口行为（`command-palette-wire.test.tsx` 里那条「侧边栏那枚放大镜就是
面板的入口」）；居中本身是视觉，交给上面两张验收图，不写成断言。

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
