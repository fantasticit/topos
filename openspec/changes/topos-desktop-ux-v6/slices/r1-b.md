# R1b 资源集合页返工

## 事前对照与实施边界

本轮在实现前核对用户提供的 ours/Cindy 截图、全部 12 张问题图，以及设计包场景 31、37、48、57、58、59 的亮暗图。沿用这些已提供的事前图稿，不另造样本图。Cindy `plugins-market-dark.png` 实际为启动画面，不作为市场布局证据；以 `PluginManagementLayout.tsx`、`plugin-motion.css` 与目录组件为依据。

| 页面 / 场景         | 差距                                                                       | 本片处置目标                                                                           |
| ------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 插件 31–33、129     | 分段混入其他一级入口；重复标题说明；来源为描边按钮组；卡片高且内容权重接近 | 来源合并为轻量下拉；收紧卡片、说明与操作；取消无条件排序说明和清除筛选；轨道最大 920px |
| 技能 37–42、121–124 | 范围和排序各占整行；分类是连续描边矩形；星形字形代替图标；单卡过高         | antd 紧凑选择并排；分类轻胶囊；统一图标与卡片结构；920px 轨道                          |
| 自动化 48           | 重复标题；锁屏开关悬空；左列过窄、详情过重                                 | 去说明；数量跟随真实列表；锁屏设置归组；左列 300px；详情标题 18px、间距 24px           |
| 智能体 58           | 页签与目录重复标题；内容过宽                                               | 保留已有动作与目录，收敛到 920px 阅读轨道；重复标题交壳 owner                          |
| 文件 57             | 重复标题；搜索/类型/数量缺少紧凑对齐                                       | 删除重复说明，工具条并排，保留真实空态与表格行为；920px 轨道                           |
| 日历 59             | 重复标题、页边距叠加；月格高度使首屏截断                                   | 使用单一日历标题；页内留白统一；月格 96px；保留完整真实事项能力                        |

目标值来源：Cindy `PluginManagementLayout.tsx` 的 max-width 920px、gap-3（12px）、搜索高 36px；`SchedulerPage.tsx` 标题 18px、左列默认 300px、空态图标 28px、段间 gap-3（12px）。颜色只消费现有主题 token。

## 需要 R1a 提供的共用接口（阻塞完整截图对齐）

1. `CollectionShell` 的标题显示策略、搜索折叠策略、页签右侧 controls 槽和自定义空态图标槽。目前标题与搜索始终绘制；本片不隐藏共用件内部 DOM，也不修改共用原语。
2. 由贡献清单声明集合分组，平台按声明组装模式。当前 `WorkspaceRoutes` 把所有 primary surface 当作插件模式；技能 iframe 也没有公开的集合模式导航端口。不能在平台按技能名字或 id 过滤，不能在插件内直接操作宿主路由。
3. 宿主工作栏对已自带页头的集合页不重复标题。自动化与日历、技能和文件的外层标题属于这一项。

以上接口未到位时，本片只交付可独立落地的局部调整，不声称完成所有 R1 对齐。

## 实施结果

- 局部调整覆盖：31–33、37–42、48、57–59、121–124、129。这里只表示相关实现已修改，**没有任何场景被宣称已通过新的实机截图验收**。
- 插件：来源按钮组改为无边框 antd Select；只在筛选生效时显示结果数与清除操作；空态主动作进入真实的未连接市场；添加按钮带下拉提示；卡片 12px 圆角、16px 内边距，说明降低字号；目录最大 920px。保留原来的安装检查、启停、详情与草稿链。
- 技能：范围、工作区、排序和导入收进一行可换行工具区；全部保留可访问标签；分类改为轻胶囊；卡片统一 Cube 图标，缩短内文间隔和最低高度。目录读取、来源、克隆、引用、编辑与远程未连接逻辑未改。
- 自动化：删除重复说明，数量来自真实任务清单；锁屏开关放入「运行设置」组，保留保存中和失败反馈；主从结构左栏最大 300px，详情间距 24px；标题改为可缩放字体 token。没有重写调度逻辑。
- 文件与智能体：内容最大 920px 居中；文件工具条可换行并移除重复说明。没有增加不存在的导入或云入口。
- 日历：页内标题统一为「日历」，视图使用下划线页签，月格最小高度从 142px 收至 96px。保存、删除、同步、提醒与日视图能力保留。
- 所有新字号最终消费现有 `--fs-*`；没有新增颜色字面量、动画、依赖或 lockfile 改动。

