# Q3 应用壳内 UX 初稿

第二版；覆盖 G14–G18，共 9 个场景。旧独立 HTML 已删除，以本次真实组件 gallery 为准。初稿已通过指挥第二轮审阅，亮暗证据位于 `device/gal2/q3-27` 至 `q3-35`。本目录保留为事前设计记录；产品实施与偏离见末节。

## 打开方式

在 `@topos/app` 的 Vite 服务打开下表地址。为避免启动真实宿主，独立审阅时运行：

```sh
TAURI_ENV_PLATFORM=gallery pnpm --filter @topos/app dev
```

服务默认 `http://127.0.0.1:5173`。该环境变量沿用现有开发服务器跳过宿主启动的分支，不新增产品配置。若工作区尚无依赖产物，先运行 `pnpm --filter '@topos/app^...' build`。预览控件复用仓库已安装的 React、antd、公共 UI 和图标；对应版本仅声明为插件开发依赖，不安装新版本、不改锁文件。

所有入口默认有确定性本地样例。附加 `&scheme=dark` / `&scheme=light` 切换主题，附加 `&state=empty|loading|failed|disconnected` 切换状态。右下角浮动审阅面板也能切换场景、状态和主题；它属于 gallery，不进入产品。连接页主态始终是仅本机、云端和远程未连接。

## 全部入口与参照

截图根：`/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad/device/cindy/`。
源码根：`/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/features/bots/`。已核对 `home-dark.png`、`scheduled-dark.png`；其余场景依据对应源码和现有 R1 壳推导，不宣称专项截图像素还原。

| 场景 / 功能     | Gallery 路由                                                                                                                                                   | 主态与交互                                                   | Cindy 参照                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Q3-01 / G14     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=roster](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=roster)         | 侧栏伙伴段、伙伴集合、搜索、新建伙伴和群聊弹层               | `home-dark.png`；`TeammatesSection.tsx`、`BotRosterView.tsx`                     |
| Q3-02 / G14/G16 | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=profile](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=profile)       | 选中伙伴的资料、角色副本、模型、能力授权、暂停和归档确认     | `BotsHomeView.tsx`、`BotLifecycleSettings.tsx`、`BotSkillPage.tsx`；无专项截图   |
| Q3-03 / G14/G15 | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=main](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=main)             | 主对话、消息悬浮操作、引用、回应与右侧话题                   | `home-dark.png`；`BotSessionView.tsx`、`ChatThreadPanel.tsx`                     |
| Q3-04 / G15     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=group](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=group)           | 侧栏群聊行、参与成员、不同伙伴消息与统一输入器               | `BotGroupChatView.tsx`、`BotGroupCreateDialog.tsx`；无专项截图                   |
| Q3-05 / G15     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=direct](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=direct)         | 已有私聊记录、发起和接收伙伴、监督确认、单次转交             | `BotDirectMessageView.tsx`；原组件当前只读，监督写入沿用已裁决的 Topos 设计      |
| Q3-06 / G16     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=memory](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=memory)         | 伙伴设置中的记忆列表和详情编辑、添加、删除                   | `BotMemorySettings.tsx`；无专项截图，设置尺寸沿用 R1                             |
| Q3-07 / G16     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=routines](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=routines)     | 伙伴设置中的任务列表、执行时间、结果位置、暂停与运行记录空态 | `scheduled-dark.png`；`BotAutomationsSettings.tsx`；本机调度遵循已裁决的公开能力 |
| Q3-08 / G17     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=import](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=import)         | 侧栏添加菜单进入本机导入、文件概况、内容预览和确认           | `BotImportForm.tsx`、`BotMarketDialog.tsx`；仅本机文件，不接市场                 |
| Q3-09 / G18     | [/gallery/surface-preview.html?owner=topos-plugin-companions&screen=connection](/gallery/surface-preview.html?owner=topos-plugin-companions&screen=connection) | 伙伴设置中的本机保存、跨设备和远程连接未连接态               | `BotHomeComputerSetting.tsx`；不引入云端在线样例                                 |

## 组件与版式

