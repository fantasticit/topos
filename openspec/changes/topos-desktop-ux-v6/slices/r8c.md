# R8c 设置分页实施回执

## 事前差异清单（2026-11-27，实施前登记）

对照证据：`scratchpad/device/pairs8/{light,dark}-<页名>.png`（已逐张查看，包含通用、外观、个性化、模型来源、模型组、内置工具、快捷键、存储空间、已归档任务、任务导入、任务状态浮窗、使用情况、帮助、诊断、远程连接、共享任务）。Cindy 原图 `cindy-ref/settings-voice-input-{light,dark}.png` 已查看。辅助模型、权限与执行、工作区缺本轮对照图，已查看设计包 023、027、056 的亮暗图；056 是独立工作区页面，不冒充设置页截图。

源码根目录实际为 `/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/components/settings/`，下文参考源码均相对此目录。通用尺寸来源 `../ui/settings-rows.tsx:28,30,120,164-180`：页标题 20/500/1.3，小节 16/500/1.2，行标签 13/500/1.5、说明 12/1.4、间隔 4；卡片 12px 圆角、1px 主题边框，行内边距 16，行内 gap 12、操作 gap 8，分隔线左右缩进 16。图标参考使用 lucide（常见 14/15/16px，默认 2px 描边）；现有项目依赖为 Phosphor，禁止新增依赖，使用其 regular 图标按相同尺寸与间距对齐，库差异保留为未对齐项。所有色值消费主题 token，禁止复制截图取色。

