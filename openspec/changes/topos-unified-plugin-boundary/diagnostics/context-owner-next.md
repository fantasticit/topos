# Context owner 下一批：Core / App / UI 剩余侵入诊断

> 诊断基线：`feat/unified-plugin-boundary` 当前共享工作树，2026-10-05。
> 本文件只固定事实、所有权和下一批独立实施切片；不修改业务代码，也不把下述切片判为已完成。

## 1. 结论

Context 的运行贡献、`context.usage` control、`blob_read` 工具 descriptor 与
`compaction.summary` 模型可见投影已经回到 `@topos/plugin-context`。剩余问题不是“还差把几个文件搬包”，
而是平台仍在三个层面替 Context 解释私有语义：

1. `@topos/core` 用一张含具体插件 id 的座次表给 Context、Memory、Work、Artifact、Subagent 分配
   interceptor 位置，并为仓内插件保留 `order < 100` 的特权区；
2. `@topos/core/observability` 把三种冻结的 compaction 事件直接投成 Context 专用 replay kind，
   `@topos/app` 再按这些 kind 与 `context.pressure` 事件名写展示分支；
3. `@topos/app` 直接调用 `context.usage`、解析它的 DTO、持有其刷新策略和 UI，gallery/fake host 也内建
   Context fixture；`@topos/ui` 又为 `blob_read` 保留永久静态展示表。

这三类旁路共同造成同一个结果：新增或演进 Context 能力仍要改 Core/App/UI，插件停用、缺席、版本不兼容
时又没有统一的 owner 撤销与兼容语义。

最小正确方向不是把这些字符串挪到 Host，也不是再建一张“官方插件白名单”，而是复用本 change 已裁决的
三条通用平台能力：

- interceptor 只认识通用 hook/stage/约束，不认识能力块 id；
- replay/transcript 只认识 owner materialization 产出的闭合 descriptor、surface instance 或通用 fallback；
- App 只按 manifest/catalog 装载隔离 surface，UI 只读持久展示快照或通用 catalog descriptor。

## 2. 范围与不能误删的边界

### 2.1 本批要移走的私有知识

| 切片 | 当前侵入                                                | 最终 owner                                      | 平台保留                                                  |
| ---- | ------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------- |
| A    | Core 的 Context/插件命名 interceptor seat               | 各插件声明自己的拦截器及通用 stage              | hook 派发、排序、冲突/生命周期校验                        |
| B    | Core 的 compaction replay kind/projection               | Context replay/presentation contribution        | 冻结事件 codec、通用 replay fold/fallback                 |
| C    | App 的 `context.usage` 数据端口、DTO、刷新策略、popover | Context `composer-addon` surface                | 通用 surface catalog、隔离容器、会话事实                  |
| D    | App 对 `context.pressure` 的事件名与文案分支            | Context presentation materializer               | descriptor/surface/none 分派与通用未知态                  |
| E    | App diagnostics 的 compaction label/detail/body 分支    | Context replay descriptor/projector             | 通用时间线、seq/time、展开容器、fallback                  |
| F    | App gallery/fake host 的 Context fixture                | Context 自有 surface preview/fixture            | 任意 catalog/surface/control responder 的 gallery harness |
| G    | UI 的 `blob_read` 静态 label/tone/icon                  | Context compat materializer/manifest descriptor | receipt 优先、未知工具的中性降级                          |

### 2.2 协议冻结要求：以下内容必须留在 Core

- `packages/topos-core/src/session/types.ts#CompactionSummaryEvent`（当前 195–207）、
  `#CompactionStartedEvent`（425–446）、`#CompactionFinishedEvent`（460–474）已经写进 v1 历史日志。
  不得搬出、改名、删字段或把原生事件偷偷改成 extension envelope。
- `packages/topos-core/src/protocol/events.ts#ContextPressureEvent`（当前 387–397）及
  `packages/topos-core/src/protocol/version.ts` 中 minor 7 的版本史（当前 66–74）是冻结 wire 契约。
  展示外置不构成改 payload 的理由。
- `packages/topos-core/src/session/derive.ts#maskBoundaryOf`（当前 209 起）按通用投影形态
  `kind: 'replace'` 计算遮蔽边界。它没有依赖 Context 事件名，是 Core 正确拥有的机制，不应删除。
- `packages/topos-core/src/session/model-visible.ts` 当前 276–282 已明确：Core 只留冻结类型，
  `compaction.summary` 的模型可见 projector 已在 Context。此路径不是待迁残留。
- 日志未知事件/未知工具必须仍可读。owner 缺席时降级为带 `seq`/事件类型或原工具名的中性行，
  不得静默丢失，也不得为了“好看”在平台重新引入 Context 名字表。

