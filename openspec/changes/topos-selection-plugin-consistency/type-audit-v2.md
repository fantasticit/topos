# 全页面字体与信息层级独立审查（第二轮，实现前）

## 范围与证据等级

审查基准为工作树 `7406ec440`。本报告只做 typeset 独立评估，不代替 layout / distill / polish，也不是最终 critique。未运行 detector、开发服务器或任何 AIGC 进程。现有图片通过 view_image 检视，源码按当前入口、manifest 与样式读取。

权威依次为用户确认的品牌、`packages/topos-app/PRODUCT.md`、`DESIGN.md`、`control/rules/ux-design-principles.md` 与实际可运行机制。产品属于 Operate，文档阅读区域属于 Read；稳定、扫读和中文阅读优先。保留系统无衬线正文、等宽技术文本和小搭固定图片字标，不增加装饰字体。

以下所有 px 换算都按**默认根字号 14px**推导，不冒充浏览器 computed style。现有截图是 `3cdce9b1c` 命名的第一轮日历实机证据，早于当前提交；只能证明该次截图中的观感，不能证明本轮全页面或 22px 状态已通过。表格中的「源码」不等于视觉验收。

## 承重结论

1. 字体家族方向正确，根字号、Ant Design 与独立根已有统一接线；剩余问题是角色映射与局部第二套比例尺，不需要换字体或把所有字拉到同一字号。
2. 比例尺的说明与数学不一致：`tokens.css:623–632` 仍是以原 15px 基准建立的倍数，当前默认根是 14px。`2xs=11.2px`、`xs≈12.13px`、`sm≈13.07px`、`base≈14.93px`，与相邻注释「元信息不低于12px，正文15–16px」及 DESIGN 正文角色存在落差。这个问题横跨平台与全部消费 token 的页面。
3. 主要漂移点是两套连接器卡片中的任意 rem 值、团队身份标签固定 px、轨迹独立基座固定字号，以及局部固定像素行高。它们会在用户放大字号后变得更明显。
4. 同层级仍应有不同角色：页面定位标题、区标题、项目名称、正文、辅助说明、元信息、技术证据和数据值不能机械统一。引用历史故意弱于当前指令，品牌图故意不按文字比例缩放。

## 当前字体、档位与交付机制

| 位置 / 选择器                                                    | 当前事实                                                                                 | 评估 / 建议                                                                                                                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `topos-app/src/shared/theme/tokens.css:566` `--font`             | `-apple-system, BlinkMacSystemFont, 'SF Pro Text', ui-sans-serif, system-ui, sans-serif` | 符合现有桌面世界；Windows 使用系统回退，中文通常由系统 CJK 字体逐字回退。不能据家族串宣称实际使用 SF。                        |
| 同文件 `--font-mono`                                             | `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace`                              | 技术内容使用等宽正确；Windows 无 Menlo 时使用系统 monospace，不需要网络字体。                                                 |
| 同文件 `--weight-title`                                          | 640                                                                                      | 已有语义 token，但大部分标题仍手写600/650；统一同一角色，保留强调600和正文400。字体不支持可变权重时会选可用字重，须实机核对。 |
| 同文件 `html`                                                    | `font-size:var(--type-size); line-height:1.5`                                            | rem 随用户根字号；密集操作合理，长正文自行提高行高。                                                                          |
| `appearance.ts`                                                  | 默认14；UI档12/14/15/16/17/18/20/22；代码默认13、可选11–16                               | 保留用户选择，避免擅自把默认改16造成全局布局改版。应先定义角色再调整比例。                                                    |
| `theme-tokens.ts`                                                | 用户字号乘主题倍率，根 token 总是写；字体经过 `cssFontStack`                             | 已解决含数字家族名使整条声明失效的问题；不应另造拼接器。                                                                      |
| `topos-ui/src/shared/theme/antd-theme.ts`                        | `fontFamily:'var(--font), ui-sans-serif, system-ui, sans-serif'`、`fontSize:typeSize`    | 同源机制正确；Ant Design 派生字号不自动等于自绘 fs 角色，需要按角色核对。                                                     |
| `SurfaceConfigProvider.tsx`                                      | 订阅根style，读取 `--type-size`，传递给 antdTheme                                        | 第一轮已完成的重要接线，不能再次报告为缺失。                                                                                  |
| `topos-ui/src/shared/theme/tokens.css`、`shared/ui/markdown.css` | 复用 App 的统一样式                                                                      | 不要复制第三套 token；插件只通过公开 UI 入口消费。                                                                            |
| `font-stack.ts`                                                  | 只为不合法的未引号家族加引号                                                             | 保留系统关键字，用户自定义字体有合法交付路径。                                                                                |

