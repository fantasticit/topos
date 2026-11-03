# 页头统一设计

## 根因调查（2026-11-02）

四页标题都由 `packages/topos-app/src/app/shell/AppWorkbar.tsx` 绘制，字号来自同目录 `app-workbar.module.css` 的 `--fs-2xl`（1.6rem），左内边距来自 `--space-page-inline`。正文左内边距来自 `packages/topos-app/src/shared/ui/layout.module.css` 的同一 token；宽窗为 `clamp(28px,4vw,56px)`，窄窗 16px。截图中标题左缘的绝对像素不同，不能仅凭裁图断言各页写了不同的标题 padding；代码中标题与正文的宿主基线相同。需要真机截图确认外层裁切和缩放。

| 页面     | 首块实现                                                             | 横线来源                                                                                                                                                  | 标题至首块原间距                                                                  | 内部间距与左边距                                                                                                     |
| -------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 日历     | `packages/topos-plugin-calendar/src/surface/ui/CalendarPage.tsx`     | `calendar.module.css` 的 `.tabBar { border-bottom: 1px solid hsl(var(--border)) }` 明确画出整行线；原有规则只清除 antd 导航伪元素的边框，未触及 `.tabBar` | 工作栏下留 16px + 宿主正文上内边距 20px = 36px，到页签内容另受组件布局影响        | 宿主同一 `--space-page-inline`；页签 nav 本页覆盖为 0                                                                |
| 定时任务 | `packages/topos-plugin-automation/src/surface/ui/AutomationPane.tsx` | Ant Design `Tabs` 默认 `.ant-tabs-nav::before`                                                                                                            | 16 + 20 − 根节点内联 `marginTop:-12` = 24px；nav 到正文 `--space-tab-body` = 16px | 宿主同一左边距；正文单列 gap 16px                                                                                    |
| 智能体   | `packages/topos-plugin-team/src/surface/CollaborationPane.tsx`       | Ant Design `Tabs` 默认 `.ant-tabs-nav::before`                                                                                                            | 16 + 20 − 根节点 CSS `margin-top:-12px` = 24px；nav 到正文 16px                   | 宿主同一左边距；根节点不再单独加左右 padding                                                                         |
| 技能     | `packages/topos-plugin-skill/src/surface/standalone.tsx`             | 首块是搜索栏，不绘制页签底线                                                                                                                              | 16 + 20 = 36px                                                                    | 宿主同一左边距；工具栏下 margin 16px，筛选下 margin 16px；截图约 70px 是物理像素和多层留白叠加，不是单一 70px CSS 值 |

同类审视：模型中心使用 antd 页面页签，本轮一并接入共享 `PaneTabs`。宿主插件目录页的页签样式、MCP 中心、记忆中心、知识库等存在各自的页签或标题结构；宿主正文的统一页边距覆盖这些独立页面，未使用 antd 页面页签的结构无需接入 `PaneTabs`。内部列表分隔线和编辑弹窗边界保留，因为其语义不同。MCP 的详情子页与知识库编辑区有独立信息层级，不强行改成目录页布局。

日历横线的绘制声明已经定位到 `.tabBar`，属代码级确证。2026-11-02 再次尝试 Chromium 与 WebKit：前者被 macOS Mach port 权限拒绝，后者启动时中止；当前沙箱不能取得计算样式，也不能证明截图中每个像素由哪条规则绘制。真机验收仍需核对该归因。

## 规格与源头

- 标题仍由唯一的 `AppWorkbar` 输出：`--fs-2xl` = 1.6rem，字重 640，行高 1.3，字距 −0.022em。标题及正文都读 `--space-page-inline`，宽窗 `clamp(28px,4vw,56px)`，窄窗 16px。
- 工作栏的滚动安全带保留 `--space-title-scroll-gap` = 16px；首块由正文的 `--space-title-tabs` = 8px 补足，形成 24px 的静止页头节奏。取消每页 `-12px` 反向校正。非页签页也按同一标题至首块 24px。
- 页签仅用选中标签下的短指示线，去除贯穿整行的默认底线。列表内部表示行分组的分隔线不受影响。
- 搜索到筛选、筛选到列表各取 `--space-card` = 16px。页签到正文、正文各段取 `--space-tab-body` = 16px。间距由父级栈统一持有，子项不重复加外边距。
- 窄窗沿用 16px 页边距；工具栏换行，筛选横向滚动，不裁切焦点。无新动效，减少动态效果下与默认档一致。

## 实施接线与初稿对照

现有 `AppWorkbar` 已是唯一的共享标题，故不新增第二个页头。`@topos/ui` 提供中立的 `PaneTabs`，由同级页签页面调用，并在组件自身去除 antd 导航的整行伪元素；日历自有的 `.tabBar` 边框同步删除。宿主正文上内边距由固定 20px 改读 `--space-title-tabs`（8px），与工作栏下安全带 16px 合成标题至首块 24px。自动化与协作页面撤掉各自的 −12px 反向校正，技能页面两段 16px 留白改读 `--space-card`。这些均符合 S1 v1 初稿，无视觉规格偏差。

## UX 初稿

图为结构示意，非桌面端真机截图。源文件：[pane-header-draft.html](assets/pane-header-draft.html)。

S1-L：v1，2026-11-02，初稿，宽窗亮色：

![S1-L 宽窗亮色前后对照](assets/light-wide.png)

S1-D：v1，2026-11-02，初稿，宽窗暗色：

![S1-D 宽窗暗色前后对照](assets/dark-wide.png)

S1-NL / S1-ND：v1，2026-11-02，初稿，窄窗亮色与暗色：

![S1-NL 窄窗亮色前后对照](assets/light-narrow.png)

![S1-ND 窄窗暗色前后对照](assets/dark-narrow.png)

## 交互与验收

入口、搜索、筛选、页签、创建与返回路径保持现状。加载、空态、错误、禁用状态继续占用各自页面内容区；页头不在状态切换时跳位。键盘焦点可见，窄窗横向筛选仍可键盘滚动。S1-L / S1-D 核对标题基线、留白和无整行横线；S1-NL / S1-ND 核对工具栏与筛选不断行裁切。真机对照待补。