## 3. 根因链

### 3.1 Core 把“通用调度”与“官方插件座次”绑成了一件事

`packages/topos-core/src/composition/interceptors.ts#RUN_INTERCEPTOR_ORDERS`（当前 83–140）直接列出
`spill`、`context-compaction`、`context-pressure` 等九个名字。随后：

- `PLUGIN_INTERCEPTOR_ORDER_RANGE`（159–167）把 `< 100` 留给所谓内置座次；
- `assertInterceptorOrderAllowed`（169–187）允许 `origin.kind === 'core'` 绕过范围校验；
- `registerRunInterceptor`（191–211）缺省把未声明 origin 的调用当 Core；
- `packages/topos-core/test/composition/interceptor-order.test.ts` 当前 127–205 直接断言 Context 与
  Memory/Work/Subagent 的相对座次及“内置表低于插件区间”。

于是仓内插件虽然实现已离开 Core，仍必须 import Core 的官方插件表才能进入正确位置。Context 的直接证据是
`packages/topos-plugin-context/src/register.ts` 当前 27–31、162–174；同一模式还被 Artifact、Memory、Work、
Subagent 消费。这不是“Core 只发布公示表”，而是 Core 的公共 API、校验特权和测试都认识具体插件。

### 3.2 Core/App 形成两段式 Context replay switch

`packages/topos-core/src/observability/replay.ts#finalEntryOf` 当前 375–414 对
`compaction.summary`、`compaction.started`、`compaction.finished` 三个事件写死分支；
`packages/topos-core/src/observability/types.ts#REPLAY_ENTRY_KINDS` 当前 334–375 和 `ReplayEntry` 当前
487–510 又公开 `compaction-summary`/`compaction-lock` 专用联合。App 随后在
`packages/topos-app/src/features/diagnostics/model/session-replay-view.ts` 当前 47–66、242–273、388–391、
515–527 维护 Context 的名称、状态翻译、详情拼装和可展开正文规则。

现有 `ExtensionReplayPayloadProjector`（`replay.ts` 当前 48–51）只在 `event.type === 'extension'` 时调用
（当前 451–470），无法接管已冻结的原生 v1 事件。根因因此不是“Context 忘了登记一个 projector”，而是
通用 replay 扩展点只覆盖 extension envelope，不覆盖 owner 已外置、类型因兼容性仍留 Core 的原生事件。

### 3.3 App 已有通用 surface，却仍保留 Context 专线

`packages/topos-app/src/app/composition/PluginComposerAddons.tsx#PluginComposerAddons` 当前 21–53 已按
catalog 的 `composer-addon` slot 通用装载 surface，`pluginComposerAddonsOf` 当前 56–82 只传
`sessionId/title/pulse/phase`。这与 design §12.2、spec `plugin-application-surface` 的裁决一致。

但 Context 仍走另一条 App 私有链：

```text
AppWorkspace
  -> contextUsageLoader
  -> ComposerDock.onLoadContextUsage + contextUsageRevisionOf
  -> AppComposer.onLoadContextUsage
  -> ContextUsagePopover
  -> plugin.call('context.usage')
```

具体证据见切片 C。双轨导致 `package.json` 的 Context `declares.surfaces` 仍为空，而 App 已经拥有 Context
的 control 名、DTO、缓存/刷新策略和全部交互。

### 3.4 “兼容旧历史”被实现成永久 UI 白名单

Context manifest 已在 `packages/topos-plugin-context/package.json` 当前 31–44 为 `blob_read` 声明
title/icon/presentation；当前写入链也已有 `topos.presentation.materialized` 回执协议。但
`packages/topos-ui/src/shared/lib/process-names.ts` 当前 8–56 和
`packages/topos-ui/src/shared/lib/agent-identity.ts` 当前 220–245 仍写死 `blob_read`。
`packages/topos-ui/test/shared/lib/context-tool-identity.test.ts` 当前 6–20 甚至把这条旁路固化为“v1 legacy
fallback”。这让“兼容旧日志”变成所有未来 UI 版本都必须认识 Context。

## 4. 独立实施切片

### A. 通用 interceptor stage，移除 Core 的 Context 座次

#### 文件 / 符号

- Core：
  - `packages/topos-core/src/composition/interceptors.ts#RUN_INTERCEPTOR_ORDERS`
  - `#PLUGIN_INTERCEPTOR_ORDER_RANGE`
  - `#RunInterceptorOrigin`、`#CORE_INTERCEPTOR_ORIGIN`
  - `#assertInterceptorOrderAllowed`、`#registerRunInterceptor`、`#runInterceptors`
  - `packages/topos-core/src/composition/index.ts` 与 `src/extension/index.ts` 的相关 export
  - `packages/topos-core/test/composition/interceptor-order.test.ts`