| 档位 |   倍数 | 默认14px | 22px设置 | 当前典型职责           |
| ---- | -----: | -------: | -------: | ---------------------- |
| 2xs  |     .8 |     11.2 |     17.6 | 时间、标签、技术元信息 |
| xs   |  .8667 |    12.13 |    19.07 | 说明、次级信息         |
| sm   |  .9333 |    13.07 |    20.53 | 列表、过程、表单标签   |
| md   |      1 |       14 |       22 | 正文、输入、区标题     |
| base | 1.0667 |    14.93 |    23.47 | 引导说明、突出内容     |
| lg   | 1.1333 |    15.87 |    24.93 | 设置标题、局部身份     |
| xl   | 1.3333 |    18.67 |    29.33 | 弹窗、局部页面标题     |
| 2xl  |    1.6 |     22.4 |     35.2 | 页面定位、文章一级标题 |
| 3xl  | 1.8667 |    26.13 |    41.07 | 数据大数值             |
| 4xl  |    2.4 |     33.6 |     52.8 | 起始页问候             |

建议优先把这些数值赋给语义角色，而不是盲目重置十档。若仍坚持「元信息默认至少12」的既有规范，只上调最低元信息档到 `6/7 rem`（默认12），并核对其密集消费者；12px用户档会等比例缩小，应尊重其主动选择，不用 min(12px) 破坏缩放。长正文基准到底采用 md=14 或 base≈15，必须在本 change 的 design 明确裁决，随后同步 DESIGN 与实际角色；不能只改注释。

## 页面族检查矩阵

下列路径省略统一前缀 `packages/`；每行列出实际承重文件与选择器。所有未标「截图」的页面只有源码证据。

