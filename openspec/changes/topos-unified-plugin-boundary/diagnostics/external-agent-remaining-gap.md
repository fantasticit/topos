# External Agent 剩余平台侵入与下一批纵切

> 日期：2026-10-06
>
> 分支：`feat/unified-plugin-boundary`
>
> 范围：只诊断当前工作树里的 Host / App / CLI 剩余所有权；不改生产代码、不更新
> `tasks.md` / `migration-ledger.md`、不提交。
>
> 权威基线：迁移台账当前仍为 `C/H/A/L/D = 0/66/0/23/1`。这里的 App `0` 只表示
> **owner 包名/目录名**归零，不表示 App 已无 External Agent 领域实现。

## 1. 结论

External Agent 已经把 19 个 control、monitor topic、普通 CLI run、后台检查服务、Work executor、
任务恢复和大部分任务管理收回 owner；剩余断点不再是“再搬几个 RPC”，而是五条完整的旧所有权链：

1. CLI 仍把 `run --agent` 当作平台命令的内建执行引擎，并在 `replay` 时直接调用在线 owner
   projector；
2. Host 仍通过 `external-agent.runtime` 单插件平台 capability 发布 24 方法量级的 facade，队列、
   会话输入、召唤、列表投影都反向调用它；
3. Host 仍拥有实时展示、文件认领、Artifact 发布、历史恢复和治理适配；
4. App 虽然没有 owner 包名，却保存了 46 个 External Agent feature 文件、6529 行 DTO/hook/component/
   CSS，并在 App composition、composer、transcript 和共享 UI 表里继续解释领域；
5. Team 与 Artifact 的横向协作仍在 Host 做“双插件适配”，没有落到 owner slot / owner
   presentation 边界。

下一批应收敛成 **5 个纵切**，而不是按目录平移：

| 顺序 | 纵切                                                     | 当前可开工性                                      | 完成边界                                                              |
| ---- | -------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------- |
| EA-1 | CLI 固定外部会话兼容胶囊                                 | 可先做                                            | `run --agent` 保持兼容，但 CLI 不创建 owner runtime、不读 binding DTO |
| EA-2 | Team 嵌套委托改走 Work owner slot                        | 可与 EA-1 并行                                    | Host 不再 import Team + External 两包做 adapter                       |
| EA-3 | App owner surface 与影子 DTO/store/component 清退        | 可先迁纯 route/settings；完整关闭受 EA-5 约束     | App 只按 catalog 枚举 surface/action/presentation                     |
| EA-4 | Host session-input / queue / session projection owner 化 | EA-3 的 composer/queue 入口先到位后删除 wire 字段 | Host 不解析 `@`、binding、External queue 或 session engine            |
| EA-5 | presentation + Artifact slot + Host/CLI replay 收口      | **受 3.8a/3.8b/3.11a/4.6b 与 Artifact 7.1 阻塞**  | 历史、实时、文件版本与 legacy v1 均不依赖平台静态 owner 代码          |

最终删除 `external-agent.runtime`、`ExternalHostFacade` 与 Host 全部 `external-*` 文件，是上述纵切的
**结果**，不应先做成第六条“改名后的 facade”。

## 2. 判定标准：哪些是平台职责，哪些是 owner 业务

| 事实 / 行为                                              | 真正所有者                             | 理由                                                                   |
| -------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------- |
| user/workspace/session/run 的身份、打开与逆序关闭        | 平台                                   | 空 catalog 也成立，且所有插件共用四层生命周期                          |
| 受监管长进程、stdio、signal、health、cancel              | Node 平台能力                          | MCP、External Agent、companion 已是多个真实消费者；能力不得带 owner 名 |
| 输入到达、幂等、最多一个贡献认领、未认领交主模型         | 平台 session-input 仲裁                | 空 catalog 的正常路径仍要执行；只负责 claim/unhandled，不解释内容      |
| EventStore append、publication gate、通用 frame/envelope | 平台                                   | 日志与客户端传输是宿主职责；不得包含具体事件名/DTO                     |
| 通用 plugin control/topic/surface/CLI command 分派       | 平台                                   | 只校验 manifest owner、generation、scope 和 schema                     |
| profile/provider/command/model、`@` 地址语法、binding    | External Agent                         | 新增一种 provider 或 binding 字段不应修改 Host/App/CLI                 |
| 外部任务、turn、queue、handoff、continuation、diff/merge | External Agent                         | 都是 owner 状态机；平台只提供通用 store/process/workspace 能力         |
| 文件认领范围、16 MiB 阈值、失败去重、任务来源            | External Agent                         | 规则依赖 ExternalTask、授权目录和 provider 事实                        |
| 资料库发布、版本链、supersede                            | Artifact                               | 是 Artifact 的领域事务，不是 Host 的“文件 API”                         |
| 团队名册、成员授权映射、黑板、唤醒、成员终态             | Team                                   | External Agent 只能承接嵌套执行，不得认识 Team DTO                     |
| 外部任务的 UI DTO、页面、任务详情、监控、收件人选择      | External Agent surface                 | App 只提供稳定 surface 容器和受控 bridge                               |
| 旧事件/工具调用的展示解释                                | 事件/工具 owner 的 compat/materializer | Host/App/CLI 不能靠事件名或工具名维持永久 switch                       |