- Context：
  - `packages/topos-plugin-context/src/register.ts#CONTEXT_RUN_INTERCEPTORS`
  - `packages/topos-plugin-context/test/interceptor-seating.test.ts`
- 联动 owner：Artifact、Memory、Work、Subagent 当前对 `RUN_INTERCEPTOR_ORDERS` 的 import/消费。

#### 所有权与最小协议

Core 应拥有“在同一 hook 上确定性调度多份 contribution”的机制，不应拥有任何插件 id。最小替代可以是
**按 hook 划分的通用 stage**：例如工具结果的“观察原始输出 → 变换输出”，以及 pre-step 的
“重写既有历史 → 增补历史 → 最终约束”。具体名称要描述数据流，不得出现 context/memory/work/artifact。
同一 stage 内用 `{pluginId, contributionId}` 稳定排序；不允许仓内插件借 `core` origin 绕过校验。

若 stage 不能表达真实约束，再增加只可引用**平台 anchor**的 `before/after`，不能引用另一插件 id。
解析器必须对未知 anchor、环、重复 id、已撤销 generation fail-closed。不同 agent event/hook 的 handler
天然由事件顺序决定，不应继续用一个跨 hook 的数字制造不存在的约束；`context-pressure` 已挂
`agent.request`，它与 `agent.pre-step` 注入的先后就是这种结构性顺序。

#### 删除清单

- 删除 `RUN_INTERCEPTOR_ORDERS` 及两个公共 barrel export；
- 删除“官方/内置插件占 `< 100`”的范围与缺省 Core origin 特权；
- 删除 Core 测试中所有 Context/Memory/Work/Artifact/Subagent 名称与数字；
- Context 自己保留 `spill`、`context-compaction`、`context-pressure` id，但只声明通用 hook/stage；
- 其余 owner 同批改为通用 stage，避免只迁 Context 后留下半张官方表。

#### Red

1. Core 用合成插件 A/B/C 证明 hook/stage 排序、同 stage 稳定排序、重复 id 拒绝；测试不得含任何现有插件名。
2. 未知 stage/anchor、依赖环、已撤销 generation 的 contribution 都必须拒绝，不能退回任意数字。
3. 静态 ownership：Core 生产树与测试不得命中 Context interceptor id；所有插件走同一注册校验。

#### Wire

1. 真实 Host 启用 Context+Memory+Work+Subagent：compaction 在所有历史增补之前，语言提醒在增补之后；
   本步 pressure 在请求装配完成后观察同一份消息。CLI 不装 Context 管理，应用它实际安装的插件集合
   验证同一通用 resolver，且不得为了共用测试把 Context 静态装进 CLI。
2. Artifact 原始输出观察发生在 Context spill 变换之前；停用/缺席任一 owner 后，其 stage 不留空实现。
3. 插件 generation 热替换后旧 contribution 不再运行，新 contribution 只出现一次。

#### 变异

- 把 compaction 改到“增补历史”之后，Wire 必须红；
- 把语言提醒改到“增补历史”之前，Wire 必须红；
- 把 Artifact 原始输出观察改到 spill 之后，完整输出 Wire 必须红；
- 恢复 `core` origin 绕过或让未知 stage 静默落默认位，平台测试必须红；
- 删除 Context 任一 interceptor contribution，相应 Host Wire 必须红；CLI 的合成通用 resolver Wire 不受
  Context 是否安装影响。

### B. 通用 native-event replay projection，compaction 解释归 Context

#### 文件 / 符号

- `packages/topos-core/src/observability/replay.ts#ExtensionReplayPayloadProjector`、`#finalEntryOf`
- `packages/topos-core/src/observability/types.ts#REPLAY_ENTRY_KINDS`、`#ReplayEntry`
- `packages/topos-core/src/extension/replay-payload.ts`
- `packages/topos-core/test/observability/replay.test.ts` 当前 770–855 的 compaction 专用断言
- `packages/topos-plugin-context/src/plugin.ts` 与 manifest `declares.events`
- Host replay 装配：`packages/topos-host/src/observability-rpc.ts` 对 replay projector 的传递

#### 协议冻结与所有权

三种 compaction `SessionEvent` 类型、codec、版本兼容仍属 Core；**解释这些字段如何成为诊断记录**属
Context。Core 需要把当前仅支持 extension envelope 的 projector 扩成领域无关的 replay contribution：
它按已声明 owner + event type 选择纯 projector，输出闭合通用 replay descriptor；Core 自己不再公开
`compaction-summary` 或 `compaction-lock` kind。

