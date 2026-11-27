# R8b 主页面逐页对齐

## 事前差异清单（2026-11-27，实现前登记）

参考根：`/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/`；截图根为本轮指令 `scratchpad/device/`。已逐张查看 pairs8 的 plugins、skills、automation、agents 亮暗图，Cindy plugins、plugins-market、skills、skills-market、bots-list、bots-roster、bots-market 亮暗图，以及用户 31、35、40、41。plugins-market 两图实际上是启动加载画面，不能当成已安装列表证据；采用源码。agents 对照图右侧实际停在技能分类，不能证明智能体页现状。v6 037 亮暗图作为既有事前图，R8 以 Cindy 为准。

| 页面/区块     | Cindy 值与来源                                                                                                                                                     | 改前 → 目标                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 插件框与页头  | `features/plugin/PluginManagementLayout.tsx:54,77,194,203,325`，920px 框、48px 内距、两列 gap12、工具 gap6、搜索32px触发；Lucide 14/1.8                            | 已有框保留；常驻搜索→点击展开；添加按钮末位，发布文字按钮；本机目录保留真实能力                                                                                                                              |
| 插件已安装行  | `features/plugin/GhostPluginPage.tsx:3091–3210`，px14/py12、gap16、15/500 名称、13/20 单行描述、来源徽标；`plugin-motion.css:531–554,152`，两列、内容宽720以下单列 | 单列+底分隔、38图标、14/600名称、开关与详情叠放→两列紧凑行、56圆角图标、15/500、来源/异常徽标、单行描述；点击行进详情、唯一开关或详情操作。按用户明确要求采用56图标；保留现有 Phosphor regular，避免新增依赖 |
| 插件状态/详情 | Cindy 行内短状态，完整信息进管理页                                                                                                                                 | 三类大型 tooltip→短徽标；完整描述/依赖原因/命令失败进入详情。现有目录没有更新时间，不伪造时间；版本留详情                                                                                                    |
| 插件市场      | Cindy 市场内容由真实服务提供                                                                                                                                       | 保留未连接；取消三枚空态装饰图与重复操作；来源草稿仅主动添加后展示，不冒充推荐列表                                                                                                                           |
| 技能页头/分类 | `features/skillhub/SkillhubHomeView.tsx:337–384`，28/500/1.25标题、14/24引言、gap20；源码分类单行滚动                                                              | 标题与工具条间距过短、分类自动换两行→页头后48px、引言后20px、分类单行横滚，保留真实范围/排序                                                                                                                 |
| 技能卡        | 同文件408–415；两列gap12，p12、圆角12、36图标；标题14/500，描述12/16单行，元信息11                                                                                 | 图标+整块正文横排、描述两行→图标+名称+分类同排，描述/真实作者版本各占整行；无下载量则不展示                                                                                                                  |
| 自动化页头    | `computed-stats.json:scheduled.font` 18/500，scheduled亮暗图为全宽页头、右侧唯一新建                                                                               | 页头多个动作混排→搜索、运行设置/刷新工具、对话创建次操作、末位新建主操作；图标按钮透明、36高、gap6；保留真实能力                                                                                             |
| 伙伴列表/空态 | `features/bots/BotsListView.tsx:12–15` 居中14/1.43说明，无装饰插画；`BotRosterView.tsx:89–146` 创建入口与导入次操作；`BotsHomeView.tsx:1155–1170` 简洁未连接       | card背景大色块→透明工作面；搜索/群聊/私聊/导入挤正文→页头搜索、更多菜单、末位新建；空态只保留说明，主操作在页头；真实伙伴圆形占位与单行描述                                                                  |
| 智能体        | Cindy bots 不是同一数据模型，复用其紧凑页头/列表模式，不能照搬对话或云端角色数据                                                                                   | 检查现有20/500页头、两列目录及空态，不改既有数据归属；明确无有效一对一页面截图                                                                                                                               |
| 我的文件/日历 | Cindy参考目录无这两页截图；采用 scheduled 页头模式                                                                                                                 | 我的文件已为工具条标题+展开搜索；日历默认h1与小按钮不一致→20/500、36高、工具在前主操作在后；列表/月份/权限保留                                                                                               |

亮暗均消费既有主题 token，不复制参考硬编码颜色。指向/聚焦不改变盒模型；不新增动画或透明材质。窄窗按内容容器降单列。用户已指定运行截图由指挥复验，本片不声称像素验收通过。

## 实施与验证

### 已实施范围

- 场景31：插件两列紧凑行、56px图标、单行描述、来源/异常徽标，保留唯一启停位置；名称/图标/描述按钮进入详情。标题可键盘聚焦，开关不触发详情。场景33、129：市场真实未连接空态；来源草稿在主动添加后显示并保留挂载。场景34：详情补充完整依赖/配置原因与被拒命令。页头采用展开搜索及末位主操作，31–36相关入口未删。
- 场景37、38：两列技能卡改为36px图标+名称+首分类同排，单行描述、真实作者/版本/停用元信息整行；分类单行横向滚动。列表筛选、详情阅读与导入引用能力保持。
- 场景48：自动化页头18/500，搜索/运行设置/刷新在前，对话创建次操作，新建主操作在末；全部真实处理函数保留。
- 伙伴（本轮补充截图41，routes.csv没有独立场景id）：透明工作面；搜索、更多菜单、末位新建；群聊/私聊/导入与发现入口移入菜单。空态采用居中说明、不复制插画和第二个新建按钮。真实伙伴两列行、44px圆形统一头像，点击身份看资料，右侧打开真实对话；发现页只显示未连接。
- 场景58：智能体既有目录/空态与页头结构保留，标题字重600→500。场景57：我的文件现有CollectionShell工具条标题、展开搜索、真实列表/预览已符合本轮页面模式，未改代码。场景59：日历页头20/500、按钮36高，刷新/同步在前、新建末位。
- 覆盖设计语言§3/§4及R5d的差异已在design.md的R8节登记。新增React组件只从现有真实入口调用，无新数据来源，无锁文件/依赖/平台公共契约改动。

