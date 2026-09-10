# v5 独立增量审查

日期：2026-09-08。审查基线：`1cf68950`，范围为本轮未提交增量及它实际调用的既有路径。审查者未参与实现；未把作者的测试声明当作验证证据。以下为发现时的状态，主线程正在处理两项阻断问题，处理后的代码须另行复核。

**最新状态：第三轮已对代码提交 `f5d4f2ac` 复核，R1、R2、R3 均已关闭，未发现新增阻断问题。** 以下保留每轮发现和失败证据；最终结论及本次实际运行的验证见文末。变异和最终推送门禁不在独立审查者已完成的声明内。

## 阻断问题

### R1 / Major（P1）：启动失败后实时对话仍停在“执行中”

代码证据：

- `packages/topos-host/src/external-conversation.ts:emitConversationTask` 在 `task.current !== undefined` 时新增空的外部消息，`done: false`；只有 Provider 的 `error` / `terminal` 事件能在此处追加错误和结束消息。
- `packages/topos-plugin-external-agent/src/providers/codex.ts:runCodex` 的 `supervisor.launch` 位于自身 `try` 之外。启动异常，以及 `task-execution.ts:executeInstruction` 中工作目录准备等 Provider 之前的异常，由执行器捕获成失败结果，未经过 Provider 的终态事件。
- `task-execution.ts:finish` 持久投递结果，但当时未补发主对话的结束帧。
- `packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx:externalExecutionOf` 对未冻结外部消息无条件返回 `phase: 'running'`，覆盖会话已经空闲/失败的实际状态。

最小验证：用 Node 标准输入脚本经 Vite SSR 加载当前 host 源码，在临时 home 创建真实工作区和会话；模拟 supervisor 对 Git 探测返回退出码 128，对 Codex 启动抛出 `REVIEW_LAUNCH_FAILURE`。未启动任何真实 CLI 或 Git 进程。等待任务失败且宿主会话空闲后读取实际帧和持久会话日志，得到：

```text
taskStatus: failed
phase: idle
error: REVIEW_LAUNCH_FAILURE
externalFrames: 仅一帧，text=""、done=false、replace=false
persistedResults: bodyText 包含失败原因，status=failed
```

因此实时视图没有错误正文且一直显示执行中，刷新重放才出现失败原因。这与本轮要解决的症状直接相同。建议由执行器取得最终结果后统一保证实时错误及终态交付，不把收尾完全托付给 Provider；回归覆盖启动失败和执行目录准备失败。

可证伪性：已实际复现。修复验收应证明失败时已有身份明确、包含原因且 `done: true / status: failed` 的实时消息，同时持久重放保留同一结果。

### R2 / Major（P1）：索引修复绕过新增恢复端口，未载入的旧会话会阻断外部运行时启动

代码证据：

- 本轮 `service.ts:createExternalService` 新增 `repairWork`，`task-lifecycle.ts` 的恢复和终态修复均使用 `(options.repairWork ?? options.work)(task)`。
- 但 `packages/topos-plugin-external-agent/src/task-repository.ts:repairIndex` 的 `removed.length > 0` 分支仍执行 `const work = await this.options.work(restored)`。
- `recover → repository.list/get → repairIndex` 会先于 `interruptOwnedTasks` 自身的修复发生；该工作项端口包含 `publishingWorkStore`，随后经 `host.emitFrame` 访问未载入的旧会话。

最小验证：在同一临时 home 构造已持久保存的旧任务，将其事件快照设为失去宿主管理的未完成任务，工作项保留未结算子项，再删除任务 DocStore 索引以模拟事件成功、索引丢失的恢复窗口。新建另一个 host，只载入 `new` 会话，等待外部运行时的 `ready`。模拟 supervisor，不启动真实 CLI/Git。实测：

```text
oldSessionLoaded: false
readyResult: Error: 会话 old 不存在。
```

新会话的外部功能因此无法初始化。该索引恢复分支也必须使用不发布运行帧的恢复端口。本条是本轮恢复修复的遗漏路径，而非声称该分支由本轮新引入。

可证伪性：已实际复现。回归应同时覆盖“旧终态父项待办”和“索引缺失的旧非终态任务”，并证明不载入旧会话也能恢复，新任务随后可执行。

## 核对后站得住的部分