不应滥用现有“模型可见 event projector”注册种类：`compaction.started/finished` 不是模型消息。可以新增
通用 replay/presentation contribution，或明确拓宽现有声明的语义；无论采用哪种，manifest 都必须声明
owner 可解释的三种事件，runtime 校验唯一 owner、generation 与生命周期。

owner 缺席、未激活、版本不兼容时，Core 必须产出 `other`/通用原始事件 descriptor，至少保留
`seq`、event type 与经过界限化的安全字段；不得把已知协议事件静默丢掉，也不得继续内建特殊中文名。

#### 删除清单

- 删除 `finalEntryOf` 中三条 compaction case；
- 删除 `REPLAY_ENTRY_KINDS` 与 `ReplayEntry` 联合里的两个 Context kind；
- 删除 Core 的 compaction replay 专用测试，替换为合成 native event/projector 测试；
- Context 新增三种事件的 replay/presentation projector 与 owner 测试；
- Host 只把 active generation 的通用 replay registry/snapshot 交给 fold，不 import Context。

#### Red

1. 合成冻结原生事件可由合成插件 projector 接管；不使用 `extension` 信封。
2. owner 缺席得到通用 fallback，重复 owner、未声明事件、旧 generation 或 projector 抛错均 fail-closed，
   且不得吞掉整条日志。
3. Context owner 分别投影 summary/started/finished，完整保留 `replacesThroughSeq`、audience、
   candidate/through、instruction、outcome/reason/summarySeq。
4. Core 静态扫描不再出现 `compaction-summary`、`compaction-lock` 或三种事件的展示 switch。

#### Wire

1. 真实 Host 回放含三条 compaction 记录的会话，active Context 得到 owner descriptor，App 只走通用记录。
2. Context owner 缺席/不兼容时，同一历史仍显示通用 fallback；恢复 owner 后可重新 materialize，日志不丢。
3. 热替换 generation 时一份 replay snapshot 只用同一代 projectors，不出现半旧半新结果。

#### 变异

- 逐个删除 summary/started/finished projector，各自 owner/Wire 测试必须红；
- 篡改 `replacesThroughSeq`、candidate/through、outcome 或 reason，字段保持测试必须红；
- 让 owner 缺席仍产出 `compaction-*` 特殊 kind，静态/行为测试必须红；
- 让 projector throw 后静默跳过事件，fallback 完整性测试必须红。

#### B1 实施记录与未闭合边界（2026-10-05）

第一刀只迁走了 Core 对三种 compaction 字段的直接解释，没有提前冒充 B/E 全部完成：Core 只保留通用
native-event replay projector/fold 契约与运行时输出校验，不保存原生事件 owner 的进程全局 map；Context
自己提供 summary/started/finished 三份 projector。Runtime 复用 contribution generation snapshot，按完整
活动插件 identity 冻结当前 Host registry 中 manifest 已声明且实际注册的 event contribution，再生成一次
fold 专用 resolver。Host 每次 `sessionReplay` 只捕获一次 snapshot，因此同一 fold 不会半旧半新；同 id
双活动 generation 与同 event 双 owner 均 fail closed，runtime revoke 后新 snapshot 对同一日志全部回落
中性条目。同进程另一 runtime 即使已激活 Context，空 catalog Host 仍只得到三条 `other`，证明 Host 间不串代。

Core 的三条 compaction switch 已删除。projector 输出先经 `structuredClone` 收敛 getter 与嵌套引用；clone
失败即降级。随后按 kind 校验浅层 schema，并从字段白名单构造平台拥有的新 DTO，未知私有字段不复制，
数组、record 与嵌套工具元素均不保留 owner 引用。projector 抛错、返回非对象、缺少/伪造 kind，或携带
`seq`/`at`/`durationMs` 平台信封 own key 时，都会继续走平台已知语义或中性 `other`，不吞日志；平台信封
最后展开作为双保险。切断 Host snapshot、移除信封字段拒绝、绕过字段白名单、绕过深快照时，各自目标用例
精确红 1 条并逐字节恢复。snapshot/generation 闭环已在本切片关闭，不再列为 B2 债务。

此外，manifest 的 `declares.events` 仍是 installed plugin 的自报事实。Runtime 已保证未声明 contribution
不会进入 Host contribution registry，重复 key 仍按 conflict 回滚；但这不等于已证明某个第三方 manifest 有权
认领冻结 native event。签名 claim、受信 owner/tombstone 与 3.11b/e 的 installed ownership proof 尚未闭合。
App 仍消费 `compaction-summary`/`compaction-lock` 专用联合，故 B 的通用闭合 descriptor 与 E 的展示迁移
也都保持未完成。

