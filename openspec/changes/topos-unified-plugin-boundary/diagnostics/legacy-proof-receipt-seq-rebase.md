# 历史所有权证明、物化回执与会话序号重基准化诊断

> 诊断基线：`feat/unified-plugin-boundary`，`HEAD=e78e57cd`（2026-10-06）。
> 本文只诊断 tasks 2.3a、3.11a/b/d/e、3.11c 的现状、依赖和最小安全实施顺序；不修改业务实现，
> 也不把 2026-10-05 已合入的 synthetic proof 骨架判成这些任务已经完成。

## 1. 结论

这组六项不能按任务编号机械实施。真实依赖是：

```text
闭合 receipt / compat 执行契约
  ├─→ owner 自有的单一 event+tool compat capsule
  │     └─→ 可计算稳定 capsule digest
  │            └─→ 发行签名 ownership catalog + 生产信任锚
  │                   └─→ event/tool append-only claims 与 manifest 对账
  │                          ├─→ 旧事件 projection.materialized(operation|none)
  │                          └─→ 旧工具 presentation.materialized
  └─→ 通用 seq-bearing 字段转换器
         └─→ fork/import 原子重基准化
```

但 rollout 顺序还要加一条现实约束：**当前新工具调用已经会写
`topos.presentation.pending/materialized/completed`，而 `forkSession()` 仍原样复制这些记录并在前面插入
`session.forked`。因此 3.11c 不是“等旧事件物化完成后再做”的远期收尾；在扩大 receipt 覆盖面之前，至少要
先让含 receipt 的 fork fail-closed，随后尽快接入通用转换器。**

当前各项状态如下：

| 任务  | 当前已经有的部分                                                                                                                       | 仍缺的完成条件                                                                                                                                     | 结论                       |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 2.3a  | payload/envelope 严格解析、Ed25519 签验、确定性 payload 生成函数                                                                       | 官方 claim 输入、发行构建生成与签名、签名资产、信任锚、CLI/Desktop 打包与启动 Wire、导出物携带 proof                                               | 只有库级骨架               |
| 3.11b | manifest 已支持精确 `ownedLegacyEventTypes/ownedLegacyToolIds`；registry 是 append-only EventStore stream；manifest 可与 snapshot 对账 | 官方 manifest 全为零声明；没有官方 compat capsule；没有生产 registry；事件全集没有权威生成输入                                                     | synthetic 成立，产品未接线 |
| 3.11e | runtime 可在 opt-in authority 下先导入 release proof 再扫 installed；portable proof 有库函数                                           | 两个组合根均未提供 authority/trust key；真实会话/备份 import/export 未调用 portable API；无 proof 日志尚无产品 fail-closed 入口                    | 生产未生效                 |
| 3.11a | owner 插件已为若干旧事件提供在线 `project/replayEntry` descriptor；Core 对四类裸原生事件保留 canonical replay fallback                 | 无 `projection.materialized` schema、compat backfill/coordinator、`none` receipt、逐 target 冲突索引；`deriveMessages()` 对缺 projector 仍静默跳过 | 未开始通用历史物化         |
| 3.11d | 新调用已有工具展示两阶段回执；ownership claim schema 已能表达 tool/platform owner                                                      | 无官方 tool claims/tombstone、无旧工具 compat capsule/backfill、无 platform descriptor 单轨；App/UI 仍有 tool-id fallback                          | 新写入半闭环，旧历史未闭环 |
| 3.11c | 既有 fork 会复制事实并拒绝非空目标                                                                                                     | 无 parent→child mapping、receipt identity 重绑、replace boundary 重写、digest 重算、批次边界检查；仓库也没有会话导入实现                           | 明确存在错误路径           |

## 2. 证据与现状

### 2.1 signed legacy ownership catalog：类型与账本已存在，发行事实不存在

已有代码：