反例很明确：把 `external-agent.runtime` 改名为 `plugin.runtime`，但值仍是
`ExternalHostFacade`；或把 App 的 `ExternalTaskView` 改名为 `TaskView` 后继续放在 App，均是伪迁移。

## 3. Host：直接包导入与真实调用图

### 3.1 组合根主链

当前生产链不是一条，而是八条从平台入口进入领域实现的反向调用：

```text
plugin-data-scopes.ts
  → platform['external-agent.runtime'] = externalRuntimePlatformPort(host)
  → plugin lifecycle openUser()
  → createOwnedRuntime(port.open())
  → port.publish(createHostFacade(runtime))
  → Host WeakMap<ToposHost, ExternalHostFacade>

host.createSession(engine)
  → external-agent-rpc.externalSelectionOf()
  → external-agent-session.configureExternalSession()
  → read config / validate project / bind session / append binding event

host.dispatchInput()
  → input-idempotency.submitUserInput()
  → parse @ address or read binding
  → external-conversation.routeExternalUserInput()
      ├─ external-agent-session.routeExternalInput()
      └─ routeConversationInput()
  → owner facade submit / cancel / wait

host.emitQueue() / control session.queue.*
  → external-agent-queue WeakMap mirror
  → facade.getTask()/changeQueue()

run-wiring.ts
  → external-agent-wiring.withExternalAgent()
  → facade + EXTERNAL_AGENT_NAMESPACE config pocket

session-list.ts
  → facade.listTasks()
  → hide derived sessions / set hasExternalTasks / attach engine

run-wiring-team.ts / agent-delegate.ts
  → facade.memberTaskRunner()
  → member-external-delegate.ts
  → Team MemberDelegate

runtime observe/notify/result/recovery
  → external-presentation.ts
  → external-output-files.ts / external-file-versions.ts
  → @topos/plugin-artifact library + events
  → topos.external-agent.frame append + live emit
  → history-replay.ts / presentation-recovery.ts online projector
```

这张图说明 `ExternalRuntimePlatformPort` 不是组合根“只注入 I/O”；它把 owner runtime 反向发布给 Host，
再由 Host 解释何时 submit、怎样排队、怎样成为 Team 成员、怎样进 Artifact 和怎样显示。

### 3.2 20 个直接 import 文件逐项对账

以下以当前 `packages/topos-host/src` 的真实 import 为准，共 20 个文件；`external-agent-runtime.ts`
同时 import 裸入口与 `/node`。