### C. `context.usage` 改由 Context `composer-addon` surface 拥有

#### 文件 / 符号

- `packages/topos-app/src/features/conversation/data/composer/context-usage.ts`
- `packages/topos-app/src/features/conversation/model/composer/context-usage.ts`
- `packages/topos-app/src/features/conversation/ui/composer/ContextUsagePopover.tsx` 及其 CSS
- `packages/topos-app/src/features/conversation/ui/composer/AppComposer.tsx` 当前 21、43、326–328、943–949
- `packages/topos-app/src/features/conversation/ui/composer/ComposerDock.tsx` 当前 21、77、92–111、173–175、212
- `packages/topos-app/src/app/composition/AppWorkspace.tsx` 当前 35、197–210、607
- `packages/topos-app/src/features/conversation/data/index.ts` 当前第 1 行
- `packages/topos-app/src/app/composition/subagent-log.ts` 当前第 8 行的残留类比注释
- Context manifest 当前 `declares.controls = ['context.usage']`、`declares.surfaces = []`

#### 所有权

`context.usage` control 已正确属于 Context；其 DTO、各 part 的解释、请求节流/刷新判据、popover 内容与交互
也都属于 Context。Context 应声明一个 `lifecycle: runtime` 的 `composer-addon` surface，在隔离 entry 内调用
自己已声明的 control。App 只给现有通用容器传会话句柄与 `pulse/phase`，不传 Context callback，不解析
Context DTO，不决定何时重算。

当前 Context 有 `pinnedReason`，普通用户不能像可选插件一样随意 disabled；验收仍要覆盖 owner absent、
revoked、incompatible、runtime unavailable。通用 surface 平台自身另用合成插件覆盖 disabled/draining，
不要为了写测试伪造“当前 Context 可停用”的产品语义。

该迁移涉及界面所有权与隔离容器中的实际交互。实现前应在本 change 的 design/spec 中补 Context addon 的
UX 初稿与窄宽/错误/加载/减少动态效果状态；现有 S-APP-02 只能证明通用容器，不等于 Context 细节已设计。

#### 删除清单

- 删除 App 的 Context data/model/UI 文件及其 CSS；
- 删除 `onLoadContextUsage`、`contextUsageRevision`、`contextUsageRevisionOf` 在 AppWorkspace → ComposerDock →
  AppComposer 的整条 prop 链；
- 删除 App 对 `'context.usage'` 字面量、Context DTO 和专属刷新策略的 import/导出；
- Context manifest 增加 composer addon surface，surface entry/DTO/parser/UI/刷新策略放 Context 包；
- 原 App 单元/集成测试按所有权迁入 Context surface，App 仅保留合成插件的通用 container 测试。

#### Red

1. Context manifest 声明的 composer addon 能解析并装载隔离 entry，entry 只能调用本 owner 已声明 control。
2. Context surface 自测损坏 DTO、零/未知 limit、unsized blob、加载/错误/会话切换与 phase/pulse 去抖。
3. App 静态 ownership：生产树不得命中 `context.usage`、`ContextUsage`、`ContextUsagePopover`。
4. 合成 composer addon 证明 App 不检查 plugin id，也不要求任何 Context prop。

#### Wire

1. 真实 catalog + Context active 时出现 addon，control 调用带正确 plugin owner、workspace/session 作用域；
2. owner absent/revoked/incompatible/unavailable 时 addon 不启动、不留布局空洞、不发 control；
3. 快速切换会话时取消/忽略旧响应，旧会话用量不进入新 surface；卸载 generation 后旧 MessagePort 失效；
4. 当前一轮多次审批不会退化为按每个 frame 重读整份日志，性能判据留在 owner 测试。

#### 变异

- 删除 manifest surface 声明，真实 Wire 必须红；
- surface 调用未声明/他 owner control，隔离 bridge 必须拒绝；
- 去掉会话响应世代校验，快速切换测试必须红；
- 在 App 恢复 popover 或 `context.usage` fallback，静态 ownership 必须红。

### D. `context.pressure` 展示改为 owner presentation materialization

#### 文件 / 符号

- `packages/topos-app/src/features/conversation/model/transcript/notice-fields.ts#contextPressureFields`
  （当前 97–120）
- `packages/topos-app/src/features/conversation/model/transcript/transcript-model.ts#KNOWN_EVENT_TYPES`
  （当前 595–604）