- `packages/topos-plugin-contract/src/legacy-ownership-proof.ts` 定义 event/tool claim、plugin/platform owner、
  payload 与 Ed25519 envelope；parser 拒绝未知字段、glob、重复 claim、NUL，并要求同一插件的全部 event/tool
  claim 绑定同一个 `{compatVersion, compatDigest}`。
- `packages/topos-plugin-runtime/src/legacy-ownership-proof.ts` 对 payload 原始 bytes 做 Ed25519 验证；
  `legacy-ownership-registry.ts` 把 proof 追加到独立 `claims-v1` EventStore stream，以 CAS 与跨进程 publication
  lease 保证 append-only，重启时重新验证历史签名与冲突。
- `legacy-compat-reconciliation.ts` 只允许 manifest 与既有 claim 的 owner/version/digest 对账；缺 claim、冒名、
  版本或摘要不一致均返回 incompatible。
- `filesystem-host.ts` 已把 release proof bootstrap 放在 `beforeInstalledDiscovery`，并且只有 factory 产生的
  registry 才能打开 compat loader。
- `legacy-ownership-portable.ts` / `exportLegacyOwnershipProofs()` 能按引用导入、导出 proof；现有测试只用
  synthetic classifier 证明“先导 proof，再看记录”。

未成立的部分更重要：

1. `distribution/` 只有 `topos-plugin-bundles.json`；仓库中没有
   `plugin-catalog/compat/legacy-ownership-catalog.json`、detached signature、官方公钥/信任键配置或生成脚本。
2. `generateLegacyOwnershipCatalogPayload()` 接受调用方已经组好的 `claims`；它没有从 migration ledger、
   历史发行 manifest、插件产物摘要自动生成，也不会检查“少一项官方旧事件/工具”。所以它不是 2.3a 所说的
   发行生成器，只是 canonical JSON helper。
3. Host `main.ts` 与 CLI `cli.ts` 都调用 `startFilesystemPluginRuntimeHost()`，但没有创建
   `LegacyOwnershipRegistry`、没有传 trust key，也没有传 `legacyOwnership`。两包的边界测试还明确要求当前
   不得创建“占位 registry”。因此 production startup 不会验证或导入 release proof。
4. 全部官方插件 `package.json` 都尚未声明 `toposPlugin.compat`；搜索命中仅在 contract/runtime synthetic
   tests。没有 owner capsule，就没有可写进 claim 的真实 digest。
5. 会话/备份的产品级 import/export API 不存在。portable proof helper 没有 Host/CLI/App 调用者，因而
   “备份/会话导出携带 proof、fresh import 先合并 proof”还只是库级能力。

因此 `e9db9a4f` 的准确含义是“建立可信基础设施”，不是完成 2.3a/3.11b/e。tasks 保持未勾选是正确的。

### 2.2 当前 compat capsule 不能承载设计要求的 projector

`packages/topos-plugin-runtime/src/compat-capsule.ts` 对入口 bytes 做路径、符号链接、TOCTOU 与摘要检查，随后
用 Acorn 强制入口只能包含 `export const/default` 的字面量、数组和对象。函数、调用、import、全局访问与
字符串代码全部拒绝。加载的是捕获 bytes 的 `data:` URL 快照，不再访问原安装路径。

这套限制对“签名声明式兼容数据”是安全的，但与 design §15.1 的“compat capsule 含旧 codec/projector”
并不自洽：当前 capsule 既不能导出函数，也没有一套由平台解释的闭合 codec/projection/presentation 数据
schema，更没有 materializer consumer。后续实现不能假装在 owner 包里新建 `compat.ts` 就能工作。

实施前必须做一个明确裁决，并写回 design/spec：

- 要么定义闭合、版本化、可静态校验的声明式 compat schema，由通用 runtime 解释；
- 要么提供真正隔离、无网络/工具/模型/AppEffect/宿主服务的纯 projector 执行 realm，并重新界定当前
  “declarative-only”安全边界。

没有这一步，先生成 catalog 会把尚不存在、也无法执行的 capsule digest 签进不可变历史 claim；随后改
schema 必然换 digest，而 registry 又正确地拒绝同 owner 的第二个 capsule identity。那会把试验性格式永久
写成 v1 tombstone。

