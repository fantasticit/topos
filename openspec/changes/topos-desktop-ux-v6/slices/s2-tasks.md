# S2 实施回执

日期：2026-11-26。状态：能力层与应用内界面已接线，**全片尚未完成验收**。C20 独立桌面浮窗未实现；产品亮暗与窄窗未获得真机证据。没有提交、推送、依赖或 lockfile 修改。本回执替换此前门禁阻塞记录；本次 boundary confirm 已成功，源码写入正常。

## 场景与实现

以下路径中的 app 均指 `packages/topos-app/src`。已接线不等于已通过逐场景图稿验收。

| 场景 id            | 当前实现与结果                                                                                                                                    | 偏离、未验收项                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1、54、55          | `app/composition/Launchpad.tsx` 使用亮暗品牌资源、可编辑建议、真实模型缺席入口；建议只填草稿                                                      | 无样本回答；缺模型与引导共用 missingSteps。未验证实际布局                                                            |
| 2、3、4、5、68、94 | 复用既有转录、运行、停止、失败、审批与输入队列；`ConversationWorkspace.tsx` 接任务操作                                                            | 没有重写转录和授权状态机；未完成逐场景视觉核对与真机键盘验收                                                         |
| 6、7、8、69        | 复用既有 Inspector、文件预览互斥和执行监视                                                                                                        | 不制造文件树、工具记录或无 owner 的面板。未完成 v6 图稿逐项视觉验收                                                  |
| 50、51、52、53     | `app/onboarding/{Welcome,AppOnboarding,Onboarding}.tsx`；真实工作区和模型步骤；准备页展示实际选择；退出回工作面，发送仍受真实前置约束；焦点域隔离 | 未复制样本路径；品牌角色人物资源尚未提供，只有 S1 品牌标志。模型表单复用当前真实能力，待 S3 汇聚联验                 |
| 56                 | `features/workspaces/ui/WorkspaceCenter.tsx`：S1 集合壳、真实清单/搜索/创建/切换与失败                                                            | 不展示无真实来源的任务统计                                                                                           |
| 57                 | 文件插件 `src/surface/library/ui/AppLibrary.tsx`：S1 集合壳，载入/失败/重试/空/无结果；失败不再吞成空清单                                         | 清单是真实已登记任务文件，保留原工作区归属与截断说明；不是磁盘全量扫描，搜索仅覆盖已载入项                           |
| 101、102           | `features/conversation/ui/tasks/TaskActions.tsx`：真实菜单、版本冲突、读取最新版本保留输入、归档确认、导出                                        | 归档复用原链；文件保存使用浏览器下载，不伪报已写盘，原生保存对话框未接                                               |
| 142                | `TaskIsland.tsx`：设置真偏好、跨工作区快照、应用内浮窗、返回原任务、首次连接基线、终态短留存、关闭与应用内进度卡去重                              | **独立桌面浮窗、多显示器、不抢焦点与全窗口隐私联动未实现**；依赖 S7 公共窗口登记，当前分支只有规格，不能另造隐私实现 |
| 143、169           | `TaskImportSettings.tsx`：真实文件→限额校验→目标/任务预览→确认→逐项结果、取消、恢复、打开独立任务                                                 | 缺附件明确不可选；不支持第三方扫描。没有真实主窗口 E2E 与原生选择器验收                                              |

新增失败态事前稿：`assets/s2-task-states.html` 及同名前缀 light/dark PNG，覆盖改名冲突、导入版本不兼容和状态断线；这些是初稿，**不是产品真机附件**。样式只消费主题 token，浮窗在减少透明时使用实底；未新增动画。

## 能力、接口与接线

### C06：显示标题

- `@topos/host` 公开导出：`readTaskTitle(host, ref: TaskRef, presentedTitle?: string | null): Promise<string | undefined>`、`readTaskMetadata(workspace, sessionId): Promise<TaskMetadata | undefined>`、`renameTask(host, ref, title, expectedRevision): Promise<TaskMetadata>`。`TaskRef={workspaceId,sessionId}`；`TaskMetadata={schemaVersion:1,title,revision,updatedAt}`。
- owner 为宿主，按当前用户/工作区/会话隔离。通过既有 layout.session + DocStore 写 `task-metadata.json`，runExclusive 内比对 revision，独立于原事件日志；不支持安全写锁则明确拒绝。标题手动优先，其次公开插件 presentation，再其次原首句。
- 真实 RPC：`session.metadata`、`session.rename`，注册在 `src/task-rpc.ts` 并由 `control.ts` 接入。成功广播 catalog sessions；app 重新加载清单。归档 `archived-tasks.ts` 也调用同一 reader，按裁决由 S2 接线。

### C20：状态聚合与应用内呈现