| 页面 / 场景          | 参考值与结构 / 来源                                                                                                                                                                                                                               | 我们改前 / 实施目标                                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 通用 011             | 语言单卡、通知单卡、应用行为单卡；`LanguageSection`、`NotificationSection`、`WindowBehaviorSection`                                                                                                                                               | 外层 gap 24 与内层 section token 混用；统一 section 节奏 36。登录资料无远程账户能力，不复制账户卡。通知授权状态与任务通知开关分别保留。                                                                                             |
| 外观 012/085         | 模式预览约 92×60，三项 gap 20；壁纸 16:9、行列 gap 8；`AppearanceSection.tsx`、`WallpaperSection.tsx`                                                                                                                                             | 模式 142×92 过大、gap 12；滑块外行和 RangeField 各显示一次标签；两个缩略图按钮 CSS 用 border:0，违反固定盒模型约定。缩小预览、保留一处可见标签与无障碍名，固定边框宽度。                                                            |
| 个性化 013           | 指令编辑单卡，说明在编辑器上方，编辑器约 180 高；`UserPromptSection.tsx`；记忆为另一小节                                                                                                                                                          | Form 又包进 SettingsGroup 的默认 margin 与 padding，双重内缩；说明在输入框下方。取消额外行外边距，编辑器 180 高，说明前置。保留真实回答语言与能力管理入口，不复制其他产品引擎开关。                                                 |
| 模型来源 014         | 左列表宽 224，右详情；左底固定添加/文件导入/本机导入；`ProvidersSection.tsx`                                                                                                                                                                      | 已有 224 列宽，但操作全挪到页面右上；调整来源操作到列表底，保留全来源与未连接托管来源，不复制供应商、额度、模型样本。                                                                                                               |
| 模型组 021/022       | 页说明 → 小节标题说明和右侧 + 新建 → 单张实底空态卡（padding 16，约 54 高）→ 注释；`ModelGroupsSection.tsx` 与 `ModelGroupsOverview.tsx`（routes 为空不渲染后续概览）                                                                             | CollectionShell 额外搜索、20px 标题、100px 空态；另有最近选择空卡。替换为专用小节，使用 antd Button/Input，空时一张卡，最近选择仅有真实记录时显示。保留编辑、预览、删除与取消路径。                                                 |
| 辅助模型 023         | 标题生成、归纳等真实用途逐行；`AuxiliaryModelSection.tsx`；设计包 023                                                                                                                                                                             | 当前已由用途贡献驱动，独立绑定与降级明确。缺本轮 Cindy 对照图，沿用标准行尺寸，不伪造能力。                                                                                                                                         |
| 快捷键 025           | 一张实底列表，行约 58，键帽 28 高，编辑/删除 14px 图标；`KeyboardShortcutsSection.tsx`                                                                                                                                                            | 行 44、分隔线整宽，键帽 32且按钮再套kbd；调整为58高、键帽28、小圆角，删除改安静图标按钮，保留搜索与真实绑定。硬件配件没有能力，不摆入口。                                                                                           |
| 内置工具 026         | 小节标题+说明+右侧作用域，工具每行图标+名称+说明+开关；`BuiltinToolsSection.tsx`                                                                                                                                                                  | 顶部搜索与作用域混排、无图标、默认状态重复两次、含内部英文工具名/原始运行描述；保持实际目录，名称来源需由平台通用工具元数据提供，不在界面按特定插件分支。增加统一通用图标与8px间距，默认来源只保留一处。                            |
| 权限与执行 027       | 依照已有授权作用域和执行能力，标准小节与卡片；设计包 027                                                                                                                                                                                          | 缺对应 Cindy 原图，不能宣称像素验收。保留既有授权与审计行为，不改策略。                                                                                                                                                             |
| 存储空间 028/147–160 | 三个目录各一张卡；标题+状态徽标、Folder15+路径分段gap6、提示Info13、右侧按钮Folder14/Chevron14；`DialogueDirectorySection.tsx:72-142`、`ProjectsRootSection.tsx`、`TaskExportDirectorySection.tsx`。本机占用大数24/500，8px进度条，刷新带14px图标 | 三目录挤在一张卡，没有状态或提示层；仅配置后才显示查看入口；占用大数20。改为独立卡、分段真实路径、提示分隔、显式打开（无真实目录则禁用）、更改箭头；占用24、分项和真实比例条，清理确认链保持。默认目录API未返回有效路径，不能虚构。 |
| 已归档任务           | 参考「任务管理」是自动归档与清理；`TaskManagementSection.tsx`                                                                                                                                                                                     | 当前是已归档任务列表，自动归档和清理已在存储页，不能重复一份状态。保留可恢复归档列表；参考能力分布不同，需汇聚时确认导航命名。                                                                                                      |
| 记忆                 | `MemorySection.tsx` 按引擎入口配置；本机已按工作区独立管理                                                                                                                                                                                        | 缺独立对照图；不复制参考引擎开关，维持插件自有数据/公开契约。                                                                                                                                                                       |
| 任务导入 143/169     | 参考扫描其他工具会话列表，顶部导入文件；`SessionImportSection.tsx`                                                                                                                                                                                | design.md 已裁决仅导入本产品JSON，不复制扫描结果；保持目标工作区、预览、确认和失败恢复。                                                                                                                                            |
| 工作区               | 设计包056为独立集合，参考没有同名设置对照                                                                                                                                                                                                         | 设置内当前直接复用完整集合会出现重复标题；在分页局部消除重复页头，保留真实工作区入口和选择行为。                                                                                                                                    |
| 任务状态浮窗 142     | 一张开关卡；`AgentIslandSection.tsx`                                                                                                                                                                                                              | 有显示小节、开关与位置、空态双重环境说明。保留实际定位能力，不复制提醒优先级实现；简化冗余空态说明。                                                                                                                                |
| 使用情况 139/140     | 概览5张数字tile，16/500、padding12，热图独立实底卡；`settings-usage`统计项font、`ChipMetricsSection.tsx`                                                                                                                                          | 数字20/600、热图铺满区域且无卡；调整16/500与卡片层级。保留本机统计维度和tab，金额、额度与云端均不引入。                                                                                                                             |
| 帮助 029             | 三张阅读卡（图标16、gap12、padding16）+操作卡；`HelpSection.tsx`                                                                                                                                                                                  | 一张操作列表把指南藏到弹窗；直接展示真实快速开始、工作方法、提问技巧，保留快捷键、自检、导出入口。                                                                                                                                  |
| 诊断                 | 本轮pairs8诊断左图误为语音输入，不是可用对照证据                                                                                                                                                                                                  | 不据错误证据重排诊断。现有真实自检、失败运行、导出继续保留；需指挥补正确截图再像素复核。                                                                                                                                            |
| 远程连接 144         | 设备、连接线路、主机；`RemoteControlSection.tsx`                                                                                                                                                                                                  | 无远程服务，只有关闭状态与本机范围草稿；保持真实未连接，不能复制设备和授权结果。标准卡片尺寸已复用。                                                                                                                                |
| 共享任务 145         | 顶部说明、tab、无边框居中空态；`CollaborationSection.tsx`                                                                                                                                                                                         | 本机草稿集合带框空态，搜索置于标题上方。保留本机草稿而非伪造正在共享；空态去描边，与参考居中层级一致。                                                                                                                              |
| 语音输入 024         | 服务来源→基础（语言、麦克风、快捷键）→润色；`VoiceInputSection.tsx`                                                                                                                                                                               | 当前只有未连接录音、模型、语言和本机词典；重排为服务来源、基础、本机数据，未接能力明确降级，不增加无效录音开关。                                                                                                                    |
| 插件贡献设置 036     | 参考统一设置行尺寸；`PluginSettingsSection.tsx`                                                                                                                                                                                                   | 宿主只挂载公开surface，不感知插件内容；不改变隔离和键空间。无每个贡献页对照证据，不宣称逐页像素完成。                                                                                                                               |

## 验证与未对齐项

本切片代码已按下列范围调整；整体一比一验收仍开放。沙箱不能启动端口，无法取得修改后的像素对比与交互录像，不以静态检查冒充真机验收。

