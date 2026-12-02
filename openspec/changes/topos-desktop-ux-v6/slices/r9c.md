# R9c 实施回执

2026-11-27。已按指挥“实例记忆”裁决实施；代码与受影响验证见下。浏览器渲染及桌面真机视觉验收未完成，不能据此声称达到 Cindy 真机质感。

## 场景与实现

| 场景                                           | 实施结果                                                                                                                          | 验收边界                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 001 首页                                       | 保留品牌头与建议；删除模型未配置横幅、重复附件按钮、常驻任务控制/建议入口；附件、工作区与扩展操作归入加号，任务控制归顶栏更多菜单 | 模型选择器保留配置入口；亮暗与窄窗待真机                                         |
| 002 对话回答、003 执行中、004 待确认、005 失败 | 用户消息右侧，助手正文无气泡；处理记录折叠、真实耗时、复制、评论、可用时朗读、更多操作；顶栏图标/标题/更多与面板开关              | 现有普通对话状态逻辑保留，未伪造失败或授权结果                                   |
| 041 伙伴                                       | 默认梅莉及品牌头像、真实侧栏卡、固定持续对话；新增只填名称；资料与独立记忆从二级入口管理；右侧资料面板可开关                      | 管理列表不再是必经入口；群聊、私聊、导入和发现入口退役；旧多方记录保留为只读界面 |

