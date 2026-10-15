# External Agent CLI 历史重放的受信物化实施诊断

> - 日期：2026-10-06
> - 性质：实现前诊断；本文不授权任何在线 projector 过渡方案
> - 约束来源：`design.md` §15、`diagnostics/external-agent-remaining-gap.md` §4.2 / EA-5

## 1. 结论

CLI `replay` 对 `@topos/plugin-external-agent` 的直接 import 不是一个可以靠移动函数解决的包边界问题。
它暴露的是一条尚未闭合的历史协议链：旧冻结事件只有领域 payload，没有持久的模型投影和 UI 展示
判定；CLI 因而在读取时调用**当前安装 generation** 的 owner 代码重新解释旧字节。

唯一符合 §15 的终态是：

1. 发行时用签名 ownership catalog 把精确旧事件标识绑定到 owner、兼容版本和 capsule 摘要；
2. 运行时先验证并持久导入 claim，再允许 manifest 与 capsule 对账；
3. 受限、声明式 compat capsule 为每条被 claim 的旧事件生成 model/UI 两类 materialization receipt，
   包括明确的 `none`；
4. Core 仅索引和应用事件内联判定或已持久 receipt，缺失、摘要不符或冲突一律 fail-closed；
5. CLI、Host、App 只消费同一份持久事实，不加载在线 owner projector。

因此不得接受以下过渡实现：把 `projectConversationTextReplay` 移到 runtime/Core、通过 active
contribution 注册 projector、按事件名前缀猜 owner、缺 receipt 时调用当前插件、或把未知事件默认为
`none`。这些方案都会让安装状态或 generation 改写历史含义。

## 2. 已复现的调用链与断点

当前 CLI 路径是：

```text
runCli
  -> dispatch
  -> replayCommand
  -> openSessionLog / recoverPendingToolPresentations
  -> SessionLog.records
  -> replayViewEvents
  -> replayEvents({ projectExtension: projectConversationTextReplay })
```

直接 owner 边界位于：

- `packages/topos-cli/src/commands/replay.ts` 静态 import
  `@topos/plugin-external-agent#projectConversationTextReplay`；
- `packages/topos-plugin-external-agent/src/conversation-replay.ts` 按领域 payload 解释两类冻结事件；
- `packages/topos-core/src/session/replay.ts` 仍接受读取期 `projectExtension`；
- `packages/topos-core/src/session/derive.ts` 仍会查询进程全局 `modelVisibleProjectorOf`；
- `packages/topos-host/src/history-replay.ts` 与 `packages/topos-host/src/presentation-recovery.ts` 也在读取期
  接在线 owner projector。

External 两类事件的模型与展示语义并不相同，不能复用一个“取文字”快捷实现：

| 事件                           | model projection      | CLI/UI presentation                                                               |
| ------------------------------ | --------------------- | --------------------------------------------------------------------------------- |
| `topos.external-agent.message` | 只复制 `payload.text` | 复制消息展示所需字段；首片至少保持当前 CLI 文本等价                               |
| `topos.external-agent.result`  | 只复制 `payload.text` | 仅 `delivery === 'conversation'` 且 `displayText` 为字符串时显示，否则显式 `none` |

这也是为什么 receipt 必须按 `receiptKind` 分开，且 capsule 规则必须覆盖**每一个**被 claim 的事件、每一种
结果，包括 `none`。

## 3. 已有地基与明确缺口

### 3.1 可复用地基