| Host 文件                        | 直接取得的 owner 概念                                           | 真实上游 / 下游                                                                    | 判定与目标                                                                        |
| -------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `external-agent-runtime.ts`      | audit/message、task/provider DTO、facade、platform port/options | `plugin-data-scopes` 创建；queue/session/conversation/team/summon/list/wiring 反读 | owner runtime 泄漏；最终删除 facade/port，平台只给通用能力                        |
| `external-agent-wiring.ts`       | namespace、authorizer、Host run port                            | `run-wiring.ts` → config pocket                                                    | owner `run` contribution 已存在，应删除这条 Host 二次物化                         |
| `external-agent-rpc.ts`          | `ExternalSessionSelection`                                      | `control.ts` 的 session.create 参数                                                | session engine 是 owner 选择；改为 owner input/action/control，不进 Host DTO      |
| `external-agent-scope.ts`        | `ExternalScope`                                                 | queue/session/idempotency/summon                                                   | 平台只传 scope identity；owner 自行组成领域 scope                                 |
| `external-agent-session.ts`      | binding/config/selection/authorizer/exclusive lock              | Host create/list/input                                                             | owner session-input + session projection；删除 Host binding 状态机                |
| `external-conversation-input.ts` | config、AgentAddress                                            | conversation route                                                                 | owner 解析 profile/address/project；平台只提供转换后的通用输入与 workspace handle |
| `external-conversation.ts`       | address parser、ExternalTask、ProviderEvent、authorizer         | `host.dispatchInput` 与 runtime notify                                             | owner conversation driver；Host 不持有任务 map/journal/cancel 状态                |
| `external-agent-queue.ts`        | binding、queue action                                           | Host queue envelope + `control.ts`                                                 | owner control/topic/surface；删除 Host WeakMap 镜像和 session.queue 特判          |
| `external-handoff-approval.ts`   | owner authorizer                                                | runtime options                                                                    | owner 调通用 approval access；Host 不实现领域授权器                               |
| `external-file-scope.ts`         | `ExternalTask`                                                  | output/notice                                                                      | 整体回 owner；文件范围不是平台策略                                                |
| `external-file-versions.ts`      | task + Artifact API                                             | presentation recovery                                                              | External 负责识别任务文件，Artifact slot 负责版本事务                             |
| `external-output-files.ts`       | task + Artifact API                                             | presentation live files                                                            | 删除 Host 双插件 adapter；不得新增 External→Artifact 静态依赖                     |
| `external-presentation.ts`       | owner presentation/task + Artifact API                          | runtime observe/result/recovery                                                    | owner presentation/materializer + Artifact owner slot                             |
| `history-replay.ts`              | `projectConversationReplay`                                     | attach historical prefix                                                           | 平台只重放封存 presentation/receipt，不加载在线 owner projector                   |
| `presentation-recovery.ts`       | `projectConversationReplay`                                     | materialization coordinator                                                        | 同上；恢复 coordinator 可保留，projector 必须移除                                 |
| `host.ts`                        | `ExternalSessionSelection`                                      | create/input/queue public Host API                                                 | Host API 领域 DTO 泄漏；由通用 action/input claim 代替                            |
| `input-idempotency.ts`           | address parser、binding reader                                  | 所有 session.submit                                                                | 幂等属平台，认领判据属 owner；拆成 generic submit + session-input contribution    |
| `session-list.ts`                | cache key                                                       | session.list                                                                       | `hasExternalTasks`/engine/derived hiding 改成 owner session projection            |
| `member-external-delegate.ts`    | access/provider/member runner                                   | `agent-delegate.ts` / Team executor                                                | Host 双插件 adapter；改走 Work owner delegated-execution slot                     |
| `summon-external-runtime.ts`     | owner config/binding/runtime + Team profile                     | `summon.ts`、`run-wiring-team.ts`                                                  | 召唤目录与 input owner 归插件；Host 只处理通用 summon descriptor                  |

### 3.3 没有直接 import 但仍是 owner 代码的 `external-*`

包导入扫描抓不到下列影子实现：

| 文件                                           | 领域行为                                                                 | 去向                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `external-input-references.ts`                 | 把插件输入转换与 External 文件快照组合成 `externalInputSnapshot`         | 通用 transform 保留；snapshot/文件语义回 owner session-input     |
| `external-file-references.ts`                  | 解析并复制 External 可读文件引用                                         | owner；平台只提供 workspace/blob/file capability                 |
| `external-file-notice.ts`                      | 专用 notice code、文案、失败去重                                         | owner presentation/compat                                        |
| `pending-compaction.ts` 的 External frame 解释 | 按具体事件取内部 `AgentEvent`                                            | owner presentation receipt 后改为通用 materialization compaction |
| `run-wiring-team.ts`、`agent-delegate.ts`      | 取得 facade runner 再拼 Team delegate                                    | EA-2 删除双 owner 认知                                           |
| `types.ts` / `run-queue.ts` / wire contracts   | `engine`、`hasExternalTasks`、`externalProject`、`externalInputSnapshot` | owner surface/control/projection；Host wire 清零                 |

因此最终 Host 门禁必须扫描**实现形状和平台 wire 字段**，不能只匹配包名或 `external-agent` 字符串。

## 4. CLI：`run --agent` 与 replay 的兼容边界

### 4.1 当前显式固定会话链

```text
cli.ts
  → dispatch.ts
  → run.ts: runCommand()
  → external-run.ts: tryExternalRun()
      ├─ args.agent 存在，或 --session 对应 binding 存在
      ├─ 检查 capability / plugin cli-command owner
      └─ external-session.ts: openExternalSession()
          ├─ external-runtime.ts: createStandaloneExternalRuntime()
          ├─ bind/read binding
          ├─ submit / wait / cancel / enqueue
          └─ 适配成通用 ReplSession
```

`args.ts` 与 `dispatch.ts` 还静态声明 `--agent`、`--project`、`--authorize-external-task` 及帮助正文。
这条路与已经完成的“普通 CLI run 由 catalog owner lifecycle 物化”完全不同：它绕过主模型，固定 provider
与项目，并允许 `--session` 自动识别旧 binding。直接删掉会破坏明确的 CLI 兼容承诺；原样保留则 CLI
永远拥有一个具体插件。

正确边界是 **owner-signed legacy CLI compatibility capsule**：

