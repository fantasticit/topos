# 全页面布局独立审查 v2

日期：2026-11-05。源码基线：`7406ec440` 所在工作树。模式：Operate；阅读型正文局部采用 Read。范围：桌面主页面、设置、插件自有页面与主要浮层的结构性审查。状态：**源码与存量图片审查，尚未进行当前构建的全页视觉验收**。

## 证据与边界

本次先按 impeccable `reference/layout.md` 的阅读顺序、分组、节奏、结构、密度、适配及极端状态逐项检查，未运行 detector；避免机械提示提前决定判断。读取了根 AGENTS、`control/rules/ux-design-principles.md`、`ux-design-workflow.md`、`plugin-boundary.md`，以及 `packages/topos-app/PRODUCT.md`、`DESIGN.md`。未修改业务源码、未启动开发服务、未碰 AIGC 进程。当前 fs.watch 的 EMFILE 限制意味着现阶段不能将未发生的当前运行观察写成事实。

以下所有源码路径相对仓库根。证据分三级：**S（源码确定）**为可直接定位的声明或结构；**V（存量图观察）**只说明指定构建、指定状态；**R（待实测风险）**为源码推导，应以当前真机确认后再定最终严重度。P2 表示会损伤实际任务完成效率的局部问题，P3 表示一致性与节奏问题。没有足够证据把本次发现升级为 P1。

本次实际打开并查看的存量图：

- [日历亮色，构建 3cdce9b1c](assets/live-light-3cdce9b1c.png)、[日历窄窗，同构建](assets/live-narrow-3cdce9b1c.png)。本 change 的 tasks 明确记录 macOS Tauri/WKWebView，窄窗约 521px；不能把它当成 430px 真机证据。图上保留原生外框；像素截图有显示倍率，不能直接把图片宽度当 CSS 视口。
- [记忆窄窗，构建 3a648eb0e](../topos-memory-settings-feedback/assets/live-narrow-3a648eb0e.png)。对应 tasks 记录 Windows WebView2、856×802。另查看了 9ff5fc13b 旧图；该 change 已标其为历史记录，结论以 3a648eb0e 为参照。
- [添加模型窄窗，构建 1b3dc1532](../topos-model-sync-copy/assets/live-light-narrow-900-1b3dc1532.png)。对应 tasks 记录 Windows WebView2、900×700。

这些图片与现有源码在页面结构上相符，但不是当前 HEAD 的全状态重拍；没有据此宣称其他页面已验收。未查看的旧设计图不计为实现证据。

## 页面族与入口清单

完整性依据为 `AppSettings.tsx`、`settings-nav.ts`、`WorkspaceRoutes.tsx`，以及各包 `package.json` 的 `toposPlugin.declares.surfaces`。插件清单是动态贡献；以下列的是当前仓库自带页面族，不应复制成平台硬编码表。