### 接口与归属

- 平台内部`PluginDetailPage`新增可选`statusDetails: ReactNode`，调用者为`PluginCollectionPage`；`InstalledPluginDetails`汇集当前能力原因与拒绝命令，完整描述仍来自真实`plugin.details`。
- 伙伴新增同包`CompanionRoster`、`CompanionRosterTools`，由`CompanionApp`消费，端口与公开协议不变。
- 建议上收：页面级主操作末位、透明工具按钮及目录页头间距；本片只使用页面自身CSS，不修改共享组件、tokens、侧栏、设置壳。

### 未对齐项与原因

1. 未运行应用、未起端口；不能宣称一比一像素验收完成。智能体/我的文件/日历没有有效Cindy逐页对照图，采用已知页面模式，只完成静态核对或局部对齐。
2. Cindy使用Lucide（14–18px，stroke1.75/1.8）；本项目已安装Phosphor，约束禁止新增依赖，本片保留regular线性图标，不伪称图标路径一比一。插件有公开symbol时继续使用该图标，缺省按已有中性类别占位。
3. 真实插件目录不提供更新时间、技能没有下载量、伙伴没有Cindy云端发现服务或同款头像；不补样本。版本保留详情，伙伴采用统一头像，发现/市场明确未连接。
4. 自动化保留任务模板、运行记录、本机配置和对话创建，日历保留同步入口，避免为了截图删除真实能力；与Cindy仅有新建按钮的页头仍有有意差异。
5. 本次只改非核心界面结构/样式与本地导航，复用既有行为用例；未改协议/权限/持久化，未新增表现层断言或变异测试。

### 验证命令与结果

- `pnpm --filter @topos/app exec vitest run test/features/capabilities/ui/installed-plugin-card.test.tsx test/features/capabilities/ui/plugin-management-wire.test.tsx`：2文件8条通过；详情和启停独立，受约束条目不提交启停。
- `pnpm --filter @topos/plugin-skill exec vitest run test/surface/catalog-workflow.test.tsx test/surface/catalog-states.test.tsx test/surface/resource-navigation.test.tsx`：3文件6条通过；真实公开读取、副本安装、原文编辑、持久化与导航降级。
- `pnpm --filter @topos/plugin-automation exec vitest run test/surface/ui/automation-pane.test.tsx`：1文件4条通过。
- `pnpm --filter @topos/plugin-companions exec vitest run test/surface/conversation.test.tsx test/surface/port.test.ts`：2文件3条通过；jsdom中已有输入组件发出height为NaN的警告，未把它当成真机通过。
- `pnpm --filter @topos/plugin-calendar exec vitest run test/surface/ui/calendar-page.test.tsx`：1文件2条通过；真实控制面保存、断连保留表单。
- 应用/技能/伙伴/自动化/日历typecheck通过。自动化初次失败因为UI dist声明缺`width`，源码已有；执行`pnpm --filter @topos/ui exec tsc -p tsconfig.build.json`刷新忽略的本地生成声明后通过，未改UI源码。
- 六个受影响包的lint及typecheck均通过（应用、技能、伙伴、自动化、日历、智能体）。智能体初次typecheck暴露plugin-contract旧声明缺DockIconState，执行`pnpm --filter @topos/plugin-contract exec tsc -p tsconfig.build.json`刷新本地忽略产物后通过；未改契约源码。初次直接对不含CSS解析器的插件包运行CSS lint出现解析错误，属于命令选择不正确，不据此改代码。后用应用的CSS配置通过stdin审查技能/伙伴/自动化修改样式，均通过；日历/平台CSS由包lint覆盖。
- Impeccable detector对六个主要修改组件返回`[]`，不替代截图验收。
- 首次Sumi检查期间仍在修改代码，检查正确停止并要求在改动结束后重跑；最终结果另见Sumi检查回执。

### 指挥真机复验

1. 1280×800亮暗插件页：两列、56图标、单行描述；长标题与多状态徽标无覆盖；全描述进入详情；鼠标停描述不弹大tooltip；点击开关不进入详情。
2. 插件/技能切换、展开搜索、Esc清空再收起、返回详情保留搜索滚动；市场不展示推荐样本，主动添加来源后草稿不丢；本机安装/发布入口仍可达。
3. 技能14分类单行滚动，键盘焦点可达隐藏的分类；单项卡片维持半宽，窄内容区降单列；200%字号无裁切。
4. 伙伴空列表/有数据/搜索无结果/菜单/创建/资料/对话/导入未连接/发现未连接；无异色大面板与重复新建主操作。新建群聊/私聊仍要求至少两个可用伙伴。
5. 自动化/日历按钮顺序、焦点反馈、亮暗与窄窗；减少动态/透明沿用既有主题机制。指向或聚焦前后按钮与行位置应稳定，页面抖动需真机boundingBox证据，不能用静态代码断言已消除。

### 最终门禁记录

- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261127154455017-8bafa2`，delta档，退出码0；无next。5条protected-paths信息来自所选基线范围，本片Git差异中没有control、manifest或lockfile改动。
- `git diff --check`：通过。未提交、未推送、未启动应用端口；不把本记录作为真机视觉验收。
