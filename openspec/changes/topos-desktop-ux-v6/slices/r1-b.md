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

## R2：资源集合页补完（事前对照）

本轮已先登记 boundary，核对 `ours2` 六页亮暗截图与 R2a 公共接口说明。截图中的旧分段包含多项一级导航，但当前分支的 `WorkspaceRoutes` 已改为按 `collectionPlacement: resources` 过滤；因此不根据旧图回退新声明机制。Cindy 的 920px 轨道、两列轻量条目、图标 36px、单行说明、来源版本弱化和单一操作为本轮实现目标；不复制其市场数量和数据。

实施顺序：先接通技能的公开资源返回句柄，缺句柄时不显示无效动作；再将插件卡片改为清单图标或首字徽标、标题详情入口、单行描述、短状态、右侧开关或管理之一。固定原因与命令拒绝信息按需查看，不丢失。

当前 R2a 只新增资源成员声明及返回句柄，`CollectionShell` 仍缺标题隐藏、搜索折叠、页签右侧和空态图标槽。已在会话请求澄清本轮共用文件归属；得到答复前只修改本组文件。

### R2 已实施与接口

- 技能分段：消费 `navigation.targets.targets.resources`，选择插件时只经 `navigation.open` 传递该不透明句柄。缺句柄时不显示无效的插件项，跳转失败保留当前内容并可重试；读取返回不影响技能目录状态。真实调用者为 `SkillCatalogPage`，没有平台或跨插件深引用。
- 插件条目：两列无额外卡片填色的轻量条目；读取 `capability.icon` 的声明符号，未知或缺失图标显示首个完整 Unicode 字符。新增 calendar / pulse / microphone 三个通用语义映射，不按插件身份映射。
- 条目操作：共用 `capabilityToggleAvailable` 判据；无固定、依赖、部署约束且有操作端口时显示开关，否则只显示管理。所有条目的标题仍打开详情，设置继续通过详情进入。固定启用、策略管理、依赖未启用、需要配置仅显示短状态；完整原因及命令拒绝明细移至可聚焦的 Tooltip，未丢失错误信息。描述单行截断，同时保留完整提示。
- 来源筛选移入“添加插件”下拉的子菜单，已选项由 menu.selectedKeys 表达；平常只展示已安装与插件市场页签。发布草稿通过菜单进入，进入后保留可返回的已安装/市场页签。没有实际市场目录，所以仍不制造市场数量。
- 公共接口未改变；新增本插件私有 `useResourceNavigation` 和本 App 功能私有 `capabilityToggleAvailable` / `capabilityGlyphOf`，均有真实调用者。

### R2 未完成与明确交接

用户此前约束“共用壳/原语只由 R1a 修改”仍适用，而 R2a 回执中新增的是分段数据声明和资源返回句柄，不包括页头呈现接口。为避免越权，已请求澄清本轮是否可补齐以下最小接口，尚未得到答复，因此没有修改共用壳或工作栏：

- `CollectionShell.headingPresentation?: 'section' | 'toolbar' | 'hidden'`：隐藏时保留可访问页面名称；自动化与文件的单一标题在 toolbar，与操作同行；分段页面不再重复显示标题。
- `CollectionShell.searchPresentation?: 'field' | 'expandable'`：缺省兼容现有消费者；展开搜索在点击后聚焦，Esc 清空再收起，IME 组合输入期间不误收起。
- `CollectionShell.tabActions?: ReactNode`：范围放在页签右侧；当前电脑/全局来自实际本机安装范围，远程不可用不制造设备项。
- `CollectionShell.empty.icon?: ReactNode`：允许本组贡献真实语义图标排；空态主按钮只连接已有导入或浏览动作。
- 宿主工作栏的通用标题 ownership 参数：仅对明确由页面拥有页头的路由撤去重复标题，保留二级配置返回、断连提示和原生拖动区域，不能无条件删除全部插件页工作栏。

因此，R2 尚未完成重复标题删除、图标点击展开搜索、页签右侧范围、技能图标排空态，以及其他四页单一页头。自动化/智能体/文件/日历已按 `ours2` 亮暗复核，但本轮不为绕过共用接口而复制一套壳或深层 CSS 隐藏内部节点；完整视觉结果等待接口归属答复和指挥新截图。

### R2 验证记录