- `packages/topos-app/test/features/conversation/model/transcript/context-pressure-visible.test.ts`
- Core 冻结协议：`packages/topos-core/src/protocol/events.ts#ContextPressureEvent`

#### 协议冻结与所有权

`context.pressure` 的 wire 类型留 Core；“这是 warning、显示哪些数字、如何说明估算值”属于 Context。
按 design §12.4，Context materializer 应产出闭合 descriptor（本事件不需要自定义 React surface），App
只渲染 descriptor/surface-instance/none。不能给冻结 payload 直接增 `uiPresentation`；应走已裁决的
materialization receipt/旁带展示管线，并为 live frame 与持久 replay 明确同一事件 identity。

旧事件无 receipt 且 owner 不可用时显示通用原始事件行；有 sealed fallback/receipt 时即使 owner 后续缺席
也可展示。不得保留 App 的 event-name switch 当永久兼容层。

#### 删除清单

- 删除 `noticeFields` 的 `context.pressure` 分支、`contextPressureFields` 与 App 内的数字格式/文案；
- 从 App `KNOWN_EVENT_TYPES` 的专用白名单移除该名字；
- Context 增加 frozen-event presentation materializer/compat entry；
- 原 App 专用测试改为平台通用 descriptor 测试，Context 包测试具体字段到 descriptor 的映射。

#### Red

1. Context materializer 对完整 payload 产出 warning descriptor，并保留 estimated/limit 的事实；
2. 缺失、NaN、负数或越界字段不得渲染 `NaN`/错误比例，应拒绝或落通用 fallback；
3. App 用合成 descriptor 证明无需认识事件名；生产树静态扫描不得出现专用分支。

#### Wire

1. 真实 Context 发出的 live pressure 经通用 materialization 后可见；刷新/历史重放得到等价 descriptor；
2. 历史事件已有 receipt 后停用/缺席 owner 仍显示 sealed fallback；真正未物化旧事件显示通用原始行；
3. 同一目标事件只接受唯一 owner/唯一 receipt，冲突 fail-closed。

#### 变异

- 删除 materializer 或拿掉 limit 字段，Context/Wire 测试必须红；
- 让 App 再次按 `context.pressure` 分支，ownership 测试必须红；
- 去掉 sealed fallback 或允许第二 owner 覆盖 receipt，兼容/冲突测试必须红。

### E. Diagnostics 只渲染通用 replay descriptor

#### 文件 / 符号

- `packages/topos-app/src/features/diagnostics/model/session-replay-view.ts#REPLAY_ENTRY_LABELS`
- 同文件 `#compactionDetail`、`#COMPACTION_OUTCOME_LABELS`、`#compactionLockDetail`、`#detailOf`、
  `#BODY_KINDS`
- `packages/topos-app/test/features/diagnostics/model/session-replay-view.test.ts` 当前 105 起
- `packages/topos-app/test/features/diagnostics/ui/replay-prompt-body.test.tsx` 当前 111 起

#### 所有权

这个切片依赖 B 先提供通用 replay descriptor。App diagnostics 应只拥有时间线 chrome、seq/time、通用
status/text/table/body/blob 展开与 unknown fallback；“压缩摘要”“压缩过程”、候选边界解释、outcome 中文化、
摘要正文是否可展开属于 Context projector/descriptor。

若通用 descriptor 需要长正文，平台原子应表达“可展开的安全 text/blob handle”，而不是为 compaction
保留 `BODY_KINDS` 特例。App 仍需全量覆盖平台闭合 descriptor kind，但那张表不得含 owner 事件名。

#### 删除清单

- 删除两种 compaction replay label、详情函数、outcome 表、switch case 与 `BODY_KINDS` 成员；
- 删除 App 测试中的 `compaction-*` 构造，替换成合成通用 descriptor/body handle；
- Context projector 自测压缩开始/摘要/结束的 label/detail/body descriptor；
- 未完成 B 前不要先删 App 分支，否则会让真实诊断退化成无详情而非完成迁移。

#### Red / Wire / 变异

- **Red**：合成 owner descriptor 可被 diagnostics 完整渲染；未知 descriptor 版本走通用 fallback；App 静态
  扫描不含 compaction kind/文案。
- **Wire**：真实三段 compaction 历史在 Context active 时仍回答“何时、哪个边界、哪份摘要、何种结局”；
  owner 缺席时仍占一行且保留 seq/event type。
- **变异**：删除长正文 handle、交换 candidate/through、丢掉 failed reason、恢复 App 专用 case，分别由
  Context 字段测试、Wire 与 ownership 测试杀死。

### F. Gallery 与 fake host 改成通用 catalog/control fixture