- owner 的现有 `external-agent` CLI contribution 承担固定会话的解析、runtime、binding、REPL adapter；
- manifest/compat 资产声明旧入口 `run --agent/--project/--authorize-external-task` 的匹配与目标命令，CLI
  只做通用、受信、版本化的 argv 重定向；
- `--session` 自动恢复必须由 owner capsule 查询自己的 binding，CLI 不读 DocStore DTO；
- owner 缺席、停用或签名不可信时返回通用“旧入口不可用”，不得静态复活 runtime；
- capsule 必须有协议版本与删除版本，不能变成永久 `if (agent)` allowlist。

若当前 compat 基础设施尚不能表达 argv alias，先补**通用、签名绑定 owner 的 compat 资产**；不得把
`tryExternalRun()` 移到 `plugin-node-api`，也不得只把文件改名为 `legacy-run.ts` 留在 CLI。

### 4.2 replay 是历史兼容，不是 owner 命令

`commands/replay.ts` 的平台职责是读日志、补 `run.model` 边界、翻译通用 AgentEvent、打印与给退出码；
`projectConversationTextReplay` 则是 owner 领域解释。当前直接 import 在线 projector 意味着：

- 插件卸载后旧会话无法等价 replay；
- 当前 generation 的代码可以重解释历史字节；
- Host replay 与 CLI replay 各手接一次 owner projector。

因此 `replay` 命令本身留在 CLI，owner import 必须随 EA-5 删除：CLI 只消费写入时封存的
`modelProjection/uiPresentation` 或受信 compat receipt。不存在 receipt 时 fail-closed/显示通用未知行，
不能去加载当前插件猜历史。

## 5. App：包名归零不等于所有权归零

### 5.1 当前影子实现规模与调用链

`packages/topos-app/src/features/external-agent` 当前有 **46 个文件、6529 行**：

- `model/types.ts` 重新声明 profile、availability、binding、task/turn/log/diff 与 19-control facade；
- `model/*` 解释 provider、状态、执行日志、monitor merge、上下文、实际交付输入；
- `data/port.ts` / `monitor-port.ts` 硬编码全部 control/topic id、响应 cast、重连与轮询；
- `application/*` 保存 catalog、task、monitor、recipient、inspection 的客户端状态；
- `ui/*` 保存配置、任务详情、日志、diff/merge、handoff、continuation、monitor、composer 和全部 CSS。

真实入口不是一个孤立页面：

```text
AppWorkspace
  → use-external-workflow.tsx
      → createExternalAgentPort()
      → useExternalTasks()/useExternalRecipients()
      → ExternalTasks / ExternalTurnActions
  → AppSettings
      → AgentConversationSettings
  → WorkspaceRoutes
      → ExternalAgentCenter / workspace monitor
  → AppComposerDock / AppComposer / ComposerDock
      → ExternalComposer / recipient / externalProject
  → live-state + app-flows + queued-item/session commands
      → lastUserExternalProject / externalProject wire
```

此外 App 可达的 `@topos/ui` 仍有六工具 legacy v1 表：

- `shared/lib/process-names.ts` 保存六个 `external_agent_*` 标题；
- `shared/lib/agent-identity.ts` 保存六个 icon/tone；
- App 通过 `src/shared/lib/{process-names,agent-identity}.ts` 转出并在 transcript/activity 使用。

所以“App 整包没有 `@topos/plugin-external-agent` 包名”的现有门禁只能防静态 import，杀不死复制 DTO、
硬编码 control/event/tool id 或整棵 feature 目录。

### 5.2 状态所有者与持久/临时分类

| 状态                                                                                   | 当前落点                         | 持久性           | 正确 owner                                                                |
| -------------------------------------------------------------------------------------- | -------------------------------- | ---------------- | ------------------------------------------------------------------------- |
| profiles、provider 命令、模型、enabled、checks、context policy                         | owner control 背后的 DocStore    | 持久             | External Agent；surface 只读/改 control 或 management config              |
| binding、task、turn、queue、handoff、continuation、logs、result/blob、diff fingerprint | owner runtime/repository/journal | 持久             | External Agent；App 不复制 canonical store                                |
| Artifact id/version/supersede                                                          | Artifact library                 | 持久             | Artifact owner slot                                                       |
| catalog/tasks/monitor 的 React state、重试计数、cursor、last received snapshot         | hooks                            | 临时缓存         | owner surface iframe 内，可丢弃、重连后重读                               |
| 选中的详情 tab、展开行、filter、busy/error、未提交 profile 表单                        | components                       | 临时 UI          | owner surface iframe 内                                                   |
| recipient、project draft、授权行、`externalEntry`                                      | App composer/hooks               | 临时交互         | owner `composer-addon` surface；提交后由 owner session-input 接管         |
| `lastUserExternalProject`、queued item `externalProject`                               | App/Host live state 与 wire      | 临时但跨排队流转 | 不应成为平台 DTO；改成 owner 自有 opaque submission state                 |
| transcript 的 replay frame、external message、task-row 过滤                            | App reducers / shared UI 表      | 从持久事件派生   | 写入时封存 owner presentation；App 只渲染闭合 descriptor/surface-instance |