| 页面族                 | 当前入口／主组件                                                                                       | 布局与审查重点                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 初次使用               | `app/onboarding/{AppOnboarding,Onboarding}.tsx`                                                        | 称呼、工作区、模型三步；单任务卡片、进度、嵌入模型中心、跳过与继续           |
| 起始页／新建任务       | `app/composition/Launchpad.tsx`、`shared/ui/layout.module.css .launchpadAxis`                          | 左对齐问候 → 说明 → 输入区；共享 920px 工作宽度                              |
| 当前会话               | `app/composition/ConversationWorkspace.tsx`、`features/conversation/ui/transcript/AppTranscript.tsx`   | 对话 → 当前请求 → 输入坞；过程、附件、排队、后台活动；预览／检查器与对话分栏 |
| 工作区与任务导航       | `app/shell/{AppSidebar,SidebarWorkspaceGroups}.tsx`、`features/conversation/ui/SidebarSessionRow.tsx`  | 树归属、当前项、展开／收起、窄窗遮罩，不把导航重画成独立内容卡               |
| 插件中心               | `app/composition/AppPanes.tsx`、`PluginCatalogPane.tsx`、`features/capabilities/ui/CapabilityPane.tsx` | 目录与内置能力、拒绝项／加载失败；图标—内容—动作轴；配置二级页               |
| 智能体                 | `topos-plugin-team/src/surface/CollaborationPane.tsx`、`OwnerSummonCatalog.tsx`                        | 目录、筛选、详情、新建与编辑；宿主滚动、命名容器查询                         |
| 技能                   | `topos-plugin-skill/src/surface/{standalone,SkillTabs,SkillCard}.tsx`                                  | 搜索／筛选 → 类别 → 卡片；详情、安装、删除弹窗                               |
| 定时任务               | `topos-plugin-automation/src/surface/ui/`                                                              | 页签、执行服务状态、筛选、任务卡、模板；编辑与详情；设置诊断贡献             |
| 日历                   | `topos-plugin-calendar/src/surface/ui/`                                                                | 月历、当日、事项列表；同步、新建、月份切换、过滤；编辑与提醒浮层             |
| 我的文件               | `topos-plugin-artifact/src/surface/library/ui/AppLibrary.tsx`                                          | 搜索／类型 → 树形表格 → 侧边预览；可拖分栏；窄窗切为单内容面                 |
| 通用设置               | `features/preferences/ui/GeneralCenter.tsx`、`UserCenter.tsx`                                          | 后台运行、通知、称呼；组头—设置行—说明与控件                                 |
| 快捷键设置             | `features/preferences/ui/AppShortcutSettings.tsx`                                                      | 说明、动作／键位／重置列表与发送方式                                         |
| 模型设置               | `features/models/ui/ModelCenter.tsx`                                                                   | 模型、提供商、默认项；添加／选择／详情抽屉／回填；容器感知表格               |
| 使用概览               | `features/diagnostics/ui/ProfileCenter.tsx`                                                            | 总览指标、热力图、排行、明细；图表和数据面保持密度                           |
| 安全中心               | `features/security/ui/SecurityCenter.tsx`                                                              | 概览、规则、审计、高级；模式与作用域、筛选、创建、列表、详情                 |
| 诊断                   | `features/diagnostics/ui/{DiagnosticsCenter,ReplayCenter}.tsx`                                         | 环境自检、失败分组、运行明细、会话回放及插件诊断贡献                         |
| 已归档任务             | `features/archived/ui/ArchivedTasksPane.tsx`                                                           | 搜索／工作区过滤 → 列表 → 恢复或删除                                         |
| 设置：外观             | `topos-plugin-app-theme/src/surface/{standalone.tsx,standalone.css}`                                   | 方案、主题、排版、背景与效果；即时设置反馈                                   |
| 设置：记忆             | `topos-plugin-memory/src/surface/ui/MemoryCenter.tsx`                                                  | 整理可用性、全局／工作区分组、卡片、编辑与历史                               |
| 设置：Agent 对话       | `topos-plugin-external-agent/src/surface/`、manifest `agent-conversation`                              | 设置栏页；并有运行时配置、监控与授权浮层                                     |
| 插件配置：Agent 运行时 | 同包 manifest `agent-runtimes`，`ui/external-agent.module.css`                                         | 运行时目录、档案与连接编辑、配置明细                                         |
| 插件配置：消息助理     | `topos-plugin-assistant-channels/src/surface/ui/`                                                      | 本地助理／通道目录与连接设置；另有会话助理设置面板                           |
| 插件配置：MCP 服务     | `topos-plugin-mcp/src/surface/ui/McpCenter.tsx`                                                        | 服务卡、详情、工具、编辑、导入、凭据；另有请求内联配置                       |
| 插件配置：知识库       | `topos-plugin-wiki/src/surface/ui/WikiPane.tsx`                                                        | 工作区工具行、目录、文章／关系图、页面关系浮层、来源和媒体                   |
| 插件配置：网页访问     | `topos-plugin-web/src/surface/ui/WebSettings.tsx`                                                      | 状态、搜索与抓取配置；容器感知字段行                                         |
| 插件配置：文档渲染     | `topos-plugin-document-render/src/surface/ui/`                                                         | 探测状态、位置与设置；容器感知字段行                                         |
| 插件模型配置           | `features/capabilities/ui/PluginModelSection.tsx`                                                      | 任意插件声明的模型槽；不需要自有 surface 的能力也能有这一节                  |