- 平台仅新增领域无关的 `surface-preview` gallery 挂载器，通过所有者入口发现机制装配预览。平台不持有伙伴文案、样例或插件标识。
- 插件 `gallery/preview.tsx` 导出 `Preview({ query, render })`，通过 `render({ sidebar, content, tools })` 将自身内容挂到真实 `AppShell`、`AppSidebar` 的现有插槽。插件不引用宿主内部路径，不注册产品 surface，不修改产品路由。
- 控件直接使用 antd，设置组、表单弹层和危险操作确认复用 `@topos/ui/v6.js`。主题由真实应用 `ConfigProvider`、`applyAppearance` 和 antd 主题提供，插件 CSS 只消费主题 token。
- 侧栏 260px；伙伴行 64px、头像 40px；设置阅读区最大 920px、横向内距 32px、组圆角 12px；对话轨道 914px、消息正文最大 720px、字号 15px、行高 1.65。尺寸依据 R0 / R1 与 Cindy 结构，待截图复核。
- 消息操作 hover 或键盘 focus 显示，触屏保持可见。话题打开后根消息只在话题面板出现，关闭归还触发按钮焦点。窄窗话题替换主面；设置列表纵向重排，真实应用壳负责侧栏抽屉。
- 话题三帧：打开前保留消息操作入口；过渡时主列一次分配剩余宽度，面板右入 12px / 160ms；展开后固定 340px。减少动态效果时取消动画；页面与面板使用实色 token，不模拟原生透明材质。

## 样例隔离与审阅边界

样例仅在插件 gallery 的 `fixtures.ts` 和组件内存中，未复制 Cindy 的金额、版本、设备、诊断或用户数据。没有网络请求、RPC、文件读取、持久化、自动模型回复或真实导入。刷新恢复初始样例。创建弹层用于审阅表单与回到主态；不会新增真实伙伴。输入、引用、回应、记忆编辑和例行任务开关仅改变本页预览。

本次不改能力层或产品页面行为，不把预览中的“保存”当成后端验收。真实创建身份、群成员校验、消息发送与停止、记忆并发冲突、授权和调度校验、导入安全及能力缺席的详细降级接线留待界面实现。空态入口目前提供切回确定样例的审阅操作。

本轮验证：受影响两个包的 typecheck/lint；gallery 专项 Vite 打包；设计检测与 Sumi。最终命令结果及待复验项见 [实施回执](../../../slices/q3-companions.md)。亮暗、窄窗、原生材质及真实键盘焦点行为由指挥打开上述入口截屏审阅，当前不作视觉验收通过结论。

## 第一轮审阅返工

已逐张查看 `device/gal/q3-27` 至 `q3-35` 的亮暗截图，共 18 张，并核对 `report.tsv`（这 18 个入口均有正文、页面错误列为空）。映射为：27 连接、28 私聊、29 群聊、30 导入、31 主对话、32 记忆、33 资料、34 伙伴列表、35 例行任务。重新查看 Cindy 的 `home-dark.png`，并核对真实主任务对话的左右布局。

- 右下角浮动面板包含本地样例说明、场景、状态和主题；小号控件单行显示，距视口底部与右侧各 8px，不再使用应用标题栏插槽。主对话的保存说明靠左；发送按钮位于面板上方。设置区末尾留有滚动安全距离，表单按钮可滚动至面板上方。
- 调用真实 `applyWindowChromeFromEnv` 初始化标题栏高度和系统安全区，避免图标与侧栏“新建”叠放。壳仍占满视口。当前 HEAD 已为 `866fbbeac`，无须快进或写 git 元数据。
- 伙伴列表、记忆和例行任务的选中行统一使用真实任务行的 `--active-bg`，正文和次要文字分别保持正文、辅助 token；不再使用反色强调背景。
- 伙伴头像在侧栏、集合、标题和消息中统一使用名称首字；群聊使用两位成员的头像堆叠。创建表单头像随输入名称更新。
- 用户气泡靠右、最大 72%，时间跟随气泡；伙伴内容靠左。消息间距收至 24px，隐藏的悬浮操作不再占文档流高度。话题回复获得初始焦点，关闭后按消息身份归还到重新挂载的触发按钮。
- 任务样例填齐真实列表消费的 `preview` 字段，显示“整理本周交付记录”；工作区显示“产品协作”，用户显示“林晓”。这些均为确定本地样例，内部标识只用于数据关联，不作为可见文案。
- 共用修复位于 `@topos/ui/shared/ui/TaskDialogs.js` 的 `EditorDialog`：入场后聚焦第一个有效输入，无输入则聚焦主操作，`DangerConfirmation` 同样获益；不修改 `:focus-visible` 样式、Esc、焦点圈定或关闭归还行为。现有组合用例增加焦点行为断言，修复前失败、修复后通过。