### 2.3 projection receipt：当前不存在

当前模型历史仍由进程级 projector registry 动态解释：

- `ExtensionEvent` 只有 `{type:'extension', extType, payload}`，没有 design §15 要求的内联
  `modelProjection = operation | none`。
- `deriveMessages()` 通过 `modelVisibleProjectorOf(projectionKeyOf(event))` 查询当前进程 registry；查不到就
  静默跳过。`maskBoundaryOf()` 也重新调用当前 projector。
- `work.injected`、`subagent.report`、`member.wakeup`、`compaction.*` 等 owner 包已经注册在线
  `project/replayEntry`，这证明规则已迁回 owner，但不是历史封存。
- `packages/topos-core/src/observability/replay.ts#legacyNativeEntryOf` 仍先于 owner descriptor 解释
  `memory.injected/work.injected/subagent.report/member.wakeup`。注释明确说明 signed proof/capsule 落地前
  canonical fallback 不能删除。
- `packages/topos-core/test/integration/session-replay.test.ts` 仍在测试进程手工注册旧 projector，并明确记录：
  少装一个插件会让模型历史静默变短，当前没有 fail-closed。

仓库中没有 `projection.materialized` 类型、parser、索引、coordinator 或逐 session receipt。当前的
`PROJECTION_MATERIALIZATION_CONFLICT` 名称虽然通用，实际检查器只懂下面的工具展示批次，不能据此声称
3.11a 已有一半。

3.11a 的完成面必须覆盖**每一条受权旧插件事件**，包括投影结果为 `none` 的事件；否则“无 receipt”无法
区分“尚未处理”和“明确不进模型”。同一 target identity 的 canonical bytes 不同必须让整个会话
fail-closed，绝不能 last-write-wins，也不能回退当前在线 projector。

### 2.4 presentation receipt：只覆盖新工具调用的三字段身份

当前已成立的链是：

```text
manifest tool descriptor
  → plugin-runtime 物化 Tool.uiPresentation
  → assistant.message + topos.presentation.pending
  → topos.presentation.materialized × N
  → topos.presentation.completed
  → publication gate 一次发布完整连续批次
  → live/replay/App/CLI 消费 receipt
```

`SessionLog.appendStaged()/completeStaged()`、`inspectPresentationMaterialization()` 与
`recoverPendingToolPresentations()` 已实现 CAS、流级发布租约、崩溃恢复、orphan/duplicate/异字节冲突拒绝。
这是可复用的两阶段样板，但边界比 design §15.1 窄：

- receipt 只面向 `assistant.message.toolCalls`，内容只有 title/tone/icon；不是旧事件 UI presentation 的通用
  receipt，也不是 4.6b 的 descriptor/surface-instance/none。
- 持久 identity 实际按 `targetSeq + callId` 索引；sessionId 依赖所在日志隐含，缺显式 `receiptKind`。
- pending/receipt/completed 是一套工具展示专用协议；generic model projection 尚未复用其 publication gate。
- 旧 v1 工具记录没有 pending/receipt。没有官方 `toolId → owner/capsule digest` claim，也没有 backfill。
- `@topos/ui` 的 `TOOL_LABELS/TOOL_IDENTITY` 与 App 的 `tool-input.ts#SUMMARIES` 仍按裸 tool id 猜展示；这正是
  3.11d/4.6a/4.6b 未完成的证据。

现有诊断 `legacy-tool-presentation-next.md` 在旧基线上统计了 35 个插件私有 fallback id 与 10 个 platform
id；当前源码仍保留这些表。新增的 CLI receipt Wire 改善了新记录消费，不改变旧记录无 proof/capsule 的
事实。

### 2.5 event/tool ownership 的权威全集仍未定义成可生成输入

目前至少有两类历史事件面：

1. SessionEvent 中的插件事实：`memory.injected`、`work.injected`、`compaction.summary`、
   `compaction.started`、`compaction.finished`、`subagent.report`、`member.wakeup`；