- 直接授权只接到 host 当前对话的显式 `@agent{…}` 提交路径；`prepareConversationInput` 在准备阶段拒绝无人值守 preapproval，主模型自主委派仍保留原有授权入口。`directMessageAuthorizer` 在记录之前和之后检查取消信号，不生成持久放行规则。
- 新工作项代码在创建后续子项前显式 `reopen` 终态父项；结算父项前检查所有直接子项终态，创建与结算在同一 WorkStore 实例中共用父项锁。此为代码核对结论，不冒充并发测试或变异结果。
- 配置动作已从 `useExternalWorkflow` 路由至 `external-agents`，`WorkspaceRoutes` 挂载插件页面并指定同名默认标签，侧栏激活态也包含该路由。保存控件继续调用真实 `port.upsert`。
- `1cf68950` 单独提交了 v5 PNG 初稿、可编辑 HTML、design/spec 引用及 tasks 记录，本轮界面改动位于该提交之后的工作树增量中。初稿明示“实现前初稿”，未冒称用户逐图确认；实现截图另用 `implemented-…` 名称保存。
- 已亲自查看 v5 失败/执行设计图，以及 1200 像素亮色、600 像素暗色配置实现截图。配置卡片在窄窗口纵向排列；新增组件样式使用集中主题变量。图片核对不替代真实路由、键盘或完整页面验收。

## 验证边界与建议

本审查执行了上述两组当前源码最小复现实验；另检查 `git diff --check` 的输出为空，Impeccable detector 对三个外部界面文件返回 `[]`。未运行完整包测试、真实 CLI、Git 写操作或变异检验；这些由主线程统一安排。只写本报告，未修改实现。

建议在最终验收记录中补充真实主对话页面的失败状态条截图和配置导航截图，避免仅凭独立配置组件截图推断整页已验收。本建议不独立阻断；R1、R2 修复并取得新鲜验证后，再判断本轮可否提交。

## 第二轮复核：`0f10dc2c`

日期仍为 2026-09-08；本轮以 rebase 后的稳定提交 `0f10dc2c31e1d444a44548656cbf9ec978e81a94` 为对象。源码未由审查者修改。复核范围保持在 v5 的授权、失败反馈、配置入口与接收对象初始化修正，没有发现需要移出该反馈任务的新增行为。v5 tasks 中实现与最终验证项仍未勾选，未将待做的变异和最终门禁写成完成。

### R1、R2 已在该提交复核关闭

- **R1**：执行器在取得最终结果后统一通知 terminal；Provider terminal 保留日志但不再自行冻结实时消息。启动或目录异常取得失败结果后补发 error。初审同类的完全模拟 supervisor 实验复跑取得恰好一条 `done: true / status: failed` 终态帧和一条包含启动失败原因的消息，退出码 0。
- **R2**：`TaskRepository.repairIndex` 已改用 `repairWork` 回退端口。复跑“旧非终态快照＋缺失索引＋新 host 未载入旧会话”实验，`ready` 正常完成，旧任务为 `interrupted`，父子工作项均为 `cancelled`，旧会话仍未载入，退出码 0。
- 新增宿主启动异常用例同时断言实时原因与失败终态，原 R1 实现只发送空消息，无法满足这些断言。索引恢复用例把实时 work 端口设为抛错，并检查任务与父子终态、零 Provider 输入，因此原 R2 分支无法通过。接收对象用例最终检查两次 `onSend` 载荷均含同一实际执行者及对应正文，检验的是用户操作结果。尚未以本次变异验证断言，未把上述分析冒称变异结果。
- `ComposerEditor.setEditable(editable, false)` 只关闭权限设置带来的内容 update；真正的编辑继续从 `onUpdate` 回灌。输入框六条相关用例已独立运行通过。

### R3 / Major（P1，仍待处理）：正常结束和退出清理并发结算同一子项会抛错

首次独立运行宿主定向组取得 **11 条中 10 通过、1 失败**，退出码 1。失败位于 `external-conversation.test.ts` 第一条的 `finally → closeExternalAgents`：

```text
Error: 工作项 … 处于终态 failed，状态变更必须先经 reopen 显式重开
applyWork → settleInstruction → interruptOwnedTasks → ExternalManager.dispose
```

代码证据是 `task-work.ts:settleInstruction` 的读取、终态判断与更新不在同一互斥操作中；`finish` 与 `dispose` 可同时读到非终态，随后分别提交 failed/cancelled。现有父项锁不覆盖子项，且 `repairWork` 与正常 WorkStore 包装也不是同一对象。

独立可控复现：用现有 `managerFixture` 创建工作项但不连接执行器，再同时调用：

```ts
await Promise.allSettled([
  settleInstruction(work, instruction, 'failed'),
  settleInstruction(work, instruction, 'cancelled'),
]);
```

同一 WorkStore 对象和两个共享底层账本的包装对象，两种形态均确定性得到第一项 fulfilled、第二项 rejected（已处于 failed 终态）。因此不能只修复包装对象的锁身份；子项检查至更新也须覆盖。实验完全在内存中执行，未修改仓库源码。