#### 文件 / 符号

- `packages/topos-app/gallery/preview-plugin-dispatch.ts` 当前 33–42、45–79
- `packages/topos-app/gallery/app-preview.tsx#CONTEXT_USAGE`（当前 45 起）及 `previewBridge` 当前 249–257
- `packages/topos-app/test/gallery/preview-plugin-dispatch.test.ts` 当前 50–61
- `packages/topos-app/test/fake-host.ts` 当前 22–55

#### 所有权

Gallery harness 可以拥有“给任意 manifest/catalog row 配 responder/surface asset”的通用能力，不能拥有
`fixture.context`、`context.usage` 及其答案形状。Context 的视觉样本、control responder 和 surface preview
应随 Context surface/本 change 的 UX 资产放置；完整 App preview 若需要显示它，也必须像安装任意 fixture
插件一样通过通用 catalog 装载，而不是增加分支。

#### 删除清单

- 删除 `PREVIEW_PLUGIN_CATALOG` 中 Context 专行、`contextUsage` 输入与 dispatch `if`；
- 删除 App preview 的 Context DTO 常量和专用参数；
- 删除 `FAKE_PLUGINS`/`fakePluginControlResponse` 的 Context 行与返回体；
- 增加以 `{catalog, responders, surfaceAssets}` 驱动的通用 fixture，owner mismatch 仍 fail-closed；
- Context 自有 preview 测试覆盖其 addon，不把 owner 数据复制回 App。

#### Red / Wire / 变异

- **Red**：两个不同合成插件可从同一 harness 声明 control/surface，无 app switch；未声明 method、owner 不匹配、
  重复 owner 均拒绝。App gallery/test source 静态扫描不含 Context 名字。
- **Wire**：完整 App preview 从通用 fixture catalog 装载 Context addon；移除该 fixture 后界面无残留间距/调用。
- **变异**：删 surface 资产、错配 responder owner、恢复 `fixture.context` 分支，分别由预览 Wire、owner 校验、
  静态 ownership 杀死。

### G. `blob_read` 历史展示兼容归 Context，删除 UI 静态 fallback

#### 文件 / 符号

- `packages/topos-ui/src/shared/lib/process-names.ts#TOOL_LABELS` 当前第 48 行
- `packages/topos-ui/src/shared/lib/agent-identity.ts` 的工具 identity 表当前第 236 行
- `packages/topos-ui/test/shared/lib/context-tool-identity.test.ts`
- Context manifest 的 `declares.tools[blob_read]` 当前 31–44
- 通用 receipt：`packages/topos-core/src/protocol/tool-presentation.ts`

#### 协议冻结与所有权

历史 v1 `tool.call`/`tool.result` 中的工具名是不透明字符串，不能改写原日志；但 `blob_read` 不是 Core/UI
枚举。Context compat entry 应识别自己旧版本留下的调用，从自身 manifest descriptor 生成通用、持久、
带目标事件 digest 的 presentation receipt。UI 优先使用事件上的 sealed receipt；当前 catalog descriptor
只适合尚未固化的当前实例，不能反向改变历史展示。

owner 不可用且历史尚无 receipt 时，UI 应原样显示 `blob_read` 并使用中性通用 identity。这个降级不够友好，
但它诚实、可搜索、且没有把 Context 私有表永久留在 UI；owner 恢复后由 compat materialization 补齐。

#### 删除清单

- 删除两张 UI 表的 `blob_read` 行；
- 删除“无回执仍有 Context 友好名/蓝色回形针”的旧断言；
- 保留并加强“持久展示快照优先”这一通用不变量；
- Context 增加 legacy `blob_read` compat materializer；Host 的历史恢复只调用通用 materialization 管线。

#### Red

1. 旧 v1 `blob_read` 调用 + active Context 生成唯一 receipt，title/icon/tone 来自 owner descriptor；
2. 无 owner/无 receipt 时 UI 返回原名和中性 identity，不查询任何官方工具表；
3. receipt owner、target seq/digest、schema、尺寸不合法时拒绝；已有 receipt 不被新 manifest 覆盖；
4. UI 生产树与测试不得出现 Context 工具名，Context owner 包除外。

#### Wire

1. 真实 Host 历史恢复把旧调用物化后，App/UI 展示友好 descriptor；
2. 当前新调用继续使用写入时持久快照，不依赖插件未来版本；
3. owner 后续缺席时已有 receipt 仍可显示；全新客户端面对未物化历史只显示中性 fallback，不崩溃。

#### 变异