没有页面贡献的插件不虚构页面：如工作项、子代理、流程等能力由运行／对话集成承载。模型绑定型能力可只有通用配置节。连接器与消息通道不按包数重复计算为一级页面；其界面按声明挂到 owner 的目录或设置流程。

主要浮层族也在范围内：

| 浮层族                                 | 入口／样式依据                                                                     | 本轮结论                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 设置总容器                             | `AppSettings.tsx`、`app-settings.module.css`                                       | 定高双区、独立导航／正文滚动、固定标题与关闭；窄窗导航变横向。保留框架，见 L01 |
| 全局搜索与命令                         | `features/command-palette/ui/CommandPalette.tsx`、`command-palette.module.css`     | 查询、范围、结果、次级操作分层；见 L08；当前图片待补                           |
| 工作区新建／文件夹浏览                 | `features/workspaces/ui/{CreateWorkspaceModal,FolderBrowserModal}.tsx`             | 字段、目录局部滚动、固定操作；长目录待确认                                     |
| 对话搜索／大纲／附件预览               | `features/conversation/ui/transcript/`、`preview/PagePreviewPane.tsx`              | 局部导航，内容和编辑操作应保留当前会话因果；长标题与并行预览待确认             |
| 对话请求与授权                         | `features/conversation/ui/requests/`、外部运行时 `composer/`                       | 标题与材料分层、单一作答位置、长材料局部展开；已有明确设计，不能因密度删去语义 |
| 输入区选择器                           | `composer/{ComposerPlus,SlashPicker,ComposerShortcutPicker}.tsx`、模型与召集选择器 | 锚定触发点；类别、候选、辅助说明；选项长文与键盘焦点待确认                     |
| 模型、技能、智能体、定时任务与事项编辑 | 对应 owner 下的 modal/drawer/dialog                                                | 平台共享 modal 高度／滚动规则；内容由 owner 排版，不能让平台按插件调尺寸       |
| 运行监控／轨迹／团队活动               | external-agent `monitor`、trajectory `trajectory-pane.module.css`、team inspector  | 并行任务信息维持紧凑密度；不是营销卡；双栏与窄面板待确认                       |
| 图片灯箱／文件预览／媒体               | `topos-ui/src/shared/{file-preview,ui}/`                                           | 图像、代码、文档各自的局部滚动有任务理由，不做全局一刀切                       |
| 连接授权、导入、凭据及外部连接器       | MCP 与消息助理 owner                                                               | 凭据表格、长端点、授权返回路径；见 L04、L07                                    |
| 提醒、错误与反馈                       | calendar app-feedback、`PluginFeedback.tsx`、`PluginSurfaceStates.tsx`             | 固定反馈不能与任务操作争空间；窄窗／多条提醒待确认                             |

## 共用布局链与空间主张

1. **窗口层**：`shared/ui/layout.module.css .root → .frame → .main → .workArea` 控制标题栏、侧栏与工作面。macOS overlay 与 Windows 的安全带不同，不能通过统一加 top padding 抹平。
2. **页面层**：`app/shell/app-workbar.module.css` 出页标题；`shared/ui/layout.module.css .body` 出正文 gutter 与滚动。`tokens.css:410` 的 `--space-page-inline: clamp(28px,4vw,56px)`，760px 以下为16px，是唯一页面横向间距。标题安全带与 `--space-title-tabs` 分工已存在。
3. **内容层**：page 型插件由宿主正文滚动；有固定内部框架的工作面才保留各栏独立滚动。`PluginSurfaceHost` 可挂 iframe 或 embedded；**embedded 的 @media 读整窗，不读页面剩余宽度**。当前多个主要插件已声明 embedded，布局适配不能统一假设为 iframe。
4. **设置层**：设置弹窗最大宽1120、定高 `min(82vh,700px)`；导航224，右栏横向内边距2×24。640px以下改横向导航。故在窗口仍大于媒体断点时，内容可能已小于该断点；安全中心是平台组件，始终存在这个问题。
5. **对话层**：对话与输入共享920px上限；输入坞定位在 `.conversationColumn`，高度来自 `--dock-height` 实测；预览拖拽共享中性 resize primitive。不能再用常量补下内边距。
6. **浮层层**：`shared/theme/antd-modal.css` 集中处理高度上限、标题和页脚不滚、中间正文滚及标题栏安全区；owner 只写内容，不复制滚动壳。