首次失败原始输出与最小交错线索保存在本机临时日志 `C:/Users/16545/AppData/Local/Temp/topos-review-feedback-v5-host-failure.log`。单独重跑第一条通过，耗时 949ms；首次组测失败耗时 1327ms，该用例的轮询未指定 timeout。短轮询超时可能更容易引出清理竞态，但现有输出中的清理异常会覆盖原始断言，不能把这一点写成已证实的唯一触发原因。单跑通过不覆盖首次失败或可控双结算结果。

### 本轮新鲜验证记录

| 检查                                                                                  | 独立执行结果                       |
| ------------------------------------------------------------------------------------- | ---------------------------------- |
| 插件 `task-repository`、`task-work`、`direct-authorization`、`providers/codex-errors` | 4 文件、7 用例通过，退出码 0       |
| 应用 `composer-recipient`、转录 `external-message`、`external-feedback`               | 3 文件、6 用例通过，退出码 0       |
| 宿主 `external-conversation`、`external-recovery`                                     | 2 文件、11 用例，1 失败；详见 R3   |
| 宿主失败反馈第一条单独重跑                                                            | 1 通过、8 跳过；仅说明单跑当次结果 |
| 初审 R1/R2 最小实验复跑                                                               | 两项均达到预期修复状态，退出码 0   |
| 双结算交错实验                                                                        | 同包装、跨包装均复现 R3            |
| `git diff --check ab3be6d7 HEAD`                                                      | 无输出，退出码 0                   |

### Rebase 保留情况

`git merge-base --is-ancestor ab3be6d7 HEAD` 返回 0。`build-sidecar.mjs`、`stage-runtime-dependencies.mjs`、`host-wiring.ts` 与整个 `host/src/mcp-connectors` 相对该主干没有差异（`git diff --quiet` 返回 0）。另打开实际代码核对：sidecar 仍从 `@topos/host` 的运行依赖动态遍历工作区包；连接器仍保留 `options.mcpConnectors` 注入和内置四提供方装配，`HostOptions` 保留提供方字段并另加外部监督器字段。这里证明了 rebase 未覆盖这部分主干实现，不冒称独立重跑了完整桌面铺包或连接器套件。

结论：R1/R2 已关闭；R3 必须处理并取得新鲜定向证据。本轮未执行变异，最终门禁由主线程继续完成。提交元数据也已提醒作者按仓库要求补正 `fix(scope)` 与根因、修复方式、范围正文。

## 第三轮复核：`f5d4f2ac`，R3 关闭

审查对象为 `f5d4f2ac1872a11745a3b5b394e843bd3690c3f6`。相对第二轮代码，仅变更工作项锁、子项结算包装、新增两种并发包装回归，并为首次真实宿主失败反馈用例补充十秒条件轮询预算；没有削弱任何行为断言。

`withWorkLock` 现在使用稳定字符串键，跨正常发布存储与恢复存储包装共享串行队列。`child:<workId>` 完整覆盖子项读取、终态判断和更新；父项创建/重开与关闭统一使用 `parent:<containerId>`。当前调用链没有父项锁内再等待子项锁的反向路径。异常处理保留拒绝结果，并允许后续操作继续，最终释放对应占位。

新增回归与原始失败条件吻合：同一和不同 WorkStore 包装同时 failed/cancelled 结算，断言两项操作均成功且已落盘终态不被后到操作改写。独立复跑初审的纯内存交错实验，并额外交换失败/取消的先后顺序，四种形态均取得两项 fulfilled：

| 包装 | 先到结论  | 操作结果              | 父子终态              |
| ---- | --------- | --------------------- | --------------------- |
| 相同 | failed    | fulfilled / fulfilled | failed / failed       |
| 不同 | failed    | fulfilled / fulfilled | failed / failed       |
| 相同 | cancelled | fulfilled / fulfilled | cancelled / cancelled |
| 不同 | cancelled | fulfilled / fulfilled | cancelled / cancelled |

本轮独立验证：

- `pnpm --filter @topos/plugin-external-agent exec vitest run test/task-work.test.ts test/task-manager.test.ts test/task-repository.test.ts`：3 文件、11 用例通过，退出码 0。
- `pnpm --filter @topos/host exec vitest run test/external-conversation.test.ts test/external-recovery.test.ts`：原先失败的完整组现为 2 文件、11 用例通过，退出码 0；包含 R1 启动异常、旧任务恢复、失败终态、停止和立即续作。
- 上表独立交错脚本：退出码 0，未启动任何 Provider。
- `git diff --check 0f10dc2c HEAD`：无输出，退出码 0。

此前应用六条通过的代码在这一轮未变，不重复运行；主干 sidecar/连接器装配也未产生新增差异。R1/R2 的修正仍在当前代码中。R3 复核关闭，当前审查范围内没有未处理的代码阻断项。历史组测失败继续保留为真实证据，不被本轮成功覆盖。未执行变异或完整桌面/连接器套件，最终门禁仍由主线程完成。