| 地基                   | 已有文件                                                                                                        | 已证明的能力                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| compat 声明            | `packages/topos-plugin-contract/src/compat-declaration.ts`                                                      | 精确、无 glob 的 event/tool id，包内 entry 与语义版本              |
| ownership proof        | `packages/topos-plugin-contract/src/legacy-ownership-proof.ts`                                                  | 闭合、签名的发行 claim 数据                                        |
| append-only registry   | `packages/topos-plugin-runtime/src/legacy-ownership-registry.ts`                                                | proof 验签、冲突拒绝、持久 EventStore 事实源                       |
| manifest 对账          | `packages/topos-plugin-runtime/src/legacy-compat-reconciliation.ts`                                             | owner/version/digest 必须与已导入 claim 一致                       |
| 启动顺序               | `packages/topos-plugin-runtime/src/filesystem-host.ts`                                                          | proof 在 installed discovery 前导入                                |
| 受信 capsule 捕获      | `packages/topos-plugin-runtime/src/compat-capsule.ts`                                                           | no-follow、realpath/inode 稳定、摘要绑定；只允许声明式数据         |
| staged append          | `packages/topos-core/src/session/log.ts`                                                                        | `appendStaged` / `completeStaged`、CAS、publication lease          |
| tool presentation 回执 | `packages/topos-core/src/session/presentation-materialization.ts` 与 `src/loop/presentation-materialization.ts` | pending/receipt/completed、冲突检测、恢复器样板                    |
| 通用错误码             | Core `SessionError`                                                                                             | 已有 `PROJECTION_PENDING` 与 `PROJECTION_MATERIALIZATION_CONFLICT` |

### 3.2 不能假装已有的部分

1. Core 还没有闭合的 `modelProjection` / `uiPresentation` receipt schema、通用索引和 apply；现有 staged
   流程只处理 tool presentation。
2. `deriveMessages`、`replayEvents` 仍允许读取期查询 registry 或接收 live projector。
3. compat capsule 只能承载声明式数据，尚无通用的安全规则 DSL 与解释器。
4. `generateLegacyOwnershipCatalogPayload` 只有库和测试调用；发行目录没有正式生成、签名、打包、信任键
   与持久 authority Wire。
5. 没有一个与 enabled/activation 分离的 materializer coordinator，把 claim、capsule、SessionLog 和
   两类 receipt 串成可恢复流程。
6. External manifest 尚未发布两类事件的正式 compat 规则与受信 claim。
7. CLI 的 owner import 仍是必要 fallback；在 R1–R5 完成前删除只会让旧历史丢失语义。

Core 不得内置“哪些事件需要 receipt”的官方表。这个判定必须来自验证后的 ownership snapshot；否则
Core 只是把 owner 映射换了一个位置继续侵入。

## 4. 不采用的方案

| 方案                                                     | 拒绝原因                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------- |
| active runtime contribution 注册 legacy projector        | disabled/uninstalled 时不可重放；generation 可重解释历史      |
| 把 External projector 移到 runtime、Core 或 CLI 通用文件 | 只移动物理位置，没有建立受信 owner 与持久事实                 |
| 按 `topos.external-agent.*` 或包名硬编码 owner           | 平台重新持有官方领域映射，违反 3.11b/e                        |
| 缺 receipt 时把旧事件当 `none`                           | 把 pending/unknown 偷换成“明确不可见”，历史静默变化           |
| import 独立可执行 compat entry                           | check→import 之间仍有 TOCTOU；相对模块图与禁网/禁能力难以封闭 |
| 把 projector 函数塞进 data URL capsule                   | 重新开放代码执行，破坏现有声明式 capsule 安全边界             |
| 改写冻结事件或给 payload 加字段                          | 改变 v1 event value bytes，违反冻结协议                       |
| 只为有文字的事件写 receipt                               | 无法区分“明确 none”与“尚未物化”                               |

## 5. 终态数据流

```text
发行构建
  -> 生成声明式 compat capsule 摘要
  -> 生成精确 event/tool claims
  -> 离线签名 legacy-ownership-catalog
  -> 与 plugin-catalog 一同打包

平台启动 / portable import
  -> 用平台信任键验证 ownership proof
  -> 先追加到持久 ownership registry
  -> 再发现 manifest/capsule
  -> owner + version + digest 精确对账

旧会话打开 / 写入冻结事件
  -> ownership snapshot 确认 exact owner
  -> 加载已捕获的声明式 capsule 数据
  -> 通用解释器生成 model operation|none 与 UI descriptor|surface-instance|none
  -> SessionLog staged append + CAS 写两类 receipt
  -> receipt 齐全后 publication gate 发布连续 batch

derive / replay / Host / App
  -> 校验 target session/seq/digest
  -> 建立 receipt 索引
  -> 在原事件位置应用持久判定
  -> 不加载当前插件，不查询当前 generation
```