审计未发现 External Agent feature 自己使用 `localStorage/sessionStorage`；问题不是“浏览器里多存了一份真相”，
而是 App 拥有领域 schema、刷新策略、组件树和投影判据。把这些 hook 换成 `plugin.call` 已经改善传输，
但没有改变 UI 所有权。

### 5.3 正确 surface 切分

现有稳定槽已经够用，无需新增 `external-agent-*` App 接缝：

| 现有体验                                      | 目标槽                                | 生命周期                                                                    |
| --------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------- |
| Agent 配置、兼容检查                          | `settings`                            | 需要停用时仍可修复配置者用 `management`；只需 active control 者用 `runtime` |
| 工作区任务/监控中心                           | `route`，`layout: workspace/page`     | `runtime`                                                                   |
| 收件人、项目目录、授权提示                    | `composer-addon`                      | `runtime`                                                                   |
| 任务详情、执行日志、diff/merge/handoff 工作面 | `conversation-overlay` 或 owner route | `runtime`                                                                   |
| 事件/工具/文件在转录中的呈现                  | `transcript-card` 或闭合 descriptor   | `runtime` + 持久 fallback                                                   |

纯物理迁移若保持现有 DOM 信息层级、文案、尺寸、焦点、亮暗/窄屏、三帧和 reduced-motion，可复用
`topos-external-agent` 已归档的 S13/S15/S20/S24/S26/S27 等 UX 基线，以及本 change 的 S-APP-01/02。
若把设置从现有 Settings pane 改成插件卡弹窗、改变监控入口、拆合任务详情、调整 composer 选择方式或
新增 unavailable/error 布局，便是新 UX，必须先补初稿；“搬进 iframe”不是任意改变体验的豁免。

## 6. Artifact 与 Team：slot、control 还是 presentation

### 6.1 Team：必须是 owner slot，不是 control/presentation

`member-external-delegate.ts` 当前同时知道 Team 的 `AgentProfile/TeamMember/MemberDelegate` 与 External 的
`ExternalAccess/Provider/MemberTaskRunner`；这是典型 Host 双 owner adapter。

裁决：

- Team 继续拥有外层成员执行：名册票据、成员权限映射、黑板、团长唤醒、成员 work item 与终态；
- External Agent 只提供“按不透明 runner key/profile 执行、progress、wait、cancel、result”的嵌套执行服务；
- 两者通过 **Work owner 定义的 delegated-execution service slot** 连接。现有 `WORK_EXECUTOR_SLOT` 若不能
  表达嵌套句柄，就由 Work 扩展同一 owner 契约；不能在 node-api/Host 新增 External facade；
- 这不是 control：它是同一 run/session 内的强类型、可取消、流式、带生命周期租约的服务，不是 App RPC；
- 这也不是 presentation：presentation 只负责持久展示，不能承担 dispatch/wait/cancel；
- 不新增 `team → external-agent` 或 `external-agent → team` 静态依赖。双方只依赖 Work owner contract，
  manifest 中声明 provider/consumer 与可选关系。

迁移必须保持：profile/access、`delivery:'conversation'`、`origin:'member'`、progress/usage/log/file、result
blob、signal→cancel、先 External settle 再 Team settle、Team 自己 postToBoard/wakeup。任何一格缺失，都不是
现有 Host adapter 的等价替换。

### 6.2 Artifact：资料库事务走 Artifact owner slot，屏幕展示走 owner presentation

当前 `external-presentation.ts` / `external-output-files.ts` 直接 import Artifact library/events，在 Host
完成发布与 supersede。这既让 Host 理解两个插件，也让 External 的 `package.json` 看不出可选 Artifact
协作。

裁决分两半：

1. **进入资料库、查前一版本、publish、supersede、恢复版本链**：走 Artifact owner 定义的 resource/
   publish slot。Artifact 在消费边界校验通用发布请求；External 通过 manifest 声明可选 slot，不静态
   import Artifact 包。Artifact 缺席时 owner 明确降级为“只保留任务日志/展示”，不能由 Host 静态兜底。
2. **External 文件为何可认领、来自哪轮、越界/过大提示、去重、实时/历史如何显示**：留在 External
   presentation/materializer。Artifact slot 不应接收 `ExternalTask`，presentation 也不应假装写资料库。