空间主张：保持“导航架＋安静工作面”。主任务轴先于辅助事实；页面内部用 8／12／16／24px 等已定义语义节奏表达关系。高频对话、目录和审计使用紧凑行；低频复杂配置用字段组；阅读正文保持合理行长。**不把所有页面套成同一组大卡片，不为了少而隐藏必要判断，不为了统一而制造第二个 gutter。**

## 逐项发现及最小修法

### L01 · 设置右栏适配判据错层（P2，S＋R）

- 路径／选择器：`app/composition/app-settings.module.css .nav/.content`；`features/security/ui/security-center.module.css .hero/.metrics/.auditRow/.ruleCreateRow`，断点为 viewport 760／900。
- 事实：设置自身宽1120、导航224、右栏横向padding48；900px窗口里的实际内容宽显著少于900。安全概览 hero 同行有44px图标、说明和两个 Select；审计行固定150＋120px两列，再加32px列间距和32pxpadding，已经占334px，才轮到中间摘要。紧凑内容面仍可能执行宽表格拓扑。
- 影响：阅读主轴被固定元数据挤压；审计摘要过早截断，模式／作用域控件与说明相互争位。源码确定判据错层，具体溢出区间须实测。
- 最小修法：在安全中心自己的稳定祖先建立命名 inline-size container（例如 `security`，用 `@container security` 避免嵌套字段读错近邻容器）；把内部列重排判据改为内容宽，不改设置导航宽，不复制第二套窄页。hero 的控制区作为一组，在不够时落到说明下方；审计按时间→摘要→结果保留同份DOM。规则创建在更窄内容面还需单列档。
- 验证：整窗900／760但右栏保持纵向导航、正文360～620区间；长工具名／路径、200%文字、键盘DOM顺序；空审计与多个筛选并存。

### L02 · 技能页工具行只在620px整窗断列（P2，S＋R）

- 路径／选择器：`topos-plugin-skill/src/surface/standalone.css:25 .skill-toolbar`、`:266 @media(max-width:620px)`；manifest `skills.execution=embedded`。
- 事实：宽档轨道下限180＋140，再加中间按钮auto与20px gap。整窗宽并不能保证减去侧栏和gutter后仍够这三格。
- 影响：搜索、安装动作、来源筛选在中窄工作面可能被压缩或溢出；窄窗规则启动过晚。卡片网格本身已采用 `minmax(min(100%,300px),1fr)`，无需一并推倒。
- 最小修法：给 `.skill-page` 中性 inline-size container；工具行按它可分配的宽度重排。保留顺序与类别横向导航；搜索优先，安装维持可见，筛选下移；不把功能藏进折叠。
- 验证：侧栏展开／收起同窗口；搜索长词、筛选长标签、无结果；Tab顺序一致。

### L03 · 外观字段固定下限与设置内容宽脱节（P2，S＋R）