以上为实现覆盖，不是所有对应场景的真机验收通过。参考源码与裁决在 [design.md 的 R9c 节](../design.md#r9c伙伴持续对话2026-11-27实施与真机待验)。事前 [亮色](r9c-design/light.png)、[暗色](r9c-design/dark.png) 图片为代码绘制的结构草图，明确不是浏览器截图；对应 [HTML](r9c-design/preview.html) 保留。

## Cindy 对照与删除项

源码路径均相对于 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`，行号为本次只读快照。

| Cindy 怎么做                                                                                                 | 本片改成什么                                                              | 删掉什么                                        |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------- |
| `main/localDb/ipc/bots.ts:1638` 按列表读取初始化默认伙伴                                                     | 伙伴所有者首次读取时幂等创建梅莉与固定主会话                              | 用户先建角色再建伙伴的必经流程                  |
| `renderer/features/bots/BotsHomeView.tsx:987` 解析 canonical 会话，读取或恢复                                | 侧栏卡和伙伴页直接进入同一主会话                                          | 管理名单作为对话前置页、群聊/私聊/转交界面      |
| `renderer/features/bots/BotRosterView.tsx:72` 保存最小档案并导航                                             | 新增仅名称，模型可继承工作区默认                                          | 角色选择、导入、发现等创建字段与入口            |
| `renderer/features/bots/BotMemorySettings.tsx:182` 按伙伴读取；`:390` 删除；`:529` 更新                      | 公开实例契约、显式共享背景、独立记录管理                                  | 以保留会话替代独立记忆的假设；全局仓储旁路      |
| `renderer/components/new-chat/ChatInput.tsx:10574` 工具栏能力归组；`:11045` 麦克风                           | 加号收纳附件/工作区/扩展；审批与模型保留                                  | 重复附件按钮、模型未配置横幅、常驻任务建议/控制 |
| `renderer/components/chat/MessageActionBar.tsx:350` 复制；`:444` 评论；`:697` 更多；`:888` 朗读，14px/2 描边 | 局部 Lucide、用户右侧、助手正文、真实耗时与折叠记录、复制/评论/可用时朗读 | 助手外框、重复完成标签、转交按钮                |

## 记忆与持续对话接线

- 记忆插件拥有 `{ kind: 'instance', owner, instanceId }`，根据平台注入的 `peerCaller.id` 校验 owner；禁止普通界面直接调用这些 peer-only 控制，禁止会话改绑其他实例，并核对用户归属。
- 会话绑定与实例记录均由记忆插件在自身 `dataDir` 下持久保存，文件协调器保护写事务。现有有修订的仓储引擎继续使用工具词汇 `workspace`，但在绑定运行中实际指向实例私有仓储；`user` 只读显式用户背景文档，不读取普通任务的用户级或工作区记忆。
- 默认角色不硬编码可选工具；只有记忆所有者确认实例绑定后，才经既有 `optionalExpertToolNames` 提供四项实例工具。提供方缺席不产生未知工具依赖。
- 记忆的正式运行贡献解析真实会话绑定，在通用配置扩展中提供实例标记与同一份仓储；召回、工具、候选目录和运行持久化均使用实例范围。普通任务无绑定时保持原有装配。实例暂不开自动候选整理，显式记忆读写与用户审核路径仍保留，候选不进入全局目录。
- 伙伴经已声明的可选 peers 依赖绑定自己的实例；发送前验证返回范围，运行守卫再次核对实例身份。未安装/停用时可正常对话；启用但尚未就绪的记忆仍尝试公开契约，不把“未就绪”误判为“停用”；未知范围拒绝模型调用。
- 默认伙伴在首次列表读取时经角色所有者公开保存与快照接口建立，固定幂等键、实例与主会话。重复读取/重启不换主线；归档/删除后不自动复活。主会话通过通用投影从普通任务列表隐藏，并禁止作为空白任务复用。
- 真实两轮用例覆盖：记忆可用、停用、提供方缺席、已启用但就绪查询为否。均通过伙伴控制入口 → 执行器 → 运行守卫 → 真实 agent 循环 → 可记录的模型传输替身；每种状态确认两次传输请求。仅传输层替身，不是外部供应商实测。

## 公共接口

- 记忆插件新增 `MemoryInstanceScope`、`MemoryInstanceBinding`、`MEMORY_INSTANCE_CONFIG_KEY` 等公开契约与 owner 实现入口；新增 peer-only `memory.instances.bind/list/create/update/remove/background.get/background.update`。
- 伙伴插件新增公开代理 `companions.memory.list/create/update/remove/background.get/background.update`，固定注入自身 owner 和被访问伙伴身份；保留原 manifest 的记忆可选依赖。
- 通用 `PluginSidebarItem` 新增可选 `avatar`（有界内嵌 PNG/JPEG/WebP）和 `updatedAt`。平台只解析、呈现通用图片与相对时间，不引入伙伴词汇或插件判断。
- 共享 UI 新增公开 Lucide 图标转出入口和 `MessageSpeechAction`；伙伴消费已声明的共享 UI 依赖，无新增 npm 依赖及 lockfile 改动。朗读仅在 WebView 提供真实语音合成时显示。
- 伙伴模型支持显式恢复工作区默认配置；轮次增加可选开始/结算时间及真实用量投影。用量环表达输入/输出构成，未冒充上下文剩余额度。

## 验证命令与结果

只运行受影响用例，未跑全仓测试。下列 Vitest 命令均通过：

| 包与命令（`pnpm --filter <包> exec vitest run ...`）                                                                                                                                                              | 结果              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `@topos/plugin-memory`：`test/instance-memory.test.ts test/run-contribution.test.ts test/repository-runtime.test.ts test/public-surface.test.ts`                                                                  | 4 文件，16 条通过 |
| `@topos/plugin-companions`：`test/control.test.ts test/executor.test.ts test/sidebar.test.ts test/default-companion.test.ts test/instance-runtime.test.ts test/plugin.test.ts test/surface/conversation.test.tsx` | 7 文件，33 条通过 |
| `@topos/app`：`test/app/composition/sidebar-sections.test.tsx test/features/conversation/ui/tasks/task-management-wire.test.tsx test/features/conversation/ui/composer/composer-beam.test.tsx`                    | 3 文件，12 条通过 |
| `@topos/plugin-contract`：`test/sidebar-section.test.ts`                                                                                                                                                          | 1 文件，4 条通过  |
| `@topos/plugin-acceptance`：`test/package/platform-neutral-vocabulary.test.ts test/package/provider-platform-ownership.test.ts`                                                                                   | 2 文件，14 条通过 |

`pnpm --filter <包> typecheck` 与 `pnpm --filter <包> lint`：`@topos/app`、`@topos/ui`、`@topos/plugin-contract`、`@topos/plugin-memory`、`@topos/plugin-companions` 均退出 0。
`pnpm --filter @topos/ui build`、`pnpm --filter @topos/plugin-companions build` 退出 0；`git diff --check` 通过。存量 memory Vitest 重复别名警告、jsdom TextArea 高度警告和嵌入构建提示未屏蔽。

变异检验：

1. memory 实例目录摘要改为共享实例常量：隔离用例 **1 失败、3 通过**，检测到串用；逐字节还原。
2. 运行守卫范围检查短路：真实入口用例 **1 失败、3 通过**，错误范围从拒绝变放行；逐字节还原。
3. 最后可选工具装配补充先跑红：记忆正式运行贡献与默认角色用例各失败 1 条；实现后均通过。恢复及新增未就绪降级用例后，以上受影响集合通过。

## 未完成项、未验证项与指挥后续

- 语音输入未实现：本片未找到桌面/应用公开的录音与转写契约；没有添加无真实能力的麦克风按钮。朗读使用语音合成，不能冒充语音输入。首页“对话”模式切换、伙伴输入框推理强度未接线；普通输入框现有模型/推理能力保留。上述仍是原任务未完成项，需指挥安排能力接口或后续切片，不能按全场景完整交付验收。

- Ego 无法启动，CUA 浏览器访问 host 不可用，本机无头 Chrome 未产出截图；没有实现后亮暗/窄窗截图，也没有桌面真机视觉通过结论。需汇聚后在真实桌面逐项核对场景 001–005/041、图片主题、键盘与输入法、减少动态效果/减少透明、朗读、复制及面板开关。
- 浏览器剪贴板与语音合成依 WebView 能力，缺席时不谎报成功；原生环境需实测。两轮模型测试实际进入核心 agent、会话日志和模型传输调用；传输、沙箱、进程执行及宿主提交适配由夹具提供，未调用外部供应商或原生 sidecar。嵌入包当前约 17.66 MB（gzip 4.12 MB），未验证冷启动性能。
- 本片不改全局主题/壁纸、设置导航或全局图标；没有提交或推送，没有改 lockfile。
- 记忆隔离裁决已落实；语音输入公开能力与剩余模式/推理入口需指挥安排；需要真机验收，并核对用量环采用真实输入/输出构成的降级表达是否符合最终产品要求。

## Sumi

`run check` 开发中已得到 `PASS check#r20261127165608650-f47e5a`（delta）；检查 `PASS check#r20261127171417635-11984c`（delta，退出 0），无 next。