这不是平台 `resource.publish`：当前没有零插件职责或两个共享同一事务语义的生产消费者。Artifact 7.1
尚未完成该 slot，因此 EA-5 必须等待正式 owner 契约，不能先把现有 Host adapter 搬进
`plugin-node-api`。

## 7. 五个可独立提交的纵切

### EA-1：CLI 固定外部会话兼容胶囊

**范围**

- owner：把 `external-run.ts`、`external-session.ts`、`external-runtime.ts` 的行为迁入已有
  `external-agent` CLI contribution/compat entry；
- CLI：通用解析受信 legacy argv alias，保留旧命令外观；`run.ts` 不再调用 `tryExternalRun()`；
- 暂不碰 Host/App/replay。

**Red**

1. 真发行 catalog 下，旧 `topos run --agent A --project P <task>` 与 owner canonical command 产生同一
   session/binding/result/exit code；
2. `--session` 续接旧 External binding，不给 `--agent` 仍由 owner capsule 接管；
3. owner 停用、缺席、签名/版本不可信时不创建 standalone runtime；
4. 交互 REPL、非交互授权、enqueue、renew、取消和 cleanup 保持；
5. CLI ownership AST 门禁先把现有 4 文件/9 owner imports 设为 Red，最终仅允许通用 compat API。

**Wire / 删除证据**

- `cli.ts → dispatch → generic legacy alias → owner cli-command/compat → runtime` 真进程 Wire；
- 删除 CLI `commands/external-{run,runtime,session}.ts`、`args.ts` 专用 parser、`dispatch.ts` 专用帮助正文和
  `run.ts` import；相应用例迁 owner/acceptance；
- 令 alias owner id/digest 不匹配，旧入口必须拒绝而不是落回主模型。

**并行冲突**

- 热点：`commands/{args,dispatch,run}.ts`、owner `node/cli-command.ts`、acceptance CLI ownership；
- 可与 EA-2 并行；避免与其他 CLI command/help 迁移同改 parser 与 `dispatch.ts`。

**UI / UX**

- 不触及图形 UI；终端输出、错误分类与参数保持字节/行为等价，不需新 UX 初稿。

### EA-2：Team 嵌套委托进入 Work owner slot

**范围**

- Work owner 增补 delegated-execution service（若现有 executor handle 足够则只扩既有 handle）；
- External Agent 在自己的 activation/run 闭包贡献 runner；
- Team executor 消费服务并保留外层 member lifecycle；
- Host 删除双插件 adapter 与 facade runner 调用。

**Red**

1. Team 成员用本机 provider 跑真任务，外部 task 与 member item 均落盘；
2. profile/access/extraDirs/member origin/conversation delivery 全部保持；
3. progress、usage、log、file frame 进入同一团长会话；
4. abort 只终止一次进程树，External settle 后 Team 才 settle；
5. result blob 正文进入黑板，团长唤醒；provider 缺席明确 stalled，不静默主模型代跑。

**Wire / 删除证据**

- 真 catalog 同时激活 Work/Team/External，通过 slot lease 跑成员任务；撤销 External 后下一次成员分派
  fail-closed，既有 Team session 可收场；
- 删除 Host `member-external-delegate.ts`；`run-wiring-team.ts`、`agent-delegate.ts` 不再 import/read
  External facade；owner `ExternalMemberTaskRunner` 不再作为 Host 公共 API；
- 变异：把 member assignee 直接改成 External extension，黑板/唤醒/双终态用例必须红。

**并行冲突**

- 热点：`plugin-work` slot/executor scope、`plugin-team` work executor、`plugin-external-agent` provider、
  Host team wiring；
- 不与 Work/Team executor 迁移并行编辑；与 EA-1、EA-3 文件面可并行。

**UI / UX**

- 不新增界面；保持现有成员卡/执行轨迹，属行为接线，不需新初稿。

### EA-3：App owner surface 与影子前端清退

**范围**

- 先把 config + monitor/task center 迁成 owner `settings`/`route` surface；
- 再把 recipient/project/grant 迁入 `composer-addon`，任务详情迁入 `conversation-overlay`；
- DTO、ports、hooks、components、CSS 在 owner browser/surface bundle 内自洽；App 只传 workspace/
  conversation/appearance/compose 等通用句柄；
- transcript-card 与 legacy v1 表的最终删除留给 EA-5，但不得再新增 App owner reducer。

**Red**

1. 从真实 catalog 枚举 owner surfaces；停用/撤销时只卸载自己的 iframe/MessagePort；
2. 配置、检查、monitor cursor/重连、task details、diff/merge、pause/resume、recipient/project/grant 全行为
   对照现有用例；
3. 亮暗、430px、键盘、长路径、三帧、reduced-motion 视觉对照现有 UX 资产；
4. App source/metadata 的 manifest 派生领域扫描必须识别复制 DTO、control/topic/event/tool id 与
   `features/external-agent` 路径，而非只扫包名；
