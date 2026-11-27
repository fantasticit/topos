# R1c 设置内容逐页对齐回执

## 事前核对与实施方向

实施前已查看用户提供的 ours 设置页亮暗截图、Cindy 同页暗色截图、images 用户反馈，以及设计包 v6 对应亮暗图稿（13/14/21/23/25–30/139–146）。设计依据沿用既有图稿，不把截图拼版当作新设计。

Cindy 权威源码：`components/ui/settings-rows.tsx`：行标题 13px/500/1.5，说明 12px/1.4，标题与说明间 4px，行内边距 16px，圆角 12px，组间距 36px，组内距 14px。用量 `usage/UsageHistorySection.tsx`：卡片内边距 16px、卡片间 14px、筛选横排换行；关于 `AboutSection.tsx`：一张连续设置卡。其余对应源码核对见下表。

| 页面（场景）               | 截图差距与事前处置方向                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 远程连接 144、共享任务 145 | 未连接提示偏重，集合空态过大；缩短提示，草稿列表按浅层容器呈现；不搬设备和链接样本。参考 RemoteSection/CollaborationSection 与通用行。 |
| Agent 对话（扩展页）       | 三列手写 label 包数值框，内容缺少分组；改 antd Form，开关行右置，数值字段上下排版。参考 CompactionSection 与通用行。                   |
| 状态浮窗 142               | 总开关关闭仍展示后续配置与多段说明；参考 AgentIslandSection 收敛说明和空列表间距，保留位置配置始终可访问；不新增原生能力。             |
| 个性化 13                  | 指令被藏在弹窗；按 UserPromptSection 改页内文本域、字数与保存，称呼表单补内边距。                                                      |
| 快捷键 25                  | 表头重复信息、绑定偏左、行过高；按 KeyboardShortcutsSection 改紧凑行，按键右对齐。                                                     |
| 自动操作 146               | 重复页名作为组名；目标组名为任务整理；内容函数位于组合层，本片不改，交 R1a 汇聚。能力按既定裁决保持自动归档与计划任务。                |
| 工作区 56                  | 当前截图实际显示自动操作；现有注册源码已指向 WorkspaceSettingsPage，不能据旧截图断言接线损坏。内容组件改连续列表，须重新截图确认入口。 |
| 模型来源 14                | 左列偏宽，容器留白过多；按 ProvidersSection 缩紧侧栏与列表，保留竖向分割线。                                                           |
| 模型组 21                  | 重复标题，大面积通用空态；按 ModelGroupsSection 改紧凑空态，最近选择留存真实记录。                                                     |
| 辅助模型 23                | 已采用左文右选择器；维持结构，依赖 R1a 行/组视觉收敛。参考 AuxiliaryModelSection。                                                     |
| 记忆（扩展页）             | 开关游离、列表空态不成组；将自动整理项与全局/工作区列表分组。参考 MemorySection/通用行。                                               |
| 使用概览（扩展页）         | 摘要卡散、层级线偏多；参照 usage 统一概览容器与热力图区，不改真实统计口径。                                                            |
| 诊断（扩展页）             | 单项检测各自成卡、重复边线；参照通用行将环境检测组成连续列表。                                                                         |
| 用量 139、用量历史 140     | 四个筛选全宽竖排，摘要无卡片；改两列响应式筛选、摘要卡。当前接口没有完整日聚合，不伪造热力图或日图。                                   |
| 帮助 29                    | 现有行结构已符合通用规范；保留真实指南、自检和报告入口，随本地设置页样式收敛。参考 HelpSection。                                       |
| 关于 30                    | 品牌区和分组分散；参照 AboutSection 收敛为连续设置卡，组件版本来自实际探测，不搬版本样本。                                             |
| 任务导入 143               | 文件按钮是浏览器英文默认样式，恢复操作占整行；保留真实导入流程，局部文件选择样式与恢复操作收紧。参考 SessionImportSection/通用行。     |
| 内置工具 26                | 重复页标题，裸列表；组标题换成能力分组，列表添加统一容器。参考 BuiltinToolsSection。                                                   |
| 权限与执行 27              | 信息卡分散、摘要强调过重；参照通用页统一容器与数据字号，安全行为不改。                                                                 |
| 存储空间 28                | 目录与占用分区松散、占用与说明错开；按 DialogueDirectorySection/TaskManagementSection 对齐摘要布局。                                   |
| 已归档任务（扩展页）       | 真实空态已具备，无 Cindy 对应；保持真实恢复入口，公共集合收敛交 R1a。                                                                  |
| 消息渠道 141               | 已配置渠道层与嵌套集合重复，摘要页间距不统一；按 ImBotSection 区分配置/通知两组，不搬官方服务。                                        |