2. v1 AgentEvent 中的插件协议帧：`artifact.*`、`context.pressure`、`work.*`、`subagent.*`、`member.*` 等。

其中 `subagent.report` 同时存在于 SessionEvent 与 AgentEvent，shape 与用途不同但字符串相同。当前 ownership
claim 只有 `{kind:'event', id}`，没有 event domain。即使同名两侧今天恰好同 owner，compat materializer 也
必须知道输入属于会话事实还是协议帧；否则 catalog “覆盖所有 frozen v1 event”这句话无法机械验收。

所以官方生成输入不能只从当前 `declares.events` 或 UI 字典猜。必须在 migration ledger 的机器可读派生物中
逐项记录：event domain、精确 id、owner、是否需要 model operation/none、是否需要 UI presentation、capsule
版本与 digest。若最终裁决 ownership key 不增加 domain，也必须明确同名 id 由同一 owner capsule 内的两个
闭合入口处理，并有碰撞测试。

工具面也不能把“当前 manifest 的所有 tools”直接等同于“已经发行过的裸 v1 tool ids”。正确输入是历史
发行 ledger；manifest 只用于对账。Core 自带工具必须以 platform owner 进入同一 catalog，不能继续靠 UI
表形成第二套平台工具目录。

### 2.6 session fork/import：当前实现必然破坏 receipt identity

`forkSession()` 当前逻辑是：读取父日志 prefix，然后一次 `child.append([session.forked, ...parentValues])`。
因此父序号 `p` 在当前空子日志中变成 `p + 1`，但所有 payload 原样复制。

这会产生四个确定问题：

1. 工具展示 receipt 的 `targetSeq` 保持父值，pending/source/completed 自身却整体后移。下一次
   `inspectPresentationMaterialization()` 会把它判为 receipt-set/orphan/identity conflict，子会话无法继续追加。
2. `compaction.summary.replacesThroughSeq` 保持父值。简单 fixture 可能因为新增的 seq 1 是不可见
   `session.forked` 而“消息正文碰巧相同”，但 `maskBoundaryOf()` 的边界数值已经错误；后续按边界判断幂等
   注入时会漂移。
3. fork prefix 可能截在 staged batch 中间，例如只复制 source+pending 而漏掉 receipts/completed；当前
   `atSeq` 只检查范围，不检查 published-through 或 materialization batch boundary。
4. 新 extension 内联 projection 将来若含 replace，事件 bytes 会因 boundary 重写而变化；其 event digest 与
   指向它的 receipt 必须联动重算。当前没有通用转换器。

现有 fork tests 只覆盖无 receipt 的普通消息、重新编号、目标非空与跨 store；集成 compaction fixture 只比较
`role/content`，明确丢掉 origin/seq，也不比较 mask boundary。它们无法杀死上述错误。

仓库中没有会话导入实现。`importLegacyOwnershipProofsBefore()` 只是 proof 顺序 helper，不是 session import。
因此 3.11c 的“import”部分必须先确定真实 bundle/API；不能给现有函数补一条单测就宣称导入已完成。

## 3. 不变量与失败关闭

后续实现必须同时守住以下不变量：

1. **proof 先于解释**：release/portable proof 验证并原子合并前，不读取 installed manifest 来判断 legacy
   owner，不执行 compat capsule，不解析旧事件为具体 owner。
2. **claim 永不让出**：disable/uninstall/refcount=0/已知会话全部物化都不删除 event/tool tombstone；至少保留
   到未来协议主版本明确终止 v1 import。
3. **单 owner 单 capsule identity**：现有 parser/registry 要求一个插件的 event/tool claims 共用同一
   version+digest。后续切片必须按 owner 原子发布 event+tool compat，不能给同一插件分别签两个独立 digest。
4. **冻结 bytes 不改**：旧插件 event value、旧 assistant/tool records 原样保留；新增 generic receipt 承担
   operation/presentation。只有新 extension 内联 generic projection 在 fork rebase 时允许重写 generic 字段。