5. surface browser closure 不得反向 import App 私有 alias/component/store。

**Wire / 删除证据**

- `catalog → PluginSurfaceHost → isolated surface → plugin.call/topic → owner runtime` 真 Wire；
- 删除 `features/external-agent/{data,application,ui}` 对应迁出文件与 `model/types.ts` facade；删除
  `use-external-workflow.tsx`、`AppSettings`/`WorkspaceRoutes` 的专用 props/branch、composer 的
  External component import；
- owner 缺席时 App build 与空 catalog 启动通过，不保留静态页面；
- 临时把一份 `ExternalTaskView` 或 control id 放回 App，所有权门禁精确变红。

**并行冲突**

- 热点：App `AppWorkspace/AppSettings/WorkspaceRoutes/AppComposer*`、通用 surface host、owner
  surface build；
- 当前 Memory/Desktop Pet 也在改 App composition，必须按文件分区或串行；可先独立迁 owner surface
  bundle，最后短窗口改 App composition。

**UI / UX**

- 明确触及 UI。只有严格保持已有布局/文案/焦点/动作与视觉对照时，才可复用既有 S13/S15/S20/
  S24/S26/S27 + S-APP-01/02；任何入口、层级、尺寸、空态或降级变化都必须先补 UX 初稿。

### EA-4：Host session-input、queue 与 session projection owner 化

**范围**

- 实现已在设计中通过准入的通用 session-input 仲裁：最多一个 owner、scope/generation guard、取消、
  未认领回主模型；
- owner contribution 内解析 `@`、binding、profile/project、输入引用、直接授权、submit/cancel/wait；
- queue snapshot/action/notification 只经 owner control/topic，由 EA-3 surface 消费；
- session engine、派生会话隐藏、`hasExternalTasks` 改走已有通用 session projection；
- governance 只用通用窄 record access，领域 action/resource/raw input 由 owner 生成。

**Red**

1. 未绑定普通输入只进主模型；`@`/已绑定输入只进 owner；双 owner fail-closed；
2. binding 切换锁、inputId 幂等、queue edit/reorder/promote、cancel/wait、session abort、跨 workspace
   隔离与 owner generation 换代保持；
3. owner disabled 后旧 input claim 失效，不回退 Host 静态路径；
4. session.list 对派生会话/engine/活动标记等价，但 Host DTO 不含 owner 字段；
5. 恢复 `externalProject`/`externalInputSnapshot`/`hasExternalTasks` 任一 wire 字段，领域门禁红。

**Wire / 删除证据**

- 真 Host `session.submit → generic arbitration → owner contribution → task/result/frame`；空 catalog 同一入口
  正常主模型运行；
- 删除 `external-agent-{rpc,scope,session,queue,wiring}.ts`、`external-conversation*.ts`、
  `external-input-references.ts` 的 owner 部分；清理 `host.ts/control.ts/input-idempotency.ts/session-list.ts/
types.ts` 专用分支；
- Host 不再出现 capability key、control/topic/event/code/DTO；队列 UI 通过 EA-3 owner surface 继续可用。

**并行冲突**

- 热点：Host `host.ts/control.ts/types.ts/input-idempotency.ts/session-list.ts/plugin-data-scopes.ts`、
  plugin-runtime/node-api session contribution、owner lifecycle；
- EA-3 的 composer/queue surface 先 Wire 后才能删除旧 wire；不要与 Host 输入/队列重构并行编辑。

**UI / UX**

- Host 本身不新增 UI；要求现有 composer/queue/session list 行为等价。若 EA-3 同时改变可见交互，按
  EA-3 的 UX 门禁处理。

### EA-5：presentation、Artifact slot、历史 replay 与最终 facade 删除

**硬前置**

`tasks.md` 的 3.8a、3.8b、3.11a、4.6b 与 Artifact 7.1 owner publish slot 均完成。当前它们仍未完成，
所以本纵切现在只能补 Red/fixture，不能用临时 Host 端口抢跑。

**范围**

- External owner 持有 frame 包裹、file scope/limit/notice gate、实时 presentation、恢复与 compat；
- Artifact owner slot 持有 publish/search/supersede/version transaction；
- Host/CLI replay 只读封存 model/UI materialization；
- App/@topos/ui 删除 External event/tool/task id fallback，使用闭合 descriptor/surface-instance；
- 其余消费者清零后删除 `external-agent.runtime`、Host WeakMap facade 与 owner 导出的 Host facade 类型。

**Red**

1. 真 External 任务覆盖 thought/text/tool/file/usage/terminal、成员帧、文件越界/过大、失败去重、同轮
   去重、supersede 与恢复；