- `@topos/host`：`taskStatusSnapshot(host): Promise<TaskStatusSnapshot>`；`TaskStatusSnapshot={epoch,revision,connected,incompleteWorkspaceIds,items}`。每项含工作区、会话、phase、state、statusRevision、可选标题/运行身份。
- RPC：`task-status.snapshot`、`task-island.preferences.get/set`；用户级 `layout.user(...).dataDir('task-island')/preferences.json`，schemaVersion 1，默认关闭，位置 top/bottom-right、display main 或公开显示器身份。当前 UI 仅消费应用内位置，不声称已支持显示器选择。
- `task-status.ts` 显式遍历当前用户工作区，沿真实 session.list 过滤；不可读工作区单独报告，不能冒充无任务。临时适配既有 run.settled 与 stopped，idle 不等于成功；终态扫描按 seq 增量。S6 公共终态合入后应替换此最小适配点。
- app `model/task-island-state.ts`：首连只显示活动项，完成/停止五秒退出，失败保留；重连新 epoch 建新基线。轮询重叠被顺序等待隔离，卸载/旧请求拒更新。独立窗口与后台浮窗路由尚未交付，系统通知继续沿原通道。

### C21：版本化任务文件与原子发布

- 宿主内部模块：`src/task-file.ts` 的 `parseTaskFile(raw): TaskFile`、`task-export.ts` 的 `exportTaskFile(host, refs, includeAttachments?): Promise<string>`、`task-import.ts` 的 preview/commit/read/cancel/discard/recover；真实 RPC 为 `task.export`、`task.evidence`、`task-import.{preview,commit,status,cancel,discard,recover}`。
- 文件格式 `format=topos-task`，version 1.x、当前协议主版本；tasks 含 origin、完整 user/assistant 正文、可选标题、静态 evidence，blobs 含 key/sha256/bytes/mediaType/可选规范 base64。拒绝断代、重复键、缺引用、摘要或长度不符、超限、零消息；未知次版本字段不参与执行。不读取输入里的路径/URL，不恢复权限、队列、模型来源和运行身份。
- 上限集中于 `TASK_FILE_LIMITS`：32 MiB、100任务、每任务10000消息、深度32、单附件8 MiB、总附件24 MiB；预览15分钟。源文件放 BlobStore；用户级 dataDir(task-import) 保存预览索引、作业与取消标记。requestId 摘要绑定作业，目标与选择不可偷换。
- `@topos/host` 公开 `publishTaskSeed(host, seed: TaskSeed, signal?: AbortSignal, cancelled?:()=>Promise<boolean>): Promise<void>`。`TaskSeed` 含 workspaceId/sessionId/importId/events/title?/evidence。首期只支持本机存储：工作区 dataDir(task-import)/staging 准备→真实 EventStore 读回验证→发布前取消检查→会话目录原子 rename。准备目录在会话枚举树外，路径经过公开 realpath/containsPath 检查；同 importId 发布幂等，不覆盖别人的任务。
- `host-wiring.ts` 自动恢复 running 作业。已发布但作业状态未落盘时，按 task-import.json 的发布标记恢复同一目标；取消不撤销已提交项。导入 user.message 生成新 inputId；未恢复旧工具执行。`task.evidence`/TaskEvidence 提供静态记录查看，再导出保留。
- 限制：已封存的纯文本模型投影、通用文本描述符可转为静态证据（不复制私有 payload）；未封存、替换/受众槽、非文本及专有 surface 呈现明确拒绝，未实现所有扩展物化快照；不能声称所有任务都能往返。未验收导入后真实模型发送；历史日志具备 user/assistant 记录，继续发送沿现有入口，但这不能替代端到端模型请求证据。Blob/过期预览回收仍交 S8，不在本片私删共享 Blob。

### S2 输入贡献接口（供 S7 消费）

- `@topos/plugin-contract` 导出 `ComposerInputTicket={draftId,revision,capture,from,to}` 与解析函数；界面协议次版本升至 1.6；公开 bridge 新增 `composer.captureInput` → `{ticket: ComposerInputTicket|null}`、`composer.applyInput` 输入 `{ticket,text}` → `{accepted:boolean}`。
- app `app/routing/plugin-surface-hosting.ts` 的 `SurfaceComposerPort` 增可选 captureInput/applyInput；`plugin-composer-port.ts` 按真实插件身份绑定所发凭证，不能拿别的贡献发出的凭证插入。
- 真调用链：隔离 surface 请求→公开 bridge 校验→当前 ComposerAddress→AppComposer→ComposerEditor。每份草稿随机身份；正文变化失效；单次消费；输入锁、IME composing、非可编辑状态拒绝；只插入纯文本，不自动发送。尚缺真实录音提供方与 IME 真机联验。
- 基础层只消费 `@topos/ui/v6.js` 与 S1 设置注册 `defineSettingsPages`；组合根以 `TaskWorkspaceServices` 隔离。改 AppSettings/WorkspaceRoutes/control 仅为 S1 已合入后的必要注册。core 未修改。

## 验证记录

以下命令退出码均为 0；最后一次宿主类型检查已补齐测试中真实 run.settled 的 usage/runId/steps 字段。无全仓测试或构建。