5. **每条旧事件都有判定**：`operation` 与 `none` 同等必要。缺 receipt、坏 digest、未知 owner/capsule、
   capsule 输出不闭合均阻断继续会话，不能静默当 none。
6. **同 identity 只准同 bytes**：重复 backfill 可幂等，异字节冲突整会话 fail-closed。target digest 必须与
   实际事件的规范摘要匹配。
7. **持久化与发布分离**：冻结事实已写但任一 model/UI receipt 失败时，只暴露 conversation-level pending；
   App/live cursor 不越过，模型请求不继续。恢复补齐后一次发布连续 batch。
8. **fork/import 原子**：先构造完整 mapping 和全部变换结果、验证所有引用，再对空目标一次提交；任何缺口、
   重复 target、无法映射 boundary、receipt 冲突或 digest 不符都不产生半个子会话。
9. **导出自包含**：导出物必须携带其实际引用的 proofs 与签名链；fresh import 先合并 proofs，再分类任何记录。
   只带 catalog URL 或本机 registry 引用不算 portable。
10. **历史不调用当前行为 registry**：receipt 完成后 replay 只读日志；插件 disabled、uninstalled、升级或当前
    projector 改变均不能改变既有模型历史与 UI 展示。

## 4. 最小安全实施顺序

### S0：立即钉住现有 fork 风险，不扩张 receipt 覆盖面

**Red**

- 用真实 synthetic tool descriptor 跑出完整 presentation staged batch，随后 fork；断言 child replay 与 parent
  等价且还能追加下一条事实。当前应红。
- `atSeq` 截在 pending/receipt/completed 中间时必须拒绝，目标流保持空。
- compaction fixture 同时断言模型可见内容与 `maskBoundaryOf()` 的 parent→child mapping 等价；当前只比较
  正文的测试不足。

**Green**

- 在通用转换器完成前，先让含任何 seq-bearing receipt/replace 或截断 staged batch 的 fork 明确 fail-closed；
  不允许继续制造损坏子日志。

**Wire**

- Core `forkSession()` 真实本地 EventStore；Host/CLI 若有 fork 调用入口，再各保留一条端到端拒绝用例。

这一步是止血，不关闭 3.11c。

### S1：先冻结 generic receipt 与 compat 执行契约

需要一次性定义：

- `ProjectionOperationV1 = system | message | replace | slot` 与 `none` 的闭合 schema；
- model/UI 两类 receipt 的显式 `receiptKind/sessionId/targetSeq/targetEventDigest` identity；
- canonical bytes/digest 算法，以及 `at`、字段顺序、未知字段的处理；
- presentation 的 `descriptor | surface-instance | none` 与工具 call snapshot 的关系；
- 所有 seq-bearing 字段的版本化 visitor，首版至少含 `replace.replacesThroughSeq` 和现有 presentation
  pending/completed/receipt 引用；
- compat capsule 的真实执行模型：声明式 schema 或隔离 pure-projector realm，二选一。

**Red**：未知字段/版本、函数或越权能力、非闭合 operation、漏 `none`、异字节同 identity、伪造 target digest、
未知 seq-bearing kind 全部拒绝。

**Green**：contract parser + runtime evaluator/realm + Core 通用 receipt index；现有 tool presentation 尽量经同一
identity/冲突内核适配，避免再造第二套索引。

**Wire**：只用 synthetic owner/event/tool，不出现官方 id；写入→崩溃恢复→重启 replay，模型与 UI 两类 receipt
都不读取当前 registry。

### S2：按 owner 建 compat capsule 与权威 claim 输入，但暂不启用 backfill

每个官方 owner 建一个同时覆盖 event 与 tool 的 capsule；同一插件不可拆成两个 digest。migration ledger 的
机器可读输入逐项列 domain/id/owner/compat action，并由测试与历史发行清单对账，缺行和多行都失败。