## 验证与限制

本次只修改内容组件、对应局部样式和两个既有行为用例；未改公共设置壳、公共原语、宿主数据接口、依赖或锁文件，未提交。

### 已落实的场景与处置

- 13：工作指令页内编辑，7 行/最小 160px、字数与保存左右排列；原版本检查、失败保留草稿与脏状态仍接原控制面。称呼 Form 有 16px 内边距和可访问名称。
- 14：模型来源分栏改为 188px 侧栏、16px 栏间距，保留纵向分割线、真实来源与缺凭据状态；窄窗继续单列。
- 21：本页局部去掉重复集合标题，模型组空态改为紧凑左对齐信息块；编辑、预览、删除、历史行为未改。
- 25：移除重复表头，快捷键行最小 44px，按键靠右、恢复/删除保留；发送方式沿用 antd。
- 26：本页局部去掉重复集合标题，真实工具列表进入一个圆角 12px 的分组容器，范围和版本参数未变。
- 27：权限摘要容器统一 16px 内边距与正文档字号，不改审批、安全规则和作用域。
- 28：真实存储占用与说明同排，明细左对齐，窄窗单列；路径图标对齐基线，目录、备份和清理行为未变。
- 30：关于页收敛成一个连续设置卡；后台版本和平台信息来自 about.read；日志设置嵌入同卡，组件/许可/更新准备/诊断入口保留。
- 56（工作区内容）：改为本机工作区列表，名称、说明、进入操作同排；旧截图显示其他页的问题须指挥从入口重拍。
- 139/140：筛选改两列网格、窄窗单列，摘要改统一容器，新增基于实际汇总的 token 类型分布；历史筛选、分页和导出仍走原接口。未冒充完整日趋势，详见下方缺项。
- 141：渠道配置补统一分组容器，配置与通知组间隔 36px；不增加官方服务或样本渠道。
- 142：状态浮窗说明缩短，不再渲染无内容的任务列表；显示开关、位置和显示器保持真实机制。
- 143：浏览器文件选择由本页 antd 按钮触发原 JSON 读取器；桌面端沿用已有原生读取按钮；恢复导入操作不再占满一行。预览/确认/取消/恢复没有新增协议。
- 144/145：未连接说明缩短，可信设备真实空态补内边距，草稿空态改为紧凑分组容器。
- 扩展设置：Agent 对话页改 antd Form.Item + InputNumber，开关右置、具备可访问名称，数值字段自适应换列；记忆页自动整理与空列表进入统一容器；使用概览统一摘要容器；诊断检测由多张单项卡变为连续分组行。
- 23（辅助模型）、29（帮助）及已归档任务：已对照，现有真实入口/左文右控件/空态保留，无单独内容改动；公共行/组的视觉统一由 R1a 承接。

### 未完成项、公共接口和汇聚需求

1. **完整日用量图仍缺**：usage.query 仅返回 totals、分页 rows、nextCursor，没有完整按日/模型聚合；以本页记录绘制完整日期趋势会产生错误结论。本片只显示真实 token 类型分布。需要能力 owner 提供遵守时间/任务/来源/模型筛选的完整日聚合，再落 Cindy 的热力图和每日柱图。
2. **自动操作 146 重复组名未改**：AutoActionsCenter 位于 `app/composition/storage-settings-pages.tsx`；建议 R1a 将内容组标题“自动操作”改成“任务整理”。本片未改组合层文件。
3. CollectionShell 缺少“由设置壳提供标题”与紧凑空态参数。本片仅在两个页面的局部包装中隐藏重复标题、缩紧模型组空态；建议 R1a 提供公开 header/empty 密度选项后替换局部结构选择器。未修改公共原语。
4. **没有新增/修改公共 RPC 或公开包接口**。LogPolicySection 新增可选 embedded 参数仅供本目录 AboutCenter 复用，默认行为不变；所有保存、导入、筛选和导出继续消费原能力。