入口和参数保持上表不变，仍经应用常规 Vite 服务打开。新版尚待指挥重新截亮暗图，不能以本轮静态检查替代视觉复审。命令结果与共用组件影响见 [实施回执](../../../slices/q3-companions.md)。

## 真实产品实施与偏离

指挥已解除侧栏接口阻塞。产品实现位于插件 `src/surface/`，不引用 gallery 组件或样例；真实插件路由与公开侧栏分区贡献从清单进入应用壳。没有审阅控制面板或确定样例进入产品。测试和完整接口回执见 [界面实施回执](../../../slices/q3-companions-ui.md) 的最新一节。

| 场景  | 产品入口                                             | 接线及偏离                                                                                                                   |
| ----- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Q3-01 | 侧栏「伙伴」标题 → 全部伙伴；分区加号 → 新建伙伴     | 后端侧栏投影含真实摘要、未读、名称头像及群成员首字堆叠；从定义 owner 读取可创建的本机角色，无默认样例                        |
| Q3-02 | 伙伴列表 → 资料；主对话页头齿轮 → 资料与能力         | 名称、模型、暂停/恢复、归档接真实修订号控制；角色副本仅可查看，现有能力没有正文/授权修改接口，因此不保留可编辑但不生效的控件 |
| Q3-03 | 侧栏伙伴行 → 主对话；消息悬浮按钮 → 话题             | 真实分页、发送、引用、回应、已读、执行状态、停止和恢复；需要输入时可打开对应真实任务。附件端口未接入，因此不显示无效上传动作 |
| Q3-04 | 伙伴分区操作菜单 → 新建群聊；群聊行 → 对话           | 选择两至六位活动伙伴；本轮回应成员使用实际成员选择器，代替未实现的文本 @ 自动补全；每轮由后端依次执行                        |
| Q3-05 | 分区操作菜单 → 伙伴间私聊；伙伴消息菜单 → 转交给伙伴 | 接收方单选且必须显式确认；转交调用 `handoff.accept`，不会自动继续转交                                                        |
| Q3-06 | 伙伴资料 → 记忆                                      | 调用资源可用性接口；独立记忆适配器当前缺席，显示未连接，不渲染样例列表或接触共享记忆。编辑功能未完成                         |
| Q3-07 | 伙伴资料 → 例行任务                                  | 调用资源可用性接口；调度适配器当前缺席，显示不可用，不生成样例任务、执行时间或运行历史。编辑功能未完成                       |
| Q3-08 | 分区操作菜单或全部伙伴 → 从本机导入                  | 调用导入适配器可用性接口；缺席时明确未连接，不展示无能力支持的文件选择/确认动作。导入功能未完成                              |
| Q3-09 | 伙伴资料 → 连接                                      | 调用真实本机连接能力；保持仅本机、同步和远程未连接                                                                           |

产品保持中性说明条，不使用蓝色 info Alert。页头标题与操作同一行，内容沿用 920px / 32px 阅读区；≤900px 重排，话题替换主面；字号消费主题档位，亮暗及减少动态效果使用现有 token 与公共 Provider。没有新增全局设置导航，伙伴自身的资料页签沿用已审阅的信息结构。

新版尚需指挥在真实宿主中截图复验；gallery 审阅通过不替代产品视觉与真实模型执行验收。特别是共享记忆启用时，后端仍会阻止独立推理；界面对该状态提供明确说明，未绕过隔离守卫。