### 未完成与原因

- 未完成所有页面的单一页头、插件/技能互斥模式、搜索图标折叠、页签右侧范围、插件空态图标排：均依赖上文 R1a 共用接口。没有通过深层 CSS 隐藏共用组件内容来规避所有权。
- 自动化的「标题＋总数＋新建」仍未合并成单一页头；目前数量在真实列表页签中，需 R1a 头部插槽后接入。锁屏设置已归组，但还未进入页头菜单。
- 发布仍为本机草稿能力，市场数量没有真实来源，因此不伪造数字。未引入 Cindy 账号、云服务、示例版本或下载量。
- 对话框、长文详情与安装能力未作本轮视觉重写；既有行为回归通过不能替代这些场景的视觉验收。

## 公共接口

本片没有新增或修改公共接口。共用件和清单协议均未改；R1a 所需接口见上文。测试只适配实际 antd 控件角色：日历选择由 button 改用 tab，技能范围通过真实 Select 下拉选项选择，并补全 jsdom 的 ResizeObserver / matchMedia 环境。

## 验证命令与结果

- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：通过。
- 对 `@topos/plugin-skill`、`@topos/plugin-team`、`@topos/plugin-automation`、`@topos/plugin-artifact`、`@topos/plugin-calendar` 分别运行同样的 `typecheck` / `lint`：全部通过。
- `pnpm --filter @topos/app test test/features/capabilities/ui/plugin-management-wire.test.tsx`：3 条通过。
- `pnpm --filter @topos/plugin-skill test test/surface/catalog-states.test.tsx test/surface/catalog-workflow.test.tsx`：3 条通过（迟到响应隔离、远程范围不回退、读取→克隆→编辑→持久化）。
- `pnpm --filter @topos/plugin-automation test test/surface/ui/automation-pane.test.tsx`：4 条通过。
- `pnpm --filter @topos/plugin-artifact test test/surface/library/integration/library-scope.test.tsx`：4 条通过。
- `pnpm --filter @topos/plugin-calendar test test/surface/ui/calendar-page.test.tsx`：2 条通过（保存与连接缺席时保留表单）。
- `pnpm --filter @topos/plugin-team test test/node/summon-catalog.test.ts`：12 条通过。
- `.agents/skills/impeccable/scripts/impeccable detect --json <本片六页目标>`：结果 `[]`。只做了一次机检，不作为视觉通过证据。
- `git diff --check` 通过；对新增 TSX/CSS 行检索颜色字面量与 isDark 分支，无命中。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261127034053561-375843 tier=delta`，退出码 0，无 next。简报含 5 条相对基线的 control 信息项，这些文件未由本片修改。
- 本次为局部布局与控件迁移，未修改核心行为，不新增表现层断言或执行核心逻辑变异；复用上列行为回归。未跑全仓测试；没有 commit / push。

## 需要指挥重新截图 / 真机核对

1. 1280×800 亮暗主题：各页首屏信息密度、920px 轨道、控件换行、真实空态、插件固定启用原因较长时的卡片高度。
2. 760px 及更窄内容区：技能筛选不横向溢出；自动化列表/详情切换及返回焦点；文件表格横向滚动；日历中文长标题不撑破格子。
3. 键盘：技能 Select、分类切换、导入、阅读返回；自动化锁屏保存失败后可重试；日历页签→新建→取消后的焦点。
4. macOS/Windows：原生侧栏和内容表面接缝，减少透明与减少动态；本片未运行真机，不能据单测判定通过。

构建补充：`pnpm --filter @topos/plugin-skill --filter @topos/plugin-team --filter @topos/plugin-automation --filter @topos/plugin-artifact --filter @topos/plugin-calendar build` 退出码 0，五个插件产物已重建。构建存在 antd 的 `use client` 被忽略提示与大 chunk 警告，未修改打包配置或阈值。