### 已运行的验证

以下命令均真实执行；没有把静态检查或旧截图当成产品视觉通过。

| 命令                                                                                                                                                                                                                                                                                                                         | 结果                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm --filter @topos/app typecheck`                                                                                                                                                                                                                                                                                         | 通过                                                                   |
| `pnpm --filter @topos/app lint`                                                                                                                                                                                                                                                                                              | 通过                                                                   |
| `pnpm --filter @topos/plugin-external-agent typecheck` / `lint`                                                                                                                                                                                                                                                              | 通过                                                                   |
| `pnpm --filter @topos/plugin-memory typecheck` / `lint`                                                                                                                                                                                                                                                                      | 通过                                                                   |
| `pnpm --filter @topos/plugin-assistant-channels typecheck` / `lint`                                                                                                                                                                                                                                                          | 通过                                                                   |
| `pnpm --filter @topos/app exec vitest run test/features/preferences/ui/preferences-wire.test.tsx test/features/diagnostics/ui/settings-wire.test.tsx test/features/models/ui/model-groups-page.test.tsx test/features/models/ui/models-settings-page.test.tsx test/features/storage/ui/history-maintenance-section.test.tsx` | 5 文件，7 用例通过                                                     |
| `pnpm --filter @topos/app exec vitest run test/app/composition/task-status-window.test.tsx test/features/conversation/model/task-island-state.test.ts test/features/diagnostics/ui/remote-draft.test.tsx test/features/diagnostics/ui/diagnostics-export.test.tsx`                                                           | 4 文件，5 用例通过                                                     |
| `pnpm --filter @topos/plugin-external-agent exec vitest run test/continuation-policy.test.ts`                                                                                                                                                                                                                                | 1 文件，3 用例通过                                                     |
| `pnpm --filter @topos/plugin-memory exec vitest run test/public-surface.test.ts`                                                                                                                                                                                                                                             | 1 文件，4 用例通过；既有 vitest.config 重复 alias 警告未改             |
| `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/surface/ui/channel-summary-settings.test.tsx`                                                                                                                                                                                                           | 1 文件，2 用例通过                                                     |
| `pnpm exec prettier --check $(git diff --name-only -- '*.tsx' '*.css')`                                                                                                                                                                                                                                                      | 通过                                                                   |
| `git diff --check`、新增颜色字面量检查                                                                                                                                                                                                                                                                                       | 通过，新增颜色字面量 0 条                                              |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                                                                                                                                                                                                                                                                | PASS，`check#r20261127034539865-aae586`，delta；仅 5 条既有范围的 info |

个性化用例从旧弹窗迁移到页内 Form 后，仍断言提交版本、实际 patch、失败后保留输入且可继续编辑。故意将提交 revision 加一，目标用例 1 条失败（期望 1、实际 2）；随后 SHA-256 核对逐字节还原，重新运行 3 条偏好用例通过。用量导航用例从原生 select change 迁移为实际 antd 弹层选择，仍以宿主收到 range=7d 验证接线。

执行记录中的失误与纠正：首次测试命令多传 `--`，触发包级测试收集后已中止，未把该轮当验收；随后全部使用显式文件路径。首次 Sumi 运行期间修改了 UsageCenter，检查明确判结果不可信；已待源码稳定后重跑取得上表 PASS。未运行全仓测试。

### 指挥需进行的设备验证

- 从设置导航逐项打开全部 R1c 页，特别复核“工作区”实际命中内容；1280×800 的亮暗截图与 Cindy 同页并排复核。
- 窄窗核对用量筛选、模型分栏、Agent 数值表单、存储摘要和长目录是否换行、不遮挡；键盘可完成选择、保存与文件选择。
- 个性化输入保存失败后仍在、切页脏状态保护有效；成功后再打开确认持久化。三项上下文参数和开关能保存，错误可重试。
- 关于页连续设置卡边线、模型组紧凑空态、内置工具行边界、记忆空态与渠道配置容器在亮暗/减少透明下的实际层次。
- 桌面任务导入调用原生文件选择器，浏览器触发隐藏 JSON 选择器；选择、取消、预览与恢复仍符合既有流程。
- 本片未运行应用、未生成修改后的截图、未做真机材质或功能联调验收；视觉结论必须由重新截图给出。