- 路径／选择器：`topos-plugin-app-theme/src/surface/standalone.css:442 .setting-row`、`:487 @media(max-width:560px)`；manifest为embedded。
- 事实：字段行列下限160＋180、gap18、padding28，共386px；父 `.settings-panel` 又有边界。设置右栏或文字缩放时可能不足386，而整窗仍大于560；overflow:hidden会让溢出内容更难被发现。
- 影响：文字与滑块／输入控件失去合理分工，右侧内容可能裁切。现有图片不覆盖该条件。
- 最小修法：字段组自己按容器宽转单列，保留label→说明→control顺序；主题预览按其有效最小宽自适应，不按整窗强行保留两列。
- 验证：设置右栏350～500px、长主题名、背景效果调整；确认拖动时让开设置壳的既有行为仍在。

### L04 · MCP凭据编辑是明确的最小宽风险（P2，S＋R）

- 路径／选择器：`topos-plugin-mcp/src/surface/ui/mcp-center.module.css .secretRow/.secretReplacement/.list/.advancedFields`；末段viewport760断点；manifest为embedded。
- 事实：`.secretRow` 三轨下限110＋92＋220＋16gap＝438px，尚未计算两层表单内边距；`.secretReplacement` 还有120＋120＋8下限。服务列表minmax320也未夹到100%。
- 影响：页面正文不足约500px而整窗仍大于760时，凭据值编辑与操作可能横向超出；表单流程比普通摘要溢出更影响任务。
- 最小修法：owner建立容器档；凭据按名称／来源／替换值线性排布，输入宽minmax(0,1fr)；列表使用 `minmax(min(100%,320px),1fr)`。不要改变凭据处理逻辑或把它迁到平台。
- 验证：窄工作面、最长环境变量名、已保存／替换／移除状态、行内配置应答、错误消息；保持提交和取消可达。

### L05 · 日历窄窗首项之前的控制带较厚（P3，V＋S）

- 路径／选择器：`topos-plugin-calendar/src/surface/ui/calendar.module.css .tabBar/.barActions/.toolbar/.monthNav/.filters`；存量521px窄图。
- 观察：窄图从页面标题到第一条事项依次出现页签、同步／新建／刷新、月份／前后／今天、两个过滤器、分组标题，控制区占据较多首屏；无横向越界，事项标题与正文可读。宽图左右功能组稳定，因此不判作全面布局失败。
- 影响：单条事项的实际阅读起点较晚；窄窗浏览已有内容时尤明显。
- 最小修法：只在窄档梳理组内节奏：页签与本页主要动作一组、月份与筛选一组，减少重复的跨组间隔；保留同步动作、刷新和过滤功能，不擅自移除入口。以可编辑初稿先比较，不预先规定压缩像素。
- 验证：430／521px、月历与当日／列表三态、两行长月标题、粗略指针44px命中区；不能靠压小控件换高度。

### L06 · 记忆页“刷新状态”撑满阅读面，权重偏高（P3，V＋S）

- 路径／证据：`topos-plugin-memory/src/surface/ui/MemoryCenter.tsx`，存量856×802截图。`.center` gap24、`.section` gap12本身有层级，不是所有间距相同。
- 观察：介绍下面一条满宽刷新按钮形成完整横带，再到高警告，再到自动整理与正文。图中最后的工作区分组在屏幕下沿，右栏可滚；这不是内容丢失。
- 影响：一项低频恢复动作占用了接近页面级主操作的宽度与独立节奏，而当前真正的动作是处理不可用原因或新建／管理记录。
- 最小修法：把刷新收为状态段内内容宽动作，或与状态说明同组；留足与下一业务分组的区隔；原因长文保留可阅读，不因“去冗余”删除必要配置路径。无需缩小记忆卡片或藏掉工作区分组。
- 验证：可用／缺模型／加载错误、零条／多条、长时间与标签、右端动作不挤掉来源；重新截图观察首屏主次。

### L07 · 多个embedded插件还需要一轮内容面宽度核查（P2候选，S＋R，不与L01重复计数）