| 页面族 / 状态                                                       | 证据与角色                                                                                                                                                                                | 当前档位 / 行高                                                                 | 问题与建议                                                                                                                                                                              |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面壳、导航、会话标题                                              | `topos-app/src/app/shell/nav-item.module.css` `.nav`相关项；`app-workbar.module.css` `.title`                                                                                             | 导航sm、选中500；会话md/600                                                     | 导航和正文不同角色合理；长会话标题省略，保持完整值可访问。                                                                                                                              |
| 独立管理页面标题                                                    | 同上 `.bar[data-workbar-layout='pane'] .title,.crumbs`                                                                                                                                    | 2xl/1.25/-0.01em                                                                | 第一轮已放大定位标题；不应退回与列表同档。日历截图可见页面标题明显高于列表。                                                                                                            |
| 起始页、启动、首次引导                                              | `shared/ui/panes.module.css` `.title/.hint`；`app/onboarding/onboarding.module.css`；`bootstrap/startup-curtain.module.css`                                                               | 起始4xl/650/1.2；引导2xl/650；提示sm/xs                                         | 起始问候是刻意例外；统一标题字重token与字距角色，不强行降到所有页面标题。22px时4xl达52.8，应核对长问候换行。                                                                            |
| 对话结论与用户消息                                                  | `features/conversation/ui/transcript/app-transcript.module.css` `.thread`；`shared/ui/markdown.css` `[data-md]`                                                                           | 用户继承14/1.55；模型md/1.7；正文工作宽≤920px                                   | 结论行高高于过程正确；920px是布局上限，不是文字行宽。英文长段可能超过75ch，中文也需按实际字符密度验证，宜只约束散文段落。                                                               |
| 输入、工具过程、请求、排队                                          | `features/conversation/ui/composer/`；`requests/request-card.module.css`；`queue/`；`activity/active-dock.module.css`                                                                     | 过程sm、次级xs/2xs；请求sm/1.5；标题560/600                                     | 保持结论—动作—证据三层；2xs可读性风险来自根档，不宜逐页放大过程抢正文。                                                                                                                 |
| 搜索、目录、命令面板、归档                                          | `features/command-palette/ui/command-palette.module.css`；`features/archived/ui/archived-tasks.module.css`；`shared/ui/picker.module.css`                                                 | 名称sm/600；摘要xs；元信息2xs                                                   | 列表主副层级成立；需要长名称、混合中英、22px截图核对截断。                                                                                                                              |
| 工作区创建、文件浏览                                                | `features/workspaces/ui/{create-workspace,folder-browser,workspace-file-browser}.module.css`                                                                                              | 表单/列表继承与sm/xs；路径等宽                                                  | 路径与可读名称分工保留；目录名不能被无条件强制等宽。                                                                                                                                    |
| 设置外框、通用设置、快捷键                                          | `app/composition/app-settings.module.css` `.header strong/.navItem strong/.navGroup`；`features/preferences/ui/general-center.module.css`                                                 | 页内标题lg/600；导航sm/600；分组2xs；说明xs/1.55                                | 与独立页面2xl是不同容器层级，可保留；分组与说明字距0.04em只用于短标签，不扩散到中文长段。                                                                                               |
| 模型中心、模型表单                                                  | `features/models/ui/model-center.module.css` `.providerTag`相关规则；`model-profile-form.module.css`                                                                                      | 名称sm/600；表单组md/600/1.4；元信息xs；局部18px行高                            | 固定18px行高在22px设置下小于xs≈19.07字体，须改无量纲并核对胶囊高度。不要把模型名改成元信息字号。                                                                                        |
| 安全、权限、审计                                                    | `features/security/ui/security-center.module.css` `.detail dt/.detail dd/.card p/.metrics`                                                                                                | 字段名2xs、值xs、说明xs/1.6、指标xl                                             | 技术证据可密；解释权限影响的正文不宜比一般帮助更小。选择性升关键说明至sm，保留审计元信息紧凑。                                                                                          |
| 诊断、资源统计                                                      | `features/diagnostics/ui/{diagnostics-center,profile-center}.module.css`                                                                                                                  | 名称sm/600；组md/600；数据2xl/3xl；说明xs                                       | 指标是数据角色，保留大数；建议时间/额度使用tabular-nums，避免刷新抖动。代码证据保持mono。                                                                                               |
| 插件目录、配置容器                                                  | `features/capabilities/ui/capability-pane.module.css`；`app/composition/plugin-catalog-pane.module.css`                                                                                   | 名称sm/600；说明xs/1.45；状态2xs                                                | 状态文字不能依赖颜色；目录卡片标题应与其它资源卡同角色，不靠另增尺寸。                                                                                                                  |
| 日历主页面、月视图、当日、列表、提醒                                | `topos-plugin-calendar/src/surface/ui/calendar.module.css` `.monthNav h2/.agendaHeading h3/.itemTitle/.dayEntry/.meetingTitle`；`calendar-body.module.css`                                | 月lg/600/1.3；组md/600；事项sm/600/1.5；正文sm/1.6；月格2xs                     | 已有第一轮层级修正，不重复指控；`dayEntry`22px、`dayMore`14px固定行高在放大时风险明确。月格紧凑例外可保留，日期和正文不同职责。只有第一轮列表亮/暗/窄截图。                             |
| 我的文件、预览、批量操作                                            | `topos-plugin-artifact/src/surface/library/ui/app-library.module.css`；`topos-ui/src/shared/file-preview/`                                                                                | 列表antd继承；副信息xs；groupCount xs/20px；代码预览13px                        | groupCount行高需随文字缩放；代码预览目前硬13，不能说已跟随codeSize。表格可宽，散文独立限宽。                                                                                            |
| 智能体目录、编辑器、团队面板、成员卡                                | `topos-plugin-team/src/surface/collaboration-pane.module.css` `.originTag/.agentBadge/.runtimeIcon/.teamIcon`；`owner-summon-catalog.module.css`；`surface-cards/member-board.module.css` | 名称base/sm；标签11px/18px；身份10px/750；头像16/19px；结果base、过程sm、引用xs | 文字标签固定px是真漂移；头像首字属于图形身份可例外。成员结论高于任务过程是正确结构；不按全局正文一刀切。                                                                                |
| 定时任务列表、模板、详情、编辑与诊断                                | `topos-plugin-automation/src/surface/ui/{automation-pane,automation-editor}.module.css`；`surface/diagnostics/ui/`                                                                        | 名称sm/600/1.4；说明xs/1.5–1.6；编辑标题xl；状态2xs                             | 与普通资源卡同角色应一致；频率选择使用xs是密度取舍，放大时应换行/重排，不进一步缩字。                                                                                                   |
| 技能列表、详情阅读器与导入                                          | `topos-plugin-skill/src/surface/standalone.css` `.skill-copy strong/.skill-meta/.skill-state`；`skill-dialogs.overlay.css`                                                                | 名称md/650/1.4；元信息xs；阅读1.72；状态70ch                                    | 名称比其它目录sm略大需按「主卡标题」统一；阅读器保持正文结构，不套引用拍平规则。                                                                                                        |
| 知识库目录、正文、关系与图谱                                        | `topos-plugin-wiki/src/surface/ui/wiki-pane.module.css` `.article/.article > */.article h1/.pageList/.relations`                                                                          | 正文md/1.75；78ch；h1=2xl/1.35；导航sm；关系xs                                  | 正文78ch略高于playbook75ch上界，且CJK不能机械用ch保证；建议正文段落72–75ch作为上限并截图校正，表格/pre/figure保留全宽与局部滚动。                                                       |
| 长期记忆设置                                                        | `topos-plugin-memory/src/surface/ui/memory-center.module.css`；`standalone.css`                                                                                                           | 组md/600；内容sm/1.6；说明xs/1.5；meta2xs                                       | 独立基座已补fallback，embedded使用共享主题hook；内容是可读记忆条目，不应因技术出身改等宽。                                                                                              |
| Agent运行时、对话设置、运行检查器、详情、轮次页脚、授权、身份、目录 | `topos-plugin-external-agent/src/surface/ui/{external-agent,monitor,delivered-input}.module.css`；`surface/composer/{external-grant,recipient-directory}.module.css`                      | 名称base/600；列表sm；帮助sm/1.7；引用2xs/1.6；授权2xs                          | 引用标题拍平为2xs/600是规范要求，不是层级坏掉；本轮指令与历史引用必须保持区别。授权范围是关键决策信息，2xs需要同默认可读性修正。                                                        |
| 轨迹面板、时间线、ledger、代码预览                                  | `topos-plugin-trajectory/src/surface/standalone.css`；`ui/trajectory-pane.module.css`；`ui/monaco-code-preview.tsx`                                                                       | 基座xs=12px、sm=13px；时间刻度10px；名称sm/620；Monaco13                        | embedded经standalone导入基座，因此不能只归为废弃iframe。固定px会脱离用户字号；优先改为rem fallback，明确时间刻度为数据密度例外并放大核对。共享token若覆盖需浏览器computed确认最终胜者。 |
| 上下文用量浮层                                                      | `topos-plugin-context/src/surface/surface.css`；`appearance.ts`                                                                                                                           | 统计xl；分项xs；辅助2xs；root随type-size                                        | 独立HTML自带最小token，第一轮fallback已修；数值建议tabular-nums。appearance读取与实时变化仍须开着浮层改字号验证。                                                                       |
| 外观设置                                                            | `topos-plugin-app-theme/src/surface/standalone.css` `section h2/.setting-copy strong/.hint`                                                                                               | 组md、标签sm、元信息2xs、说明xs/1.45                                            | 这是字号设置入口，务必实时自反馈；主题缩略图保持主题表达，不强制正文同尺寸。                                                                                                            |
| MCP服务、添加/编辑、配置请求、连接器目录                            | `topos-plugin-mcp/src/surface/ui/mcp-center.module.css`；`connectors/connector-center.module.css`                                                                                         | 页面xl、卡sm/600；连接器卡1.125rem、组.9375rem、footer.75rem、操作.8125rem/30px | 两套比例尺真实并存；连接器卡标题应映射资源卡角色，说明映射辅助正文，footer映射meta。detail正文50ch合理，保留。                                                                          |
| 消息助理、助理设置与连接器目录                                      | `topos-plugin-assistant-channels/src/surface/ui/{assistant-channels,connector-center}.module.css`                                                                                         | heading base/600；名称.875rem；label/note .8125rem；连接器同上一行              | 与MCP的同类组件同职责却另有任意rem；两处一并替换为语义角色，不跨插件互相import内部文件。                                                                                                |
| 网页访问设置、文档渲染设置                                          | `topos-plugin-web/src/surface/ui/web-settings.module.css`；`topos-plugin-document-render/src/surface/ui/document-render-settings.module.css`                                              | heading base/weight-title；说明sm；地址/位置mono                                | 两者已经是较好的同角色范例；地址长串可换行或输入内部滚动，保留。                                                                                                                        |
| 无独立surface的插件、连接器与通道                                   | 各`package.json` `toposPlugin.declares.surfaces`                                                                                                                                          | work/subagent/workflow、两图像插件、各具体连接器/通道未声明独立surface          | 它们通过宿主通用卡片/连接器入口呈现；不能虚构一张独立页面，也不能在平台中加按插件id的字体分支。                                                                                         |