**Red**：漏掉 frozen event、漏掉已发行裸 tool、把 platform tool 归插件、同名不同 domain 未处理、同 owner
event/tool 产生两个 digest，均使生成前检查失败。

**Green**：owner 包内新增受限 compat 资产与 manifest 精确声明；生成阶段从捕获的最终 bytes 计算 digest，
不从源码路径或当前 activation 猜。

**Wire**：每个 owner 用真实 pre-receipt v1 fixture 验 capsule 输出与现存 canonical projector/UI fallback 结构
等价；此时 Core fallback 和 UI 表仍保留。

### S3：完成 2.3a，并把 3.11b/e 接入两个组合根

**Red**

- 发行输入少一 claim、capsule digest 与最终包不同、signature/payload 缺一、未知 key、旧 key 被删除、平台
  root 吸入 compat bytes均构建/启动失败。
- fresh profile 先放冒名 installed 插件，再启动发行 catalog；必须在读取 installed manifest 前建权。
- portable import 缺 proof、proof 被篡改、proof 与本机 tombstone 冲突，均在读取第一条旧记录前失败。

**Green**

- 构建工具生成并签名 `plugin-catalog/compat/legacy-ownership-catalog.json` 与 detached signature；固定 issuer、
  key id、canonical input 与签名密钥注入方式，私钥不进仓。
- Host/CLI 组合根用用户级 EventStore 创建 registry，注入发行公钥 keyring，并把 registry 交给
  `startFilesystemPluginRuntimeHost()`；不得保留当前“authority 缺席也照常启动含 compat manifest”状态。
- 会话/备份 bundle 显式携带按引用导出的 proofs；import coordinator 先 `importMany()` 再读取记录。

**Wire**

- 对最终 CLI/Desktop staging 做隔离目录启动；断言 proof import 发生在 installed root 第一次读取之前。
- 重启、key rotation（保留旧 key）、卸载 owner、晚导入旧日志、冒名 owner 五条真实 Wire。

完成这一批后，3.11b/e 才有资格勾选；仅 runtime synthetic tests 不够。

### S4：实施 3.11a 的旧事件 projection backfill

**Red**

- 对 S2 权威全集中的每种旧事件至少一条 fixture；模型可见事件断完整 operation，记账/UI-only 事件断
  `none`，不能只覆盖有文本的四类。
- 无 proof、owner capsule 缺席/摘要错、同 target 两份不同 receipt、target event 被替换、materializer 第二次
  输出不同，全部 fail-closed。
- 插件停用/卸载后，已物化日志仍字节等价 replay；未物化日志明确指出 tombstone 中的 owner+digest。

**Green**

- session-open/materialization coordinator 先按 ownership registry 分类，再调用受限 capsule，为每条旧事件
  追加 `projection.materialized(operation|none)`；Core replay 先建索引，在 target 原位置应用。
- `SessionLog` publication gate 扩展为 model+UI receipts 的共同连续性判据；恢复幂等补齐，不重写原事件。

**Wire**

- 真实历史 fixture → Host attach/CLI replay/下一次模型请求；清空在线 plugin registry 后结果仍相同。
- 所有 owner 完成并有 backfill receipt 证据后，才删除 Core canonical fallback 与在线 legacy projector 对历史
  的优先权；删除本身要有平台字节扫描。

### S5：实施 3.11d 的 tool tombstone 与旧 presentation backfill

**Red**

- 已发行裸 tool id（含 platform owner）全量覆盖；A 卸载后 B 同名声明拒绝；未知无 proof id 只能 generic
  unknown，不能命中当前 manifest 或 UI 表。
- 旧 assistant/tool record 经 capsule 物化后，disabled/uninstalled/upgrade/restart 下 presentation 不变；同
  target 冲突不发布半条 transcript。

**Green**

- tool claims 与 event claims 进入同一 proof/registry stream；按 tombstone 指定的同一 owner capsule 追加
  presentation receipt。
- platform tools 发布同形 descriptor/capsule；App/UI/CLI 只消费 materialized/generic/legacy-pending 三态。

**Wire**