| 命令                                                                                                                                                                                                                                                                                                                                                                              | 结果                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `pnpm --filter @topos/host exec vitest run test/task-metadata.test.ts test/task-status.test.ts test/task-file.test.ts test/task-import.test.ts test/session-list-workspace-scope.test.ts test/archived-tasks.test.ts`                                                                                                                                                             | 6文件28用例通过；含原归档15用例回归                        |
| `pnpm --filter @topos/app exec vitest run test/features/conversation/model/task-island-state.test.ts test/features/conversation/model/composer/input-lease.test.ts test/features/conversation/model/composer/composer-activity.test.ts test/app/routing/plugin-surface-token.test.ts test/app/routing/plugin-surface-renewal.test.tsx test/app/composition/notify-policy.test.ts` | 6文件31用例通过                                            |
| `pnpm --filter @topos/plugin-contract exec vitest run test/composer-input.test.ts test/surface-bridge.test.ts`                                                                                                                                                                                                                                                                    | 2文件4用例通过                                             |
| `pnpm --filter @topos/plugin-artifact exec vitest run test/surface/library/data/library-service.test.ts test/surface/library/integration/library-scope.test.tsx`                                                                                                                                                                                                                  | 2文件5用例通过；服务失败用例先因吞错变空态失败，修复后通过 |
| `pnpm --filter @topos/host typecheck` / `lint`                                                                                                                                                                                                                                                                                                                                    | 均通过                                                     |
| `pnpm --filter @topos/app typecheck` / `lint`                                                                                                                                                                                                                                                                                                                                     | 均通过                                                     |
| `pnpm --filter @topos/plugin-contract typecheck` / `lint`                                                                                                                                                                                                                                                                                                                         | 均通过                                                     |
| `pnpm --filter @topos/plugin-ui-api exec vitest run test/client.test.ts`                                                                                                                                                                                                                                                                                                          | 1文件5用例通过                                             |
| `pnpm --filter @topos/plugin-ui-api typecheck` / `lint`                                                                                                                                                                                                                                                                                                                           | 均通过                                                     |
| `pnpm --filter @topos/plugin-artifact typecheck` / `lint`                                                                                                                                                                                                                                                                                                                         | 均通过                                                     |
| `pnpm --filter @topos/plugin-node-api... build`、`pnpm --filter '@topos/host^...' build`、`pnpm --filter '@topos/app^...' build`                                                                                                                                                                                                                                                  | 为类型检查补齐依赖产物，均通过；不是桌面包验收             |

核心模块的 Vitest 目标与恢复/终态 BDD 影响已追加到 `control/rules/core-modules.json`；没有放宽守卫。新增测试覆盖跨工作区快照、版本稳定/增量终态、CAS并发、归档标题、源日志不变、文件附件摘要、预览不发布、取消前发布屏障、重复请求、发布后状态丢失恢复和静态证据再导出。跨层 BDD 全量联验按用户要求交指挥统一运行。

变异检验：把 `task-metadata.ts` 的 revision CAS 判据替换为 `if (false)`，仅跑 `test/task-metadata.test.ts`，1条用例失败（旧 revision 错误成功）；finally 逐字节还原，SHA-256 为 `49ace4ff5cfbf9b0772c3b502b7e8e1bfe263f82e09f78f13a07b89d613933c8`，还原后该测试随宿主5文件重新通过。没有把被破坏实现保留下来。

## 未完成、环境证据与交接

1. C20 独立桌面浮窗尚缺 S7 多窗口隐私登记实现；没有新建未受遮罩保护的原生窗口。当前应用内浮窗属于明确降级，不能替代原生能力验收。需要 S7/S1b 汇聚后补窗口与显示器/焦点/隐私联动。
2. C21 未封存或非文本扩展物化记录导出、原生保存选择器、导入后真实模型续聊证据未完成；需要继续实现/联验，不能标 C21 全能力验收完成。
3. 实际产品视觉未验收：`pnpm --filter @topos/app dev --host 127.0.0.1` 的宿主29353与Vite5173监听均 EPERM。临时 esbuild 可生成真实组件离线产物 `/tmp/s2-ui-fixture`，但不等于真实组合根；Ego Lite复验启动失败，报 `Connection Invalid ... com.apple.hiservices-xpcservice` 与 `Failed to start ego lite`。不重复同一环境重试，不请求额外权限。现有稿图不能充当真机附件。
4. 需真机验证：24场景亮暗、580px/长内容、Tab/Esc、工作区/任务切换时迟到回填、IME、审批与停止、引导退出及返回、模型配置联动、文件来源缺席/预览互斥、实际文件选择/保存取消、导入失败/崩溃恢复、隐私遮罩与后台通知。未验证macOS/Windows原生材质与多显示器。
5. Sumi delta 检查通过：`check#r20261127005247465-6b6618`（仅报告核心模块登记的 control 变更信息）。随后封存扩展导出与输入凭证校验用例版本再次通过 `check#r20261127005731551-7b9881`。通知终态补充回归先因将失败投影成完成而失败，修复为终态与活动状态优先判据后通过；最终源码及回执检查通过：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，退出码0，`check#r20261127005950233-a59a34`，只有 control 登记变更的信息提示。此前开发中一次检查因并发源码变化主动停止，不能算通过。