## 最小共同修改方案（供实现，不是已实施）

1. 在现有公共token机制中定义少量语义角色：页面标题、区标题、资源名称、正文、操作标签、辅助说明、元信息、数据值；字重与行高一起定义，保留 `--fs-*` 作为底层尺。平台只认识角色，不认识具体插件。
2. 首先裁定默认14px下正文和元信息的目标，修正比例尺最低档或角色映射。不要一次把所有sm升级md；那会把过程、列表、正文的区分抹掉。
3. 同批替换两份connector-center任意rem、团队文字标签固定px与轨迹基座固定字号，消费者使用公开 `@topos/ui/shared` 或 `surface` 能力；不读平台内部路径、不互引插件私有CSS。
4. 将文字标签固定像素行高改为无量纲；只为图形、图标、刻度保留有理由的固定尺寸。Ant Design控件在大字号下同步核对高度与垂直padding；只改line-height并不能证明整行未裁切。
5. 阅读宽度只落在段落/普通列表等散文，不压表格、代码、预览画布。会话继续和输入共用920px工作轴；正文内部需要更窄measure时保留同一左边界。
6. 代码字号单独跟随既有codeSize；共享与轨迹Monaco都是硬13，需要把代码偏好接入当前编辑器options，而不是强制跟随界面字号。若暂不做，应如实列为未覆盖。
7. 不加载新字体。用户选择的系统字体、主题给出的默认和单色代码字体继续走现有优先级；自定义字体缺失时用系统回退。字号变化与字体fallback要共同核对，不只看family字符串。