- 路径／选择器：`topos-plugin-assistant-channels/src/surface/ui/assistant-channels.module.css .grid` 二列仅在viewport720改单列；`topos-plugin-wiki/src/surface/ui/wiki-pane.module.css .layout` 在1180／700px viewport改栏；`topos-plugin-automation/src/surface/ui/automation-pane.module.css .grid/.listFilters` 在840／560px viewport改栏；`topos-plugin-trajectory/src/surface/ui/trajectory-pane.module.css .toolbar/.detail` 在760px viewport转拓扑。
- 事实：这些surface有embedded执行声明或承载方式，容器可以比整窗窄。Wiki左栏宽档232、1180档190；消息助理卡的双列下限虽然是0，但其实际可读宽不应因此被认为无限可压。定时任务卡宽下限340、列表过滤220＋140＋10。
- 最小修法：逐owner建立稳定容器，基于有效内容宽重排；保留Wiki目录和正文两个职责，不能重引入常驻关系栏；定时任务保留模板筛选和任务事实；轨迹在窄面板将详情切入同一工作面，不让两列互相挤压。不要全局替换所有media：真正由设备输入／整窗安全区决定的查询仍保留。
- 验证：单页、插件配置二级页、会话overlay各自的实际宽度；800～1200px整窗与320～600px局部面板；长标题／数据量零、少、多。需视觉确认后拆为实际缺陷，不能把整个候选组算作已复现。

### L08 · 命令面板关闭命中区低于既定桌面下限（P2，S；最终合成样式待量）

- 路径／选择器：`features/command-palette/ui/command-palette.module.css .close` 为28×28；`CommandPalette.tsx:429` 直接作用于关闭button，没有可见的扩大命中包装。
- 影响：高频退出控件小于DESIGN里32×32指针下限。范围chip的可视高度26不自动等于命中缺陷，需另量，不能把所有小标记一概扩大。
- 最小修法：只增大button可命中盒至32，保持图标尺寸与查询行56px不变；粗略指针按44px。不能靠负margin或覆盖结果点击区域伪造命中面积。
- 验证：当前合成getBoundingClientRect与pointer命中；键盘关闭与Esc、200%文字、查询长词与结果计数。

### L09 · 首次引导在矮屏的居中滚动风险（P2候选，S＋R）

- 路径／选择器：`app/onboarding/onboarding.module.css .screen/.card/.embed`。
- 事实：fixed全屏容器同时 align-items:center、justify-content:center、overflow:auto；卡片padding32、gap24，模型内部又有max-height min(56vh,520px)滚动区。没有明确safe center／矮屏转起始对齐。
- 影响：模型步骤与长错误在矮窗／文字缩放时可能产生外层与内部双滚动，居中溢出还可能让顶端进度难返回。未在当前构建复现，不按确定裁切写结论。
- 最小修法：先画矮窗初稿；可优先让 `.screen` 保持可滚动 flex，去掉强制双轴居中，并由 `.card { margin:auto }` 吸收有余量时的两侧空间：内容超高时纵向 auto margin 归零、顶端可从滚动起点访问；卡片头与完成动作保持可达；模型列表内部滚动继续有理由，不盲删。
- 验证：900×600、430px宽、200%文字、提供商错误、长模型列表；所有步骤入口与退路。

### L10 · 连接器卡片网格最小宽没有夹到内容宽（P2候选，S＋R）

- 路径／选择器：`topos-plugin-mcp/src/surface/connectors/connector-center.module.css:33 .grid` 与 `topos-plugin-assistant-channels/src/surface/ui/connector-center.module.css:33 .grid`；二者均为 `repeat(auto-fit,minmax(280px,1fr))`，640px viewport以下才转1fr。
- 事实：嵌入式页面或overlay可在整窗仍宽时获得小于280px的局部内容面；固定280px轨道届时仍拒绝收缩。这是源码下限风险，未声称已拍到溢出。
- 最小修法：两个owner各自把轨道改为 `repeat(auto-fit,minmax(min(100%,280px),1fr))`，保留卡片真实内容与20px组间节奏。只改布局下限即可，不为两个相似样式建立插件间静态依赖，也不让平台认识连接器清单。
- 验证：局部260／280／400／580px、长连接器名与状态说明、已连接／未连接／失败；确认内部标题与操作同样可换行，不能只让外框缩小。