### 已实施（改后）

- 011：通用页组合间距改为 `--space-settings-section`，与已有子节保持一致。
- 012/085：模式图改为92×60，外圈12px圆角、2px边框+2px间隙，选择态只保留边框和字重；内部侧栏/文本/输入图形按参考源码尺寸重画。按钮所有状态维持1px透明边框，消除已知hover盒模型变化来源。滑杆外行保留可见标题，内部标签视觉隐藏而保留关联名称，提交机制不变。
- 013：默认指令卡取消双重16px内缩；说明放在输入前，输入最小180px；回答语言仍在同一卡片底部。保存失败保留草稿。
- 014：224px来源栏底部增加三个真实入口（添加、文件导入、本机导入），列表与底部操作分开滚动；移除页头重复添加入口，更多菜单继续提供导出与分享。来源、模型、未连接托管能力均来自真实端口。
- 021/022：空列表去掉搜索与第二张最近选择空卡，小节右侧32px新建按钮带14px图标，唯一空卡padding16且使用实底token；底部补作用域注释。已配置后保留搜索、编辑、预览、删除；编辑时隐藏原列表，返回将焦点归还原编辑按钮，保存仍携带revision。
- 025：快捷键行58px、缩进分隔、键帽72×28最小尺寸/4px圆角，删除图标14px。保留录键草稿、冲突校验和宿主确认。
- 026：小节说明与220px作用域下拉并排；每行16px通用图标与名称gap12，说明缩进28；默认配置不再重复展示「默认设置/继承默认」，非默认配置仍有恢复入口。工作区操作仍携带工作区revision，键盘选择路径已验证。
- 028/147：三目录各自独立卡，标题/未设置标记、15px文件夹与末两段真实路径（完整路径在title）、提示分隔线与13pxInfo、右侧32px打开/更改按钮。原目录修改与备份路径编辑继续使用现有版本化端口与系统选择器，未改磁盘布局。
- 028：本机占用卡大数按24px比例随字号缩放；分项来自history/backups/other，比例条表示已计量部分中的任务历史比例，不表示磁盘总容量。刷新保留旧值，错误/不完整计量和阈值提醒继续展示；媒体与缓存、扫描/选择/备份/确认/取消流程保留。
- 029：快速开始、工作方法、提问技巧直接呈现为三张阅读卡（16px图标、gap12、padding16），支持入口仍可打开指南、快捷键、自检与导出。
- 139/140：概览数字改为16/500、tile圆角8，Token活动放入独立实底卡，压缩格宽；保留概览/明细/历史tabs、真实统计与未知计量语义。
- 142：保留真实开关、位置和显示器选择；补开关无障碍名称，移除与行说明重复的环境段落。
- 145：本机共享草稿空态去外框与图标底板，保持居中；保留未连接说明、本机草稿管理和真实删除端口，不增加虚构远程tabs。
- 024：语音页重排为服务来源→基础（语言、未连接麦克风、未启用快捷键）→本机数据；语言保存、词典与转写历史入口保留，不增加假录音或假云服务。
- 工作区：仅在设置承载处把重复集合页标题降为16px小节，行标题13/500、图标16，独立工作区页未改变。056仅作视觉参考，不报告为本切片完成场景。

### 未完成与需指挥裁决

1. **像素验收全部待真机**：当前无法截图，以上是源码落实与行为验证。缺少本轮辅助模型023、权限与执行027、记忆、工作区设置、所有插件贡献设置页的对应左右图；这些页没有足够证据宣称逐页1:1，既有能力保留。请指挥补齐当前截图与对应参考场景。
2. **诊断证据错配**：`pairs8/*-诊断.png`左侧是语音输入，未据此改变诊断布局。需要正确参考图；不改变真实自检和导出。
3. **目录默认态接口缺口**：`StoragePreferences.directories`只返回显式配置，未返回resolvedPath/isDefault；不能显示真实默认路径/默认徽标。当前显示未设置，并禁用打开按钮。需宿主owner补充有效路径及来源状态后，才能完成默认目录卡对齐。
4. **存储类别口径**：现端口只有任务历史/维护备份/其他，媒体、图片缓存、消息附件没有分别计量数据；不伪造类别数字。缓存仍通过真实提供方预览与逐次确认清理。
5. **已归档任务与任务管理不是同一页**：Cindy对应图为自动归档/数据库维护，当前相同能力在存储空间；保留归档列表及恢复动作。是否重排导航和维护入口由指挥与R8a统一裁决，避免两处重复状态。
6. **图标库差异**：按要求未新增依赖，继续Phosphor regular，尺寸与间距对齐；不会声称与lucide的路径形状完全相同。若必须相同轮廓，需指挥统一图标资产方案。
7. **内置工具元数据**：界面仍消费目录中的真实title/description，宿主当前部分描述包含内部运行术语；本片没有在UI维护第二张翻译表或按插件分支。需元数据owner提供产品名称/描述再统一替换。
8. 远程连接144、本机共享草稿145、任务导入143/169按design既有本机口径保留。云端设备/配额/协作服务、其他工具会话扫描不在支持范围。