receipt 的唯一身份必须沿用 §15.1：
`{receiptKind, sessionId, targetSeq, targetEventDigest}`。`targetEventDigest` 必须由一个公共 canonical
函数生成；实现 R1 前先统一现有 SessionLog 与 tool presentation 对时间字段 `at` 的处理，禁止两处各算
一种摘要。同一身份只有 canonical bytes 完全相同才允许幂等重试；operation、projector version、compat
digest 或 canonical bytes 任一冲突均 fail-closed。

## 6. R1–R6 实施分片

顺序是硬依赖：`R1 -> R2 -> R3 -> R4 -> R5 -> R6`。不得为了先删 CLI import 跨越前置片，也不得在
R1 临时接在线 registry projector。

### R1：Core 持久 model/UI 判定与通用回放

**这是下一位实现代理的第一片。** 只改 `@topos/core` 的通用协议与会话层，不碰 External、CLI、Host、
plugin runtime。首片目标不是删除 fallback，而是让“已带内联判定或 receipt 的记录”完全不依赖 live
projector，并对“ownership snapshot 已声明必须物化却缺 receipt”的记录 fail-closed。

**预期文件**

- 新建 `packages/topos-core/src/protocol/projection-materialization.ts`：闭合、版本化的
  `ProjectionOperationV1`、`ModelProjectionV1`、`UiPresentationV1` 和两类 receipt schema；
- 新建或扩展 `packages/topos-core/src/session/projection-materialization.ts`：canonical target digest、索引、
  重复/冲突/缺失分类；
- 修改 `packages/topos-core/src/session/derive.ts`、`src/session/replay.ts`：优先且最终只应用持久判定；
- 修改 `packages/topos-core/src/session/log.ts`：为后续通用 staged completion 暴露领域无关原语，不引入
  owner 表；
- 修改 `packages/topos-core/src/session/fork.ts`（或当前 fork 实际实现）及镜像测试：receipt identity 与
  `replacesThroughSeq` 重基准化；
- 更新 `packages/topos-core/src/session/index.ts`、`src/index.ts` 与镜像 `test/protocol`、`test/session`。

若实际代码结构证明某个建议新文件会重复现有抽象，可合并进
`session/presentation-materialization.ts`，但测试职责与闭合 schema 不得缩水。

**Red**

1. `operation(system|message|replace|slot) | none` 全联合解析与 apply；覆盖 role、audience、slot 清空、
   replace/mask boundary、tool_use/tool_result 延迟释放。
2. UI `descriptor | surface-instance | none` 闭合解析；未知 kind/minor 字段按协议规则处理。
3. 同一 identity 字节相同可重复；operation/none、projector version、compat digest 或 canonical bytes
   不同均报 `PROJECTION_MATERIALIZATION_CONFLICT`。
4. receipt 的 session、target seq 或 digest 不匹配时 fail-closed；不得“最后一条赢”。
5. 已被调用方以验证后的 claim 集标记为 legacy-owned 的事件缺任一必需 receipt 时返回
   `PROJECTION_PENDING`；未被证明归属的 unknown event 保留通用 unknown，不猜 owner。
6. receipt 自身不在日志尾部重复投影；判定在原 target 位置生效。
7. fork/import 建立完整 seq map，重绑定两类 receipt，并重写 receipt/内联 projection 中所有
   `replacesThroughSeq`；映射缺口、重复 target、摘要不符不产生半个子会话。
8. 对 compaction replace 做父子会话模型历史与 mask boundary 等价断言，不只断言 schema 可解析。

**Green**