- 真正 pre-receipt v1 fixture 经过 proof+capsule backfill，App 与 CLI 得到同一结构；随后删除
  `TOOL_LABELS/TOOL_IDENTITY/SUMMARIES` 对应项并用静态扫描证明没有平台按名解释。

3.11d 与 4.6a/4.6b 的删除阶段高度重叠，必须串行，不能一边保留 UI 猜测一边宣称 tombstone 已接管。

### S6：完成 3.11c 的 fork/import 转换与原子提交

S0 的拒绝守卫此时替换为真正转换：

1. 读取且验证 source prefix 必须截止于 published batch boundary；
2. 先为全部复制记录建立完整 parent seq→child seq mapping；
3. 重写 generic receipt 的 sessionId/targetSeq、pending/completed 引用及 operation 内所有已登记 seq 字段；
4. 重写新 extension 内联 generic projection 的 replace boundary，重算 extension event digest，再重写所有引用
   该 digest 的 receipts；冻结插件 event value bytes 不改；
5. 在内存中跑完整 receipt/projection/presentation index 与 replay 等价检查；
6. 仅在所有检查通过后向空目标一次 CAS append；失败目标仍为空。

**Red**：映射缺口、重复 target、boundary 指向未复制记录、prefix 截断批次、父 receipt digest 错、inline
projection digest 未重算、跨 session receipt、保序 import 身份未复核均失败。

**Green**：一个身份无关的 `rebaseSessionRecords()` 纯转换器；fork 与未来 import 共用，Host/App 不各写一份。

**Wire**：至少三条真实纵切：tool presentation batch、旧 compaction materialized replace、新 extension inline
replace。父/子比较模型内容、mask boundary 映射、UI presentation 与后续可追加性；portable import 再验证 proof
先于记录分类。

## 5. 文件冲突面

这些任务不能让多个实现代理同时编辑同一主干：

| 冲突热点                                                                                                                         | 涉及切片    | 原因                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------- |
| `packages/topos-plugin-contract/src/{types,manifest,compat-declaration,legacy-ownership-proof}.ts`                               | S1–S3       | manifest/receipt/proof schema 同时变更                                      |
| `packages/topos-plugin-runtime/src/{compat-capsule,filesystem-host,host-runtime,bundled-loader,installed-discovery,legacy-*}.ts` | S1–S5       | capsule authority、startup order、catalog 与 claims 共用                    |
| `packages/topos-core/src/session/{types,log,derive,replay,presentation-materialization}.ts`                                      | S0/S1/S4/S6 | publication gate、receipt index、fork 转换不能并行改                        |
| `packages/topos-core/src/protocol/tool-presentation.ts`、`src/loop/presentation-materialization.ts`                              | S1/S5/S6    | 现有展示 receipt 要适配统一 identity 与 rebase                              |
| `packages/topos-host/src/{main,history-replay,presentation-recovery,session-logs}.ts`                                            | S3–S6       | 生产 authority、attach backfill、replay、import/fork Wire                   |
| `packages/topos-cli/src/{cli,commands/replay,view/**,render/**}`                                                                 | S3–S6       | 组合根、portable import、receipt 消费；当前 `cli.ts` 还有同 change 并行改动 |
| `packages/topos-app/src/features/conversation/**`、`packages/topos-ui/src/shared/lib/**`                                         | S5          | 删除 tool fallback 与通用三态消费                                           |
| 各 owner 的 `package.json`、`src/plugin.ts`、`src/events.ts`、compat 资产                                                        | S2/S4/S5    | 同一 owner 的 event/tool 必须共享 capsule digest                            |
| `distribution/**`、打包脚本、desktop release staging                                                                             | S3          | catalog/signature/trust root 必须按最终产物验收                             |
| 本 change 的 `tasks.md`、`migration-ledger.md`                                                                                   | 全部        | 只能在对应 Wire/删除证据齐全后勾选与对账                                    |