### 公共接口与边界

没有新增或修改公共接口、协议、manifest、依赖或lockfile；没有修改shared、UI库、tokens、设置外壳/导航、关于/更新和其他切片集合页。只消费已存在的控制端口。新增局部样式 `help-center.module.css`、`workspace-settings-page.module.css`；目录卡和模型组专用小节若后续有第二个消费者，建议上收通用布局，本轮不先造抽象。

### 验证记录

已使用 `systematic-debugging` 定位重复标签和按钮hover边框来源，并使用 `verification-before-completion` 按新鲜输出下结论。没有核心逻辑/数据契约变动，不新增表现断言或进行无关核心变异。

- `pnpm --filter @topos/app exec vitest run test/features/preferences/ui/preferences-wire.test.tsx test/features/models/ui/model-groups-page.test.tsx test/features/models/ui/models-settings-page.test.tsx test/features/storage/ui/history-maintenance-section.test.tsx test/features/diagnostics/ui/usage-sections.test.tsx test/features/diagnostics/ui/settings-wire.test.tsx test/features/diagnostics/ui/remote-draft.test.tsx`：7文件、11用例通过。
- `pnpm --filter @topos/plugin-app-theme exec vitest run test/surface/appearance-choice.test.tsx`：1文件、2用例通过，覆盖模式/壁纸键盘选择与真实控制提交。
- `pnpm --filter @topos/plugin-voice-input exec vitest run test/surface/transcription-flow.test.ts`：1文件、5用例通过，覆盖转写确认和取消，不证明本机麦克风接入。
- 三个修改包各自 `typecheck`、`lint` 通过。主题包首次typecheck失败原因为本地依赖dist缺少已有源码导出；运行 `pnpm --filter @topos/plugin-contract build`、`pnpm --filter @topos/ui build` 刷新后通过，未改依赖源码。
- 作用域用例首次将radio改成Select后，点击虚拟辅助option没有触发选择，原断言准确捕获仍提交个人revision；改为真实combobox键盘ArrowDown/Enter后通过，保留原scope/revision断言，未放宽。
- `git diff --check`通过；新增颜色字面量扫描零命中。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS，delta。运行号见下方最终检查记录。没有运行全仓测试，没有commit/push。

### 真机复核顺序

在1280×800亮暗各打开所有受影响页并截图，优先模型组（无组、有组、编辑返回、保存失败）、存储（未设置/已设置/长路径/打开失败/刷新/清理确认）、外观（hover前后尺寸、单处滑杆标题、选择模式/壁纸）。再检查640及更窄窗口、字号放大、键盘与焦点、减少动态与减少透明。参考设计包已有图不替代本轮设备证据；持续抖动是否完全消除须由真机残差确认。

### 参考源码定位索引

以下为只读参考目录内实际行号，结构与尺寸细节配合前述共享settings-rows和computed-stats统计项核对；统计中的旧页标题24px与当前源码20px冲突时按源码。

- `LanguageSection.tsx:27`。
- `NotificationSection.tsx:17`。
- `WindowBehaviorSection.tsx:37`。
- `AppearanceSection.tsx:328`。
- `WallpaperSection.tsx:27`。
- `UserPromptSection.tsx:14`。
- `ProvidersSection.tsx:2637`。
- `ModelGroupsSection.tsx:137`。
- `AuxiliaryModelSection.tsx:46`。
- `KeyboardShortcutsSection.tsx:117`。
- `BuiltinToolsSection.tsx:94`。
- `DialogueDirectorySection.tsx:16`。
- `ProjectsRootSection.tsx:19`。
- `TaskExportDirectorySection.tsx:16`。
- `TaskManagementSection.tsx:21`。
- `MemorySection.tsx:72`。
- `SessionImportSection.tsx:102`。
- `AgentIslandSection.tsx:169`。
- `HelpSection.tsx:15`。
- `RemoteControlSection.tsx:109`。
- `CollaborationSection.tsx:24`。
- `VoiceInputSection.tsx:933`。
- `PluginSettingsSection.tsx:15`。

### 最终检查记录

- Sumi `check#r20261127154904471-8580b6`：PASS，tier=delta；5条info涉及既有基线中的受保护路径，本切片git diff未修改这些文件。
- 模型组编辑返回的焦点归还补充后，相关用例再次通过（1文件/1用例）；ActionButton事件目标采用其声明的HTMLElement类型，最终应用typecheck通过。
- 真机像素验收和前述裁决项仍开放；实施回执没有将其算作已完成。