- 用一个公共 canonical digest 实现索引与校验；所有对象读写拒绝原型链字段。
- `derive`/`replay` 对已物化记录只读事件和 receipt；不读取插件注册表。
- 保留现有在线 projector 兼容路径，但只能服务尚未迁移的调用方，不能覆盖内联/receipt 判定，也不能
  在“已证明需 receipt 但缺失”时兜底。

**Wire**

- `SessionLog.records -> materialization index -> deriveMessages/replayEvents` 的纯记录链通过。
- 进程中注册、撤销或替换同 event id 的 projector，已物化记录输出完全不变。
- Core 源码与测试夹具只使用 synthetic event id，不出现 External id/包名。

**变异**

- 让冲突选择最后一条：冲突 Red 必须失败。
- 忽略 target digest 或把 `at` 算法改成另一套：摘要 Red 必须失败。
- 恢复 `modelVisibleProjectorOf` 覆盖 receipt：generation 不变性 Red 必须失败。
- fork 不重写 `replacesThroughSeq`：compaction 等价 Red 必须失败。
- 把缺 receipt 当 `none`：pending Red 必须失败。

**fallback 删除终止判据**

R1 不删除全局 projector、`ReplayOptions.projectExtension` 或 CLI/Host fallback。只有 R6 的真实发行
Wire 证明 External 两类事件在 active/disabled/uninstalled 下均从 receipt 等价回放后，CLI fallback 才可
删除；全平台 projector API 的删除属于全部 owner 迁完后的独立收口。

### R2：声明式 compat 规则 DSL 与通用解释器

**预期文件**

- 扩展 `packages/topos-plugin-contract/src/compat-declaration.ts` 或新增
  `src/compat-projection.ts`，定义版本化、闭合的声明式规则 schema；
- 扩展 `packages/topos-plugin-runtime/src/compat-capsule.ts`，只解析数据，不执行 capsule 代码；
- 新建 `packages/topos-plugin-runtime/src/compat-projection.ts`，解释 exact event rule；
- 更新两包 `src/index.ts` 与镜像测试。

DSL 只允许：精确 event type、own-property JSON Pointer 读取、类型/枚举相等条件、闭合 operation/UI
结构和显式 `none`。内容字符串只能从原事件允许字段复制；不得提供任意模板、函数、正则替换、模块
import、环境访问或任意常量正文，从结构上继续守住 fabricated-string 规则。

**Red**

1. 每个 claim id 必须且只能有 model/UI 各一条穷尽规则；多余、缺失、重复都拒绝。
2. JSON Pointer 只读 own property；`__proto__`、`constructor`、`prototype`、数组越界与 getter/proxy
   路径 fail-closed。
3. 条件分支必须有显式 else `none`，不能把“不匹配”当未物化。
4. 非 JSON 值、非有限数、未知字段、未知 DSL 版本、超限深度/节点数均在产出 receipt 前拒绝。
5. 相同 capsule bytes 与事件 bytes 必须得到 canonical 字节相同结果。
6. capsule 仍拒绝 import、call、function、字符串代码；含相对 import 的 fixture 明确拒绝而不是半加载。

**Green / Wire**

- 解释器输入是已验证 capsule 数据和普通 JSON event，输出只为 R1 的闭合 model/UI 判定。
- 用两个 synthetic owner 的重叠/非重叠 id 验证 exact claim 路由；解释器不读取 activation registry。
- `loadCompat()` 返回的数据必须再次过 DSL schema，模块 namespace 或任意对象不能直接成为执行器。

**变异**

- 改为原型链读取、允许未知字段、删除显式 else、允许 literal 正文或跳过 claim 穷尽检查，各自必须有
  精确红测。

**fallback 删除终止判据**

R2 只提供安全解释能力，不改变任何 replay fallback。解释器尚未被 R3 权威 claim 与 R4 coordinator
约束前，不得接生产会话。

### R3：签名 ownership 发行资产与平台 authority Wire

**预期文件**