- `pnpm --filter @topos/app test test/features/capabilities/ui/installed-plugin-card.test.tsx test/features/capabilities/ui/plugin-management-wire.test.tsx`：共8例，新增5例覆盖真实启停、标题详情入口，以及固定/被依赖/部署策略/依赖停用四种约束下只能管理。
- `pnpm --filter @topos/plugin-skill test test/surface/resource-navigation.test.tsx test/surface/catalog-states.test.tsx test/surface/catalog-workflow.test.tsx`：3文件5例通过；新增2例覆盖句柄跳转/失败重试与缺句柄不发请求。
- App 与技能包的 `typecheck`、`lint` 通过；本次没有修改其他四包，不额外运行它们的全包测试。
- `pnpm --filter @topos/plugin-skill build`：退出码0，产物已重建；日志 `/tmp/r2b-skill-build.log`。
- Impeccable 对本轮三个页面目标机械扫描返回 `[]`；`git diff --check` 通过。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261127041929596-f3f5fb tier=delta`，退出码0，无 next。
- 额外边界检查：`pnpm --filter @topos/plugin-acceptance test test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/plugin-cross-package-boundary.test.ts`：43例通过、2例失败。两条失败同源于基线文件 `packages/topos-app/test/features/models/ui/models-settings-page.test.tsx` 的“扫描本机”字面量；`git show HEAD:<该路径>` 已确认原提交含该字面量，且本轮该文件 diff 为空。属于模型组范围，未改守卫或扩大修复范围。
- 本轮不改核心运行时、协议或存储；未跑全仓测试，未 commit / push。新视觉仍须指挥复核1280×800亮暗、窄窗与键盘路径。

### R2 共用接口续做裁决与事前目标

用户明确授权本片修改共用集合壳，覆盖此前文件归属限制，并要求补完全部集合页。将实施上节已列出的 headingPresentation、searchPresentation、tabActions、empty.icons；旧消费者缺省行为保持兼容。页头去重通过通用 `headingOwner: surface` 的整页 route 清单声明接通到宿主，避免按插件身份分支，也不无条件移除其他路由标题；离线提示和配置二级页的返回继续保留。插件/技能隐藏重复标题并保留可访问名称；自动化/文件标题与搜索动作同行；智能体在外层页头保留一份标题与创建，内部目录不重复；日历页头与范围各只有一处。目标图仍为已确认 Cindy 截图与本回执 R2 事前对照。

### R2 续做实施结果（替代上文未完成状态）

用户授权后，共用接口与全部本组接线已落地；此前“等待归属答复”的状态结束。

- `CollectionShell` 增加 headingPresentation / headingCount / searchPresentation / tabActions / empty.icons。缺省仍为旧式标题与输入框；分段页面使用 hidden，只保留区域可访问名称，不重复绘制可见标题。搜索默认图标，展开后聚焦，组合输入期间 Esc 不截断输入；第一次 Esc 清空、第二次收起并归还触发器焦点。详情返回保持查询、列表、滚动和原条目焦点。空态图标排只收贡献者提供的 ReactNode，不枚举具体贡献。
- 页头 ownership 新增 `headingOwner?: 'surface'`，仅允许 route + page。声明→宿主原样目录投影→App DTO→当前路由派生→WorkspaceHeader 真实贯通。五个本组路由声明该字段；平台资源页遵循相同规则。旧路由未声明时仍有宿主标题；断连提示和配置子页返回保留。工具行保留原生拖动标记，没有删除公共标题栏或窗口控件。
- 插件：只有左侧声明式资源分段、右侧搜索图标/发布/添加；无两层重复标题与说明。页签右侧显示真实的当前电脑全局安装范围，来源在添加下拉。已安装数量来自目录；市场没有服务，明确显示“未连接”，不编造市场数量。空态提供中性图标排和真实操作。
- 技能：使用同一资源分段，搜索与导入在页头；范围、工作区及排序在页签右侧；只在已读取的当前来源上显示真实数量。空态使用语义图标排和导入主按钮，远程未连接时保留切回本地的范围选择。旧的重复标题/说明与额外页边距已撤去。
- 自动化：标题、真实总数、搜索与新建处于同一页头；页签不再重复同一总数。左列表右详情保留；锁屏开关在运行设置组；空态紧凑。未重写调度逻辑。
- 智能体：外层只有一份标题与当前创建动作，内层目录标题说明撤去，搜索可展开；页签、数量、详情、编辑和启动能力保留。
- 文件：标题与可展开搜索同一行，类型/数量/选择移到工具插槽，保留表格选择、预览、搜索边界和真实空态。
- 日历：自身页头成为唯一标题，保留视图、同步、新建、状态筛选、提醒和真实月格；撤去叠加页边距，页头保留拖动标记。
- 已更新 `s1-interfaces.md` 与 `r1-a.md`，不再需要 R1a 重复实现接口。

### 两条边界失败的主干对照与修正

上轮“基线”指当前分支 HEAD，**不能等同主干**。本次实际导出本地 `main` 完整源码到 `/tmp/topos-r2b-main-76b54dbee`，提交为 `76b54dbee9622bef9e8e22b5dbdb903d765408e2`；复用本机已安装依赖，执行同样三个边界文件，结果 **45/45 通过**。日志 `/tmp/r2b-main-boundary.log`。没有联网刷新主干，因此结论限于本地 main 这个确切提交。

当前分支失败文件为：

1. `packages/topos-plugin-acceptance/test/package/platform-plugin-ownership.test.ts`，稳定标识零侵入断言。
2. `packages/topos-plugin-acceptance/test/package/platform-neutral-vocabulary.test.ts`，平台词汇零侵入断言。

两者都指向 `packages/topos-app/test/features/models/ui/models-settings-page.test.tsx` 的测试名称“扫描本机”。主干不含这个新增文件。这是集成分支引入的测试命名问题，不是主干遗留。本片仅将该名称改为“读取本地配置”，没有改变夹具、行为或断言，没有修改守卫。修正后当前分支三个边界文件45例全部通过；加上发行清单契约4例，本轮边界共49例通过。

### 续做验证与变异

- 公共清单字段先红后绿：`pnpm --filter @topos/plugin-contract test test/route-nav-placement.test.ts`，新增正向用例修复前因未知字段失败，修复后16例通过；含旧声明兼容、非法值/槽/布局拒收。
- 变异1：临时删掉清单页头字段解析调用，上述16例中 **4例失败**；变异2：临时取消宿主对页面页头归属的消费，App真实投影/页头测试 **1例失败**。两处均使用字节备份、finally逐字节还原；恢复后清单16例与App交互/页头3例再次通过。日志 `/tmp/r2b-contract-mutation.log`、`/tmp/r2b-heading-mutation.log`。
- App：`pnpm --filter @topos/app test test/shared/ui/collection-interactions.test.tsx test/app/composition/page-heading-owner.test.tsx test/features/capabilities/ui/installed-plugin-card.test.tsx test/features/capabilities/ui/plugin-management-wire.test.tsx test/app/composition/navigation-placement.test.tsx test/features/models/ui/models-settings-page.test.tsx`：6文件16例通过；包含展开/焦点、IME/Esc、详情返回、默认标题兼容、断连/配置子页保留与既有安装链。
- 技能3文件5例、自动化1文件4例、日历1文件2例、文件1文件4例、智能体目录1文件12例通过，命令与上文一致。连同清单16例和边界49例，本轮受影响用例共 **108例**（不重复计恢复后的复跑，也不计主干45例）。
- 本轮新增共享接口先构建 `@topos/ui` 与 `@topos/plugin-contract`，再做消费者 typecheck/build；未将旧 dist 的类型错误当成源代码缺陷，也未修改依赖或 lockfile。

亮暗与窄窗、原生材质、减少透明/动态、真实空态和键盘操作仍需指挥重新截图/真机验收；代码和测试通过不代表实机视觉已通过。没有 commit / push。

最终检查：受影响8包（ui、app、plugin-contract、plugin-skill、plugin-team、plugin-automation、plugin-artifact、plugin-calendar）typecheck/lint 均通过。UI、契约与五个资源贡献均已成功构建，构建日志 `/tmp/r2b-ui-build.log`、`/tmp/r2b-resources-build.log`；其余构建仅有已存在的打包提示，没有改阈值。最终 Impeccable 扫描返回 `[]`（`/tmp/r2b-final-design-detect.json`），新增 TSX/CSS 行没有颜色字面量，`git diff --check` 通过。Sumi 为 `PASS check#r20261127043353768-b75c27 tier=delta`，退出码0、无next，仅5条受保护路径信息项。