## 建议保留的正确模式

- **统一gutter与标题责任**：`.body` 与 AppWorkbar 已解决页面跳变。不要在插件根重新加24px或为宽表格另造page-inline token。
- **对话坞实测高度与定位锚点**：`.conversationColumn {position:relative}`、`--dock-height` 和预览宽度共同工作，避免常量补偿。
- **页面密度有任务依据**：模型行有一行能力对比；安全审计、运行日志、轨迹本来需要密集扫描。不要以“卡片更大”冒充层级改善。
- **模型中心容器适配**：`model-center.module.css .center {container-type:inline-size}`，640px以下同份DOM重排事实与列名。存量900×700添加模型图中，检索、分组、四项结果和固定页脚同时可见；无需为统一视觉改成巨卡。
- **智能体目录的named container**：`collaboration-pane.module.css .workbench` 与 `owner-summon-catalog.module.css @container collaboration` 已正确按工作面适配，避免再次按窗口计算。
- **网页访问与文档渲染字段**：owner `.page` 为容器、560px以下字段单列；不要迁到平台具体实现。
- **文件页的分栏取舍**：表格确有多列数据，内部横向滚动有理由；980px以下预览占单工作面且暂藏表格，不同时渲染两份相同内容。
- **Wiki的阅读行长**：文章子块max-width78ch，表格、pre、figure例外，滚动条仍在阅读栏边缘；关系收进独立触发浮层，不能又常驻吃掉正文宽度。
- **页签节奏语义变量**：`--space-tab-body` 贯通线→首段→分组。不要只盯16px数值去替换owner已说明理由的内容间距。
- **设置壳固定与保留层**：固定高度、导航自滚、正文自滚、保留层 `flex:none` 不是冗余；其修复历史明确针对最后一张卡的底部留白与iframe高度链。
- **请求作答位置单一**：当前请求内联，底部只提示返回；长材料预览是阅读任务渐进披露，不等同于用折叠掩盖条目数量。

## 下一轮视觉确认与验收清单

本轮没有完成以下观察，后续实施前必须用当前构建补齐；旧图不能代替。

1. 页面族覆盖：上表每族至少默认、空、长内容；动态插件另加停用／加载／断连／重试。设置各栏至少一次完整滚到底，确认最后一项与底边留白。
2. 尺寸矩阵：宽窗、侧栏展开的中窗、430px窄窗、矮窗、局部320～620px面板；至少亮暗两档与200%文字。**以可分配内容宽为自变量**，不是只列整窗宽。
3. 阅读顺序：弱化细节后仍能先看见任务对象与主动作；DOM顺序与视觉顺序一致，横向筛选可键盘访问并有明确边缘提示。
4. 极端内容：长工作区名、插件描述、模型ID、路径、审计目标、凭据名、事项标题、多条提醒、长错误。允许局部pre／表格滚动，禁止以整页横向滚动掩盖错层。
5. 空态区分：首次无数据应指出下一步；筛选无结果应保留筛选与清除路径；不可用应解释原因和恢复动作。不要为了“统一空白高度”给所有空态强设240px。
6. 浮层：上表各族至少一次长内容、短视口与Esc／焦点返回；固定页脚不遮内容、并行抽屉不无故压暗主任务、嵌入插件portal使用owner命名空间与公共modal滚动规则。
7. 真机：当前提交的原生窗口亮／暗／窄窗证据及SHA，独立保存在change assets并链接tasks；浏览器结构量测与真机截图分开记。不能将本报告写成全页视觉验收通过。

实施先后建议：L01～L04的容器宽度语义先进入初稿；L07、L09、L10候选经当前运行确认后定范围；L05～L06只做局部节奏比较；L08测命中盒后修。初稿图片、design/spec与验收映射就绪并单独提交，再进入界面实现；最后才合并layout机械扫描、typeset／distill／polish结果并做critique评分。本报告不提供最终评分。