- 扩展 `tools/generate-plugin-catalog.mjs`，同时生成待签名 ownership payload 和 capsule digest 清单；
- 扩展 `packages/topos-desktop/scripts/build-sidecar.mjs`、`package-portable.mjs` 及其测试，把已签名
  `legacy-ownership-catalog.json` / signature 与 plugin catalog 一同分发；
- 完成 `packages/topos-plugin-runtime/src/legacy-ownership-catalog.ts`、
  `legacy-ownership-portable.ts`、`filesystem-host.ts` 的生产 Wire；
- 在 runtime 增加领域无关的平台 authority factory，组合根只传进程存储/平台信任资产，不传 owner id
  或单插件 trust key。

生产私钥不得进入仓库、桌面包或运行进程。构建工具只消费显式注入的离线签名结果；仓库测试使用
fixture key。公钥由平台发行资产提供并支持 key id/轮换，不能从 installed manifest 自报。

**Red**

1. 首次启动先导入 proof，再发现 bundled/installed manifest；反序即失败。
2. 自报 claim、未知 key、签名损坏、owner/version/digest 不一致、同 id 双 owner、同 owner 双 capsule
   identity 均 fail-closed，且不暴露 `loadCompat`。
3. append-only registry 重启后保留 tombstone；卸载不删除、不让出。
4. portable import 在解析事件或扫描 installed 目录前合并 proof；无 proof 的新旧日志保持 unknown。
5. 发行/portable 包缺 catalog、signature、capsule 任一资产时打包测试失败。

**Green / Wire**

- 真实 desktop/portable staging 产物含可验签 payload、signature 和摘要匹配 capsule。
- filesystem host 只给已对账候选暴露 `loadCompat`；disabled 与此无关。
- authority ledger 使用平台持久 EventStore，DocStore 仅可作可重建缓存。

**变异**

- 把 installed manifest 当权威、调换 proof/discovery 顺序、允许摘要不符、卸载时删除 claim、从 manifest
  读取公钥，各自必须使门禁变红。

**fallback 删除终止判据**

R3 仍不删除 replay fallback。直到 R5 的 External 正式资产随发行 staging 通过，R4 不得把合成测试
claim 当作生产所有权。

### R4：禁用无关、可恢复的 materializer coordinator

**预期文件**

- 新建 `packages/topos-plugin-runtime/src/compat-materializer.ts` 及镜像测试；
- 仅通过接口依赖 R1 SessionLog 原语、R2 解释器、R3 ownership snapshot 与 catalog `loadCompat`；
- 必要时在 `host-runtime-contract.ts` 暴露领域无关的 coordinator 端口，但不把 owner/event map 放进
  Host/CLI。

coordinator 不依赖插件 activation 或 enabled 状态。它只处理“权威 claim 已证明 + capsule identity 已
对账”的历史字节；disabled、failed、blocked 或当前 generation 不得改变资格。运行能力只包括读取日志、
纯解释和追加 receipt，不含工具、网络、进程、凭据、后台服务或 surface。

**Red**

1. exact claim 路由到 exact owner/digest；未知 claim、缺包、缺 capsule、摘要变化均返回结构化 blocked，
   不调用别家规则。
2. 每个被 claim 事件都写 model/UI 两类 receipt或显式 `none`；少一类仍 pending。
3. event 已写、第一类 receipt 成功、第二类失败后重启可续跑；不重复破坏、不重写原事件。
4. 相同 receipt 幂等；冲突 receipt、target digest 不符、规则版本漂移 fail-closed。
5. disabled/uninstalled-after-materialized 可重放；uninstalled-before-materialized 保持 blocked，不能调用
   当前在线 projector。
6. publication gate 在 receipt 全齐前只发布 conversation-level pending，不推进最终 transcript cursor；
   恢复后一次发布原连续 batch。
7. 同一会话并发恢复由 lease/CAS 串行；两个 coordinator 不产生双义结果。

**Green / Wire**

- 用注入的 session/log 枚举端口扫描，不在 runtime 猜 workspace/session 路径。
- 真实 `SessionLog` 崩溃恢复 Wire 覆盖 append、两类 receipt、发布、重连和继续 run。
- activation registry 为空、owner disabled 时仍可用已验证 capsule 物化；没有 authority 时零 capsule load。