## 刻意保留的例外

- 小搭图片字标、产品头像和App Icon属于固定品牌资产，不改成系统字体，不随字号设置变形。
- 头像首字是身份图形的组成部分，可随头像容器保持固定像素；可读名称和身份标签必须缩放。
- 起始问候、统计数字、文章标题与管理页面标题职责不同，保持明显尺寸差。
- 引用历史按规范整体降档并拍平标题；当前正文保留真正标题层级。
- 代码与路径允许等宽且代码字号独立；文档/HTML/演示预览中的原始字体属于内容，不强行替换用户资产。
- 月历格、图谱标签、时间刻度允许较密，但须有完整内容入口并通过大字号/窄窗核对；「密」不是脱离用户偏好的通行证。

## 缺失视觉证据与验收边界

已查看本change的日历列表亮色、暗色、窄窗三张第一轮实机截图：同一事项的主标题、时间与备注分层可识别；窄窗操作换行而非一行硬挤。由于它们是旧head证据，本报告不据此宣称当前页面已验收。

仍缺：当前head的桌面会话（结论/动作/证据）、起始页、设置外框及各设置正文、所有插件入口与浮层的成组截图；默认14与22两档、亮暗两主题、正常与长名称/中文长段/英文路径；Windows实际fallback及可用字重；独立HTML、embedded、portal同时存在时的computed font-family/font-size/line-height；开着浮层实时改字号；代码偏好实际影响Monaco；大字号下日历月格、团队标签、资源计数、模型标记是否截断。

实机确认至少记录：根type-size、关键角色computed字号/字重/行高、容器宽、实际行数、滚动或截断行为。不要从截图像素反推出CSS字号，也不要用detector零问题代替人眼层级判断。