当前 worktree 还存在 External Agent/CLI/Desktop Pet 等同 change 未提交改动。后续实现者必须继续复用本任务
worktree，但上述热点按 S0→S6 串行落地、逐文件精确暂存，不能把并行迁移改动夹进提交。

## 6. 可交给后续实现代理的切片

在 S1 契约落定前不要并行。之后可按以下边界交接：

1. **代理 A：receipt/compat 契约与 S0 fork 守卫**。只改 contract/core/runtime 公共原语，输出 schema、
   canonical digest 与 rebase visitor；不碰官方 owner。
2. **代理 B：发行 catalog 与组合根 authority**。读取 A 的契约，完成生成、签名、keyring、Host/CLI startup、
   portable bundle；不做任何领域 projector。
3. **owner 代理组：每个插件一个独立 owner slice**。在 B 的生成输入格式上提交单一 event+tool capsule、真实
   v1 fixture 与等价测试。不同插件包可并行，但不要同时编辑汇总 catalog；汇总由 B/集成代理统一生成。
4. **代理 C：旧事件 projection coordinator**。只消费已生成 claims/capsules，完成 operation|none backfill、
   publication gate 与 Core fallback 删除门槛。
5. **代理 D：旧工具 presentation coordinator 与 App/UI 删除**。先 backfill，再删 fallback；不要与 C 同时改
   `SessionLog`，应在 C 合并后复用其通用 receipt index。
6. **代理 E：fork/import rebase**。从零上下文读取本文与 A 的 schema，完成纯转换器、原子写、compaction/tool/
   inline projection 三条纵切；不再改 receipt schema。

每个代理的交付必须包含 Red→Green→Wire 与变异记录。若实现过程中发现需要修改 S1 schema，停止并回到
契约代理统一裁决；不能让 owner 代理各自扩字段。

## 7. 变异与完成判据

最低变异集：

1. startup 顺序改成先扫 installed 再导 release proof：冒名 owner 测试精确变红。
2. registry 在卸载/refcount=0 删除 claim：late import 测试精确变红。
3. manifest 缺 claim 时允许创建 claim：fresh profile 无 proof 测试精确变红。
4. compat digest 改为读取当前路径而非捕获 bytes：TOCTOU/升级 replay 测试精确变红。
5. 只给有文字旧事件写 receipt：`none` fixture 精确变红。
6. 同 identity 采用 last-write-wins：冲突会话 fail-closed 测试精确变红。
7. publication 在 receipt 前推进 cursor：live subscriber 看见裸事实测试精确变红。
8. fork 只改 receipt.targetSeq、不改 replace boundary：compaction mask boundary 测试精确变红。
9. 重写 inline replace 后不重算 event/receipt digest：digest 引用测试精确变红。
10. import 先分类事件再导 portable proof：unknown/fresh import 顺序测试精确变红。

只有以下条件同时成立，才能关闭这组任务：

- 最终发行物真实携带签名 catalog，两个组合根用固定信任锚在 installed discovery 前导入；
- 官方 frozen event/tool 全集可由权威输入机械穷举，平台源码没有官方 owner 映射；
- 每个 owner 的 event/tool 共用一个受限、可取回、digest 匹配的 compat capsule；
- 旧事件每条都有 operation|none receipt，旧工具每条有 materialized/generic/legacy-pending 明确状态；
- Core canonical fallback、App/UI tool-id fallback 只在各自替代 Wire 完成后物理删除；
- disabled/uninstalled/upgrade/restart/late import/fresh profile/坏签名/冲突 proof 全部失败关闭；
- fork/import 对 receipt identity、所有 seq-bearing 字段与 digest 做完整重基准化，目标写入原子；
- compaction 对照同时证明模型可见内容与 mask boundary 等价，而非只证明能解析；
- 会话/备份导出携带实际引用 proofs，fresh import 不依赖本机曾安装过哪个插件。

在此之前，最准确的状态是：**可信证明的库级地基已存在；历史解释权尚未从在线 registry、Core fallback 与
App/UI 字典迁移到 signed proof + append-only receipt。**