**变异**

- 只写“有文字”的 receipt、让 enabled 控制物化、第二次失败仍推进 cursor、重试重新选择当前 capsule、
  缺包时落回 live projector，各自必须被 Red 杀死。

**fallback 删除终止判据**

R4 不删除具体 owner fallback，因为尚无 External 发行规则。coordinator 对未 claim 事件不得接管，也不得
把旧 fallback 的输出反向写成 receipt。

### R5：External 正式 compat 规则与发行 claim

**预期文件**

- 修改 `packages/topos-plugin-external-agent/package.json` 的 `toposPlugin.compat`；
- 新建一个纯声明数据入口，如 `packages/topos-plugin-external-agent/src/compat-projection.ts`；
- 增加 owner 测试，逐字段钉住 `topos.external-agent.message/result` 的 model/UI 规则；
- 更新发行 ownership fixture/生成输入，不在平台源码加入两类事件映射；
- 在 `packages/topos-plugin-acceptance` 增加真实 catalog、proof、capsule、SessionLog 物化 Wire。

**Red**

1. `message` 模型投影只复制 `payload.text`，私有 task/session/file/usage 字段不得泄漏。
2. `result` 模型投影只复制 `payload.text`；UI 仅在 conversation delivery 且 `displayText` 为字符串时
   展示，否则显式 `none`。
3. 两类事件 model/UI 规则穷尽，与签名 claim 的 owner/version/digest 精确一致。
4. owner active、revoked、disabled 时对同一旧日志产出相同 canonical receipt；卸载发生在物化后仍等价。
5. 当前 owner projector 改读 `bodyText`、增加包装正文或交换 display/model 字段时，receipt fixture 不变性
   必须失败。

**Green / Wire**

- owner 只发布声明式规则；`projectConversationTextReplay` 不参与物化。
- 从真实发行目录启动，导入签名 claim，捕获 capsule，物化两类旧事件并在重启后只读 receipt。
- 字段 denylist 与 fabricated-string 守卫证明规则不会注入事件外正文。

**变异**

- 删除任一 event/UI/model rule、让 non-conversation result 展示、改读 `displayText` 作为模型正文、篡改
  capsule 一字节、撤销 proof，各自必须有精确红测。

**fallback 删除终止判据**

R5 完成只说明 owner 资产可用，仍不删除 CLI import。必须等 R6 覆盖“已物化后卸载”和“未物化缺包”
两条真实路径，才能证明没有静态 fallback 需求。

### R6：CLI replay 真正 Wire 与 External import 清零

**预期文件**

- 修改 `packages/topos-cli/src/commands/replay.ts`，在通用会话打开路径调用 R4 coordinator，再把记录交给
  R1 replay；删除 `projectConversationTextReplay` import 与传参；
- 修改 CLI 的 runtime/catalog 注入点，让 replay 取得通用 materialization service，不创建 External
  runtime、不读取 binding DTO；
- 更新 `packages/topos-cli/test/commands/replay.test.ts`；
- 更新 `packages/topos-plugin-acceptance/test/package/external-agent-cli-ownership.test.ts`，把当前白名单
  `commands/replay.ts -> @topos/plugin-external-agent` 收紧为零；
- 新增 CLI 真实发行目录 Wire，并审计 `packages/topos-cli/package.json` 的 runtime dependency。

**Red**

1. trusted capsule + proof 下，active/disabled/revoked 的 CLI replay 输出与退出码一致。
2. 已有 receipt 后删除插件包，CLI 仍等价重放且不尝试 load owner。
3. receipt 缺失且包/capsule 不可用时非零退出或输出通用 unknown/pending 诊断；不得落回主模型或静态
   projector。
4. proof 不可信、digest mismatch、同 identity 冲突、协议不兼容均 fail-closed，不泄漏 owner payload。
5. 当前插件 generation 或在线 projector 改变，已物化历史输出不变。
6. 普通非 External replay、run boundary、tool presentation recovery 与既有退出码不回归。