- 删除 compat mapping，旧历史 Wire 必须红；
- 恢复 UI `blob_read` 静态行，ownership 测试必须红；
- 让 catalog 当前值覆盖既有 receipt，历史不变性测试必须红；
- 改错 target digest/owner/generation 后仍接受，冲突测试必须红。

## 5. 建议实施顺序与提交边界

这些切片应各自独立提交；“独立”指 diff/Red/变异可单独审查，不代表可以无视依赖乱序合并：

1. **A — interceptor stage**：先去掉 Core 对运行期座次的官方插件知识；与 UI/replay 无依赖。
2. **B — native-event replay projection**：先建立 owner 可解释冻结原生事件的通用底座。
3. **D — pressure presentation materialization**：复用闭合 descriptor/receipt 机制，先打通 transcript 通路。
4. **E — diagnostics generic renderer**：必须在 B 之后删除 App 的 compaction 分支。
5. **C — Context composer addon**：依赖现有 surface host，但不依赖 B/D/E；可并行开发，合并仍保持独立。
6. **F — generic gallery fixture**：在 C 的 owner surface 可装载后迁移样本，避免先删唯一可视回归入口。
7. **G — blob legacy compat**：可复用 D 的 materialization 身份/冲突规则；receipt Wire 绿后再删 UI fallback。

不得把七项压成一个“Context 清理”巨型提交。尤其 B+E 与 C+F 应分别保持平台能力、owner 行为、App 删除
三个可审查层次，否则测试红时无法判断是 owner 没贡献、runtime 没物化，还是 App 仍走旁路。

## 6. 每批共同门禁

### 6.1 静态 ownership

完成全部切片后，以下扫描在对应平台生产树应为零；测试中的门禁词表自身可豁免：

```text
Core: spill / context-compaction / context-pressure / compaction-summary / compaction-lock
App:  context.usage / ContextUsage / ContextUsagePopover / context.pressure /
      compaction-summary / compaction-lock / fixture.context
UI:   blob_read
```

不能用改名、拼字符串或把常量移到 Host 通过扫描；行为 Wire 必须同时证明 owner active 有、owner 缺席无。

### 6.2 真实 Wire，不接受假绿

- Host 必须从真实 plugin catalog/activation/generation materialize Context contribution，不得测试时直接把
  Context 实例塞给 Core/App；CLI 只验证它实际安装插件的同一通用平台路径，不新增 Context 静态依赖。
- App surface 必须经过真实 catalog row、隔离 host 与受控 bridge；直接 render Context 组件只算 owner 单测。
- replay/presentation 必须用真实落盘事件与恢复路径；手造最终 `ReplayEntry`/`GuiRow` 只算 renderer 单测。
- owner absent 用例必须真的移除/撤销 contribution，不能只令 projector 返回 `undefined`。

### 6.3 变异恢复

每个切片至少执行一项上文列出的变异：保存改前哈希，做单点破坏，确认指定用例 Red，逐字节恢复并核对
哈希，再跑 Green。杀不死时先修测试层级，不能放宽断言或用静态快照冒充 Wire。

## 7. 核对后成立、不得继续挑刺的部分

- Context 已通过标准插件入口登记 `blob_read`、prompt、run contribution、三条 interceptor、
  `compaction.summary` 模型投影与 `context.usage` control；本诊断不主张把这些实现搬回平台。
- `maskBoundaryOf` 按通用 replace projection 工作，已经消除了 Memory/Work 对
  `compaction.summary` 的类型依赖。
- `PluginComposerAddons` 已是无插件 id 的通用 `composer-addon` 容器；问题是 Context 尚未使用它，
  不是容器应被删除。
- Core 保存冻结 v1 事件类型不是侵入。侵入的是 Core/App 继续解释这些事件的 Context 展示语义。
- 未知事件与未知工具的原始降级是兼容底线，不应为了“零字符串”把历史记录静默过滤。

## 8. 完成判据

只有同时满足以下条件，Context 的这批剩余侵入才算完成：

1. Core 不含任何 Context interceptor/replay 展示名字，但冻结事件协议与通用遮蔽语义仍可读；
2. Context active 时真实 Host 仍完成 spill、compaction、pressure、replay/presentation；owner 缺席时
   每条路径明确降级且不执行旧 contribution；
3. App 不调用/解析 `context.usage`，不按 `context.pressure` 或 compaction kind 分支，只装载通用 surface
   与通用 descriptor；
4. gallery/fake host 不内建 Context fixture，UI 不内建 `blob_read` fallback；
5. 当前与旧 v1 历史在 receipt/materialization 规则下可重放，未知项不丢失；
6. 每个独立切片都有 Red、真实 Wire、至少一项有区分力的变异证据，并在逐字节恢复后 Green。