2. append + model/UI materialization 未全部成功前不得 live publish；
3. owner active、revoked、disabled、uninstalled 时同一历史得到等价 fallback；
4. Host attach、CLI replay、App transcript 对同一日志的结构/顺序/身份一致；
5. Artifact 缺席明确降级，不产生假 library event；恢复后不重复 publish；
6. 六工具旧裸 v1 与两类 External 事件由 signed compat receipt 解释，当前 owner code 不重解释历史。

**Wire / 删除证据**

- `provider event → owner record/materialize → publication gate → live App`，重启后
  `stored receipt → Host/CLI/App generic replay`；
- 删除 Host `external-{file-*,output-files,presentation,handoff-approval}.ts`、Host/CLI online projector
  imports、App transcript branches、`@topos/ui` 六工具表项；
- 删除 `external-agent-runtime.ts`、`ExternalRuntimePlatformPort/ExternalHostFacade`、
  `plugin-data-scopes.ts` 专用 capability 和 Host package dependency/alias/tests；
- 让 owner 包不可解析，Host/App/CLI build + 空 catalog 启动 + 已封存历史 replay 仍通过。

**并行冲突**

- 最大热点：Core event publication/materialization、plugin-runtime compat、Artifact runtime/slot、Host
  history/presentation、CLI replay、App transcript、`@topos/ui`；
- 不与 Artifact 7.1、全局 3.8/3.11/4.6 或其他插件 legacy presentation 迁移并行。EA-1/EA-2/EA-4
  完成后再执行最终 facade 删除。

**UI / UX**

- transcript/file/task cards 会被触及。严格等价时复用 External S9/S15/S19/S20/S21/S26/S27 与统一
  S-APP-02；新增降级布局、内容顺序、卡片密度或操作入口必须先补 UX 初稿。

## 8. DAG 与建议并行节奏

```text
EA-1 CLI fixed-session compat ─────────────────────────────┐
EA-2 Team delegated slot ──────────────────────────────────┤
EA-3 owner surfaces ─→ EA-4 session-input/queue ───────────┤
                                                           ├─→ EA-5 final facade deletion
3.8a → 3.8b → 3.11a → 4.6b ─┐                             │
Artifact 7.1 publish slot ────┴─→ EA-5 presentation/replay ┘
```

可立即并行的安全组合是 EA-1、EA-2、EA-3 的 owner surface bundle；三者主热点分别在 CLI、
Work/Team、App/owner browser。EA-4 要等 EA-3 的 queue/composer 入口可用，EA-5 必须等全局
materialization 与 Artifact slot。主代理合并时应按纵切提交，每一提交都先跑自己的 owner + 平台 Wire，
不把“移动 46 个文件”和“重写 Host 输入仲裁”塞进同一提交。

## 9. 最终门禁与变异矩阵

| 变异                                                             | 必须杀死它的证据                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------- |
| CLI 恢复 `tryExternalRun()` 或直接 owner import                  | EA-1 AST 可达图 + 旧入口 Wire                            |
| legacy alias owner/digest 改错仍执行                             | EA-1 signed compat 拒绝用例                              |
| Team 直接把 member item 改成 External assignee                   | EA-2 黑板/唤醒/双终态 Wire                               |
| External runner 不传播 cancel/progress/result blob               | EA-2 真进程、进度与结果用例                              |
| App 放回复制 DTO、control/topic/tool/event id，或 owner 私有路径 | EA-3 manifest 派生领域扫描                               |
| surface import App alias/store/component                         | EA-3 browser closure 边界门禁                            |
| session-input `handled` 恒 false/恒 true                         | EA-4 普通输入与绑定输入双向 Wire                         |
| queue 再镜像进 Host WeakMap                                      | EA-4 Host 状态机形状门禁                                 |
| 先 live emit 后 materialization 完成                             | EA-5 publication gate 用例                               |
| Host/CLI 恢复 online projector import                            | EA-5 offline/uninstalled replay + AST 门禁               |
| External 静态 import Artifact 或 Host 重新双插件适配             | EA-5 package graph/Host 零侵入门禁                       |
| 删除 file realpath/scope/size 检查                               | EA-5 越界与过大文件用例                                  |
| App/@topos/ui 恢复六工具 legacy 表                               | EA-5 manifest receipt identity Wire + 字节扫描           |
| 只改领域名字后复制 reducer/facade                                | 以状态机形状、字段集合、调用图为准的门禁，而非关键字扫描 |

每次变异都应记录红数并逐字节还原。最终关闭条件仍是台账定义的五平台
`0/0/0/0/0`、删包仍构建、空 catalog 启动、真实 catalog Wire、禁用/撤销/卸载收场，以及 owner
行为测试已从 Host/App/CLI 搬回，而不是“包名搜索没有结果”。