**Green / Wire**

- `trusted ownership -> declarative capsule -> durable receipts -> generic replay -> CLI output` 真实纵切通过。
- CLI 源码、生产依赖、Vitest alias 对 `@topos/plugin-external-agent` 归零；只允许 Acceptance/fixture 作为
  dev-only owner 资产。
- 让 External 包在 replay 进程不可解析：已物化历史仍通过；未物化历史稳定 fail-closed。

**变异**

- 恢复静态 import、跳过 coordinator、在缺 receipt 时调用 `projectExtension`、把 disabled 当 capsule
  不可用、忽略 digest/conflict，各自必须使 ownership/Wire 用例变红。

**fallback 删除终止判据**

满足以下全部条件后才删除 CLI fallback：

1. R1–R5 全部 Green/Wire；
2. 真实签名 catalog 资产随发行目录存在；
3. External 两类事件每条均有 model/UI receipt 或显式 none；
4. active/disabled/revoked/uninstalled-after-materialized 等价；
5. uninstalled-before-materialized、untrusted、digest conflict 均 fail-closed；
6. CLI owner import、runtime dependency、alias 与白名单归零。

Host/App 的 online projector、transcript fallback 和 External facade **不得**借 R6 顺手删除；它们仍属于
EA-5 后续纵切。R6 只完成 CLI 边界，`tasks.md` 3.8a/3.8b/3.11a/3.11b/3.11c/3.11e/4.6b/7.11
必须按真实全局完成度保持未勾选。

## 7. 跨片验证矩阵

| 不变量                                  | R1          | R2     | R3          | R4           | R5            | R6       |
| --------------------------------------- | ----------- | ------ | ----------- | ------------ | ------------- | -------- |
| 持久判定闭合、冲突 fail-closed          | 主责        | 输入   | —           | Wire         | owner fixture | CLI Wire |
| capsule 无代码执行/无 fabricated string | —           | 主责   | digest      | Wire         | owner fixture | —        |
| claim 先于 discovery、不可自报/让出     | —           | —      | 主责        | 消费         | 正式资产      | 真实目录 |
| disabled 与历史兼容分离                 | —           | —      | 候选暴露    | 主责         | owner Wire    | CLI Wire |
| 崩溃恢复/publication gate               | staged 原语 | —      | —           | 主责         | fixture       | CLI 重启 |
| 当前 generation 不重解释历史            | 主责        | 纯解释 | digest 固定 | capsule 固定 | owner 变异    | 终态门禁 |
| CLI External 依赖归零                   | —           | —      | —           | —            | 前置          | 主责     |

每片提交前执行对应包全量 test/typecheck/lint/build（存在 build 脚本时）、Prettier 与 `git diff --check`；
至少完成表中列出的关键变异并逐字节恢复。R3/R5/R6 另跑 Desktop staging 与 Acceptance 真实目录测试。

## 8. 完成定义与交接

完整管线完成的必要条件是：

- 新事件回放只读内联 `modelProjection/uiPresentation`；
- 冻结事件回放只读受信 materialization receipt；
- ownership claim 来自签名发行 catalog/portable proof，并持久为 append-only tombstone；
- installed manifest 只对账，不能创造历史所有权；
- materializer 不受 enabled/activation/generation 控制；
- 缺 receipt、缺 proof、缺 capsule、digest/identity 冲突全部 fail-closed；
- CLI/Host/App 不含 owner projector import，且插件卸载后的已物化历史可等价重建；
- fork/import 正确重绑定全部 seq-bearing 字段。

下一位实现代理应从 **R1** 开始，只读本文、`design.md` §15 与现有 Core materialization 测试，从零上下文
完成 Core 的 Red→Green→Wire。R1 不得修改 External、CLI、Host、plugin runtime，也不得以在线 projector
作为临时实现。完成 R1 后按同样边界交给下一片；每片单独提交，以便审查与回滚。
