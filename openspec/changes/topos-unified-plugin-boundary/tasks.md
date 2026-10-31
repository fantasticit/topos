# 任务清单

> 本 change 是一次架构迁移，不允许把「新协议已存在」当作完成。只有全部既有插件迁移、旧静态装配路径删除、零侵入门禁落地后，任务才算结束。

## 0. 基线与证伪用例

- [x] 0.1 用 AST/import 与领域字节扫描当前 18 个业务插件、8 个 provider 在 core、host、app、cli、desktop 的每个引用和影子实现，生成并签入 `migration-ledger.md`；逐行记录目标所有者、目标原语、行为用例、配置迁移和删除证据。
- [ ] 0.2 新增架构红测：平台五包整棵目录（源码、测试、gallery/story、fixture、构建脚本、Vitest alias、类型声明、package metadata）、四个公共插件 API 包及平台生产代码加载的 manifest-free workspace 代码依赖闭包，不得 direct/type-only/dynamic import、re-export、wrap 任一具体插件包，也不得静态包含官方插件 id、事件名、工具名、配置键、surface id、错误码或领域类型。
- [ ] 0.3 新增夹具插件红测：仅增加一个插件包和发行策略输入，不改 core、host、app、cli、desktop，即可完成发现、启用、运行、禁用和卸载。
- [ ] 0.4 新增双来源一致性红测：同一夹具分别作为 bundled 与 installed 来源时，激活后贡献集合一致。
- [ ] 0.5 新增所有权红测：插件禁用或工作区关闭后，工具、提示词、事件监听、后台任务和界面面板均被回收。
- [x] 0.6 在 migration ledger 中逐个插件列出工具、提示词、事件、配置、模型绑定、界面、后台作业、原生能力和旧调用点；未逐行关闭不得宣告该插件迁移完成。
  - `migration-ledger.md` 已覆盖 26 个 manifest owner，并以五平台包复扫计数、目标原语、行为/Wire
    证据和待删除所有权持续对账；当前状态明确为 23 个关闭、3 个待迁出（以台账表格行实数为准）。此处勾选只表示台账机制与
    逐 owner 基线已经建立，不表示剩余九个 owner 或最终零侵入验收完成。
- [ ] 0.7 建立零插件基线：让全部 manifest-bearing 业务插件包不可解析，core/host/app 仍分别构建，host 以空 catalog 启动，app 只显示空插件 shell。
- [ ] 0.8 建立平台产物扫描：从所有 manifest 与 ledger 生成领域字典，断言五个平台包、四 API 包及其代码/类型/构建/metadata/发行 staging 可达的 manifest-free 资产闭包不含对应静态字节；唯一例外是打包规范固定的精确 `plugin-catalog` payload root，不接受内容标签豁免。
- [ ] 0.9 把平台包内引用官方插件的测试、Vitest alias 与 wiki/team/pet 等 gallery 逐项记入 ledger；通用 synthetic fixture 迁到独立架构验收包，官方 gallery/契约测试迁回各插件包。

## 1. 统一插件协议

- [x] 1.0 新建 `@topos/plugin-contract`、`@topos/plugin-runtime`、`@topos/plugin-node-api`、`@topos/plugin-ui-api`，用包边界测试钉死 design §3.1 的依赖方向。
- [ ] 1.1 先写 manifest 解析、版本协商、来源标记、依赖图和贡献声明的失败用例。
- [ ] 1.2 实现唯一的 `toposPlugin` manifest schema；废止无 manifest 的编译期 capability block 身份与 `toposKernel` 身份。
- [ ] 1.3 实现 `PluginRegistrar` 与带所有权的 registration handle；每次注册必须返回可撤销句柄。
- [ ] 1.4 实现进程、工作区、会话、运行四层 activation scope 与 epoch 句柄；作用域失效后所有平台调用 fail-closed。
- [ ] 1.5 实现激活事务：任何一步失败都按逆序撤销本次已注册贡献，且不污染其他插件。
- [ ] 1.6 实现插件协议主次版本协商：只允许 `annotations`/`extensions.metadata` 保留未知键；其他未知字段一律 incompatible 且不执行入口。
- [ ] 1.7 为 bundled 插件增加禁止缓存下层 context 的 lint/扫描规则与迟到回调测试；对 installed 插件只承诺过期句柄不可继续用。
- [ ] 1.8 Refactor：删除协议实现中的具体插件条件分支，并把共享类型收敛到 design §3.1 的公共入口。
- [ ] 1.8a 物理迁出 core `src/plugin/**` 与 `composition/kernel-plugin-contrib.ts` 到 contract/runtime 公共包；core 只保留通用 extension/event/storage 原语，不 re-export loader。
- [ ] 1.9 Wire：让 bundled 与 installed 两类加载器都只产出同一种 `PluginCandidate`，进入同一激活管线。
- [ ] 1.10 给所有保留和新增的平台/shared 导出加非插件性门禁：逐项证明是零插件平台固有职责或有两个独立真实生产消费者；现存 API、未来假设与测试 fixture 不算消费者，当前单消费者出口迁入 owning manifest package。
- [ ] 1.11 给四个公共 API 包与 manifest-free 平台代码依赖闭包执行同等级所有权扫描；增加“把官方 reducer 搬入 shared/API 包”变异并确认门禁变红。
- [ ] 1.11a 把构建脚本、package metadata 与发行 staging 可达/复制的 manifest-free 资产闭包纳入门禁；增加“把插件 prompt/schema/文案搬入 shared-assets 再复制”的变异。
- [ ] 1.12 把 manifest `declares.tools` 升级为带本地化 title/icon/presentation mode 的 tool descriptor，并定义 owned tool presentation materializer；新 extension 事件内联封存 UI 判定，冻结 tool call/result 通过两阶段 receipt 封存，不依赖 app tool-name map。
  - [x] CLI 的 plain/TUI/replay 已统一消费运行日志中封存的 owner presentation receipt，不再按工具名重建标题；
        pending→receipt→started→finished、receipt→finished、finished-only、无 receipt 与跨 run 同 callId 均按
        `runId + callId` 隔离。pending 跨微任务先输出后，迟到 started 会补充权威标题与安全摘要；普通
        `run.finished` 只冲刷、取消和清理自己的运行，replay 追加的终态则以本地 WeakSet 对象身份执行全局
        收场，伪造日志字段或插件投影不能取得该身份。合成 replay 边界不计入原始 `summary.turns`，并行运行的
        pending、展示、进度与结算账本互不污染。针对跨运行冲刷、边界计数、迟到 started、进度合并等变异均
        精确变红并逐字节恢复；独立复审的 P4 定向 183 条、CLI 全量 1097 条及 typecheck 全部通过且无遗留
        Critical/Major/Minor。App 的 legacy v1 fallback 与持久 compat tombstone 仍待 3.11d/4.6a/4.6b 收口，
        因此 1.12 保持未完成。

## 2. 目录、发现与打包

- [ ] 2.1 先写生成目录确定性、重复 id、循环依赖、缺失依赖和版本不匹配的失败用例。
- [ ] 2.2 新增唯一发行策略 `distribution/topos-plugin-bundles.json`，只选择 CLI/desktop 的 bundled 集合、信任与 native allowlist，不复制插件贡献事实。
- [ ] 2.3 从发行策略与插件 manifest 生成 bundled plugin catalog；不再从 host 的 `package.json` 依赖闭包猜插件集合。
- [x] 2.3b 发行 staging 必须携带每个插件的生产依赖闭包；隔离目录中不得依赖工作区 Vitest alias 或原包 `node_modules` 才能激活。
- [x] 2.3a **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~从 migration ledger/既有受信 manifest 生成并签名 `plugin-catalog/compat/legacy-ownership-catalog.json`，覆盖 frozen v1 event/tool owner 与 compat digest；fresh profile 在 installed discovery 前验证导入，备份/会话导出携带所需 proof。~~
- [ ] 2.4 实现 installed plugin discovery、完整性校验、信任状态和禁用态加载。
- [ ] 2.5 统一 bundled/installed 的排序、依赖解析、权限裁决和激活顺序。
- [ ] 2.6 打包阶段校验各平台插件入口及静态资源均进入产物；缺失时构建失败。
- [ ] 2.6a 生成独立 platform/plugin-catalog 物理根；bundler externalize 全部 manifest-bearing 包，最终包验证每个插件字节只存在于 catalog root，不在 app assets、host/CLI chunk、platform node_modules、d.ts/map 或 desktop sidecar 目录。
- [ ] 2.7 Wire：CLI 与桌面 host 从同一发行策略选择 catalog 来源，不得在各自源码维护具体插件名单。

## 2A. 网页部署与 host 端点

- [ ] 2A.1 先写同一 app client 连接 local-host 与 remote-host 的协议协商、鉴权、重连和句柄失效用例。
- [ ] 2A.2 抽出与 Tauri 无关的 host client；app 生产代码不得直接从 Tauri 取得领域能力。
- [ ] 2A.3 实现 local-host 的 loopback 随机端口、单次短期票据与桌面实例绑定。
- [ ] 2A.4 实现 remote-host 的 TLS 入口、用户身份、origin 校验与远程工作区选择。
- [ ] 2A.5 实现 host platform capability 协商；插件在入口执行前完成 profile 兼容性裁决。
- [ ] 2A.6 实现 surface HTML/子资源端点：隔离 origin、精确 MIME、严格 CSP、no-referrer、摘要校验、不可猜 session URL 与缓存失效。
- [ ] 2A.7 Wire：同一 app 构建分别对 local-host 与 remote-host 跑插件发现、控制、surface 与重连契约。

## 3. Host 通用运行时

- [ ] 3.1 先为通用 host pipeline 写红测，覆盖 register、activate、drain、dispose 与重启恢复。
- [ ] 3.2 用统一注册器替换 `CAPABILITY_BLOCKS`、`run-wiring` 和各类 host 专用插件表。
- [ ] 3.3 把工具、提示词节、模型/UI 投影、拦截器、执行体、后台任务、配置命名空间、模型绑定槽统一为带所有权贡献；tool 注册必须与 manifest display descriptor/presentation materializer 对账。
  - [x] 动态提示词标志已纳入 owner/generation 校验，并在两个组合根接纳 catalog 目录前与静态保留名统一对账：冲突 owner 不进入目录、工作区快照或 retained owner 表，运行阶段按当前启用 generation 结构化拒绝；撤销后同一工作区下一轮恢复。Host/CLI 覆盖 `memory`、`artifacts`、`externalAgent` 与内核插件合成标志；普通对象特殊键 `__proto__` 以 own data property 物化，不触发原型 setter。其余贡献种类与平台旧装配尚未全部迁完，因此 3.3 保持未完成。
- [ ] 3.3a 把 external-agent 当前拥有的 `ProcessSupervisor` 抽成 node-api 身份无关 process capability，host 组合根用 generic Node process backend 具体化并按 manifest/trust/deployment policy 裁 executable、env、cwd、network/GUI/signal；不修改/复用单次且穿沙箱的 `exec.runner`，删除 host 对 plugin-external-agent 类型 import，并用 MCP、external-agent、pet companion 三条真实 wiring/生命周期用例证明多消费者。
  - [x] 3.3a.0 固化 deployment policy：manifest request、distribution eligibility、部署 ceiling 与 executable grant 只取交集；packaged executable 绑定 catalog-relative path+sha256，system executable 绑定用户确认的 absolute path+sha256；授权账本不持久化参数、环境值、stdio 或 secret 明文。
  - [ ] 3.3a.1 Red：覆盖未请求/未列入 distribution、缺 deployment grant、installed 无 system grant、path/digest 变化、逐项 permissions 越权与撤销后旧 handle；backend launch 计数必须保持 0。
  - [ ] 3.3a.2 Green：在 contract/runtime 传递版本化 process request 与 distribution eligibility，在 Host 实现显式 policy/grant broker；插件侧 request 与 backend authorized launch 使用不同类型。
  - [ ] 3.3a.3 Scope：process handle 绑定 exact PluginIdentity、live generation 与既有 data-scope epoch；disable/revoke/drain/Host close 先失效后按 owner 回收，生产 backend 与测试注入 backend 的所有权分开。
  - [ ] 3.3a.4 Host Wire：`startDaemon → createDesktopHost → broker/backend → External profile-check → real child → disable/close cleanup`，只改 External 非 replay 路径，不进入 CLI、MCP 或 Pet companion。
  - [ ] 3.3a.5 CLI composition：按 invocation scope 具体化同一 broker/backend，删除 External standalone backend fallback。
    - legacy `run --agent` 与普通 agent run 均已按 exact owner/generation 接通逐次 run/workspace attachment；普通运行的 user runtime 只从当前 run scope 取得附件，并在 owner 撤销时随 generation 一并失效。发行清单只允许 External 请求 `process` 原生能力，CLI 生产 deployment ceiling 与 executable grant 仍为空，所以真实任务启动保持 fail-closed。生命周期回归只用测试专属最小 policy/grant 证明 broker/backend 通路，不代表发行授权；未完成授权 UX 与 executable 发行 policy 前不得勾选本项。
  - [ ] 3.3a.6 MCP Wire：stdio transport 改走 run-scoped process access，由 owner 保留 framing 与协议错误语义。
  - [ ] 3.3a.7 Pet Wire：签名 companion 资产通过 user/background-scoped process access 启动，覆盖平台/架构、摘要、健康与窗口进程树回收。
  - [ ] 3.3a.8 Refactor/验收：删除 Host/CLI 的消费插件类型与 resolver import，钉住不复用 Core runner，并完成三消费者生命周期、变异与打包 smoke 后才勾选 3.3a。
- [ ] 3.4 实现插件到插件的 extension slot；槽由定义它的插件拥有，core 只负责类型无关的路由与生命周期。
- [ ] 3.5 实现通用控制面：列出、启用、禁用、授权、撤权、移除、调用、订阅；不得增加插件专用 RPC。
  - [x] `platform-control.v1` 已增加显式 `dataScope: user` 契约：只有主动声明的 control 才打开
        Host 的 canonical 用户作用域，未声明的标准 control 与 legacy control 不触发生命周期。数据作用域
        以 `readyScopeOf()` 等待动态 generation 附加完成，broker 随后按 handle 的完整 identity 精确重选
        active contribution，并在调用前再次校验 epoch；failed、draining、等待期间撤销及 Host 关闭均稳定
        返回 `PLUGIN_CONTROL_UNAVAILABLE`，不回退旧代，也不吞 owner handler 自身错误。canonical scope 保留
        既有全图原子 fail-closed 语义，无关 lifecycle 失败不会影响未申请 scope 的配置 control。Host 定向
        16 条、plugin-runtime 270 条与 Acceptance 2 条通过；绕过 readiness barrier 或删除 opt-in 判据的
        变异均精确红 1 条并已逐字节还原。订阅、授权、安装与持久 lifecycle 协调仍未全部完成，因此 3.5
        保持未完成。
  - [x] `plugin.subscribe` 已建立平台 Slice A：manifest 支持缺省为冻结空数组的
        `declares.topics`，拒绝空或重复标识；Node API 提供 `topos.platform-topic.v1`
        的游标事件流与用户作用域自述；runtime 以 `topic:<id>` 完成声明/注册对账。
  - [x] `plugin.subscribe` Host broker 与 App bridge 已贯通：连接按 owner generation 绑定，游标
        512 字节、payload 1 MiB、未确认窗口 16 条；尾部 ACK 前不提前 `completed`，取消、断连与
        drain 至多 `return()` 一次并清账。App listener 串行 settle 后 ACK，校验 owner/topic/generation/
        delivery 连续性，每次通过目录动态发现唯一 owner，换代后受控重订阅。External Agent monitor
        已作为第一条真实 owner topic/control 迁移并删除 Host 专用信封/RPC。授权、安装与持久 lifecycle
        协调仍未全部完成，因此 3.5 保持未完成。
- [ ] 3.6 实现禁用排空语义：先递增 generation/epoch 让旧句柄失效，再按 deadline 等待或取消；超时进入 `disabled-with-leaks`/`outcome-unknown`，不得无限等待。
- [ ] 3.7 实现插件错误隔离和结构化诊断，单个插件失败不得阻止无依赖插件启动。
- [ ] 3.8 保证进入模型的插件内容先写会话事实再投影；不得由 host 临时拼接不可重建文本。
- [ ] 3.8a 扩展通用 extension 事件信封：每个新命名空间事件写入时封存完整 `modelProjection = operation(system|message|replace|slot) | none`；验证 replace/maskBoundary、slot 清除、audience 与 tool-call deferral 行为，回放不得调用已启用插件 registry，也不得靠事件名猜是否模型可见。
- [ ] 3.8b 实现冻结 v1 事件的两阶段受控写入与 publication gate：event value bytes 原样 append，取得 seq 后再 append model/UI receipts；全部成功后才一次发布给 live subscribers/推进 cursor，失败只发布 materialization-pending 状态并阻断后续事实与模型请求；改造当前 SessionLog 首次 append 即 emit 的路径，插件不得取得裸 EventStore 绕过。
- [ ] 3.9 Refactor：删除 host 中的具体插件 import、id 分支、描述字典、模型槽白名单和手写依赖表。
- [ ] 3.9a 物理迁出 host 的 `external-*`、`team-*`、`work-*`、`memory-*`、`mcp-*`、`connectors/**`、`assistants/**`、`library-*`、`skill-*`、`app-theme-*` 及自动化诊断实现；不保留 thin wrapper/re-export。
- [ ] 3.10 Wire：CLI 与桌面组合根只注入平台接缝、策略和来源，不再组装具体插件内部贡献。
- [ ] 3.11 把 core 中所有 manifest 插件领域 codec、类型、联合成员、闭合枚举、路径字段、具名模型端口与投影分支迁回所属插件；ledger 至少覆盖 work/subagent/team/context、`memory.injected`、`artifact.*`、MCP requirement/configuration、skill/team/image-generation kind、image describe/generate port 与 scope/home 的 memory/work/skills/workflows/teams/library 字段；冻结 v1 事件名和 wire bytes 不变。
- [x] 3.11a **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~为缺少内嵌判定的每个旧插件事件实现插件自有 `compat.entry` 与追加式 `projection.materialized(operation|none)` receipt；任一未知旧事件缺 receipt 时 fail-closed，不能只物化有文本的事件；同 target identity 非字节相同 receipt 冲突必须 fail-closed。~~
- [x] 3.11b **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~给 compat manifest 增加无 glob 的 `ownedLegacyEventTypes`；先验证/导入发行 catalog 或 portable proof 的 append-only event-type→plugin/capsule digest claim，随后 manifest 只能对账并提供 capsule、不能创建 claim；当前引用清零或卸载都不得删除/让出，至少保留到未来主版本终止 v1 导入；源码不保留官方映射。~~
- [x] 3.11e **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~禁止 installed manifest 单凭自报创建 legacy claim；只接受发行签名 catalog 或会话/备份携带的可验证 ownership proof，fresh import 先合并 proof 再解析事件/发现插件，未知无 proof 类型 fail-closed。~~
- [x] 3.11d **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~为冻结 tool call/result 的裸 legacy tool id 持久化 append-only toolId→owner/presentation-compat digest tombstone（core 工具记 platform owner）；卸载后不得由另一插件复用，晚导入只接受原 owner capsule。~~
- [ ] 3.11c **receipt 部分 §23.3 撤销**（B1 删除投影回执重绑；内联 `modelProjection` 的 replace 边界重基准保留）：改造 session fork/import：建立完整 parent→child seq mapping，重绑定 receipt identity，并重基准化 receipt/内联 generic projection 中所有 seq-bearing 字段（至少 replace.replacesThroughSeq）；必要时重算新 extension digest，冻结插件 event value bytes 不改；用 compaction replace 对照验证模型历史与 mask boundary 等价。
  - [x] Fork 首批重基准已落地：一次建立完整 parent→child 映射，重绑已有 tool presentation
        `targetSeq`/`pendingSeq`，拒绝截断 staged batch 与映射缺口；`compaction.summary`
        的 `replacesThroughSeq` 已按同一映射重写，真实 `forkSession` 对照保证模型历史等价且
        mask boundary 从父序号 3 重基准为子序号 4。保留未完成：通用 model/UI receipt
        identity、内联 generic projection/digest cascade、import 共用路径。变异为“保留父边界”时精确红
        3 条，已逐字节还原。
- [ ] 3.11f 按 `diagnostics/external-agent-cli-replay-materialization.md` 完成受信 ownership/compat receipt 管线；六片必须按顺序单独提交，禁止用当前 generation 在线 projector 作为过渡实现。
  - [x] R1 Core：闭合 model/UI 判定与 receipt schema；统一 canonical target digest、索引、pending/冲突、derive/replay 与 fork/import 重基准化；用 synthetic 事件完成 Red→Green→Wire 与变异，不改 External/CLI/Host/runtime。
    - 两类 receipt 已使用同一 canonical target digest 与 `{receiptKind, sessionId, targetSeq,
targetEventDigest}` 身份，`compatDigest` 与发行链统一为 `sha256:<64hex>`；derive/replay 只读内联判定
      或受信 receipt，verified claim 缺任一判定即 pending。现存唯一复制生产路径
      `forkSession → rebaseForkRecords` 会一次重绑 session/target/digest 及所有
      `replace.replacesThroughSeq`；仓库尚无独立 portable import 写入路径，后续新增时必须复用该原语。
      五项变异分别杀死 last-wins、错误 `at` 摘要、live projector 覆盖、fork 不重基准与缺 receipt 当
      `none`；Core 全包 311 files/3426 tests 通过，3.11c 仍等 portable import 与整条历史管线完成后再勾选。
  - [x] R2 **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~Contract/Runtime：实现只复制事件字段的声明式 compat DSL 与纯解释器；own-property JSON Pointer、显式 `none`、规则穷尽、资源上限与 fabricated-string 防线全部 fail-closed。~~
        Contract 的 v1 closed schema 要求权威 claim 集与 model/UI 规则逐项一一对应；分支必须显式
        `else none`，输出模板只允许结构枚举、协议版本 1 与事件 JSON Pointer 复制，不能携带正文
        literal。Runtime 在解释前把普通 JSON 规范化为稳定键序，拒绝 accessor、Proxy、原型对象、
        循环、稀疏数组、非有限数及资源超限，并用 Core R1 的闭合 model/UI parser 复验结果；capsule
        namespace 只接受唯一 default data 且再次过 schema。两包全量测试、类型、lint、build 通过；
        危险 pointer、缺 claim、隐式 else、Proxy 与未知字段五项变异均精确变红并已还原。R2 不接
        production replay，R3 authority 与 R4 materializer 仍保持未完成。
  - [x] R3 **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~Runtime/发行：把签名 ownership catalog、平台信任键、append-only registry 与 desktop/portable staging 真正 Wire；proof 先于 discovery，manifest 只能对账，installed 自报与卸载让出均拒绝。~~
  - [x] R4 **§23.3 撤销**（v1 断代，历史物化链于 B1 删除，不再实现）：~~Runtime：实现与 enabled/activation/generation 分离的可恢复 materializer coordinator；每个被 claim 事件写 model/UI 两类 receipt，崩溃续跑、CAS/lease 与 publication gate 通过真实 SessionLog Wire。~~
  - [x] R5 **§23.3 撤销**（v1 断代，历史物化链于 B1 删除；External 当前事件回放与 `run --agent` 归 C8）：~~External owner：为 `topos.external-agent.message/result` 发布声明式 model/UI 规则、正式 capsule 与发行 claim；字段 denylist、显式 `none`、摘要篡改及 current-projector 漂移变异全部通过。~~
  - [x] R6 **§23.3 撤销**（v1 断代，历史物化链于 B1 删除；External 当前事件回放与 `run --agent` 归 C8）：~~CLI：只消费内联判定/受信 receipts，删除 `projectConversationTextReplay` import、runtime dependency、alias 与临时 ownership 白名单；active/disabled/revoked/uninstalled-after-materialized 等价，未物化缺包/不可信/冲突均 fail-closed 后才删 fallback。~~
  - [ ] R6 之后仍保持 EA-5 全局债务准确：Host/App online projector、transcript fallback、presentation facade 与 Artifact slot 未真实 Wire 前，3.8a/3.8b/3.11a/3.11b/3.11c/3.11e/4.6b/7.11 不得提前勾选。
- [ ] 3.12 实现与 `activate()` 分离的受限 `migration.entry` 和可恢复迁移 saga：授信/启用分离、必需源齐全后再规划、逐源原子替换、输入摘要、source/总 receipt、失败保留、崩溃续跑、幂等重试与降级策略；migration result 可含仅命中 declared slot 的 secretWrites，完整 plan 对同 doc/path 或 secret slot 多源写做 canonical 冲突检查，vault 以 migration/plugin/slot/plan digest 幂等写且 receipt 不含明文。
- [ ] 3.12a 把 legacy source 声明细化为 locator + JSON Pointer/数组成员 selector；全局归并跨 profile/proof claims，共享源清理只做带 digest/version CAS 的字段级 patch并经跨进程 coordinator 串行化，未知/未迁 consumer 永不删除，整源删除等待所有 consumer 总 receipt + retention barrier。
  - [x] 通用 migration coordinator 已补齐本轮可恢复执行闭环：声明过的缺失目标文档可由根或嵌套
        selector 创建；cleanup 只按 declaration 的 `sourceId` 与精确 selector 删除字段或整份来源，越权
        cleanup fail-closed；原型链 selector、畸形元素与非 JSON 值在创建 journal 或改写目标前拒绝。计划先以
        input/plan digest 写 durable journal，再执行目标写、cleanup 与 receipt；目标写后 cleanup 失败、cleanup
        后 receipt 失败都从 journal 幂等续跑，且不重进插件迁移入口、不因已删除 required source 退回 pending。
        `secretWrites` 的 vault 接入、多写者 canonical 冲突、共享源 digest/version CAS 与 retention barrier 尚未
        完成，因此 3.12/3.12a 均保持未完成。
- [ ] 3.13 迁移 `capabilities/disabled.json`、`topos.*` 配置、模型绑定、环境锁定、专用 DocStore/localStorage 与路由偏好；app-local 数据经通用 app→host digest/receipt 协议导入，app 离线时保持 migration-pending 并阻断 activation；验证曾停用插件不会重新启用。
- [ ] 3.14 实现 generation/connection-epoch 绑定的 `AppEffectPort`：desired state 重放与 tombstone/reset、用户所有权转移、command 幂等/TTL/ack、无客户端和多窗口语义。

## 4. App 通用界面容器

- [x] 4.1 按 `control/rules/ux-design-workflow.md` 先制作插件列表、插件设置、工作台面板、路由页、失败态和权限态的 UX 初稿图片，并归档到本 change；`S-APP-01/02` 为 2026-09-30 UX 初稿 v1，待实现对照，未宣称用户确认。
- [x] 4.2 在 design/spec 中补齐三档信息密度、键盘路径、窄窗、亮暗主题、减少动态效果和断连降级的验收图与状态表；未决项为实现后 1440px/390px、亮/暗主题对照截图。
- [x] 4.2a 新增通用 `conversation-overlay` 槽的事前裁决；复用 trajectory S13 v11/S17 v17，明确本轮不改变可见行为，只把工作栏入口、模态容器、会话句柄与控制面改为目录驱动和隔离 surface。
- [x] 4.3 先写界面协议红测：新增夹具插件后无需修改 app 即可出现入口、设置与面板。
- [ ] 4.4 实现通用 app surface slots：`route`、`settings`、`transcript-card`、`composer-addon`、`conversation-overlay`；主工作区页面用 route 的平台 `workspace` layout，不保留单消费者 workbench slot；独立原生窗口不得经 app slot 或 AppEffect 实现。
  - [x] `conversation-overlay` 已完成首个真实纵切：trajectory 仅在自身包声明/实现，App/Host 无包依赖、源码 import、构建别名或 id 判定；其余四槽未全部完成，因此 4.4 保持未完成。
- [ ] 4.4a 实现 manifest `appActions` 的通用 registry，覆盖 command palette、composer slash 与 settings index；app 不接收插件回调，复杂动作只打开 surface 或调用声明过的 control。
- [x] 4.5 实现 `<iframe sandbox="allow-scripts">` 与 MessagePort broker；用 `event.source + nonce` 完成一次握手后关闭全局 message 监听。
- [ ] 4.6 实现 design §12.7 的首版 app bridge 能力和 schema；迁移页面不得临时新增插件私有 broker 方法。
- [ ] 4.6a 实现闭合 `PresentationDescriptor` renderer；app 不注册插件 presentation kind，自定义转录 UI 一律走隔离 `transcript-card` surface。
- [ ] 4.6b 实现持久 `uiPresentation = descriptor | surface-instance | none`、只读 `PresentationInstanceHandle` 与通用 `presentation.read`；旧事件由 compat 追加 `presentation.materialized`，禁用/卸载时用封存 fallback。
- [ ] 4.7 实现 manifest 驱动的名称、图标、说明、排序和可见性，删除 app 的 `PLUGIN_SURFACES` 及同类映射。
- [ ] 4.8 实现通用权限提示及唯一状态枚举的全部失败、断连、停用与泄漏状态。
- [ ] 4.9 实现主题、国际化、可访问性与尺寸令牌的受控桥接，不暴露 app 内部组件树。
- [ ] 4.10 Refactor：删除 app 对具体插件包、插件 id 和插件专用 store/hook/component 的直接引用。
- [ ] 4.10a 物理迁出 app 的 memory/MCP/connectors/external-agent/library/skill 页面，work/team/subagent/artifact 转录与活动代码，desktop-pet composer/preferences，以及 capability/connector command、tool label/icon 与 host DTO 中的插件字段；同步迁出 `@topos/ui/process-names.ts`、`surface.ts` 的 tool 文案表与 team/external-agent 插件 DTO/slot，不保留 lazy wrapper、领域 DTO 或复制的 reducer。
- [ ] 4.10b 实现 trusted-but-disabled 的 management settings surface 生命周期与极窄 configuration bridge；approval-required/incompatible/revoked 不执行插件 JS，management surface 失败时用无插件字段逻辑的通用 JSON Schema 恢复编辑器。
- [ ] 4.10c 实现 schema 声明的 write-only secret slot：普通配置只做版本化 path patch且拒绝 secret path，secret 独立 set/clear/status、永不 read；覆盖 disabled/unavailable 首次录入、轮换、清除及 redacted patch 不抹密钥。
- [ ] 4.11 Wire：真实桌面 sidecar 与 app 完成端到端调用、订阅、禁用和恢复验证。
- [ ] 4.12 实现 app effect 通用处理器、已应用所有权表与能力握手；验证断线、多窗口、无客户端、旧 generation 拒绝、tombstone deadline 与主动 reset。

## 5. 原生能力代理

- [ ] 5.1 先写原生能力权限、参数校验、取消、超时和插件卸载后的拒绝用例。
- [ ] 5.2 实现通用 native capability proxy；Tauri command 只表达稳定平台能力，不表达插件业务。
- [ ] 5.3 把通知、剪贴板、文件/目录选择、外链等零插件平台能力做成最小权限句柄；不得提供插件窗口创建、透明 overlay、命中区、cursor channel 或独立 surface window capability，插件独立原生 UI 一律由自有 companion 实现。
- [ ] 5.4 删除 desktop 中具体插件 command、事件名和初始化分支。
- [ ] 5.4a 把当前 app/desktop 的宠物窗口 channel、cursor、hit-region、input-busy 与原生窗口实现整体迁入 desktop-pet 按平台签名 companion executable，经 3.3a 抽出的通用进程监督启动；旧 app localStorage 持久设置经 3.13 migration saga 迁入插件配置，临时动画状态只留插件 surface/companion；删除 desktop 的全部 pet/window 专用 command 与 app 窗口代码。
- [ ] 5.5 Wire：macOS 与 Windows 打包产物均验证代理入口和资源完整性。

## 6. 基础插件迁移

- [ ] 6.1 迁移 `@topos/plugin-work`；其执行者槽、账本扩展点与界面由插件自有。
  - [x] 通用 `PluginRunAttachment.ready(agent, finalConfig)` 生命周期已闭环：插件可在最终 Agent 与配置形成后、
        模型请求前完成回填；runtime 串行 ready、逆序 close，并以同一个终结 Promise 处理并发 ready/close、
        ready 失败回滚和 cleanup 错误。Work 只在自己的附件内转发 executor scope ready，Host/CLI 已删除
        `readyWorkRuntime` 与 `executorScope` fallback，只调用通用 `pluginRun.ready`。Core 冻结事件/codec、
        Host 工作项 RPC/运行胶水、App 转录/活动和平台配置/测试仍待迁出，因此 6.1 保持未完成。
  - [x] Work 运行贡献按 factory 生成 generation 级 lifecycle，并在 `materialize()` 阶段写入唯一基础
        配置；附件从最终通用运行配置与进程接缝自建 JobManager、存储和 executor scope，且按真实注册执行者
        动态生成 job schema。Host/CLI 已删除 lifecycle、job 端口、工具/Agent/prompt 与空 catalog 静态
        fallback。Team assignee/gate 的旧平台窄桥已由执行槽原子协调贡献取代，见 6.3 子项；Core 冻结
        事件/codec、Host 工作项 RPC/运行胶水与 App 表现层仍待迁出，因此父项保持未完成。
  - [x] Work 四件工具的新调用展示已由 owner manifest 的完整 descriptor 统一声明；真实 Host Wire 以
        `work_query` 验证 live/persisted receipt、owner/digest、runtime 撤销及 replay/App/UI identity，
        并把四份 descriptor 逐项与无 receipt 的旧 v1 identity 对账。旧 fallback 与其余平台所有权仍待迁出，
        因此 3.11d、4.6a、4.6b、6.1 与 9.2 均保持未完成。
  - [x] `work.injected` 的观察回放字段解释已迁回 Work owner：事件贡献同时登记模型投影与
        `replayEntry`，并与 Core 对冻结裸 v1 事件的 canonical fallback 逐字段等价。由于 2.3a/3.11b 的
        签名 ownership proof 与受信 compat capsule 尚未落地，运行时 manifest 自报不能取得这类历史的
        解释权；Core fallback 当前优先且不可被 owner projector 覆盖，空 catalog、active 与撤销后三态
        保持同一结构化 `work` 条目。统一删除四类 Core fallback 后四条真实 Host Wire 精确各红 1 条，
        还原前后 `replay.ts` SHA-256 均为 `1a8ee4a9ed0f155796971b59027e818557a1d6b4ffe151b10567e0a1122e0c0d`。
        待受信 proof 完整导入后才删除 fallback。Core 冻结 v1 事件类型/codec、
        Host 工作项 RPC/运行胶水、App 转录/活动与平台测试仍待迁出，因此 6.1 保持未完成。
  - [x] CLI 已清零 Work 的包依赖、Vitest/TypeScript alias、源码分支、环境键与所有权
        夹具；启用裁决只读 manifest 的部署策略和 required dependency closure。真实跨 owner
        行为已迁入 Acceptance，递归门禁同时扫 CLI 整包与根 lockfile 的 CLI importer。生产
        `runCli` 总是注入 catalog；公开嵌入式 `runCommand` 未注入 registry 时保留既有兼容路径，
        不恢复 `TOPOS_WORK` 私有判定。CLI 定向 40 条、Acceptance 定向 39 条与三包
        typecheck 通过；Core/Host/App 旧所有权仍待迁出，故 6.1 保持未完成。
  - [x] Work 工作区持久化路径已归 owner：`workRootOf(workspace.scope.dir)` 统一派生既有
        `<workspace>/work` 目录，并把同一根同时交给 EventStore 与 mutation coordinator；Team 黑板、
        External Agent 独立账本及真实 Host/Acceptance 读侧均只消费 owner helper。Core 已删除
        `WorkspacePaths.work` 与布局构造值；AST 所有权门禁阻止 Core 字段、`scope.paths.work`、存储与
        coordinator 分根以及 External 回退旧路径。真实 catalog Wire 在重建 Work/Team 发行字节后通过，
        没有扩张运行上下文 ABI 或增加 fallback。Core 冻结事件/codec 与 App 转录/活动仍待迁出，故
        6.1 与 3.11 保持未完成。
- [ ] 6.2 迁移 `@topos/plugin-subagent`；通过 work 定义的槽接入，不向 core/host 增加类型。
  - [x] 子代理的运行装配已迁入 manifest `runs` + runtime `run` contribution：平台只提供通用专家来源、
        已授信专家包与派生可写根，插件原子物化配置口袋和提示词变量，并在附件阶段从 Work 读取 lifecycle、
        继承输入通道与运行预算；缺少 Work lifecycle 时 fail closed。Host/CLI 已删除静态配置、提示词与
        agent extension fallback，Team 的派生可写根需求也由自己的 run contribution 声明。provider 释放及
        Work attachment 关闭均中断在飞子代理。Core 冻结事件兼容、Host 会话胶水和 App transcript/UI
        仍待迁出，因此 6.2 保持未完成。
  - [x] Subagent 三件工具的新调用展示已由 owner manifest 的完整 descriptor 统一声明；真实 Host Wire
        覆盖实际工具调用、持久 receipt、runtime 撤销与 replay/App/UI identity，并逐项守住 descriptor 与旧
        v1 fallback 的精确等价。其余平台 runtime/UI 债务仍未迁出，因此 3.11d、4.6a、4.6b、6.2 与 9.2
        均保持未完成。
  - [x] `subagent.report` 的观察回放字段解释已迁回 Subagent owner：事件 descriptor 同时登记模型投影与
        `replayEntry`，逐字搬运已记录的 `text/subagentId/status/expert`，不复制结构化 `locator`。但在
        2.3a/3.11b 的签名 ownership proof 与受信 compat capsule 落地前，Core canonical fallback 必须先于
        自报 owner projector，空 catalog、active 与撤销后三态保持同一结构化条目，错误 owner 也不能重写
        历史。待受信 proof 完整导入后才删除 fallback。Core 冻结 v1 事件类型/codec 与会话→AgentEvent
        重放投影、Host 会话胶水、App 卡片/reducer、平台测试与三工具 legacy fallback 仍待迁出，因此
        6.2 保持未完成。
- [ ] 6.3 迁移 `@topos/plugin-team`；团队约束、提示词、工具和界面全部回收到插件。
  - [x] Team 的成员执行体、模型可见 assignee 与操作 gate 由同一个 `WORK_EXECUTOR_SLOT` handle 原子贡献；
        Work owner 按槽顺序聚合、校验并保护 provider generation，纯空 provider 不形成运行依赖，关闭仍逆序
        dispose/release。Host/CLI 删除 `WORK_CONFIG_KEY`、`teamWorkContribution` 与协调合并桥；真实 CLI catalog
        Wire 验证未选团队时无 `member`、选中后 schema 与内部执行键同时生效。Core member codec、Host
        team/session/RPC、App 页面/store/DTO 与提示词兼容仍待迁出，因此父项保持未完成。
  - [x] Team 工具、Agent 与三枚动态提示词标志只从 catalog 与自身 run contribution
        投影；Host/CLI 删除 `teamToolExtension`、`teamAgentExtension`、`teamPromptFlags`、
        `teamPromptVarsOf` 及静态补位。runtime 对本轮贡献记录建立不可变快照，在装配与
        ready 后分别 fail closed，运行期回调、槽租约与附件 drain 均绑定精确所有者代际。
        真实 Host/CLI Wire 覆盖选中、停用、空 catalog 与残留 Team 配置。Core member codec、
        Host team/session/RPC、App 页面/store/DTO 与配置兼容仍待迁出，因此父项保持未完成。
  - [x] Team 五件工具的新调用展示已由 owner manifest 的完整 descriptor 统一声明；真实 Host Wire 以
        `team_start` 验证 live/persisted receipt、owner/digest、runtime 撤销及 replay/App/UI identity，
        五份 descriptor 均与旧 v1 identity 独立对账。旧 fallback 与其余平台所有权仍待迁出，因此
        3.11d、4.6a、4.6b、6.3 与 9.2 均保持未完成。
  - [x] `member.wakeup` 的观察回放字段解释已迁回 Team owner：事件 descriptor 同时登记模型投影与
        `replayEntry`，逐项搬运已记录的 `text/member/workItemId/status`。但在 2.3a/3.11b 的签名 ownership
        proof 与受信 compat capsule 落地前，Core canonical fallback 必须优先，空 catalog、active 与撤销
        三态保持同一结构化条目，自报 owner 不能覆盖历史。待受信 proof 完整导入后才删除 fallback。
        Core 冻结 member codec、Host team/session/RPC/executor、App 页面/store/DTO 与平台配置兼容仍待迁出，
        因此 6.3 保持未完成。
- [ ] 6.4 迁移 `@topos/plugin-workflow`；流程实例化与指派依赖通过插件槽解析。
  - [x] `workflow list/show` 已迁入插件 manifest `cliCommands` 与 `cli-command` 贡献；argv 解析、帮助、诊断和
        工作区读取均由 owner 实现，CLI 删除静态参数、分派、帮助和资产读取分支。真实 catalog Wire 证明
        启用时命令出现、缺席或停用时不提供命令。运行期 source/prompt 装配见下一条；Core 遗留类型、
        App 展示与 CLI 脚手架测试所有权仍待迁出，因此 6.4 保持未完成。
  - [x] Workflow 运行期 workspace source/config 已改由 manifest `runs` + runtime `run` 贡献物化，
        prompt flag 由真实插件 identity 派生。Host/CLI 删除 `WORKFLOW_CONFIG_KEY`、`WORKFLOW_PROMPT_FLAG`、
        `workflowToolExtension`、`createNodeWorkflowSource` 与静态 fallback；CLI 运行依赖同步归零，
        真实模型请求可调用 `workflow_list` 并看到 workspace 流程名；缺席或停用时无工具与提示词。
        Core 遗留类型/测试与 App 展示仍待迁出，因此 6.4 保持未完成。
  - [x] App 数据面已删除无人消费的 `workflow.list` 预取、`LiveState.workflows` 影子状态、Workflow
        资产读写类型许可与旧 `workflows-pane` 测试；首轮启动、工作区切换与 catalog 失效现在只刷新
        仍有消费者的专家目录。App 同时删除 Host 从未实现且全树零消费者的 `expert.remove` 调用链、
        `HostActions.removeAsset` 与 `asset-removed` reducer，并以限定数据面的递归所有权门禁防止回流。
        路由、转录、活动流、Core 兼容类型与插件自身控制面均未在本片迁移，因此 6.4 保持未完成。
  - [x] 已归档 `S-WORKFLOW-CLI-01` UX 初稿 v1，锁定下一片脚手架验收边界：停止新建不可发现的
        `workflows/look-first.md`，保留两个 Agent 和一个团队样例，既有 workflow 字节不删不覆，重复初始化
        不再输出新增样例清单。该项只完成 HTML/亮暗窄三档初稿与规范记录，状态为待确认，未宣称用户
        确认，也不提前宣称后续实现完成，因此 6.4 保持未完成。
  - [x] 已按 `S-WORKFLOW-CLI-01` 收敛生产脚手架：CLI 停止写入无法被目录发现的
        `workflows/look-first.md`，保留两个 Agent 与演示团队，既有 legacy/合法 workflow 的目录和字节
        不删不覆，重复初始化仍幂等。真实 `init` 与 `ws new` Wire 均检查最终文件树；CLI 同时删除 Workflow
        测试依赖、Vitest alias 与 lock importer，并以递归所有权门禁防止回流。临时恢复 workflow 写入时
        3 条用例变红，临时把 `wx` 改为覆盖写时 1 条用例变红，均已逐字节恢复。Core 遗留类型/测试与 App
        转录、活动兼容仍待迁出，因此 6.4 保持未完成。
  - [x] Workflow 工作区路径语义已归 owner：`@topos/plugin-workflow/node` 公开目录名、正文文件名与
        `workflowRootOf(workspace.scope.dir)`，运行贡献与 CLI 命令均从 metadata 根派生，不再读取待删除的
        `WorkspacePaths.workflows`，也不把 Agent 文件沙箱 `scope.root` 当资产根。CLI/Host 真实 catalog Wire
        通过 owner 公共 API 落盘并覆盖 `list`、`show` 与模型运行链；插件递归门禁禁止 `scope.paths.workflows` 和 Core
        文件名常量回流。Core 兼容字段与 Host legacy workflow RPC 仍待后续 control 迁移后删除，故
        6.4 与 3.11 均保持未完成。
  - [x] Host 已删除 `workflow.list/read/write` 三条 legacy RPC、目录扫描、正文读写与路径 helper；真实
        Workflow catalog 活跃时，三条旧方法仍逐项返回 `UNKNOWN_METHOD`，不会形成第二套 owner。Core 同时删除
        `WORKFLOW_FILE_NAME` 定义、协议/根入口导出与旧正契约。Host/Core 递归门禁分别阻止旧控制面与文件名常量回流；App 零调用 Wire 保留。
        App 转录与活动兼容仍待迁出，因此 6.4 与 3.11 均保持未完成。
  - [x] Workflow 裸入口已收窄为浏览器安全的纯解析、实例化与诊断 API：根桶不再转出 Node 工具或插件运行时，
        也不新增 `./plugin` 公共入口；catalog 继续从 manifest 的 `dist/plugin.js` 激活。Subagent 把指派信封拆成
        纯 `./assignee` 子入口，根入口保持同一函数与常量引用，Workflow 实例化只依赖该窄入口。真实 Vite
        源码模块图门禁拒绝 Node 内置模块、browser-external 与兼容降级警告；执行两包 `build` 后，由虚拟浏览器消费者
        导入真实 `dist/index.js`，并以 namespace 全局赋值强制保留导出，再用 `vite.build({ write: false })` 复验；真实 CLI/Host staged catalog Wire 继续覆盖
        命令、模型工具与旧 RPC 拒绝。App 转录与活动兼容仍待迁出，
        因此 6.4 保持未完成。
  - [x] Core 已删除零生产消费者的 `WorkspacePaths.workflows` 与布局构造值，工作区路径精确形状不再为
        Workflow 预留字段；CLI 的旧扁平模板缺席、合法 owner 目录与历史扁平文件字节保护断言迁入
        `@topos/plugin-acceptance`，并统一以 `workflowRootOf(workspace.scope.dir)` 定位。真实 `init`、`ws new`
        与重跑脚手架 Wire 均通过，CLI 自身测试不再保存 Workflow 路径知识。App 转录与活动兼容仍待
        迁出，因此 6.4 与 3.11 均保持未完成。
  - [x] App 已删除生产零入口的 `workflows` 兼容路由：路由表、页面组合、侧栏选中态、工作栏标题与死样式不再保留
        Workflow 身份；真实插件页面及其 route surface 仍只由动态 catalog 驱动。画廊、插件卡预览与能力面板测试中的
        四处官方包引用已换成带声明式展示身份的同形合成插件，原有 enabled/locked 行为继续由通用用例覆盖。该旧路由
        没有生产导航或动作入口，因此本片无可见界面变化，不新增 UX 初稿；App 转录与活动兼容仍待迁出，6.4 与
        3.11 均保持未完成。
  - [x] App 已删除不可达的 `GuiRow.kind = 'workflow'` 类型、`work.focus` 过滤、ProcessCard/转录分组、活动面板、
        身份与类别词分支，并清除只靠手工造行存在的测试和 Gallery 流程卡；递归门禁只禁止 conversation 生产源码中的
        独立 `workflow` 字符串字面量，不误杀 `workflow_*` 工具或 `useExternalWorkflow`。实时帧覆盖
        `workflow_list/load/start`，历史链从 `replayEvents` 经日志本、`applyFrame` 到 `ProcessCard`，均证明成功调用仍是
        `frozen` 且无 `status` 的工具行。Work 的 `origin.kind = 'workflow'`、三枚工具的标题/图标/色调/摘要与
        `AgentIcon.workflow` 均保留。该分支没有生产入口，本片无可见界面变化，不新增 UX 初稿；Core 历史迁移注释与
        CLI 所有权门禁仍保留平台静态引用，因此 6.4 与 3.11 均保持未完成。
  - [x] Workflow 三件真实工具的新调用展示已由 owner manifest 的完整 tool descriptor 统一声明；通用 agent
        materializer 拒绝 manifest 未声明而 runtime 私带 `uiPresentation`，并继续拒绝两侧不一致。真实 Host Wire
        以 `workflow_list` 真实模型调用从 activation 与两阶段持久 receipt 穿到插件 runtime 撤销后的 replay/App
        identity，且以刻意不同的 `row.uiPresentation` 快照证明持久展示优先于旧静态回退。真实 package.json
        派生的完整性门禁随本片从 9 个 owner、
        31 件工具精确缩到 8 个 owner、28 件工具。无 receipt 的旧裸 v1 Workflow 工具记录仍依赖 UI 中三项 legacy
        title/tone/icon fallback；`workflow_load/start` 的参数 summary 仍由 App 的通用工具输入摘要表生成。因此
        1.12、3.11d、4.6a、4.6b、6.4 与 9.2 均保持未完成。
  - [x] Workflow 在 Core 的历史搬迁注释与 CLI 内点名 owner 的所有权门禁已删除；同一门禁
        迁至独立 Acceptance 包，仍守住 CLI 不可重新引入该 owner 依赖、alias 或静态运行装配。
        恢复 CLI alias 后新门禁精确 1 条变红，还原后 3/3 通过。无 receipt 旧 v1 展示与
        `workflow_load/start` summary 仍待通用历史物化机制迁出，因此 6.4 保持未完成。
- [ ] 6.5 迁移 `@topos/plugin-memory`；配置、投影、存储使用与界面均由插件声明和注册。
  - [x] 九个 `memory.*` 控制方法已迁入插件 control；App 按 manifest 发现所有者并只走 `plugin.call`，Host
        删除专用 `memory-rpc`、旧路由和领域行为测试。真实 catalog Wire 同时守住九个方法与旧方法
        `UNKNOWN_METHOD`。Core event/projector/scope path、Host 模型端口/后台整理与持久化组合、App 页面/store、
        CLI/Host prompt/config 及 Desktop 产物引用仍待迁出，因此 6.5 保持未完成。
  - [x] Memory 四件工具的新调用展示已由 owner manifest 的完整 descriptor 统一声明；真实 Host Wire 以
        `memory_search` 验证 live/persisted receipt、owner/digest、runtime 撤销及 replay/App/UI identity，
        四份 descriptor 均与旧 v1 identity 独立对账。至此真实 manifest 工具 descriptor 门禁由 4 个 owner、
        16 件工具收紧为 0 个 owner、0 件工具；旧 fallback 与其余平台所有权仍待迁出，因此 3.11d、4.6a、
        4.6b、6.5 与 9.2 均保持未完成。
  - [x] Memory 两代会话事件的 observability replay 解释已归 owner：已冻结的
        `memory.injected` 的 owner descriptor 搬运 `scope/text/source`，当前 `topos.memory.context` 由同一
        event descriptor 仅物化 `records[].text/degraded`，不再把查询、标识、修订、来源、理由、
        预算与检索证据注册到进程全局 replay payload 表。在 2.3a/3.11b 的签名 ownership proof 与
        受信 compat capsule 落地前，Core 对裸 v1 `memory.injected` 的 canonical fallback 优先于自报
        owner projector，空目录、active 与 revoke 后均保持结构化 `memory`；扩展事件仍按 owner 生命周期
        降级。真实 Host Wire 同时守住三态与当前快照 denylist。待受信 proof 完整导入后才删除 fallback。
        Core 冻结类型/codec、App/Trajectory 的 Memory 展示解释与其余平台所有权仍待迁，因此 3.11、
        4.10a 与 6.5 保持未完成。
  - [x] 主模型窗口已从两个组合根向 Memory 私有配置的专用注入迁到通用
        `PluginRunContext.model.contextWindowTokens`：Memory manifest 声明 `memory-model-context` run
        contribution，由 owner 只投影正整数真实窗口到自己的配置口袋；召回拦截器优先保留显式
        `MemoryConfig.contextWindowTokens` 的兼容覆盖，窗口未知或损坏时继续使用既有 1024 预算，不误吃
        Context 的 1M 假定值。Host/CLI 已删除 `MemoryConfig.contextWindowTokens` 专用写入；真实两端 Wire
        均验证 20K 窗口落成 1000 预算、未知窗口落成 1024，且移除 Memory run contribution 后平台不会
        静态复活 20K 窗口。Core event/projector/scope path、Host 模型端口/后台整理与持久化组合、App
        页面/store、其余 CLI/Host config 及 Desktop 产物引用仍待迁出，因此 6.5 保持未完成。
  - [x] Memory 提示词动态标志已由自己的 prompt contribution 声明，并由同一 owner 的 run
        contribution 赋真；Host/CLI 不再 import 或静态保留 `MEMORY_PROMPT_FLAG`，owner 缺席或撤销后
        标志不会被平台复活。真实 registry Wire 覆盖启用与撤销，删除 owner 声明后精确以
        `PLUGIN_RUN_PROMPT_FLAG_UNDECLARED` 变红。Host 模型端口、后台整理/持久化、App 页面与其余配置
        仍待迁出，因此 6.5 保持未完成。
  - [x] Host/CLI 在 registry 缺席或空 catalog 时不再静态追加 `memoryToolExtension`；Memory 工具只从
        owner contribution 进入。独立空目录验收同时守住两个组合根，临时恢复 CLI fallback 后精确
        1/4 变红为 `memory_write` 被复活，逐字节还原后 4/4 通过。模型端口、整理器、持久化配置与界面
        仍待迁出，因此 6.5 保持未完成。
  - [x] 仅组合根持有的 `AuxiliaryModelBindingAccess` 已提供 `embedding(key, options)` 与
        `completePrompt(key, options)`；`AuxiliaryModelTransportFactory` 只由两个组合根注入。allowlist 为
        必填构造参数、构造时快照并缺省拒绝，未授权键返回 `undefined` 且 transport factory 零调用。
        注入共享 `AgentConfig` 的曾是只含 `resolve` 的 legacy `PluginModelBindingAccess`（会交出 apiKey、
        未按 owner 隔离）；它已由下方 C2-0 一条撤销。Host/CLI 在原子迁移前仍识别 Memory 槽键，
        但只经组合根 auxiliary access 调用。独立 Acceptance 的源码结构门禁守住两个槽的能力对应，
        synthetic 行为用例守住 legacy facade 不含新方法及未授权零 transport 调用；真实 Host/CLI
        禁用、撤销与错误键的零 transport Wire 留待 owner 原子迁移。Memory owner、后台整理、持久化配置、界面与平台直接依赖
        仍待迁出，因此 6.5 保持未完成。
  - [x] C2-0 安全：撤销共享 legacy `resolve`（诊断 `diagnostics/hardcut-c2-memory.md` §3 C2-0）。
        图像理解改用 `ownerBoundModelToolExtensionContribution`；共享口袋换成只含 `isBound` 的
        `topos.platform.model-binding-status`；删除 `PLUGIN_MODEL_BINDINGS_CONFIG_KEY`、
        `pluginModelBindingAccessOf` 与 `MaterializedPluginModelBindingSlots.legacy`，三份访问面的
        allowlist 只取 owner-bound 槽，未认领槽 fail-closed；`AuxiliaryModelBindingAccess` 不再带 `resolve`。
        Host/CLI 真实 catalog Wire 以图像生成插件身份探测共享口袋的全部数据与函数，交不出图像理解的
        明文 apiKey 且识图工具仍在。
  - [x] Memory 候选任务的运行所有权已从 Host 迁回 owner：插件 activation 建立 generation 级后台状态，
        run contribution 用私有 per-run cell 发布候选 runtime，Work consumed-slot 只在通用 `ready(finalConfig)`
        后解析最终 `WorkStore`；执行池、租约标识、恢复扩展、调度器与结构化告警均由 Memory 持有。
        Host 已删除 `workStoreFor` 回填、候选 runtime、执行池和专用 ready/close 胶水，并把仅供 Host 测试的
        Work 依赖降为开发依赖。真实 Host Wire 覆盖 run 收场时取消旧执行、下一 run 从持久工作项恢复，以及
        Work 缺席时基础 Memory 继续可用；owner 用例覆盖两种 attachment 顺序、旧 handle/attachment 的迟到
        动作隔离与 background generation 关闭。Host 仍临时提供 repository/coordinator、候选整理模型与设置，
        Core/App/Trajectory 的事件展示和 Memory 页面也未迁完，因此 6.5 保持未完成。
        变异检验逐项删除旧 handle `start` 守卫、把 attachment 自释放缩回 CAS 内、把 background `close`
        退化成 `cancelAll`，分别精确红 1/1、1/5、1/6；删除 recovery 的 wait+重读后定向用例在 60 秒内
        无法收场。四处均逐字节还原，最终 36 文件 260 条 Memory 用例、真实 Host Wire 2/2 与边界门禁 11/11
        重新通过。
  - [x] Memory 的默认文件写协调器与权威 repository 已回到 owner：process 级协调器与
        run 级持久化 pair 由插件原子绑定，同 run 重挂复用，显式 repository/coordinator 首绑
        后任意一半都不得替换；repository-only 不伪造无关协调器，最终配置保留 embedding/
        cache/预算等原字段。CLI 删除 Memory Node 入口、协调器工厂与注入，只保留尚未
        迁出的公共 embedding 过渡符号；Acceptance 用 TypeScript AST value-import allowlist 和真实 catalog
        Wire 防止持久化实现回流。Memory 定向 15 条、Acceptance 6 条、两包 typecheck 与独立
        评审通过；模型槽、整理模型、事件展示与页面仍待迁出，故 6.5 保持未完成。
  - [x] Memory 的辅助模型、候选整理开关与最终运行配置已原子归 owner：run contribution 显式声明
        同 owner manifest 中的 embedding/organizer 槽，runtime 只把已启用贡献实际声明且通过 owner
        对账的槽交给 owner-scoped access；Memory 自行读取私有 `plugin-settings/memory.json`、构造
        embedding 与后台 organizer，并在 generation 撤销跨越异步读取时拒绝装入旧 organizer。旧
        `config.json#/memoryProposals` 经 migration saga 迁入私有文档并清理，App 设置读写只走动态
        `plugin.call`。Host/CLI 已删除 Memory 的生产依赖、alias、模型槽判断、repository/coordinator、
        organizer、设置 RPC 与配置口袋写入，递归扫描为零；真实 Host/CLI/Acceptance Wire、Memory
        279 条全量与三项变异检验通过。Core 冻结事件/路径、App 页面/store/replay 解释及旧 v1 展示
        fallback 仍待迁出，故 6.5 保持未完成。
  - [x] 插件迁移恢复协议已补齐声明快照与摘要：journal 持久保存当次规范化声明，恢复旧 generation 时
        只按旧快照执行 writes/cleanup，并以版本、插件身份、声明摘要、输入摘要和计划摘要逐项对账 receipt；
        已完成的 stale/legacy journal 不再重放旧计划覆盖用户后续修改，缺失或错配 receipt 仍恢复未完成计划，
        无快照且带 cleanup 的旧 journal 保持 fail-closed。Memory 的私有设置迁移同时改为先解码 owner 文档，
        损坏 owner 文档可从有效旧值恢复且不会误删唯一有效来源；每个 run contribution 取得的辅助模型槽
        进一步收紧为 manifest 声明与该 contribution 自身声明的交集。Runtime 311 条、Contract 56 条、
        Memory 定向 13 条、Acceptance 真实迁移 Wire 3 条及相关类型检查、lint 全部通过；独立审计无 blocker。
- [ ] 6.6 迁移 `@topos/plugin-context`；上下文预算与工作区界面不再由 host/app 手接。
  - [x] Context 压缩门禁的故障 EventStore 夹具已按底层能力保真：只在底层存在时转发
        `appendIfTail`、`withStreamPublicationLease` 与 `drop`，原样传递参数、返回值与任务执行次数，
        避免夹具伪造能力掩盖真实 compaction 路径。Core compaction/spill/event、Host/CLI 策略与窗口配置、
        App 用量接口仍待迁出，因此 6.6 保持未完成。
  - [x] `blob_read` 的新调用展示已由 Context manifest 的完整 descriptor 统一声明；真实 Host Wire 从工具调用、
        live/persisted receipt、runtime 撤销穿到 replay/App/UI identity。无 receipt 的旧裸 v1 记录仍保留
        legacy fallback；Core compaction/spill/event、Host/CLI 策略与窗口配置及 App 用量接口仍待迁出，
        因此 3.11d、4.6a、4.6b、6.6 与 9.2 均保持未完成。
  - [x] 上下文用量已迁入 owner control `context.usage`：模型可见历史、思考重放、同运行工具定义、
        configured/assumed 窗口与损坏配置降级均由 Context 插件计算；App 只经动态 owner discovery 与
        `plugin.call` 调用。Host 删除 `session.context-usage`、专用实现及领域行为测试，并把通用插件会话
        端口收窄为磁盘标识与 live 空会话的轻量合并，不再为一次用量统计触发展示清单。真实 catalog Wire
        覆盖非空/空会话、跨工作区、停用、撤销及旧 RPC `UNKNOWN_METHOD`。Core compaction/spill/event、
        Host/CLI 运行配置及 App 用量展示仍待迁出，因此 6.6 保持未完成。
  - [x] Context 每轮运行装配已迁入 manifest `context-runtime` run contribution：owner 从通用
        `PluginRunContext.model.contextWindowTokens` 与 `policy.automaticModelHistoryRewrite` 原子物化 Context
        配置和动态 `compaction` 提示词标志；只有正整数真实窗口且策略明确允许时进入 `auto`，未知/损坏
        窗口一律标成 `assumed` 并只提醒，生命周期 UUID 在同一 owner generation 内稳定、跨 generation
        不复用。Host 只把当前模型档案的归一化窗口和既有桌面 `autoCompact` 选择映射为通用事实，CLI 从
        `loadSettings`/当前模型快照传窗口并明确禁止自动改写，`/model` 切换不携带旧窗口、切回才恢复。
        两端已删除 Context 私有 import/dependency/alias、`context-config.ts`、静态配置/生命周期/提示词标志和
        `blob_read` fallback，只合并 catalog/run contribution；owner 单测与真实 Host/CLI Wire 覆盖已知/
        未知/损坏窗口、自动压缩开关、假定值来源以及模型切换。Core compaction/spill/event、App 用量展示与
        平台历史测试引用仍待迁出，因此 6.6 保持未完成。
  - [x] 专家白名单中的 `blob_read` 已迁回 Context owner：run contribution 通过通用
        `optionalExpertToolNames` 追加工具，Core 删除 `CONTEXT_TOOL_NAMES` / `ContextToolName` 与专用豁免，
        只合并平台无关的可选工具表。真实 Host/CLI catalog Wire 均验证 owner 存在时有、空 catalog 缺席时无；
        删除 owner 声明后精确 1 条变红，Core 静态门禁阻止旧特判回流。Context 当前为 pinned capability，
        因此反向验收使用真实缺席而不伪造可停用语义。Core 的 Context 专用拦截器座次/回放投影与 App
        用量、压力和诊断展示仍待迁出，因此 6.6 保持未完成。
  - [x] 三种冻结 compaction 事件的回放字段解释已迁回 Context owner：Core 只保留领域无关的 projector/fold
        契约与输出校验，不保存原生事件 owner 的进程全局状态；Runtime 从当前 Host 的 contribution registry
        捕获一次 fold 使用的不可变 generation snapshot，按完整活动插件 identity 与 manifest 声明对账，
        同 id 双活动 generation 或同 event 双 owner 均 fail closed。Host 每次 `sessionReplay` 只把该 snapshot
        交给 fold，空 catalog Host 不会观察到同进程另一 runtime 的 owner。Context 完整声明并注册
        summary/started/finished 三份 projector，Core 删除三条事件 switch；真实 Host Wire 验证 active、撤销及
        同进程空 catalog 隔离。Core 先把 owner 输出深复制为平台快照，再按全部公开 kind 的字段白名单构造
        新 DTO；私有字段、原数组/record/嵌套对象与 getter/Proxy 不会穿过 RPC。`seq`/`at`/`durationMs`
        仍按 own key 拒绝，非法输出安全降级且平台信封最后覆盖。切断 Host snapshot 后目标 Wire精确红 1 条；
        移除信封字段拒绝、绕过字段白名单、绕过深快照后 Core 各有目标用例精确红 1 条，均逐字节恢复。
        此切片仍保留 App 依赖的
        `compaction-summary`/`compaction-lock` 联合，不宣称通用展示 descriptor 已完成；installed manifest 对
        冻结 native event 的自报声明仍非签名 ownership proof，3.11b/e 与诊断切片 B2/E 保持未完成，因此
        6.6 继续保持未完成。
- [ ] 6.7 对每个迁移执行 Red → Green → Refactor → Wire，并完成等价性与禁用回收验证。

## 7. 其余内置插件迁移

- [ ] 7.1 迁移 `@topos/plugin-artifact`。
  - [x] 八个 `library.*` 操作已迁入 Artifact manifest `controls` 与插件 control 贡献；App 按 manifest
        动态发现 owner 并只走 `plugin.call`。Host 删除 legacy `library.*` 路由、`library-control.ts`、
        `library-rpc.ts`、`library-thumbnail.ts` 与 node 子入口 alias，旧 raw method 统一返回
        `UNKNOWN_METHOD`；停用 owner、未声明 control 与真实处理错误保留通用错误 identity。Core
        artifact/library 类型与 scope path、Host external-agent 文件集成、App 卡片/页面/DTO、
        CLI 事件展示、四工具 legacy v1 fallback、平台测试与裸包 alias 仍待迁出，因此 7.1
        保持未完成。
  - [x] `artifact` 与 `library` 顶层命令已迁入 Artifact manifest `cliCommands` 与插件
        `cli-command` 贡献；argv、帮助、行为、格式化及工作区资源所有权均由 owner 实现。CLI 删除
        静态参数、分派、帮助、命令实现与领域行为测试，冻结产物事件只保留中性事实展示，不再给出
        可能失效的命令指引。真实 catalog Wire 覆盖启用、缺席、停用、激活失败与命令执行；owner
        行为用例守住 tombstone、筛选、跨工作区来源与资源关闭。Core artifact/library 类型与 scope path、
        Host external-agent 文件集成、App 卡片/页面/DTO、CLI 事件展示、四工具 legacy v1 fallback、
        平台测试与裸包 alias 仍待迁出，因此 7.1 保持未完成。
  - [x] Artifact 四件工具的新调用展示已由 owner manifest 的完整 descriptor 统一声明；真实 Host Wire 以
        `artifact_search` 调用验证 live/persisted receipt、runtime 撤销、replay/App/UI identity。无 receipt 的
        旧裸 v1 记录仍保留四项 legacy fallback；Core artifact/library 类型与 scope path、Host external-agent
        文件集成、App 卡片/页面/DTO、CLI 事件展示、平台测试与裸包 alias 仍待迁出，因此 3.11d、
        4.6a、4.6b、7.1 与 9.2 均保持未完成。
  - [x] Artifact manifest 新增 `artifact-runtime` run contribution；同一 owner 的 prompt contribution
        声明 `artifacts` 动态标志，运行贡献原子物化缺省配置、标志和 `artifact_publish` / `artifact_draft`
        两件专家可选工具。Host/CLI 删除静态配置口袋、工具 fallback 与提示词标志，Host 专家缺省也不再
        import Artifact。真实 registry Wire 覆盖启用、撤销和无静态复活；删除 prompt 声明后精确以
        `PLUGIN_RUN_PROMPT_FLAG_UNDECLARED` 变红。Host external-agent 文件集成、App/CLI 展示与 Core
        冻结协议兼容仍待迁出，因此 7.1 保持未完成。
  - [x] Artifact 的 `out` / `drafts` 派生运行落点已由 owner 在通用 `platformNeeds`
        中声明；plugin-runtime 只按最终启用 owner 校验、归一与去重工作区相对目录，Host/CLI
        只物化通用的双档绝对写根；只读派生运行只得到 owner 落点，workspace-write 才另得平台缺省根。
        Subagent/Team 独立决定是否需要派生根，Artifact 缺席时不再静态创建落点。Core 不再保存目录常量
        或提示词语义。静态既存的越界或同级改指软链在逐段创建前即被拒绝；若父段在校验与单段 `mkdir`
        之间被并发替换，越界根不会发布，本次新建且仍为空的目录会按 canonical 路径尽力回滚，但纯 Node
        文件系统 API 不保证工作区外绝无短暂或残留的空目录副作用。缺失工作区不发布不存在的 bind source。
        创建阶段冻结的 workspace 与 owner 落点 canonical identity 会沿 Host/CLI、Subagent/Team 传到最终
        策略；策略组装会再次核对，Bash 在每次交给 `sandbox.confine` 前重验，Write/Edit 在每次调用时
        重新解析目标。上述检查使已观察到的换链 fail-closed，但不宣称消除 `confine` 与进程启动或路径校验
        与最终 I/O 之间需要目录句柄才能原子闭合的系统级竞态。两个组合根的真实官方 catalog Wire 覆盖
        required/landing 四象限与真实只读 child：owner 落点可写、未声明同级文件拒绝。静态嵌套软链、
        创建阶段并发换链、策略组装时 identity 漂移、策略组装后 Bash 换链和 Write 调用前换链均有分层
        用例；AST 所有权门禁恢复真实常量或副作用 import 时精确变红。Host/CLI 的 Artifact 目录常量、
        直接 import 与旧聚合函数已归零。
        Core 冻结协议、Host external-agent 文件集成与 App/CLI 展示仍待迁出，因此 7.1 保持未完成。
  - [x] Artifact 资料库索引目录已由 owner 从通用 `workspace.scope.dir` / workspace layout `dir`
        自行派生；Core 删除 `WorkspacePaths.library` 与布局构造分支，不再保存 `library` 命名空间。
        真实 Host catalog Wire 验证空 catalog 不提供工具/control 且不建目录、active owner 经真实
        `artifact_publish` 写入并可检索、runtime 撤销后新工作区不静态复活且既有索引不被删除。
        临时恢复 Core 字段后 AST ownership 门禁精确红 1 条；把 owner 目录名改为 `libraries` 后
        active Wire 精确红 1 条，两处均以 SHA-256 确认逐字节恢复。Core 冻结 v1.6 Artifact
        AgentEvent 类型/codec、Host external-agent 文件集成与 App/CLI presentation 仍待迁出，因此
        7.1 保持未完成。
- [x] 7.2 迁移 `@topos/plugin-skill`。
  - [x] CLI 的 `skill list/add/remove` 已由插件 manifest 与 `cli-command` 贡献拥有；CLI 参数联合、分派分支、帮助文案和实现文件已删除。真实 catalog 纵切 2 条通过；把贡献类型改坏并重建后纵切红 1 条，逐字节恢复后转绿。其余 host/app/CLI 运行装配与界面仍待迁出，因此本项保持未完成。
  - [x] Skill 的标准运行装配已改由目录贡献自给：工具贡献不再要求组合根注入 `SKILL_CONFIG_KEY`，动态提示词变量和命令名称保留由通用物化器按工作区合并，安装后的目录刷新走通用平台资源。CLI 已删除 Skill 工具、提示词、变量、三层来源与 `TOPOS_SKILL_INSTALL` 接线；Host 已删除 `skill_install` 构造与同名环境开关。官方插件验收 25 文件 125 条、Host 282 文件 1630 条通过。Host 的专家包技能叠加、控制面与 App 页面仍待物理迁出。
  - [x] Skill 自检已改为 manifest `diagnostics` + runtime `diagnostic` 贡献：Skill 自己打开目标工作区并列三层来源；运行时逐项隔离异常；`@topos/doctor`、CLI、Host 与 App 只传递和渲染通用诊断结果。原 `SkillFacts`、`probeSkills` 及 CLI/Host 的 `workspaceSkillSource` 自检接线已删除。Host 控制面与 App 技能页面仍待迁出。
  - [x] Skill 安装的 `skill.install-archive` / `skill.install-dir` 已迁入插件 `control` 贡献；App 按 manifest 动态发现所有者并只走 `plugin.call`，Host 的两条专用路由、实现文件和专用行为测试已删除。
  - [x] Skill 资产管理的 `skill.list` / `skill.avatar` / `skill.read` / `skill.write` / `skill.remove` 已迁入插件 `control` 贡献；三层来源、展示元数据、头像读取与受管目录删除规则都由插件兑现，App 不保存官方插件 id，只按 manifest 找所有者。Host 已删除技能清单、展示、读写、删除的专用实现与路由，真实 catalog 验收同时守住 `plugin.call` 正路和旧方法 `-32601`。变异检验把 `skill.list` 注册名改坏后 2 条用例变红，已逐字节还原。
  - [x] `skill.dormant` 与专家包到命名空间技能贡献的转换已迁入 Skill 插件；通用 Node 插件 API 只提供「当前进程已授信专家包」只读端口，Host 不再实现或注册任何 Skill 休眠查询，App 仍按 manifest 动态发现所有者。真实 catalog 验收守住插件正路、Host 旧方法 `-32601` 与随仓专家技能，插件单测守住 manifest 之外目录不得混入。把注册名改坏后 2 条用例变红，已还原。专家包技能的运行装配与整页 surface 仍待迁出。
  - [x] 专家包技能的运行装配已迁入 manifest `runs` + runtime `run` 贡献：平台只下发工作区、已授信专家包和当前选中包标识，Skill 插件原子产出自己的配置口袋与名称索引；Host 已删除 `SkillSource`、`SKILL_CONFIG_KEY`、来源叠加、提示词变量/标志和工具构造 import。端到端用例守住「未召唤不出现、召唤后只出现清单声明技能」。变异检验把 `run` 种类改坏后所有权与端到端各红 1 条，已逐字节还原。整页 surface 与 Host 其余 Skill 辅助路径仍待迁出，因此 7.2 保持未完成。
  - [x] 斜杠命令的进程级技能保留名已迁入通用 `app-action.reservedProcessCommandNames` 贡献；Skill 插件自己读取用户级与预制来源，Host 只按激活所有者物化字符串集合，已删除 `createUserSkills` / `createPresetSkills` 与目录层级知识。工作区级名称继续走既有通用物化器。变异检验把保留名改成空表后 Host 冲突纵切红 1 条，已还原。Host 的外部输入技能引用、召唤展示与整页 surface 仍待迁出。
  - [x] 外部运行时输入改写已迁入 manifest `inputTransforms` + runtime 串行转换贡献：Skill 自己解析 `@skill{…}`、校验三层来源并给出正文路径，External Agent 自己把 Agent mention 降为外部可读标签；Host 删除 `external-skill-references.ts`，只保留「插件转换后再做平台文件副本」的顺序与快照语义。变异检验把 Skill 贡献种类改坏后所有权与外部输入纵切各红 1 条，已还原。召唤展示与整页 surface 仍待迁出。
  - [x] 专家包的目录附加字段已改为 manifest `expertPackageProjections` + runtime 通用合并贡献：Skill 自己把清单里的目录投影成带命名空间的 `skills` 字段，Host 删除 `namespacedSkillName` / `skillNameOf` 接线，`SummonListing` 不再声明或给非专家包来源伪造 Skill 字段；字段冲突 fail-closed。真实发行 catalog 的召唤纵切 8 条通过。变异检验把贡献种类改坏后 Skill 所有权用例红 1 条、真实 catalog 在激活阶段失败，已逐字节还原。App 对该字段的解析与整页 surface 仍待迁出，因此 7.2 保持未完成。
  - [x] Host 中四份 Skill/跨插件行为测试已原样迁入 `@topos/plugin-acceptance`，Host 的 Skill devDependency、Vitest alias、源码别名断言与包名注释均删除；默认测试 catalog 改从唯一发行策略的 desktop profile 投影，不再维护 13 项官方插件目录副本。迁入用例 17/17、Host catalog/control 定向 27/27 通过；向 Host 夹具临时塞回 Skill 包名后零侵入门禁精确红 1 条并点名文件，已还原。App 整页 surface、Host 的 Skill 领域字节与 core 冻结协议兼容面仍待迁出，因此 7.2 保持未完成。
  - [x] CLI 已接入通用 `run` 贡献物化：组合根只转交工作区与已授信专家包，插件原子返回配置口袋和提示词变量；CLI 不再单独走旧 `prompt` 变量物化路径。此项修复了 Skill `skillRoster` 缺失导致模型请求前失败的真实断点。独立验收 80 个套件、146 条全部通过；临时切断 `run` 物化后能力纵切 12 条中 8 条精确变红，已逐字节恢复。App 整页 surface、Host 的 Skill 领域字节与 core 冻结协议兼容面仍待迁出，因此 7.2 保持未完成。
  - [x] Skill 整页 surface 的 UX 前置基线已归档为 S-SKILL-01 v1：复用既有已确认目录设计，明确入口、搜索/筛选、详情、安装、删除、加入新任务、加载/失败/停用、亮暗主题、390px、键盘与减少动态效果；图片与 spec 单独提交后再进入实现。
  - [x] Skill route 的背景与页边距修订已归档为 S-SKILL-02 v2：继续复用 S-SKILL-01 的四列目录，iframe 根透明，宿主作为工作面与页边距的唯一来源，亮暗由 `appearance.tokens` 决定；亮暗初稿、可编辑 HTML 与 spec 先于实现单独提交。
  - [x] 按 S-SKILL-02 修复 Skill surface 的外观握手、Ant Design 主题和重复页边距：首次渲染前读取 `appearance.tokens`，文档根与 `ConfigProvider` 使用同一档位，iframe 根透明且任意响应式档位不再叠加页面级横向 padding。包内 33 套件 225 条、类型检查、lint、Vite 构建与 Impeccable 布局审计通过；把根 padding 改回 `0 20px` 时精确红 1 条，已还原。
  - [ ] 补录 S-SKILL-02 的真实桌面亮暗、390px、加载/空态/失败态实现对照；UX 状态在用户确认前保持“待确认”。
  - [x] Skill 插件已声明并构建独立 `skills` route surface：目录、来源筛选、工作区切换、头像、正文读写、删除、压缩包安装与规范化技能引用均由插件自己的 browser/service/UI 实现，只调用通用 `workspace.*`、`composer.insertText` 与声明过的 `control.call`。插件全量 31 套件、198 条通过，类型检查、lint、Vite 构建和 UI 机械检测通过。App 旧页签与旧用例的物理删除正在进行，7.2 保持未完成。
  - [x] Skill 已完成五平台物理归零：App 删除旧目录、安装、头像、休眠发现、斜杠兼容与状态投影；Core 删除工具类别、专家默认工具、观测统计和领域协议联合中的 Skill 所有权，改由插件运行贡献声明可选专家工具；Host/CLI 只消费通用运行物化与命令保留表，CLI 删除静态包依赖；Desktop 删除专用打包断言。manifest 派生所有权门禁覆盖五平台整棵文本树，临时向 App 注入包名后精确报告 1 个文件/1 个标识，逐字节恢复后通过。插件全量 31 套件 200 条、App 定向 15 套件 115 条、Core 47 条、Host 9 条、CLI 31 条及六包类型/lint 均通过。
- [x] 7.3 迁移 `@topos/plugin-app-theme`。
- [x] 7.4 迁移 `@topos/plugin-image-understanding`。
  - [x] 图像理解向 Wiki owner 的可选槽贡献已改为 manifest-only：插件从自身唯一
        `consumedSlots` 声明解析 slot id，非法或多项声明在任何注册前 fail closed；生产代码、npm
        依赖、TS/Vitest alias 均不再认识 Wiki。包内边界测试与真实发行 catalog Wire 分别守住静态
        零依赖和实际注册；owner 缺席时 catalog 按既有契约报告
        `degraded / PLUGIN_OPTIONAL_DEPENDENCY_MISSING`，但 `image_describe` 贡献仍激活，不进入硬运行依赖。
- [x] 7.5 迁移 `@topos/plugin-image-generation`。
- [x] 7.6 迁移 `@topos/plugin-mcp`。
  - [x] MCP 服务整页 route surface 的 UX 前置基线已归档为 S-MCP-01 v1：保持目录、搜索、添加、导入、编辑、测试后启用、查看工具、取消与凭据不回显的既有顺序，覆盖亮暗主题、390px、长文本、键盘、加载/空态/失败/停用、三帧反馈和减少动态效果；三张图片、可编辑 HTML 与 spec 先于实现单独提交。
  - [x] MCP route 的背景与页边距修订已归档为 S-MCP-02 v2：iframe 根面透明，宿主作为工作面与页边距的唯一来源，亮暗由 `appearance.tokens` 决定；亮暗初稿、可编辑 HTML 与 spec 先于实现单独提交。
  - [x] 按 S-MCP-02 修复 MCP surface 的外观握手、Ant Design 主题和重复页边距：route 与配置请求 surface 共用平台外观和 `@topos/ui` 的 Ant Design 主题，根面透明，route 不再重复提供页面 padding；4 条定向用例、全包测试、类型、lint、surface 构建与 Impeccable 布局机检通过。将 route padding 故意改回 `0 20px` 后精确红 1 条，已逐字节还原。亮暗初稿已对照，状态仍为待确认。
  - [x] MCP CLI 命令的清单、参数解析、配置管理、秘密输入、连接测试和退出码已迁回插件自有 `cli-command:mcp` 贡献；CLI 删除 `McpArgs` 联合、解析/分派分支、帮助正文和两份实现文件，只增加身份无关的可选 TTY/stdin/secret 输入端口。原 20 条命令用例迁入插件并扩为 21 条；真实发行目录纵切 2 条通过。把运行时注册名改坏后纵切精确红 1 条，逐字节恢复后转绿。CLI 的 MCP 动态工具运行装配仍待迁出，因此 7.6 保持未完成。
  - [x] MCP 的 12 个管理 control 已全部迁回插件：配置读写/导入/脱敏、测试后启用、连接会话代际、提供方解析、凭据清理及连接器接入状态同处一个插件闭包；App 只按 manifest 动态发现所有者并走 `plugin.call`，Host 不再注册任何 `mcp.*` 专用 RPC。通用 control 上下文只增加身份无关的当前工作区、进程环境、能力启停与扩展槽端口。真实发行目录 Wire 覆盖清单、写入落盘和扩展槽目录；把 `mcp.upsert` 声明改坏后官方目录激活精确失败，已还原。旧 Host 实现与测试文件仍待物理删除，因此 7.6 保持未完成。
  - [x] 新增领域无关的运行附件协议：`run` 贡献可在组合根完成基础 AgentConfig 后顺序变换配置，并在成功、失败和中止路径逆序释放；平台不解释附件字段。MCP 插件用它自行打开运行时、注入工具/收尾器/边界、迁移旧工作区授权并发出诊断。CLI 已删除 MCP 包依赖、Vitest alias、环境键、运行体 import 和全部专用装配，源码文本扫描只剩零项；依赖与领域边界门禁、40 条运行回归、插件四层作用域 Wire 及 runtime 顺序/逆序用例通过。Host 主模型运行也已切到同一附件协议，但配置提示、旧授权兼容池、连接器宿主状态及遗留文件仍待迁出，因此 7.6 保持未完成。
  - [x] MCP 的运行前配置等待已迁入同一个 `run` 贡献：Node API 与 runtime 只新增身份无关的轻量规划/预算外等待协议，Host 只负责取消、挂起请求与原输入重排队。MCP 插件自行读取专家服务需求、探测工具、生成配置请求并保存会话级已处理标记。旧 Host 配置驱动、控制面、连接器注册表/会话/接入状态、工作区授权池、安全事件及对应领域测试已物理删除；真实官方插件目录纵切证明等待不占预算、配置后原输入只执行一次、跳过按会话记忆、停止与宿主关闭均不能恢复。Host `src/` 对 MCP 包名、术语与旧注册字段的字节扫描为零，运行时依赖也已移除。变异检验令准备贡献永不返回等待计划后，4 条官方纵切中 3 条变红，已逐字节还原。Core 的专家需求/InputRequest 领域字段、App 配置卡与 MCP 页面仍待迁出，因此 7.6 保持未完成。
  - [x] Core 的 MCP 专家需求与输入请求领域字段已删除：专家清单只保留递归冻结、按插件命名空间组织的 `extensions` 口袋，输入请求只携带 `pluginId + surfaceId + payload` 的不透明路由信封，协议次版本升至 v1.35。MCP 插件自行严格校验服务标识、工具命名空间、重复项与禁止执行字段；六份内置专家资产迁入 `@topos/plugin-mcp` 命名空间。core 对 `McpServiceRequirement` / `mcpServices` 的扫描归零；切断插件命名空间读取后 16 条定向用例中 12 条变红，已逐字节还原。App 目前只完成新信封兼容，配置卡与 MCP 页面仍待物理迁出，因此 7.6 保持未完成。
  - [x] 旧内核插件清单的 `registers.mcpConnectors` 专用注册面已从 core 类型、解析、授信账本、CLI 确认卡和 App 确认卡整条删除；外部工具连接器只能经统一插件贡献协议注册。清单遇到旧字段 fail-closed，不把已退役能力静默吞掉；Red 阶段三条清单用例同时捕获默认空字段、快照与拒绝行为，Green 后 core/CLI/App 定向 101 条通过。MCP 整页与任务内配置 surface 仍待迁出，因此 7.6 保持未完成。
  - [x] Host 最后两条仅测试期的 MCP 依赖已拆除：MCP 与子代理/团队的派生运行共享纵切迁入官方插件验收包；系统配置并发用例改为通用插件扩展口袋，不再借 MCP 证明 core 的写锁。Host 删除 devDependency 与 Vitest alias 后，源码、测试、运行依赖和开发依赖对 MCP 包均为零。MCP 整页与任务内配置 surface 仍待迁出，因此 7.6 保持未完成。
  - [x] MCP 已完成五平台物理归零：服务配置、连接会话、动态工具展示描述、运行附件、配置等待、控制面、隔离 surface 与 CLI 命令全部归所有者插件；Core/Host/CLI/App/UI 的通用协议测试改用中性夹具，Host 删除最后一份专用源码扫描。manifest 派生所有权门禁接管五平台整树，仅保留外部 Agent 第三方命令行协议里的 `--mcp-config`、`mcp_servers` 与原始 `mcp__` 事件兼容。向 App/UI 注回动态工具前缀、向 Core 注回插件包名时，门禁均精确变红并逐字节恢复。
- [x] 7.7 迁移 `@topos/plugin-wiki`。
- [x] 7.8 迁移 `@topos/plugin-automation`。
  - [x] Automation 诊断导出 settings surface 的 UX 前置基线已归档为 S-AUTOMATION-01 v1：保持既有说明、选择、筛选、分组、取消、结果与失败顺序，覆盖平台诊断共存、亮暗主题、390px、键盘、三帧反馈、减少动态效果与通用失败隔离；图片、可编辑 HTML 与 spec 单独提交后再进入实现。
  - [x] Automation 诊断导出已迁入第二个隔离 `settings` surface：通用清单新增 `settingsPlacement: diagnostics`，App 只枚举并托管 iframe，删除 Automation 组件/type import/动态 import；清单、导出与揭示均由插件自有 control 经带会话令牌的 `plugin.call` 执行，旧 Host 专用路由已从生产控制表撤下。双 HTML 构建、四包类型检查、三包 lint、目录放置与 control 传输用例已覆盖；变异检验反转放置判据与破坏 control 方法名时各精确红 1 条，均已逐字节还原。Host 中其余 Automation 调度组合与旧诊断兼容源码仍待后续物理删除，因此 7.8 保持未完成。
  - [x] Host 的 Automation 诊断兼容实现已物理删除：RPC 分派、插件包装器、bundle/export/targets/tool-failures 六份领域源码不再留在组合根；原 Host 行为用例迁入 `@topos/plugin-acceptance`，以真实 Host 平台端口验收插件自有导出与目标收集。Host 仅保留被通用 `plugin-platform` 消费的会话索引适配器。迁入用例 44 条通过；临时切断任务与自动化会话的关联后精确红 1 条，已逐字节还原。其余 Automation 调度组合仍待迁出，因此 7.8 保持未完成。
  - [x] Host 运行装配已删除 Automation 的配置口袋、提示词 flag、工具扩展和 `WiringFacts.automation` 特例：插件目录的 prompt/tool 贡献与插件自有默认心跳探针成为唯一模型接线，能力停用仍由通用 enabled plugin id 集合裁决。真实模型 Wire 4 条通过；临时切断通用 catalog 工具消费后 3 条变红，已逐字节还原。Host 中其余调度循环与 control 过渡状态仍待迁出，因此 7.8 保持未完成。
  - [x] Automation 的九个 control 已全部改用 `topos.platform-control.v1` 标准上下文：运行时、用户、进程号、诊断索引与 agent 的预授权/专家选择均经领域无关的 Node API 端口取得，control 不再接收 `ToposHost`。真实发行目录的 `plugin.call` Wire 覆盖保存、读取、列出、旧路由拒绝与后台状态；该 Wire 还抓出发行目录插件与宿主静态依赖是两个模块实例，进程态已改为插件私有 `Symbol.for` 注册表，不再依赖模块局部 `WeakMap` 的偶然单例。将共享键临时退回模块局部 `Symbol` 后 Wire 精确红 1 条，已逐字节还原。Host 中调度循环、手动运行和结局监听仍是过渡装配，7.8 保持未完成。
  - [x] Automation 派发器已从宿主形状切到标准 `PluginAgentAccess`：创建会话、选择专家、提交、预授权和交付输入标识均只经 `topos.platform-control.v1` 注入的领域无关端口，结局监听信封也改用 Node API 公共类型；Host 只把通用平台上下文交给插件，不再作为 Automation 运行接口传入。插件侧边界用例与 Host 真实 Wire 覆盖标准端口映射、预授权、无人值守、子代理及结果回传；临时切断 Host 的通用 agent 端口后派发 Wire 精确红 9 条，已逐字节还原。Host 中调度循环、手动运行和结局监听的生命周期装配仍待迁出，因此 7.8 保持未完成。
  - [x] 通用 `background-service` 契约已支持异步启动：Host 等待启动结果后再启停/收场，异步拒绝按插件隔离并留痕，启动途中停用或关闭会在句柄落地后立即回收，不再把 Promise 误当服务句柄。10 条生命周期用例覆盖同步兼容、异步成功/失败、停用竞态、占用与幂等关闭；临时删除关闭前的启动等待后竞态用例精确红 1 条，已逐字节还原。这为 Automation 自己接管停机读取和调度器启动扫清契约障碍，但 daemon 生命周期端口与物理迁移仍待完成，7.8 保持未完成。
  - [x] Automation 调度健康探针工厂及异常降级已从 Host 迁回插件：Host 健康层只保留 core 健康读取与自身 pid 判据，四档翻译、探针类型和失败常量均由插件拥有；组合根只传入通用健康读方。插件 13 条健康用例与 Host 4 条 pid/读判用例通过；临时破坏失败常量的对象复用后精确红 1 条，已逐字节还原。Host 中调度循环、手动运行和结局监听的生命周期装配仍待迁出，因此 7.8 保持未完成。
  - [x] Automation 派发器、手动运行与结局监听已由真实 `background-service` 贡献统一拥有：插件启停会同时装入/撤销三者，Host 不再创建或关闭这些领域对象；调度循环在迁移完成前只按拍读取插件当前提供的派发函数。该 Wire 同时暴露并修复了通用后台服务在 Host 字段赋值前同步启动、贡献反向订阅时读到半成品宿主的初始化缺陷，现改为先创建控制器、挂入 Host、再幂等启动。插件 2 条生命周期用例、Host 11 条通用后台服务用例及真实目录手动运行 Wire 通过；临时删除结局退订后精确红 1 条，已逐字节还原。调度循环、调度健康文件与停机读数仍待整体迁入插件，因此 7.8 保持未完成。
  - [x] 缺省调度节拍已从 Host 公共 API 迁回 Automation：`AUTOMATION_SCHEDULE_TICK_MS` 与循环同包，`ScheduleLoopOptions.tickIntervalMs` 只保留为测试和宿主覆盖入口；Host 不再定义或转出插件领域常量，仅在尚未拆除的旧 daemon 心跳字段上暂时消费它。缺省值行为用例通过；临时把 30 秒改为 31 秒后精确红 1 条，已逐字节还原。core 心跳中的调度字段与 Host 循环本体仍待迁出，因此 7.8 保持未完成。
  - [x] Automation 已建立用户级独立调度健康记录：路径、codec、三轮停滞判据、原子写入、轮次推进与终局状态均归插件所有；Host 过渡接线在每轮完成时双写插件记录与旧 core 心跳，收场按逆序先停循环再关闭插件记录。插件 4 条行为用例、Host 7 条真实 Wire、两包类型与 lint 通过；把三轮阈值改成四轮时精确红 1 条并已还原。Automation 探针尚未切读新记录，core 旧调度字段也尚未删除，因此 7.8 保持未完成。
  - [x] Automation 调度状态探针已切读插件自有记录：通用 daemon 健康只提供进程存活、心跳与监管事实，插件独立合并调度记录并拥有六档判据；迁移期明确忽略 core 旧 `schedule-stale`，从而证明用户可见状态不再受旧 `lastScheduledEpochMs` 左右。缺失、损坏、终局与三轮停滞均有插件测试，Host 调度/RPC 51 条真实回归通过；临时恢复旧字段优先级后精确红 1 条并已还原。core 旧字段和 Host 双写仍待下一步删除，因此 7.8 保持未完成。
  - [x] core 进程健康协议已删除 `lastScheduledEpochMs`、`scheduleIntervalMs`、`schedule-stale` 与 `MISSED_TICKS_BEFORE_STALE`，Host 心跳控制器同步删除 `markScheduled`，调度循环只推进插件记录；旧 v1 心跳里多出的调度字段仍可被新解析器忽略，但不会再投影进 core 类型。CLI `daemon status` 只报告通用进程/心跳健康，Automation 六档状态继续由插件探针报告。core 24 条、Automation 122 条、Host 88 条、CLI 32 条相关回归及四包类型/lint 通过；临时拒绝旧字段时兼容用例精确红 1 条并已还原。Host 调度循环本体尚未迁入 background contribution，因此 7.8 保持未完成。
  - [x] Automation 调度循环、派发、结局监听、手动运行与调度健康写方已由同一个进程级 `background-service` 贡献完整拥有：Host 删除循环、插件 store/dispatch import、每拍能力探针以及 `scheduleTimer` / `scheduleIntervalMs` 测试注入口，只经通用后台服务生命周期启停贡献；单实例锁继续由 Host 进程生命周期持有，不泄漏为插件专用 API。插件后台贡献在循环构造失败时会逆序回滚已注册对象，正常关闭先停表并等待在飞派发，再撤销记录与端口。Automation 全量 48 份 612 条、Host 全量 266 份 1486 条及两包类型/lint、Automation build 通过；临时切断 `close()` 的停表动作后生命周期用例精确红 1 条并已逐字节还原。停机读数与状态探针的过渡装配仍待迁出，因此 7.8 保持未完成。
  - [x] Automation 停机读数与调度状态探针已并入同一后台贡献：贡献在 Host 通用心跳启动前自行捕获上一轮终点，并用 core 通用进程健康协议与插件调度记录组装状态；整个启动阶段统一逆序回滚，关闭或任一启动步骤失败都会撤销已经装入的进程态对象。Host `main.ts` 不再 import、创建、注册或撤销任何 Automation 对象，旧 Host 专用 Wire 用例删除，真实发行目录 Wire 继续从插件贡献验证状态；`@topos/plugin-automation` 同步退出 Host 运行时依赖，只暂留为尚待迁出的兼容测试开发依赖。Automation 全量 48 份 613 条、Host 全量 264 份 1483 条、两包类型/lint 与 build 通过；临时切断上一轮停机读数后精确红 1 条，临时切断状态探针回滚后精确红 2 条，均已逐字节还原。Host 其他文件中的 Automation 兼容测试/适配器仍待按边界清单继续迁出，因此 7.8 保持未完成。
  - [x] Host 的 Automation 测试所有权已拆净：会话键、循环 store 与结局监听 3 份纯插件行为用例（21 条）迁回插件包，派发、手动运行、预批准、无人值守审批、子代理派发与 control 6 份真宿主纵切（72 条）迁入 `@topos/plugin-acceptance`；Host 删除整棵 `test/automation`、Automation devDependency 与全部 Vitest alias，源码、测试、清单和测试配置中的插件包名扫描归零。验收包旧心跳夹具同步改写为 core 通用进程心跳 + 插件自有调度进度，不再伪造已删除的 core 字段。Automation 全量 51 份 634 条、Host 全量 255 份 1390 条、Acceptance 全量 38 份 265 条及三包类型/lint 通过；向 Host 临时塞回 Automation 包名后零侵入门禁精确红 1 条并已还原。core/app/CLI 的剩余静态领域边界仍待迁出，因此 7.8 保持未完成。
  - [x] App 的 Automation 测试所有权已拆净：纯 Surface 行为回插件包，App↔插件平台纵切进 `@topos/plugin-acceptance`，App 只保留合成插件的目录与隔离路由测试；专用预览、别名、依赖、路由和旧诊断导出测试全部删除。App 整棵文本树不再静态点名插件包，Automation 全量 55 份 686 条、Acceptance 全量 42 份 299 条、App 迁移定向 32 条及三包类型/lint 通过；包名变异精确红 1 条并已还原。
  - [x] Automation 已进入全平台零侵入门禁：清除 core、host、app、cli、desktop 中插件包名、ID、标题、旧路径、产品专用夹具与历史设计引用；预批准、后台会话、后台作业和守护进程生命周期统一改用领域无关术语，App 队列不再硬编码具体插件页面。隔离 Surface 后失效的跨文档窗口控件约定同时删除；插件自己的诊断揭示进程补上 `windowsHide`。Automation 全量 55 份 685 条、Host 定向 140 条、App 受影响定向 193 条与单项复验、CLI 32 条、所有权门禁 2 条及相关包类型/lint 通过；向 App 临时塞回插件 ID 后门禁精确红 1 条并已还原。core 全量仅暴露该 `windowsHide` 漏项，修复后对应门禁 2 条通过；App 另外 3 条主线路由夹具漂移与本批无关，未混入修复。
- [x] 7.9 迁移 `@topos/plugin-assistant-channels`。
  - [x] 消息通道整页 route 与固定会话 conversation-overlay 的 UX 前置基线已归档为 S-CHANNEL-01 v1：保持既有通道卡片、连接/打开/设置、通道投递、任务工作区与权限设置的操作顺序，覆盖亮暗主题、390px、键盘、三帧反馈、减少动态效果与平台通用降级；同时裁决打开固定会话只新增身份无关且校验归属的 `conversation.open`，图片、可编辑 HTML 与 spec 先于实现单独提交。
  - [x] 固定会话的标题、图标、置顶与待确认通知策略已迁入 manifest `sessionProjections` + runtime 通用物化贡献；Host 删除专用 `assistantSessionNames`，App 删除 `connector-` 前缀判断及 `assistantName` / `assistantIcon` DTO，只消费闭合 `presentation`。随机前缀与任意绑定标识用例证明不再猜测标识，运行时冲突 fail-closed，Host 列表与首次信封 Wire 通过。连接器页面 DTO、Host 生命周期/RPC 与提交策略仍待迁出，因此本项保持未完成。
  - [x] 助理档案存储、旧连接迁移与路由投影实现及 6 份行为用例已从 Host 物理迁入消息通道插件；插件会话展示与连接器引擎复用同一存储算法。Host 当前仍通过插件公开 API 过渡调用，后续由 session policy/control/background contributions 替代后删除这些 import，因此本项保持未完成。
  - [x] 固定会话提交策略实现已从 Host 物理迁入插件，函数只依赖插件自有 DocStore、用户标识和通用会话工作区查询；沙箱、模型、停用与工作区漂移判定不再依赖 `ToposHost`。
  - [x] 新增 manifest `sessionPolicies` 与 runtime 通用策略物化器；消息通道插件声明并注册固定会话策略，Host 提交入口只消费通用贡献，不再 import 插件提交策略。零认领保持调用方请求，多认领 fail-closed；runtime 行为、Host 真接线与断线变异均有用例证明。Host 对插件存储 API 的过渡调用及 connectors 生命周期/RPC 仍待迁出，因此本项保持未完成。
  - [x] `assistant.local` / `assistant.open` 的默认档案创建、并发串行化、已选档案复用、固定会话准备与选择持久化已迁入插件 control；Node API 只新增领域无关的运行时、用户、工作区列举和会话列举/创建端口。App 按 manifest 发现 control 所有者后走 `plugin.call`，Host 删除两个专用方法分支与 `assistants/local.ts`。插件行为、App 传输、Host 通用端口 Wire 及专用 RPC 回退变异均通过；其余助理与连接器控制面仍待迁移。
  - [x] `assistant.list/remove/save` 已迁入同一插件 control：旧通道档案迁移、关联通道删除保护、模型校验、版本冲突及活动会话换工作区保护继续在 `assistantRoutingStore` 事务内完成。通用控制上下文只新增不泄露密钥的模型可用性校验与会话相位读取；App 三项均改走目录驱动的 `plugin.call`，Host 删除 `assistants/rpc.ts` 整文件，原连接器权限继承用例移到连接器测试。助理控制面迁移完成，连接器生命周期与 RPC 仍待迁出。
  - [x] 远程回复的选项解析、迟到回复判定、新任务替换与取消状态机已从 Host `connectors/remote-interaction.ts` 迁入插件；Host 只适配挂起请求查询、作答和取消端口，不向插件暴露队列表。插件行为、Host 19 条集成用例和消息正文断线变异通过；`AgentRequest` 等公共交互类型经 node-api 暴露，插件未新增 core 直接依赖。其余连接器分发与生命周期仍待迁移。
  - [x] 远程提问文案、全部审批原因展开与长任务进度状态机已从 Host `connectors/dispatch.ts` 迁入插件；Host 删除自有通知/进度类型，只消费插件公开端口并保留真实会话转发、完成清理与短任务 Wire。纯行为归插件 8 条用例所有，Host 连接器接线 13 条通过。其余连接器输入物化、运行等待、生命周期与 RPC 仍待迁移。
  - [x] 外部消息正文、附件 blob 读取、工作区上传、`@file` 引用清洗和模型输入信封已迁入插件 `remote-message.ts`；Host 只适配 blob 与上传保存两个 I/O 端口。插件 2 条行为用例与 Host 15 条附件回答/任务提交 Wire 通过。会话结果解析因仍被自动化插件共用，未错误塞入消息通道插件；其所有权随通用平台端口后续收敛。
  - [x] 跨消息通道与自动化共用的会话输入结果解析已从 Host 迁入 `@topos/plugin-node-api`：通用投影只解释用户输入边界、运行结算、最终文本与附件归一化，品牌化失败文案由组合根传入。Host 删除 `inputResult` 及其专属测试，只保留日志读取；node-api 6 条全量用例、Host 两类真实消费者 18 条 Wire 与类型检查通过。
  - [x] 远程运行等待状态机已迁入插件 `remote-run.ts`：`needs-input` 暂停进度、`idle/error` 结算、被新任务替换后的旧回复抑制、异常清理与提问通知撤回均不再由 Host 实现。Host 仅适配状态订阅与输入提交两个端口，`dispatch.ts` 从 298 行降至 231 行；插件 2 条行为用例与 Host 13 条真实接线通过。
  - [x] 远程提问转发与共享会话所有权状态已迁入插件 `remote-question.ts`：binding 记忆、持久路由恢复、活动输入核对、问题投递及发送期间已结束通知清理均由插件持有。Host 仅适配挂起请求、活动输入与状态订阅端口，`dispatch.ts` 从 231 行降至 168 行；插件所有权行为与 Host 13 条共享助理 Wire 通过。
  - [x] 连接器任务分发主流程已迁入插件 `remote-dispatch.ts`：历史结果复用、中断防重、会话确保、助理档案有效性、进度/提问/回答/运行状态机组合均由插件工厂完成。Host `dispatch.ts` 只装配日志、会话、请求、blob 与提交端口，从 168 行降至 69 行；插件 2 条编排行为用例、Host 整个 connectors 目录 50 条 Wire 与类型检查通过。
  - [x] 外发附件的引用校验、10 文件/100 MB 上限、媒体类型识别、提供方能力判定和附件归一化已迁入插件 `outbound-files.ts`；Host `files.ts` 从 85 行降至 37 行，只适配工作区路径、文件系统与 blob 端口。插件 3 条策略用例、Host 10 条真实工具 Wire 与类型检查通过。
  - [x] `connector_send` 的目标选择、当前会话免确认、跨会话确认、附件失败解释、投递与结果回读已迁入插件 `outbound-tool.ts`；通用 Tool/InputResponder 类型经 node-api 暴露，插件未新增 core 直接依赖。Host `tools.ts` 从 157 行降至 30 行，仅适配管理器与文件端口；插件 2 条行为用例、Host 10 条 Wire 与类型检查通过。目录 `tool` contribution 接线仍待运行级管理器资源槽收敛。
  - [x] 9 个 `connector.*` 方法的参数校验、凭据字段过滤、助理路由继承、服务停用判定与测试发送已迁入插件 `connector-control.ts`；Host `rpc.ts` 从 139 行降至 47 行，只适配管理器、工作区/模型校验和启用状态。插件 2 条 control 行为用例、Host 4 条完整 RPC Wire 与类型检查通过。App 与 Host 仍使用旧方法路由，后续接入 manifest `controls` 后删除该过渡入口。
  - [x] 回复入箱协议把引擎已知的 `connection` 交给 `pendingAnswerId`，Host 以 `targetSessionId` 与 binding 的真实关系判定共享固定会话；状态转发读取插件路由存储。Host 源码中的 `assistant-` / `connector-` 会话前缀判定已清零，任意会话标识不再绕过远程提问所有权。生命周期与 RPC 仍待迁出，因此本项保持未完成。
  - [x] Node API 新增领域无关的 `PluginAgentAccess`，把会话状态、提交、输入结果、待处理请求、作答、取消与状态订阅作为受限端口同时注入 background/control；后台上下文同步补齐 runtime、用户、工作区、模型与 extension slots。消息通道后续可在一次 activation 闭包内共享唯一运行时，不再要求 Host 保存 `ConnectorManager`。Host 后台服务与 control 真实接线、12 条用例和两包类型检查通过；异步启动、能力启停及旧 wiring 删除仍待完成。
  - [x] 通用后台服务控制器按启用插件 id 集合停启贡献；capability 切换及 daemon 开放监听前均从同一份状态表投影插件集合，不再要求每个后台插件在 `capability-rpc` 写专用分支。`close()` 支持异步 disposer、逆序等待并返回幂等 Promise，生产 unwind 与测试夹具都在撤销插件/清理数据根前等待。15 条后台/capability 用例、启动接线用例、Host 类型与 lint 通过；消息通道旧专用启动分支尚未删除。
  - [x] 消息通道唯一 `ConnectorManager`、provider 适配、远程 Agent 分发、自动化待投递轮询、九个 control、run 物化和 `connector_send` 已收进一次 activation 闭包；App 九项操作全部按 manifest 发现后走 `plugin.call`。Host 删除 `connectors/{catalog-providers,dispatch,files,plugin-providers,rpc,tools,wiring}.ts`、11 份领域测试、专用启动/能力分支、包依赖与 Vitest alias，整包对消息通道包名、工具名和 control 方法的扫描归零。插件 23 套件 78 条、App 传输 6 条、Host 排除系统 Node 20 无全局 `WebSocket` 的 8 个环境用例文件后 259 套件 1478 条通过；切断后台注册、待投递首轮或让 App 恢复专用 RPC，各有 1 条精确变红并逐字节还原。完整 Host 复扫还暴露 MCP wrapper 曾暗中依赖被删除的消息通道代理来屏蔽 core 私有重绑定符号，现已改成显式转发公开注册面，MCP provider 装载/调用/撤销 16 条回归通过。自动化完整运行 600 条通过，唯一失败为本机 Node 20 不支持 `--experimental-strip-types` 的既有进程锁用例；界面迁移与旧 App 模块删除见下一条。
  - [x] 消息通道 route 与固定会话 conversation-overlay 已迁入插件自构建的两个隔离 HTML 入口；App 删除助理设置页、通道组件、DTO、九项 control 适配器与视觉夹具，只保留 catalog 驱动的通用 surface host。打开固定会话只经严格校验工作区归属的 `conversation.open`；固定会话覆盖层由通用 `conversationVisibility: pinned` 声明筛选。跨插件连接器目录改为 manifest `catalogs` + Node `catalog` 贡献，Host 只做唯一活动所有者与声明/注册对账，App 不再解析连接器 DTO。插件真实双入口构建通过，App/Host/contract/runtime 定向用例与插件全套用例覆盖接线；浏览器闭包及 App 领域字节扫描用于阻止回流。
  - [x] MCP 连接器凭据弹窗正文不再读取宿主根级 `--card` 重画表面，而是透出插件 `ConfigProvider` 已确定的 Modal 容器表面；网易邮箱真实 dev desktop 弹窗复验中标题、正文和操作条恢复为连续白色工作面，遮罩仍覆盖全局。共享骨架回归用例经 Red → Green，并以恢复宿主变量的变异精确杀死 1 条。
  - [x] 最后一段平台静态知识已清零：消息通道 capability key、catalog id 与 provider slot 继续由插件自有 manifest/入口持有，避免改名破坏既有停用偏好与插件间槽契约；App 一级路由改成领域无关的 `plugins`，`catalog.read` 用 `{ kind: 'plugin', id }` 转发任意 manifest 目录，不再特判消息通道；core 旧内核清单、Host/CLI/App 授信夹具、五平台独立 `connectors` 领域键及 App 旧页面符号全部删除。插件 27 份 85 条、三个 provider 共 20 份 73 条、core 4 份 76 条、App 11 份 166 条、CLI 18 条、Host 23 条、contract 2 条及五平台所有权门禁通过，受影响包类型检查通过。把目录转发临时写死后 App Wire 精确红 1 条；向 App 放回旧 `ConnectorsPane` 页面符号后零侵入门禁精确红 1 条；两处均逐字节还原并复验通过。
- [ ] 7.10 迁移 `@topos/plugin-desktop-pet`。
  - [x] 桌宠安装工具的用户数据根改由插件 `run` contribution 从通用工作区上下文自行物化；Host 删除 capability key、配置口袋与工具工厂的三处专用装配。真实发行目录纵切证明工具随插件启用进入模型、随停用撤销；插件入口/物化行为共 74 条、Host 类型检查与独立 Wire 通过。独立 companion 及 App/Desktop 专用实现仍待迁出，因此 7.10 保持未完成。
  - [x] 宠物目录读取已切到 owner control `desktop-pet.pets.list`：App 经通用 owner discovery +
        `plugin.call` 调用，只对结构化 `PLUGIN_DISABLED` 降级为空表，其余错误保持传播；Host 已删除
        `desktop.pet.list`、专用 RPC、实例方法、包依赖与测试 alias，旧路由稳定返回 `UNKNOWN_METHOD`。
        App composer/preferences/localStorage、gallery 与 Desktop 原生 companion/command/window 仍待迁出，
        因此 7.10 保持未完成。
  - [x] `desktop_pet_install` 的新调用展示已由 owner manifest 的完整 descriptor 统一声明；真实 Host Wire
        验证安装调用即使进入领域校验失败结果，live/persisted receipt、runtime 撤销与 replay/App/UI identity
        仍保持同一份 manifest 事实。本批 descriptor 完整性门禁从 7 个 owner、22 件工具精确缩到
        4 个 owner、16 件工具；旧裸 v1 记录仍保留 legacy fallback，App/Desktop 专用实现仍待迁出，
        因此 3.11d、4.6a、4.6b、7.10 与 9.2 均保持未完成。
  - [x] Host 内最后一份 Desktop Pet 所有权测试已迁到独立 Acceptance 包，从包外扫描 Host 源码与配置；
        App fake host 同步删除旧 `desktop.pet.list` 专用拒绝和重复测试，真实 Host Wire 继续保留
        `UNKNOWN_METHOD` 反证。Host 对该插件的包名/旧方法/实现符号命中归零；App/Desktop 原生实现仍待
        迁出，因此 7.10 保持未完成。
  - [x] Desktop 的原生依赖发行 Wire 不再点名 Desktop Pet 包、目录或素材路径：测试从 desktop 发行策略与
        owner manifest 的 `topos.runtimeDependencies` 唯一发现 `sharp` 声明，穿过真实
        `stagePluginCatalog → stageWorkspaceBundledPluginCatalog`，再从最终 catalog entry 建立 consumer，
        加载 staged `sharp` 并解码 staged WebP。切断真实 catalog 依赖 staging 后精确 `1 failed / 12 skipped`，
        逐字节还原并经独立复审无遗留问题。Desktop 包名命中由 2 降至 1；最后一处 owner 专用
        catalog/sidecar 互斥门禁仍对应 6 个真实生产重叠，App/Desktop 原生实现继续待迁，因此 7.10 未完成。
  - [x] 桌宠 13 个纯行为内核模块与 7 个配套测试文件已从 App 迁回 owner：clip player/timeline、director
        ports/director、DOM surface、effects、gestures、stage、video director/player 与 WebGL
        sampling/shaders/surface 均从插件 browser 窄入口导出；App 独立窗口的 atlas/video hooks 和 wrapper
        真实构造 owner 的播放器、编排器、surface 与 stage，不是孤儿搬迁。所有权门禁同时要求 App 旧定义
        物理消失、owner 内核不反向依赖 App 私有源码且 detached 生产链继续消费 owner API；DOM、CSS、资产、
        动画参数和可见文案未改。composer 的剩余接线、preferences/localStorage 等 app-local 状态，以及
        Desktop 原生 window/command 与 signed companion 仍未迁出，因此 7.10 保持未完成。
  - [x] App 已删除无人消费的 `onSavePetIndependent` Host 偏好写入口、失败回滚与
        `desktop.remember-pet-independent` 类型许可；桌宠独立窗口仍由既有启动恢复链同步，未改变当前可见
        行为。独立 Acceptance 门禁递归扫描 App 源码，禁止旧设置键与回调符号回流；临时把设置键加回生产
        类型后精确红 1 条，逐字节还原后 App 定向 7 条与门禁 1 条通过。App 启动同步与旧状态链、Host
        legacy 配置、Desktop 专用窗口/command、signed companion 与 residency lease 仍待迁出，因此 7.10
        保持未完成。
  - [x] 独立桌宠窗口的 BroadcastChannel 名、快照 localStorage 键与原生可见性事件名已迁回 owner 的
        browser 窄入口；App 的会话同步、窗口桥、standalone 启动与首帧兼容读取只消费 owner 常量，不再
        复制三份协议字节。snapshot 读写、BroadcastChannel、native listener 与 standalone 分支仍是生产
        Wire，未提前删除；Acceptance 门禁禁止 App 重新定义这些字节。owner 契约、App 定向 45 条与
        所有权门禁通过，改坏 channel 的变异精确红 1 条。App 对 owner browser 的直接依赖将在完整
        companion/surface 迁移时连同现有窗口实现一起删除，因此 7.10 与 5.4a 保持未完成。
  - [x] App 读取宠物目录时不再私自定义 `desktop-pet.pets.list`：三项 control 方法集中到 owner 的纯常量
        模块，Node control 与 browser 窄入口消费同一引用，App 只经 owner 出口调用既有通用
        `plugin.call`。Acceptance 门禁递归扫描 App 生产源码，禁止桌宠私有 control 字节回流；Red 阶段
        精确 `1 failed / 2 passed`。改坏目录方法的手工变异使 owner 用例精确 `2 failed / 9 passed`，已逐
        字节还原；owner 14 条、App 目录 Wire 42 条与所有权门禁 3 条通过，两包类型检查、定向 lint、
        Prettier 与 owner 生产构建通过。此片不新增 Tauri/窗口能力，也不把 companion 代码搬进 browser；
        App 对 owner browser 的直接依赖、composer/settings surface、Desktop 原生 command/window、
        signed companion 与 residency lease 仍待整体迁出，因此 7.10 与 5.4a 保持未完成。
- [ ] 7.11 迁移 `@topos/plugin-external-agent`。
  - [x] External Agent 提示词已只依赖 owner 目录自动派生的
        `plugin.topos_plugin_external_agent` 通用 catalog 标志；Host 删除
        `external-agent-wiring.ts` 的 `promptContext.flags.externalAgent` 手工写入，以及
        `catalog-plugin-prompts.ts`、`run-wiring.ts`、`kernel-plugins.ts` 中唯一的静态 reserved 名与
        合并管道。owner 包测试逐字钉住 frontmatter，真实发行目录 Wire 同时验证启用时三件工具说明进入
        模型系统消息、停用时工具与提示词一起消失；空 catalog 的真实 Host 运行仍正常完成，且三段 owner
        提示词正文均不出现。Acceptance 递归扫描 Host `src/` 全树，禁止旧标识符、owner flag 字面量、提示词
        API 与静态目录换文件回流。Green 前旧实现使所有权门禁精确 `2 failed / 0 passed`；回填 owner 字面量/API
        的变异精确 `1 failed / 2 passed`。通用 caller 链另以合成 owner 验证内核插件合成标志与 catalog 动态/
        合成标志冲突：workspace 省略冲突目录，run 在模型请求前拒绝，撤销贡献后恢复；切断 workspace/run 的
        `pluginFlags` 传递分别得到 `1 failed / 5 skipped` 与 `2 failed / 4 skipped`，均已逐字节还原。Host runtime、RPC、
        队列/会话与平台展示仍待迁出，因此 7.11 保持未完成。
  - [x] Host 已删除 `closeExternalRuntime`、`closeExternalAgents` 这条 External Agent 专名收场链，统一由
        `closePluginDataScopes()` 排空四层插件数据作用域；显式关闭、`dispose()` 与并发调用复用同一门闩。
        `shutdownHost` 与真实 daemon 外层收场均改用保序串行 settle：插件后台、代际撤销、凭据封账、监听与
        数据作用域、会话锁、心跳、端点、单实例锁和日志接管中任一步失败，都不阻断后续清理，最终聚合原错。
        真实 owner Wire 验证旧 runtime 在通用关闭后失效；三类 daemon 失败 Wire 验证端点删除、锁释放和日志
        复原；AST 门禁禁止 `ToposHost` 公共 API 或 daemon 调用重新出现领域专名收场。切断通用作用域关闭得到
        `4 failed / 22 passed`，临时恢复 `ToposHost.closeExternalLifecycle` 得到精确 `1 failed`，均已逐字节还原。
        其余 External Agent runtime facade 与十二项 RPC 仍待迁出，因此 7.11 保持未完成。
  - [x] `external-agent.check` 已迁入 owner 的 `platform-control.v1`，并与进程级
        `background-service` 共用一次 activation 闭包；App 只经动态 owner 的 `plugin.call` 调用，Host 删除
        旧顶层路由、runtime `recordAvailability` 注入口及三份重复 record/evidence/race 用例。缺少受监管
        process access 时显式拒绝且不写假 availability；关闭先同步失效实例，再回收 once-wrapped 子进程并等待
        在途调用；同档案 invocation sequence、旧实例 identity 与 `recordExternalCheck` 写事务内 validator 共同
        阻止锁等待期间的迟到写。Node API 的后台上下文新增身份无关可选 `environment`，Host 从自身执行环境
        原样注入，插件清理 `undefined` 后用于子进程，未读取全局 `process.env`。两层 process wrapper 显式
        委托 prototype-backed 句柄且 memoize stop；background close/dispose 共享同一 outcome，失败仍必达在途
        排空，无 process 实例关闭后可重启为有 process 实例，旧 handle 迟到关闭不影响新实例。owner 11 条、App 15 条、Host
        process scope/通用后台 16 条与真实目录 Wire 通过；关键变异分别得到事务 guard 2 红、owner stop-once
        1 红、平台 scope 双停 1 红、环境透传 1 红、Host 旧路由 1 红、App 旧调用 1 红，前五处临时改坏均逐字节
        恢复并核对 SHA-256，平台双停以先 Red 后 Green 修复。冻结事件与 UI 布局/文案未改。
        通用 background controller 仍缺 contribution generation/id、transition revision 与在途 control epoch guard，
        因而端到端 generation/hot-reload 安全仍受 installed-lifecycle-safe 阻塞，本片只证明 owner 闭包内的
        fail-closed 与写入线性化；其余 Host runtime/RPC 仍待迁出，故 7.11 保持未完成。
  - [x] 长活双向进程协议已从外部 Agent 插件提升到 `@topos/plugin-node-api`；Host/CLI 的注入口统一改名为领域无关的 `processSupervisor`，外部 Agent 仅兼容转出公共类型。平台所有权门禁新增旧领域命名扫描并由 26 处 Red 收敛到零，四包类型检查通过。实现与作用域回收见后续两项；插件 runtime 仍待迁移，因此 7.11 保持未完成。
  - [x] 后台贡献不再取得可关闭全局资源的 `ProcessSupervisor`，Node API 只暴露当前插件的 `PluginProcessAccess.launch`；Host 为每次启用建立独占进程作用域，停用、重载或收场时先等待服务 disposer，再兜底终止该作用域全部句柄，重新启用不复用旧作用域。两条隔离/重启生命周期红测与既有后台服务回归通过；external-agent 自有 runtime 仍待迁出，因此 7.11 保持未完成。
  - [x] 身份无关 Node backend、Windows Job、批处理参数防线及进程树 bootstrap 已从 external-agent 物理迁入 `@topos/plugin-node-api/node`；两个组合根只向它注入 external-agent 自有的 CLI 路径解析策略，不再从消费插件取得进程实现。实现所有权测试随代码迁入，Node API 10 条、external-agent 兼容入口 3 条及四包类型检查通过；external-agent runtime 本体仍在 Host/CLI，故 7.11 保持未完成。
  - [x] CLI 的外部 Agent 服务、恢复器、会话/工作区池、授权通道、审计记录、档案探测、工作事件订阅与清理顺序已物理迁入插件 `node` 入口；CLI 只保留 50 行组合根适配，注入自身的工作区/会话开启策略与进程上下文缓存。旧 `handoff-authorizers.ts` 及其 CLI 测试已删除，等价行为由插件所有者测试接管。插件所有者 3 条、CLI 真实进程/恢复/队列定向 10 条、两包类型检查与 lint 通过；Host 的展示、监控和外部任务 runtime 仍待迁回插件，故 7.11 保持未完成。
  - [x] 团队成员复用外部任务的派发、取消、等待与结果 blob 回收逻辑已从 Host 物理迁入 external-agent 插件；Host 不再实现任务来源标记、会话标识生成或中止竞态，只把插件提供的窄执行器交给团队适配层。原 Host 两份所有权用例删除，插件所有者 5 条行为用例接管；Host 仍保留展示、监控及组合根 runtime，故 7.11 保持未完成。
  - [x] 档案列表、单项查找、可用性探测及“仅单项检查才记账”的语义已收敛为插件公共查询器，Host 与 CLI runtime 不再各自复制一份；组合根只注入档案来源、进程能力及可选观测记录口。插件所有者 3 条、standalone runtime 3 条与 Host/CLI 类型检查通过；Host runtime 其余领域装配仍待迁出，故 7.11 保持未完成。
  - [x] 任务恢复、完整日志分页读取、轮次摘要重建、成功证据回写、索引修复及逐任务故障隔离已从 Host 迁入 external-agent 插件；Host 仅注入展示文件/版本恢复端口和故障日志出口。分页、终态筛选与单项失败隔离由插件 3 条所有权用例接管，Host 展示/重启纵切 12 条通过；实时展示实现与 runtime 主体仍待迁出，故 7.11 保持未完成。
  - [x] 外部任务审计的事件类型判定、工具/资源标识、目标摘要与原始输入载荷已收敛为插件领域函数；Host 与 standalone runtime 只补各自存储所需的事件标识和时刻。四组动作/结论映射由插件所有权用例钉住，两组合根不再复制审计协议；Host runtime 其余领域装配仍待迁出，故 7.11 保持未完成。
  - [x] 外部任务的工作区/会话 Promise 缓存、作用域键、失败剔除与关闭释放已收敛为插件会话池；Host 与 standalone runtime 只注入开启策略，并分别声明工作区由 Host 持有或随独立运行时释放。插件所有者用例覆盖跨工作区同名会话、同工作区多会话、失败重试与两种释放权；故意破坏会话键后精确红 1 条并已还原。实时展示、监控与 Host runtime 主体仍待迁出，故 7.11 保持未完成。
  - [x] `external-agent` 顶层 CLI 命令的 manifest、argv 解析、帮助、执行与 standalone runtime 已迁回
        插件 `cli-command` contribution；CLI 删除专用参数联合、静态分派、帮助正文和实现文件，只展示
        manifest 声明与当前活跃注册表的交集。停用后命令与帮助同时消失，不回退静态路径；任务列表仍按
        当前工作区过滤，共享进程上下文不由插件关闭，插件 runtime 收场错误与主错误均保留。普通 CLI
        run/session 的 catalog 生命周期见后续切片；Host runtime、显式 `run --agent`/replay 兼容边界与 App
        页面仍待迁出，因此 7.11 保持未完成。
  - [x] 外部任务的 `diff` 与 `merge` 已统一进入插件 manager 的稳定工作区事务：先校验任务身份、owner、
        状态与 Git 元数据，再取得 workspace exclusive lock，并在 repository mutate 内二次读取和复核后才
        访问 Git；等待锁期间任务重新运行会拒绝，diff/merge 互斥且取消/超时释放锁。Host 只传任务身份，
        不再裸调 `workspace.diff(directory)`。展示、监控与 Host runtime 主体仍待迁出，故 7.11 保持未完成。
  - [x] Host 运行期的规范 `WorkStore` 由 external-agent 的执行器 provider 在通用 `ready` 阶段取得并租给
        插件 runtime，`dispose` 精确归还；同作用域的并发租约按栈恢复，异步 fallback 的迟到成功或失败均
        不得覆盖已经进入的权威租约。Host 删除专用 binder、ready fallback 与 facade 注入口，并由递归所有权
        门禁和真实委派 Wire 防回流。CLI 普通运行的 binder 与手动物化路径已在后续切片迁出；Host runtime
        与平台展示仍待迁移，故 7.11 保持未完成。
  - [x] CLI 普通运行已改由真实 filesystem catalog 激活 External Agent 的 owner lifecycle、run contribution
        与 Work executor；组合根删除 `external-wiring`、静态 prompt flag、手工 activation/binder、专用数据
        scope 收场和无调用 runtime 缓存，只保留显式 `run --agent` 固定会话与 replay 兼容边界。session、
        workspace、user、core context 与 process runtime 的失败收场全部必达，主错误及 rollback 错误聚合保留；
        同步创建失败可重试。独立 Acceptance 真实调用发布 catalog 的外部执行进程，停用时工具/runtime 同时
        消失；AST 门禁精确限制 owner import/export，并从 `cli.ts`/`index.ts` 计算静态、barrel 与动态 import 的
        传递可达路径，非字面量动态 import fail-closed。中性 barrel 与两跳 dynamic relay 变异均使门禁变红，
        逐字节恢复后类型检查、lint 与定向用例通过。Host runtime、App 页面/DTO 与 legacy v1 展示仍待迁出，
        因此 7.11 保持未完成。
  - [x] External Agent 六件工具的新调用展示已由 owner manifest 的完整 descriptor 统一声明；通用
        AgentExtension materializer 核对 tool 注册记录、拒绝未声明工具及 runtime 自报不一致，并把 owner 与
        descriptor 注入真实安装结果。真实 Host Wire 以空档案配置调用 `external_agent_list`，验证持久 receipt、
        runtime 撤销、会话 replay、App reducer 与 UI identity 全链保持 manifest 权威事实；完整性门禁由
        8 个 owner、28 件工具精确缩到 7 个 owner、22 件工具。无 receipt 的旧裸 v1 记录仍依赖 UI 六项
        legacy fallback；External Agent 没有专用参数 summary，App 的专用事件/replay reducer 与其余平台
        runtime/UI 债务仍未迁出，因此 3.11d、4.6a、4.6b、7.11 与 9.2 均保持未完成。
  - [x] `topos.external-agent.message/result` 的会话观察回放已迁入 owner event descriptor；两类事件只从
        冻结事件读取模型实际消费的 `payload.text`，不再把任务标识、展示文本或其它结构字段带入 replay。
        插件手工模型投影删除了进程全局 `replayPayload` 注册副作用；真实 Host catalog Wire 覆盖 owner
        缺席、激活与撤销，并以字段 denylist 防止私有载荷泄漏。删除 descriptor 的 `replayEntry` 使 Wire
        精确红 1 条，改读 `bodyText` 使 owner projector 精确红 1 条，恢复全局注册使包内回归精确红 1 条；
        三次逐字节还原后源码哈希一致。冻结事件字节未改；Host 历史/展示恢复、CLI replay、App transcript、
        trajectory 静态事件解释，以及模型投影的手工生命周期仍待迁出，因此 4.10a 与 7.11 保持未完成。
  - [x] `external-agent.binding` 已从 Host 专用 RPC 迁入插件 control；App 先从真实目录发现 owner，再经
        `plugin.call` 读取绑定，Host 删除方法表条目、专用分支和值导入。真实 catalog Wire 同时覆盖
        `session.create(engine)` 写入后读取、缺省工作区、显式工作区优先、同会话跨工作区隔离、未绑定
        显式 `null`、停用、撤销及旧顶层 RPC 的 `UNKNOWN_METHOD`。删除 manifest 声明、忽略显式工作区、
        把 `null` 退回 `undefined` 三项变异均精确变红并已还原；四包目标 28 条、typecheck 与 lint 通过。
        冻结的 `topos.external-agent.binding` 会话事件未改。Host 其余 11 个专用方法与 runtime 主体仍待迁出，
        因此 7.11 保持未完成。
  - [x] `external-agent.tasks` 已迁入 owner 的 user-scoped control：插件 lifecycle 按
        `PluginDataScopeHandle` 对象身份绑定同 generation facade，control 等待 runtime recovery，
        并在等待后重新校验 scope epoch 与 facade 身份，防止关闭/换代后的迟到读取。App
        经动态 owner discovery 只调 `plugin.call`，Host 删除旧顶层方法。真实 Wire 以同工作区
        不同会话、不同工作区相同会话标识的三组持久任务证明双维隔离，旧 RPC 稳定
        `UNKNOWN_METHOD`；丢失 session 或 workspace 参数的变异均精确变红。同时 Host 将
        canonical scope 打开/就绪/时代失效统一归一为 `PLUGIN_CONTROL_UNAVAILABLE`，owner handler
        异常仍原样上抛。联合定向 43 条、四包 typecheck 与独立评审通过；其余 11 个
        Host 专用方法与 runtime/展示仍待迁出，故 7.11 保持未完成。
  - [x] `external-agent.inspect/logs/input` 已同片迁入现有 user-scoped task control：三者
        与任务列表共用 runtime recovery，并在 `listTasks/getTask/readTaskLog/readTaskInput`
        每次异步 I/O 返回后复验 scope epoch 与 facade identity，使关闭/换代期间的迟到结果
        fail-closed。这不是在途 control 排空或取消契约；完整 drain 仍属未完成的 3.6。
        `inspect` 只返回经会话+工作区授权的任务；`logs` 先取得该任务再读 journal，
        保留非 number `after` 当 `0` 的旧语义；`input` 只读该任务 `turns` 内命中的
        `turn.input`。App 三处读取均按 manifest 动态发现 owner 并走 `plugin.call`，Host 删除
        三条旧方法与分支。真实任务 Wire 覆盖正向、增量游标、非数字游标兼容、
        错误会话/工作区/指令、`inspect` 停用、`input` 撤销与旧 RPC
        `UNKNOWN_METHOD`。其余 8 个 Host
        专用方法与 runtime/展示仍待迁出，故 7.11 保持未完成。
  - [x] `external-agent.cancel/diff/merge` 已同片迁入同一个 user-scoped task control：三者
        共用会话、工作区、任务身份与 runtime recovery，并在 `getTask` 及每项 facade 异步调用后
        复验 scope epoch 与 facade identity。`diff/merge` 对 `running|queued` 的状态闸先于专属参数，
        保留运行中 merge 缺 fingerprint 时先报运行中；落定任务则由 diff 解析 targetBranch、merge
        依次解析 fingerprint 与 targetBranch。App 只经动态 owner 的 `plugin.call` 调用，Host 删除三条
        旧路由；manifest、入口、所有权门禁与真实目录 Wire 同步补齐。manager 的审阅租约由裸
        `AbortController` 扩成 `abort+done`，关闭先中止再等待在途 diff/merge 排空，取消仍可中止等待
        工作区锁的审阅。真实 Wire 覆盖运行任务队列取消与 settlement、真 Git diff+merge、错误作用域、
        运行中错误优先级、停用/撤销及旧 RPC `UNKNOWN_METHOD`。Host 其余 5 个专用方法与
        runtime/展示仍待迁出，故 7.11 保持未完成。手工删除 queued 状态闸精确红 1 条，令关闭不再等待
        review done 精确红 2 条；两处均逐字节还原并以 SHA-256 核对。
  - [x] `external-agent.read-conversation/resume-pending/handoffs-pause/continuation-pause`
        已同片迁入同一个 user-scoped task control：四者在 runtime recovery、任务归属读取与 facade
        异步调用后复验 scope epoch 与 facade identity；对话补读保留 `messageId/afterSeq/afterId/offset`
        的旧参数兼容和错误优先级，恢复待执行指令仍要求显式确认。`TaskRepository.mutateOwned` 把
        owner + workspace 复验移入任务锁；交接暂停、续接暂停与恢复写入同时在锁内复验当前 manager
        所有权，消除“锁外读取后裸 patch”的 TOCTOU。App 三个动作只经动态 owner 的 `plugin.call`，
        Host 删除四条旧路由；真实任务 Wire 覆盖对话分页、两类暂停、已完成任务拒绝恢复、停用/撤销
        和旧 RPC `UNKNOWN_METHOD`。Host 只剩 `external-agent.monitor` 一条专用方法，订阅迁移由
        `plugin.subscribe` 后续切片完成，故 7.11 保持未完成。手工删除 `offset` 转发后控制用例精确红
        1 条，逐字节还原并以 SHA-256 核对。
  - [x] `external-agent.monitor` 快照已迁入第 19 个 owner control，失效通知迁入
        `external-agent.monitor.changed` user-scoped topic；owner 维护有界历史与慢消费者合并队列，
        cursor 失效明确拒绝。App 只经动态 `plugin.call` 与通用 topic bridge 读取/监听，generation 换代
        自动重新发现 owner，真实 Host 断连才进入断连态；Host 的专用 monitor RPC、agent envelope 与
        emitter 已删除。真实 Acceptance 覆盖 owner control、通用订阅、撤销关闭及旧 RPC
        `UNKNOWN_METHOD`。队列/会话、历史 replay、presentation recovery 与页面仍待迁出，故 7.11
        保持未完成。
- [ ] 7.12 对每个迁移执行 Red → Green → Refactor → Wire，并完成等价性、故障隔离与卸载验证。

## 8. 提供方迁移与旧轨删除

- [x] 8.1 迁移 `@topos/connector-canva`、`@topos/connector-feishu`、`@topos/connector-github`；把 host `connectors/feishu-*` 的消息认证、接收、队列与投递物理迁入 `connector-feishu`，由它同时贡献 MCP connector 与 assistant-channel provider 槽。
- [x] 8.2 迁移 `@topos/connector-netease-mail`、`@topos/connector-notion`、`@topos/connector-tencent-meeting`。
- [x] 8.3 迁移 `@topos/assistant-channel-wecom` 与 `@topos/assistant-channel-weixin`。
  - 八个 provider 的 manifest、运行行为与真实槽 Wire 已归各自所有者；Host 的 builtin 清单、依赖、
    alias、具体行为测试和 Desktop 静态产物引用均已删除。migration ledger 的五平台复扫均为
    `0/0/0/0/0`，状态全部关闭。8.4 仍单独保留，直到逐 provider 的权限与全部故障/回收组合证据对齐。
- [x] 8.4 为每个 provider 验证统一 manifest、activation、依赖槽、权限、故障隔离和回收语义。
  - 验收从 desktop 真实 catalog 的 provided/consumed slot 关系动态派生 8 个 provider，不维护
    provider id 白名单；逐个对账 manifest、activation、必需/可选依赖与发行权限，逐个
    disable/re-enable 并证明旧 generation lease 永久失效，逐个注入加载失败且不阻断无依赖
    provider。权限变异把一个真实 provider 的 distribution eligibility 提升为 `process`
    时精确红 1 条，已按 SHA-256 逐字节还原。
- [ ] 8.5 删除旧 `toposKernel` provider 协议、host wrapper registry 与兼容适配器。
  - [x] K1：删除 8 个 provider 包根的旧 `activate(registry)` 与两个专用 registry interface；
        真实 staged MCP/assistant owner 消费真实 provider，双槽、禁用/恢复与旧 generation
        失效 Wire 通过；root namespace + JS/d.ts AST 门禁可杀死改名导出与匿名旧 registry 壳。
  - [x] K2：删除 Host 的 `kernelPluginPromptDirsOf` / `kernelPluginPromptDeferralsOf`
        两个死查询出口；真实 `workspacePromptDirs` catalog/legacy 输入、冲突裁决与迟到 notice
        仍由 Wire 与变异检验守住。
  - [x] K3.0：在 approval port 落地前先把所有 installed candidate 固定阻断为
        `approval-required`；behavior、migration、expert migration、compat 四类可执行入口及动态
        enable 均保持零加载，宿主策略不能覆盖内建准入结论；bundled 四入口保持可达。K3 的不可变
        staging、持久 approval lifecycle 与完整状态机仍未完成。
  - K7/K8 当前生产链复审见
    `diagnostics/kernel-k7-k8-current-audit.md`：App/Host 旧管理与同 realm 资源轨、Host 对 Core 旧
    loader/registry 的真实运行消费者仍在线；统一 surface 尚未绑定真实 generation/staged object，
    声明式 compat 到持久 receipt 的生产 materializer 也未闭合。文档给出依赖 DAG 与前三个非 UI
    Green 切片；本说明不表示 K3、K5、K7、K8 或 8.5 已完成。
    K3–K8 与 Core/Host/CLI/App 仍在线的第二轨未完成，8.5 保持未勾选。
- [ ] 8.6 删除 `CAPABILITY_BLOCKS`、静态 prompt 目录拼装和 app surface 表。
- [ ] 8.7 删除迁移期 feature flag 和双写；最终产物只保留一条插件路径。
- [x] 8.8 更新 `create-topos-plugin` 内置技能、开发者文档与夹具：创建插件只需插件包内部文件、manifest 和测试；随发行物预装只改发行策略，不要求修改平台五包。
  - 内置资产已完整改写为当前 `toposPlugin`、`registrar.register()`、声明/激活对账、surface/
    extension slot 与四层 lifecycle 模型；根 README 的插件开发章节已同步为同一协议，并纳入旧协议
    文档扫描，根 README 的 manifest 示例也由真实 parser 验收。资产测试实际加载示例 `plugin.mjs` 执行
    `activate()`，再从 manifest 派生完整 `kind:id` 集合与真实注册结果严格对账，并显式断言
    `declares.tools`。删除工具声明后 11 条中精确 1 条变红，逐字节还原后 Skill 全包 32 个文件、
    239 条以及 typecheck、lint 全绿。

## 9. 门禁、变异与验收

- [ ] 9.1 增加整包目录边界测试：core/host/app/cli/desktop 的源码、测试、gallery/story、fixture、构建脚本、Vitest alias、类型声明与 package metadata 禁止具体插件 import、具体 id 分支与静态插件清单；发行策略文件是唯一选择入口。
- [ ] 9.1a 增加“删包仍构建 + 空 catalog 启动 + 平台产物无领域字节”三重门禁，防止插件代码改名或复制后继续留在平台包。
- [ ] 9.1b 把四个公共 API 包及平台静态加载的 manifest-free workspace 代码依赖闭包纳入三重门禁，防止经 shared/API 间接侵入 core、host、app。
- [ ] 9.2 增加反向门禁：每个内置插件必须有 manifest、activation 入口、生命周期测试和贡献所有权测试。
- [ ] 9.3 增加可安装夹具端到端测试，证明零平台文件变更即可贡献工具、提示词、设置和界面。
- [ ] 9.4 逐项执行变异检验：破坏发现、依赖、激活回滚、权限、禁用回收、界面隔离和目录生成，记录被杀死的用例。
- [ ] 9.4a 变异检验：分别向 core/host/app 塞入 type-only import、re-export、官方事件名和复制的领域 reducer，确认边界/产物门禁变红后逐字节还原。
- [ ] 9.5 运行全仓 typecheck、lint、test、build 与 package 边界检查。
- [ ] 9.6 运行 CLI 与桌面真实 smoke test；桌面原生编译按仓库已知 SDK 绕法验证。
- [ ] 9.7 运行同一 app 对 local-host 与 remote-host 的协议一致性、断线重连、surface 隔离与权限 smoke test。
- [ ] 9.8 按独立评审流程审阅 proposal/design/specs/实现，处理所有 blocker 后再合并。

## 10. 硬切切片（2026-10-07，裁决见 design §23）

每片一个叠在 `feat/unified-plugin-boundary` 上的分支/worktree/PR；诊断与实现分两个代理，诊断结论在
`diagnostics/hardcut-*.md`。括号内为修正后的预估总 token。

- [x] 10.0 S0 记录裁决（design §23）、切片表与八份诊断。
- [x] 10.1 A1 Host 删除旧 kernel 轨，预制专家包改由 Host 专家包来源接手，删除两个 installedRoot
      生产入口，斜杠命令改为 `plugin.commands`（2.5–4.5 亿）。
- [x] 10.2 A2 App 删除旧管理面与同 realm loader，斜杠命令切新来源并在目录/开关变更后重拉；先出
      UX 初稿（2–3.3 亿）。与 A1 同日合并。
  - [x] 10.2.1 UX 初稿与 spec 已就绪（2026-10-07，**初稿 v2，未经用户确认**；v2 替代同日 v1）：design §23.6
        `S-PLUGIN-A2-01/02/02N/03/04/05`，图片 `assets/ux-plugin-page-a2-v2-*.png`，设计源
        `assets/plugin-page-after-kernel-removal-v2.html`；`specs/plugin-application-surface/spec.md` 已引用并加两条验收场景。
  - [x] 10.2.2 v1 七条未决问题已由主会话裁定（design §23.6「已裁定」），`control/rules/user-facing-copy.md` 的组名说法已改正。
        仍未决（design §23.6「仍未决」）：①保留名的占用方名称来源；②声明类错误无修复动作；③冲突双方都不可停用；
        ④能力卡显示包级标识；⑤宿主与插件代码中五处「在「能力」一组中」文案需在实现时同步。
  - [x] 10.2.3 界面实现（Red→Green→Refactor→Wire），在 10.2.1 的提交之后。KernelPlugin* 一族、同 realm
        `loadPluginSurfaces()` 与 `kernelPlugins` 状态/动作/Wire 已删；斜杠命令读 `plugin.commands`，在目录变更
        （`catalog` 信封）、能力启停成功、选中工作区之后重拉；读取失败记为 `failed`/`stale`，不落空表。
        Host 在 `rejected` 上补 `counterparts`（撞名对方 / 保留名占用方的插件 id），App 按 catalog 解析显示名称自行
        组句（未决①②③已按主会话裁定落地：解析不到写「未识别的插件」；无可执行动作时写「请将应用更新到最新版本；
        如仍未生效，请联系管理员」——已核实应用内没有更新入口，桌面壳 `check_update` 恒为假且界面零调用者）。
        未决⑤五处「在「能力」一组中」已改为「内置插件」；未决④（能力卡显示包级标识）归 D1。源码门禁
        `topos-app/test/package/kernel-track-removed.test.ts`（变异：注入 `plugin.kernel.commands` 与注释中的
        `KernelPlugin` 各红一次）。`SummonListing.providerId` 已从 Host 与 `@topos/ui` 删除；插件目录来源只认 `bundled`。
  - [x] 10.2.4 对照验收：亮/暗、1440px/390px、键盘焦点，截图标「实现验收」并记录与初稿的偏差。
        图：`assets/ux-plugin-page-a2-impl-{empty,rejected,error}-{light,dark}.png`、`…-builtin-light.png`、
        `…-{rejected,error}-narrow.png`（`test/plugin-page-a2.fixture.tsx` + `plugin-page-a2.browser.test.ts`，
        `TOPOS_A2_SHOTS=<目录>` 时出图）。偏差：①声明不合法的理由不带〈问题〉明细（core 只在 `reason` 整句里给出，
        且明细含 `send / insert` 一类内部字面量），改写为「声明不完整或不符合要求」+ 更新/联系管理员；②Tab 从页签到
        「重试」之间会先经过 antd tabpanel 容器（自带 tabIndex），「重试」仍先于第一张卡的按钮；③目录组网格改为
        `align-items: start`，带段落的卡不再把同排卡撑高（与初稿一致）。
- [x] 10.3 A3 Core 删除旧 parser/trust/loader/discovery/registrar 与旧导出；`plugin/types.ts` 瘦身，
      `pluginPromptFlag` 与专家贡献类型迁出（1–1.8 亿）。
- [x] 10.4 A4 删除 plugin-runtime installed 管线（0.5–1 亿）。
- [x] 10.5 B1 协议 v2：新存储目录、删除 v1 解释层与历史 compat 物化链；改写 CLAUDE.md 协议条款
      （2–3.5 亿）。依赖 A1。
- [x] 10.6 S1 模型绑定密钥隔离：删除共享 legacy `resolve` 与差集判定，image-understanding 改
      owner-bound（0.5–1 亿）。
- [x] 10.7 G 共享通用原语前置片（合并设计见 `diagnostics/hardcut-g-shared-primitives.md`，3–5 亿）。
  - [x] 10.7.1 G1（不含 U3 `dataDir`）：U1 插件事件命名——contract `pluginEventType` /
        `parsePluginEventType` / `PLUGIN_EVENT_TYPE_PREFIX`（`plugin.<pluginKeyOf(id)>.<local>`，local
        `[a-z0-9-]{1,48}`，解析拒非规范键，可逆无碰撞）+ core/protocol `PLUGIN_EVENT_PREFIX` /
        `isPluginEventType`（只判形状），验收包断言两份前缀一致；U2 拦截器座次键改为阶段名
        （`output-observe` … `post-step`），九个数字一律不动，五个 owner 一次改完，验收包固定全部官方
        插件激活后的 `(id, order)` 展开序列（改名前跑出基线、改名后逐项一致），core 新增座次表领域中性
        门禁；plugin-context 去掉对 plugin-memory 的 devDependency，跨插件用例迁入验收包。
  - [x] 10.7.2 G1 余项 U3 `dataDir`（分支 `feat/plugin-hardcut-data-dir`）：core `scope/home.ts` 的
        `UserPaths.dataDir(name)` / `WorkspacePaths.dataDir(name)` → `<作用域目录>/<name>`，不加前缀；`name`
        先过 `assertSafePathSegment`，再限小写字母数字与连字符单段 1–64 位（`assertDataDirName`，防大小写不敏感
        文件系统与 Windows 尾点绕过保留表），命中 `CORE_RESERVED_DATA_DIR_NAMES`（`profile.json`、`security`、
        `workspaces`、`workspace.json`、`files`、`experts`、`sessions`、`sessions-v2`、`blobs`；按 K8 裁决不含
        `teams`）一律 `INVALID_PATH_SEGMENT`；用例断言 core 布局占用的每个名字都在保留表内。两个组合根都经
        `createProcessContext` 取同一布局。Wire：plugin-memory 新增 `src/paths.ts`，十二处调用改走 `dataDir('memory')`，
        `test/paths.test.ts` 以字面量基线逐字节核对并经真实写盘验证落点，源码扫描禁止再读旧字段；验收包
        `test/data-dir-roots.test.ts` 起 CLI 与 Host 真实进程上下文，断言基线快照（用户层 `memory`/`automation`/
        `integrations`，工作区层 `memory`/`teams`/`agents`/`work`/`workflows`/`library`）两边逐字节相同、拒绝两边一致。
        变异：放过保留名/放过非法段/拼接加前缀/保留表漏 `sessions-v2`/放开大小写各红 7/14/4/2/1 条；Memory 目录名改坏/
        候选拼接改坏/用户层取错名各红 5/4/2 条；CLI 另起根红 2 条；均逐字节还原。**未做**（留给 C 各片）：core
        `memoryDir`/`memory`/`teams` 字段删除（C2/C6）；其余插件（Automation、MCP、Team、Work、Workflow、Artifact）
        仍自拼路径；`dataDir` 不做插件间归属登记，两个插件申请同名目录不会被拒。
  - [x] G2 展示与回放原语（分支 `feat/plugin-hardcut-presentation-primitives`，裁决 design §23.8；C7 整片并入作首个 Wire）：
        U4 工具摘要声明式规格——manifest `presentation.summary {from:'input', fields}`，contract 严格解析、core
        `ToolUiPresentation.summary` 随回执与 `descriptorDigest` 封存、runtime 逐字段比对，App 转录与 CLI（富渲染与纯文本）
        共用 core `toolSubjectOf` 从已记录入参计算，回执先到 / 入参先到两种帧序、持久回放与 owner 撤销后回放均有 Wire
        （Host + CLI 两个组合根，Workflow 真实工具）；前后截图逐字节一致（`assets/ux-g2-tool-summary-*`）。
        U5 回放条目 `presented`——来源依次为活动 owner 投影（owner 由 runtime 按注册者填写）、命名空间事件封存描述符、
        `other`，App 诊断页与 trajectory 通用渲染，acceptance 合成插件穿真实 Host `session.replay`。
        U6 带键描述符——`key` / `absorbsToolCallId`（实时回执增带 `owner`），App 对命名空间帧做键控整张替换、
        同 owner 吸收工具卡、无描述只记序号；CLI 只按通用描述符打「标题 · 摘要 · 状态」、命名空间无描述帧静默，
        生产 Wire 为现网 Memory 带描述扩展帧（不再显示为「不认识的事件」），App 键控以两个合成插件穿真实 Host。
        **未做**：U6 `DisplayItem.mark` 与 U7 `ExtensionActivity`（新可见态，须先出 UX 初稿，协议未开放、封存即拒收）；
        Memory 改产 `presented`（C2-2，两页措辞取舍须 UX 定，见 §23.8）。
        变异（均逐字节还原）：U4 descriptorMatches 去 summary 比对红 1、toolSubjectOf 忽略字段选择红 1/3/4（core/App/CLI）、
        App 入参先到不重算红 4 + Host Wire 红 1、CLI 纯文本忽略规格红 2 + CLI Wire 红 1、CLI 与 App 表重新点名
        Workflow 各令两道门禁红、contract 丢弃规格红 10；U6 吸收不看 owner 红 2/2（两种方向）+ Host Wire 红 1、键控标识不含
        owner 红 1、命名空间无描述帧退回提示行红 1、实时回执不带 owner 令 Host Wire 红 1、CLI 只认 `topos.` 前缀红 2、
        CLI 命名空间无描述帧不静默红 1、图标名豁免放宽/不看图标名各红 1；U5 放过超长描述红 4、owner 缺席不读封存描述符
        红 2 + Host Wire 红 1、runtime 不覆盖自报 owner 红 1 + Host Wire 红 1。
  - [x] G3 运行期生命周期与跨插件调用（U8/U9/U10，分支 `feat/plugin-hardcut-control-drain`）：
        plugin-runtime `PluginInvocationLedger` 挂 `registry.onDrain`，Host `plugin.call` 与 CLI 插件顶层命令
        经同一账本（排空先 abort 再等结束、不设第二个定时器、排空后 begin 拒绝、迟到兑现报
        `PLUGIN_CONTROL_OUTCOME_UNKNOWN`）；Host 后台服务按 `id@version#generation/contributionId` 建槽、
        串行 reconcile 现读注册表、revision 三重比对、迟到实例关闭不安装；`PluginControlContext.peers`
        插件间 control 调用以调用方 `capability.dependencies` + 目标 `declares.controls` 声明式授权，未声明
        fail-closed，经目标侧账本。Wire：External Agent 档案检查后台服务经真实 Host 停用/启用两轮；插件间
        调用以 acceptance 合成依赖对穿真实 Host。另修 External 启动失败时清理错误覆盖原错误（AggregateError）。
        变异：U8 删 abort/删 await settled/删 begin 状态检查各红 2/2/1 条；U9 去 revision 比对/改回快照/去三重比对/
        drain 不等待各红 1/1/2/2 条；U10 放过未声明目标/已换代调用方/未声明方法/目标排空不中止各红 2/1/1/1 条；
        清理错误覆盖原错误红 1 条；均逐字节还原。
  - [x] G4 派生会话身份与执行记录入口（U11，吸收原 C5.4；分支 `feat/plugin-hardcut-derived-sessions`，裁决 design §23.10）：
        core/protocol `derivedSessionIdOf` / `parseDerivedSessionId` / `isDerivedSessionId` / `derivedSessionOwnersOf`
        （格式 `<父会话>--<记号>-<本地标识>`，记号 `[a-z]{3,16}`，生成即往返校验、拒伪造嵌套记号，撞记号两边都不认）；
        contract manifest `declares.derivedSessions: [{ mark, attested? }]`（与 core 文法由验收包逐字比对）；
        Subagent（`sub`，作证型）与 Team（`member`）同一提交委托通用函数，**标识逐字节不变**（否决 G 文档的
        `--d.<pluginKey>.` 记号，理由见 §23.10：两层 uuid 嵌套超 128 字符上限）。Host `session-logs.ts` 对两个插件包的
        import 归零，归属按目录 manifest 现建；`run.inspect` 子会话只收有唯一登记者的直接派生会话；`session.replay` 增
        `parentSessionId` / `ownerPluginId`，读派生会话须声明来处且三项核对，否则 `DERIVED_SESSION_REJECTED`；
        `@topos/plugin-subagent` 移入 Host devDependencies。observability `subagentId` → `localId`、`'report'` → `'attested'`。
        App 子代理卡片入口改为声明来处，界面无变化。Wire：acceptance `test/host/derived-session-wire.test.ts`（真实目录，
        列表 / 回放 / 跨插件拒读 / 用量归属 / 拿掉登记者后无归属）；CLI 侧无派生会话消费者，两插件在 CLI 里经同一生成函数。
        变异（均逐字节还原）：生成不做往返校验、解析放过本地标识含 `--`、撞记号不作废 core 各红 1；replay 去父会话校验
        Host 红 1 + 验收红 1、去 owner 校验 Host 红 1 + 验收红 2、未登记记号按声明放行 Host 红 2 + 验收红 1、不声明来处直接读
        派生会话放行 1 + 1、Host 回落按插件名认领 1 + 1、用量收无人认领的派生会话 1 + 1；contract 去记号文法校验红 2。
        **未做**（零生产者，留给 C5，见 §23.10 偏差）：`ExtensionEvent.derivedSessionId`、`DisplayBlock` `derived-session`、
        `DerivedSessionLogView`。
  - [x] G5 UX 初稿与 spec 已就绪：`S-APP-06` 会话检视分区槽，UX 初稿 v1、2026-10-07、状态「初稿」
        （未经用户确认）；design §23.7、`specs/plugin-application-surface/spec.md`「会话检视分区的新增可见态」；
        设计源 `assets/inspector-slots-v1.html`，渲染 `assets/render-inspector-slots.mjs`；现状对照
        `assets/ux-inspector-slots-v1-baseline-*.png`。
        未决：①分区计数由 surface 上报还是挪进 iframe；②`when-active` 判据归 surface 上报还是 host topic；
        ③任务分区与团队分区的互斥（现状 App 在有团队时把任务行交给团队分区）迁移后归 C4/C6 谁裁决；
        ④停用脚注常驻还是仅在本次打开期间刚停用时显示；⑤390px 下检视列透明叠在对话之上的既有缺陷
        是否由 G5 顺带修复；⑥10 秒加载超时取值未与其它槽统一；⑦design §12.2 slot 清单裁决仍待 G5 实现提交补写。
  - [x] G5 界面实现（Red → Green → Refactor → Wire，2026-10-08）：contract `conversation-inspector`
        槽（`order` / `visibleWhen`）与 `topic.subscribe|unsubscribe` / `surface.report`；ui-api
        `subscribe(topic, onMessage, onResync, onError?)` 与 `report()`；App 主题桥（身份取界面所属插件、
        未声明 fail-closed、撤销即关、断开推一次 resync）、检视编排与 S-APP-06b–d 平台态；启停与目录失效后
        重读插件目录。Wire：App `test/integration/inspector-section-wire.test.tsx`（目录 → 检视列 → 停用脚注）
        与 acceptance `test/app/inspector-section-topic-wire.test.ts`（真 Host 主题会话 + App 桥 + ui-api 客户端）。
        变异：放行未声明主题 App 红 4；停用后仍投递 App 红 4、验收红 1；跨插件串主题 App 红 1、验收红 1；
        不发 resync App 红 3，均已逐字节还原。主会话对 7 条未决的裁定与实现差异写在 design §23.7。
  - [x] G5 对照验收（2026-10-08）：`assets/ux-inspector-slots-v1-impl-*.png` 亮/暗 × 1440 与 390；
        不注入分区时与现状基线逐像素一致。断连态与键盘焦点由用例覆盖，无截图；减少动态效果为 CSS 降级未截图。
        分区主体前后截图等价仍由 C3c/C4/C6-5 各自提供。
  - [x] U6 mark / U7 activity UX 初稿就绪（v2，2026-10-08，状态「初稿」，替代同日 v1）：`S-APP-07`（条目标记）/
        `S-APP-08`（活动摘要）；design §23.9（§23.8 已被 G2 落地记录占用，故顺延）、
        `specs/plugin-application-surface/spec.md`「条目标记与活动摘要的新增可见态」；设计源 `assets/activity-mark-v2.html`，
        渲染 `assets/render-activity-mark.mjs`（缺省 v2）；现状基线 `assets/ux-activity-mark-v1-baseline-*.png`（夹具
        `packages/topos-app/gallery/activity-mark-baseline.html`，真实组件、不连宿主）；v1 保留为被替代版本。
        v1 九条未决与 v2 三条均已裁决（详见 §23.9 裁决记录）：闭集 `done | running | pending | blocked | failed | stopped`
        采纳，插件不能指定标记与徽章颜色，U7 删 `tone`、徽章色调由同一闭集 `status` 决定、增 `detail`（主会话）；
        ①条目 `tag` 改 `tags`（≤2）（主会话）；②增 `focused`，同插件以最新一帧为准、旧卡焦点消失（主会话，C4 不可行再回改）；
        ③⑧`pending` 静态虚线圆、`stopped` 禁止圆、活动标题加省略号，借迁移修正，三处不再以逐像素等价为证（用户）；
        ④描述符 `avatar: {seed}`（主会话）；⑤`correlation.key` 去重只留依赖方，互不依赖两行都保留（安全约束，主会话）；
        ⑥总进度由平台按 `status` 汇总，读屏名「活动进度」（主会话）；⑦窄窗口带标签条目折第二行，接受（主会话）；
        ⑨Memory 回放条目统一为「参考记忆」，诊断页与轨迹页都改，交 C2-2（用户）。当前无仍未决问题。
  - [x] U6 mark / U7 activity 界面实现与对照验收（随 C4 落地，2026-10-08，design §23.9「实现记录」）：协议开放
        `mark`（六值闭集）/ `tags`（≤2）/ `focused` / 条目 `key` 与 `avatar` / `correlation` / `activity` / `placement`，封存校验严格、
        App 解码防御性；App 通用条目标记渲染（`PresentationItems.tsx`）、插件卡处境（焦点只认该插件最新一张卡、停用停转与脚注、
        平台生成锚点）、活动面板通用投影（首帧排序、依赖方去重、互不依赖两行都留、终态离开计入总进度、停用移除与脚注、每插件 12 行
        上限）；CLI 对 `placement: activity` 静默。首个生产者 C4 Work 已提供前后截图对照；C5/C6 迁移时各自对照。
- [x] 10.8 C7 Workflow（0.5–0.9 亿）→ C1 Context（2.5–4 亿，一次改完全部拦截器座次）。
  - [x] C7 Workflow（并入 G2，2026-10-08）：`load/start` 摘要由 owner manifest 声明，App 摘要表两行与 CLI 零消费者的
        `TOPOS_WORKFLOW` 映射删除；Host/App/CLI/UI 包内的 Workflow 自检与样本名移入
        `plugin-acceptance/test/package/workflow-platform-ownership.test.ts` 或换中性名，新增五平台整树不点名 Workflow
        工具名 / 包名 / 环境门闩的门禁；台账行关闭（图标闭集里的 `workflow` 是图标名，门禁只对两份闭集文件豁免）。
        删包证据：移走 `packages/topos-plugin-workflow` 并从 `distribution/topos-plugin-bundles.json` 删掉其条目后，
        除 acceptance 外全仓 typecheck 与 build 均通过（随后原样还原）。
  - [x] C1 Context（分支 `feat/plugin-hardcut-context`，落地记录 design §23.12，台账行关闭）：三条压缩事件改为
        `pluginEventType` 生成的扩展事件、写入时内联封存 `modelProjection`（摘要为通用 `replace`、载荷为空）/
        `uiPresentation: none`，诊断页由 owner 投影成 `presented`（前后截图逐字节一致，`assets/ux-c1-replay-entries-*`）；
        临近提醒改发通用 `notice`；用量入口迁为 owner popover surface（U13：契约 `layout: 'popover'` +
        `surface.report.progress/label`，App `PluginComposerToolbar`，实现验收 `assets/ux-composer-popover-addon-v1-impl-*`）；
        Core 删除 `Compaction*Event` / `ContextPressureEvent` / 两种专用回放条目 / 派生重绑特判，App / CLI / Trajectory 删除
        专用分支；平台中性改名 `WindowUsage` / `pending-coalesce`、删 `spillDir`；owner 标识改名 `context-management` /
        `tool-output-spill`；平台历史测试改合成扩展事件或删除（Core 归属自检、`@topos/ui` 的 `blob_read` 身份用例）。
        关闭四件：五包领域字节扫描为零；删包后除 acceptance 外 build/typecheck 通过；空 catalog 与撤销回放降级、
        停用 fail-closed；owner 191 条用例通过。
        变异（均逐字节还原）：契约 popover 槽限制失效 / progress 上界放开 / label 不限长各红 1；owner 判断逻辑忙停不收窄 /
        不丢迟到响应 / 打开不认上升沿 / 换会话不清空各红 1（最后一项首轮存活，补用例后红 1）；App 换会话不清上报 /
        无会话出钮 / 浮层进上方一行 / 工具条不看布局各红 1（最后一项首轮存活，补用例后红 1）；门禁 core 注入 / desktop 注入 /
        正则漏 compaction / 去掉不分大小写各红 1、扫描面退回三包首轮存活、补钉子用例后红 1。
        **偏差 / 待确认**：CLI 提醒句改与 App 同一句（不再带阈值）；Trajectory 压缩记录标题随通用描述改字；
        一行说明截断不认 `@` 提及；用量浮层实现截图为肉眼对照、未逐像素。
- [x] 10.9 C3 Artifact：C3a Core/Host/CLI/插件间 control → C3b 转录文件块 → C3c 资料库页 owner
      surface（7–12 亿）。
  - [x] C3a Core/Host/CLI/External 集成层迁出（分支 `feat/plugin-hardcut-artifact-core`，2026-10-08）：
        发布 / 取代改由 owner 以 `pluginEventType('@topos/plugin-artifact', 'published' | 'superseded')` 的
        命名空间 agent 帧发出，视图形状（`ArtifactView` 等）迁入 owner `artifact/view.ts`，发布帧内联通用
        `display` + `message`、取代帧带 `message`（**偏差**：二者是跑完即散的 agent 帧，不进会话日志、从不进模型
        请求，无 `modelProjection` 可封存；「封存」落在帧内联的通用描述上）；Core 删四个类型与已知事件登记，
        `artifact-not-found` / `artifact-cleaned` 并为中性 `resource-not-found` / `resource-removed`，预览接缝
        `ArtifactPreview` 改名 `FilePreview`，注释中性化。Artifact 新增三个可被调用的 control
        `library.publish-file` / `library.restore-versions` / `library.fetch-reference`（版本事务、取代帧补齐、按
        标识交付字节，内容 base64 往返）；External 以**可选依赖**声明 Artifact，`createExternalFileLibrary(peers)`
        是唯一调用半边，`restoreExternalFileVersions` 迁入 External；Host 的 `external-output-files` 只剩认领与
        读字节、`external-file-versions` 删除、引用取字节经 External 门面的 `files`，Host / CLI 的
        `@topos/plugin-artifact` 生产 import、vitest alias、`package.json` 依赖归零。U10 运行期一半：
        `PluginScopeContext.peers` 由 `createPluginDataScopeRuntime(registry, { peerInvoker })` 按生命周期贡献的
        确切 generation 签发（授权与账本同 `createPluginPeerAccess`）；Host 与 CLI 两个组合根都接上，CLI 另给
        `PluginCliCommandContext.peers`（`topos-cli/src/commands/plugin-peer-control.ts`，目标侧只给通用运行资源，
        `dataScope: 'user'` 的 control 在 CLI fail-closed）。CLI 产物专用 view / frozen 行 / 展开面板删除，改走 G2
        通用渲染。进程授权 `authorizeProcessLaunch` 把 `degraded`（可选依赖缺席仍在跑的那一代）视同 `active`，
        否则停用 Artifact 会连带拒绝 External 的档案检查进程。App 只做最小适配：`shared/lib/artifact-frames.ts`
        认回两种帧，转录产物行与资料库实时补行视觉不变（转录用例断言逐条不改）。Host 依赖真实 Artifact 的 11 份
        用例迁入 acceptance（`test/host/artifact-library/**`、`external-*-files-wire`、`fixtures/artifact-host.ts`），
        Host 侧认领用例改用合成入库端口。门禁 `artifact-platform-ownership` 扩到五包按领域字节扫描，App 残留按
        C3b / C3c 逐文件棘轮清单（61 份）。Wire：真实 Host + External + Artifact 入库/取代/回放/降级四条、真实 CLI
        组合下 External 清单授权到 Artifact 与 CLI 数据作用域签发两条、CLI 通用渲染一条。变异（均逐字节还原）：
        门禁 Host/CLI/Core/App 清单外注入各红 1、清单多一项红 1、删 `library.` 判据红 2；U10 放过未声明依赖红
        runtime 3 / CLI 1 / 验收 2，放过未声明方法红 runtime 2 / CLI 1，CLI 端口绕过平台授权与账本红 CLI 3，
        CLI / Host 数据作用域不接执行体各红验收 2 / 5；进程授权放过未运行状态红 1。
  - [x] C3b 转录文件块（分支 `feat/plugin-hardcut-artifact-transcript`，2026-10-09，裁决与截图见 design §23.16）：
        U14 `files` 文件块落地——core `DisplayFile`（不透明标识 / 名称 / 大小 / 媒体类型 / 不透明定位符 / 状态 /
        `replaces`，封存闭集），App 解码器把文件块摘成 `Presentation.files`；按 key 覆盖落在文件条目
        （(owner, id) 后到者整条替换、位置取首帧，`replaces` 只改同一 owner，指向不存在的文件不改别的行，已取代的
        不因重发复活；**偏差**：不用 `ExtensionDisplay.key` 整张替换，那会把新版挪回旧版那一轮）。Artifact 发布帧
        `display` 换成一个文件块，取代帧补 `display`（取代者 + `replaces`）；CLI 通用渲染逐份接「名称 · 大小」。
        App：转录产物行、取代改写与 `shared/lib/artifact-frames.ts` 删除，行类别 `file`，产物棚等改名为通用文件块
        （`FileShelf` / `ImageFileGrid` / `ImageFileTile` / `FileIdentity` / `transcript-files` / `transcript-file-block`）；
        回放补行改收通用 `TranscriptFileRecord`（组合根 `transcriptFilesOf` 从资料库会话查询映射，C3c 换文件来源）；
        转录本地预览 / 解释兜底删除（产线从不走到，打开文件只经宿主那一份预览）；通用文件预览迁为
        `features/file-preview`、截断提示迁 `shared/ui`、缩略图契约另立 `FileThumbnail`；资料库页实时补行自带对 owner
        发布帧的过渡读法（C3c）。门禁 C3b 组 11 份清零并删去，C3c 组随预览迁出删 5 份、余 45 份。
        前后截图亮/暗 × 宽/窄 + 差异档六张逐字节一致（`assets/ux-c3b-file-shelf-*`）。
        Wire：真实宿主 + 真实 Artifact 两次运行发布与取代 → App 转录取代者一行、旧版不上屏，撤销 owner 后回放无
        文件行；External 封存的文件帧回放进文件区；CLI 真实组合发布与取代各打一行文件名。
        变异（均逐字节还原）：文件行身份不带 owner 红 1（跨 owner 用例）；`replaces` 不标旧版红 6；回放补行断掉红 8；
        封存判据放过未知字段红 1；解码器不截断红 1；CLI 打出已取代的那份红 1。
        **已知口子**：补行与实时行按不透明 id 去重、不带 owner（补行说不出 owner）；取内容 / 缩略图仍按裸 id 走组合根，
        不按 owner 路由（C3c 文件来源接上后收口）；`onOpenLibrary` / 折叠行「在我的文件中查看」仍指资料库页（C3c）。
  - [x] C3c 资料库页 owner surface（分支 `feat/plugin-hardcut-artifact-library`，design §23.19，台账行关闭）：
    - [x] UX 初稿 S-APP-25 … 28（基线 + 目标 + iframe 三态 + 浮层边界 + 入口两案，亮 / 暗 / 390px）；2026-10-09 用户裁决三项均选 A
          （入口原位 `navPlacement: primary`、浮层留在 iframe 内、「添加到任务」走 `composer.insertText`）。
    - [x] U15 通用文件来源：契约 / Host 投影 / Artifact 来源与两个 control / App 命令面板、`@`、检视「产出」、转录补行
          改读条目并按 owner 路由；C3b 两个口子收口；门禁 C3c 清单 45 → 27 份。变异与截图等价见 §23.19 实现记录。
    - [x] 通用文件预览 / 正文排版 / 主题原语迁入 `@topos/ui`（App 原路径转接）；「我的文件」页迁入 Artifact route 槽隔离界面，
          `navPlacement` 闭集 + `fileSources[].surface` + `conversation.list`；App 删资料库路由 / 宿主动作 / 实时补行 / DTO，「在……中查看」
          改开来源声明的界面，停用原位说明；门禁 C3c 清单清零并删除；删包闭包（Artifact + 验收包 + 发行目录条目）build / typecheck 通过已还原；
          实现截图与基线逐像素对照（宽窗 12 / 32 像素、窄窗 0）。变异与已知差异见 design §23.19 实现记录（第二段）。
    - [ ] **平台缺陷（另立任务）**：宿主 `/plugin-surface/` 的 CSP `style-src 'self'` 拦下 antd 运行时样式、且缺 `Access-Control-Allow-Origin`
          使沙箱界面的模块脚本 / 样式表按 CORS 加载失败——所有 vite 打包的隔离界面在真浏览器里都受影响，需裁决 CSP 放开方式（nonce 或 'unsafe-inline'）。
- [x] 10.10 C2 Memory（2.5–4 亿）。台账行已关闭（证据见台账）。
  - [x] UX 初稿 S-MEMORY-01 v1 与 design §23.13 就绪（两种放置对比，推荐方案 A）；**2026-10-08 用户裁决采用方案 A**，
        组名「模型与能力」，停用提示文案见 design §23.13。
  - [x] C2-1 Core 记忆作用域表与 `memoryDir`/`paths.memory` 删除（原子提交）；C2-2 回放 `presented`「参考记忆」；
        C2-5 工具摘要规格；C2-8 非设置部分（CLI `TOPOS_MEMORY`、Host/CLI/Core/App/UI 点名用例与注释）；
        验收领域字节门禁 `memory-platform-domain-bytes`（含只许缩的待迁出名单，变异三处各精确红 1 条）；
        acceptance 补声明 `@topos/plugin-memory`、`@topos/plugin-context` devDependency。
  - [x] C2-6 / C2-7 设置页迁 owner surface（S-MEMORY-01 方案 A，实现验收见 design §23.13）；门禁待迁出名单已清空，台账行已改「关闭」。
  - [x] 记忆上下文事件改为 `plugin.<pluginKey>.context` 并内联封存模型投影与展示描述；owner 停用后回放由封存
        描述还原（原已知口子关闭）。
  - 已知口子：记忆设置 iframe 的主题 token 由 owner 自带一份，主题包与用户字号不进入该页（与知识库等 surface
    同一现状）。
- [x] 10.11 C4 Work（2.5–4 亿）→ C5 Subagent（2–3.5 亿）；App 层 C4→C5→C6 串行。
  - [x] C4 Work（分支 `feat/plugin-hardcut-work`，2026-10-08）：①线上契约 `protocol/work.ts` / `work-sync.ts` 整份迁入 owner 的
        浏览器安全窄入口 `@topos/plugin-work/wire`，`work.delta` / `work.focus` / `job-settled` 改 `pluginEventType`，core 已知事件表与
        导出删去；②`work.injected` 改为 `plugin.<key>.injected` 扩展事件，内联封存模型投影、`uiPresentation: none`，owner `replayEntry`
        产通用 `presented`，core `WorkInjectedEvent` 与观察面 `work` 档、CLI 脱敏条目删除；③§23.4 旧工作项裸 `subagent` / `member`
        执行者读到即 `legacy-assignee` 明确报错、不执行、不迁移；④U6/U7 首个生产者：owner 按会话维护清单卡归属与焦点，发键控清单卡
        与每项活动行，App 删除 `TaskListCard` / `transcript-work.ts` / `'task'` 行种类 / `work_*` 摘要表 / 活动面板工作项分支，
        `work_create` 摘要改由 manifest 声明；⑤Host 的 Work 用例迁入验收包、Host 依赖与别名删除；Wire：验收包
        `work-cards-wire`（真 catalog → 真 Host → 描述符帧 → App 转录）与 `session-replay-rpc`（presented / 撤销降级）。
        变异：旧执行者闸 4/2/1/1、封存闭集（mark/status/标签上限）各 1、App 标记闭集 2、owner 生产者（开工不撤/空卡不撤/基线建卡/焦点不排后）
        1/2/1/1、CLI 活动帧不静默 1，活动面板去重见下方已知口子前的记录；均逐字节还原。**Work 行未关闭**：App 仍经
        `@topos/plugin-work/wire` 过渡窄入口给团队活动面板（C6）与外部 Agent 任务列表刷新判据（C8）取类型，见已知口子。
        追加（2026-10-08，用户裁决）：`work_update` / `work_waive` / `work_query` 摘要由 owner 同键吸收卡恢复（design §23.9「工具卡
        吸收」），回放回执补带 `owner`；Wire：验收包 `work-tool-absorb-wire`（实时与撤销后回放）。变异：跨 owner 吸收放行 1、回查失败
        仍吸收 2+1（验收）、回放不读封存描述符 2+1（验收）、回放回执丢 owner 1+1（验收），均逐字节还原。
  - [ ] C5 Subagent（分支 `feat/plugin-hardcut-subagent`，2026-10-09，落地记录 design §23.17；**台账行未关闭**）：
        ①报告改 `plugin.<key>.report` 扩展事件，内联封存模型投影 / 历史卡描述符 / 作证 `derivedSessionId` / 计量 `metric`，
        回放产通用 `presented`；线上只发 owner 键控卡（开始 / 收尾，`correlation.key` = 工作项标识，吸收派发工具卡）；
        ②U11 三件零生产者原语随本片落地（`ExtensionEvent.derivedSessionId`、`derived-session` 块、App `DerivedSessionLogView`），
        另增文本块 `callout`；G5 计量（`SessionStats.metrics`、Host 计量卡配装、资料页排行卡）替代 `SubagentStats`；
        ③删 core `protocol/subagent.ts`（含 `continuable`）、`SubagentReportEvent`、会话→AgentEvent 重放投影、`'subagent-report'`
        回放档，CLI 专用翻译 / 脱敏 / 死环境键，Host / CLI / App 依赖与别名，App `'subagent'` 行种类与过渡代码、活动面板子代理
        分支与门禁允许项，UI 措辞表两键；④Wire：验收包 `host/subagent-cards-wire`（真派出 → 卡 → App 转录 → 作证计量 → 计量卡 →
        撤销后回放）、`cli/subagent-cards-cli-wire`（打行 + 撤销后 `topos replay`）；补修 App 统计总览解码丢 `metrics`。
        截图：活动面板 0 差异，实时卡与执行记录弹窗等价。关闭判据：①平台领域字节为 0②删包闭包被 Team 挡住（去掉 Team 依赖后错误
        全部是 Team 模块，待 C6 后重验）③空 catalog 通过④owner 用例通过。变异见 §23.17（16 组，均逐字节还原）。
  - [x] C5 后续（用户裁决 2026-10-09，S-APP-18，design §23.17 子节，UX 初稿 → 实现 → 截图验收）：①`ExtensionDisplay` 卡级
        `status`（六值闭集，只管卡头色调、不进活动面板，缺席回落 `activity.status`），子代理历史卡填写；②派出 / 等待两张工具卡由
        owner 同键吸收卡接替（入参 + 结果、称呼解析不出不吸收、派出只落日志），App 两条摘要与回查删除，平台领域字节清零。
  - 接口变化（G4 已落地）：C5.4 整体由 G4 完成。`childSessionIdOf` / `isChildSessionId` 已委托 core
    `derivedSessionIdOf` / `parseDerivedSessionId`，`session-id.ts` 新增 `SUBAGENT_PLUGIN_ID` / `SUBAGENT_SESSION_MARK`，
    manifest 登记 `derivedSessions: [{ mark: 'sub', attested: true }]`；`ChildSessionLog` / `ChildRunUsage` 的 `subagentId`
    已改名 `localId`，`'report'` 改 `'attested'`。C5.3 把 `subagent.report` 改成扩展事件时须同片补通用作证字段
    （`ExtensionEvent.derivedSessionId`，inspect 改扫它），C5.5 的执行记录描述符块经 `session.replay` 的
    `parentSessionId` / `ownerPluginId` 走 Host 已有的结构校验。Host 与 vitest alias 中残余的 subagent 引用只在测试里。
- [x] 10.12 C6 Team（5–9 亿，含开放召唤；`TOPOS_TEAM` 删除）。
  - [x] C6 第一阶段（分支 `feat/plugin-hardcut-team`，2026-10-09，落地记录 design §23.20）：C6-2 团队目录走 `dataDir`、
        C6-1 成员帧与唤醒事件迁入 owner 命名空间并删 core 类型、C6-3 开放召唤引用（G4 `summonProviders`）、C6-4 Host / CLI 装配
        归零与成员运行时槽（G7，External 已贡献 `local-cli`）、C6-8 前半（验收门禁 `team-platform-domain-bytes`，core / Host /
        CLI / desktop 团队字节清零）。变异 10 组（9 组有红，Host 层启用集合判据与代状态冗余 0 红，如实记录）。
  - [x] C6-5 / C6-6 / C6-7 App（分支 `feat/plugin-hardcut-team-app`，2026-10-09，UX 初稿与实现记录 design §23.22）：团队活动
        分区迁 Team 的会话检视分区（S-APP-20）；成员转录卡迁实时卡实例（S-APP-19，用户裁决 B）；`/` 删团队分区、`@` 成员经通用
        候选提供者（S-APP-21）；App 对 `@topos/plugin-team` 的依赖、别名、审计放行与 gallery 删除，门禁待迁出名单清空。
        三行重验：Team、Subagent 关闭；Work 仍被 App 外部 Agent 那一处窄入口挡住（C8）。**执行导轨按 B2 过渡留在转录顶层，
        B1 归 C8-4、待用户确认**（design §23.22「执行导轨」）。
  - 接口变化（G4 已落地）：`memberSessionIdOf` / `isMemberSessionId` 已委托 core 派生会话原语，新增导出
    `MEMBER_SESSION_MARK`，manifest 登记 `derivedSessions: [{ mark: 'member', attested: false }]`，标识逐字节不变；
    `ChildSessionLog` 归属字段 `subagentId` 已改名 `localId`（成员不作证，仍按 `caller` 归属）；Host 已不为派生会话
    import `@topos/plugin-team`（其余 Host 引用归 C6-4）。`isMemberSessionId` 现只看最外一层派生（原实现取第一处记号）。
- [x] 10.13 C8 External Agent（5–9 亿，含 CLI `run --agent` 兼容轨删除与 owner 子命令）。
  - [x] 10.13.1 第一阶段·非界面层（分支 `feat/plugin-hardcut-external-agent`，2026-10-08，裁决 design §23.14）：
        C8-1 删 contract/runtime/node-api/CLI 四处 `legacyCliCompatibilities` 全轨，固定会话改 owner 子命令
        `topos external-agent run --agent <档案> --project <目录> [--session] [--authorize-task]`，CLI 插件命令统一给通用
        `sessionHost` 与按 exact owner 签发的 `processRuns`，删零读取的 `TOPOS_EXTERNAL_AGENT`，CLI 帮助/README 同步，
        依赖真实 External 的 CLI 用例迁入 acceptance `test/cli/external-run/`；C8-2 U18 会话呈现原语，External
        message/result/files-restored 改 `pluginEventType` 并写入时内联封存模型与展示判定，删除进程全局投影登记，过程帧经
        `present()`，Host 历史/恢复重放与 CLI `topos replay` 不再借 owner 投影器，trajectory 删两行静态表；C8-5 Host 的
        external-presentation / output-files / file-scope / file-notice 迁入 owner；C8-3 U19 会话输入认领与 U20
        hidden/reusable/annotations，Host 外部输入路由、`@` 直接指挥、固定引擎会话、队列镜像、输入与文件引用、交接授权迁回
        owner。变异（均逐字节还原）：CLI 替他人签发 processRuns 红 2、不传 processRuns 红 2（不带 registry 签发 0 红，
        registry 只管代存活，由 cli-process-platform 单测覆盖）；U18 先发后写红 1、重放不展开红 3、不复验代红 1、终端不取
        portable 红 1、结论不封存模型判定红 3；U19/U20 双认领 红 runtime 2 / Host 1、附注广播 红 1/1、control 不校验认领者
        红 Host 1 + 验收 1、队列转给非认领者 红 1、claim 抛错回落主模型 红 2、hidden 不过滤 红 Host 1 + 验收 1、排空不交还
        红 1、owner 丢 hidden 投影 红 1/1；`forwardSessionQueue` 的 `claimant === undefined` 判据杀不死（与快照判据冗余）。
        补（主会话裁定，fail-closed）：整条归属的会话认领时写归属事实 `topos.session.holder`（core
        `sessionHolderEvent/Of`，随日志重建），之后只问归属者；归属者缺席（停用/撤销/不在目录）Host 提交与 CLI
        `topos run --session` 一律拒绝（`SESSION_HOLDER_UNAVAILABLE`，CLI 退出码 2），CLI 插件命令的会话也记归属。
        变异：不持久归属 红 2、缺席放行 红 2、按内存认领代替日志事实 红 3、不限只问归属者 红 1、CLI 不拦 红 1、
        CLI 不记归属 红 1。
  - [x] 10.13.2 C8-4 Team 成员委托与召唤（2026-10-09，design §23.21）：C6 第一阶段已删 `member-external-delegate.ts` /
        `run-wiring-team.ts` / `agent-delegate.ts` 并提供 G7 槽；本片删 Host `summon-external-runtime.ts`、`external-agent-scope.ts`
        （并入 C8-6 待删的 `legacy-external-session.ts`）与 node-api 过渡字段 `runtimeBinding` / `PluginSummonRuntimeBinding`，
        Host 召唤留痕不再写 `topos.external-agent.binding`。新通用原语：召唤提供方可选 `transition(ctx)`（改选前后涉及本目录时由平台在
        改选锁内调用，`commit()` 恰好一次，带进程级 `slots`；runtime `transitionPluginSummon`），解释结果 `unrouted:{message}`（装配时
        `SUMMON_NOT_ROUTED`）。Team 的召唤提供方经 G7 找恰好一个 `local-cli` 贡献者调可选 `adoptSession`，其余收回；缺席 / 歧义
        `SUMMON_NEEDS_CAPABILITY`、A2A `SUMMON_RUNTIME_UNSUPPORTED`（三段式随迁 Team）；External 的 `adoptSession` 迁入原绑定逻辑
        （那一档取当下那一条、同位不动、落定失败恢复、解绑掐在飞任务、`SUMMON_RUNTIME_UNAVAILABLE`，留痕改为 owner 命名空间
        `binding` 事件）。G7 任务增 `correlationKey`（= 工作项标识），External 成员任务的每一帧 `present()` 带 `correlation.key`。
        **回归修复**：召唤来的绑定不再写会话归属（`holdSession`），否则取消召唤后下一句被 `SESSION_HOLDER_UNAVAILABLE` 拒绝。
        Host 用例迁 acceptance `summon-external-runtime-wire`（Team + External 真实目录，16 条，含 External 停用时召唤被拒、召唤后停用
        下一句不交主模型）。变异（均逐字节还原）：G7 歧义仍选第一个 Team 红 1；档案交给所有贡献者（跨 owner）Team 红 2；Host 槽不按
        启用集合（External 停用仍解析出运行时）验收红 1；装配不读 `unrouted` Host 红 1 + 验收红 2；不核对 commit Runtime 红 1；
        帧不带归并键 External 红 1；召唤绑定仍写归属 验收红 1。
        **未做**：`external-conversation-fixture.ts` / `external-poll.ts` / `external-wire-fixture.ts` 仍被 Host 的
        `external-agent` / `external-startup-failure` / `external-thinking-live` 与验收包十余条用例共用，随 C8-6/C8-7 一并迁。
  - [ ] 10.13.3 C8-6 App owner surfaces（先出 UX 初稿）：`features/external-agent/**`、实时帧类型
        `topos.external-agent.message`（App 按它画具名回复）、Host `legacy-external-session.ts`（`session.create.engine` /
        列表 `engine` / `hasExternalTasks` / `configureExternalSession`）、`external-agent-rpc.ts`、App 附注读回约定；插件停用时
        `@` 与固定引擎会话落主模型，需由界面说明。
    - [x] 10.13.3a UX 初稿与 spec 就绪（2026-10-08，design §23.15，屏幕 S-APP-11 … S-APP-17 + S-APP-11b，**v2**，状态：初稿）：
          设计源 `assets/external-agent-surfaces-v2.html`，PNG 10 屏 × 亮/暗 + 7 张 390px；现状基线 6 组（真实组件离线夹具）；v1 被替代、留作历史。
          spec `plugin-application-surface` 场景「External Agent 界面迁移的等价与新增可见态」同步到 v2。
          已裁决（2026-10-08）：用户 ②运行记录并入「任务监控」分区、⑤停用后 `@` 候选列表底部提示；主会话 ①宿主只回错误码 + 插件标识、
          文字由 App/CLI 按显示名拼、插件标题统一为「Agent 运行时」，③档案页为 External 自有 route，④「尚未发布」由平台推断，
          ⑥未就绪禁用发送。设计层未决：无；实现项 5 已裁决：删除 `NewEngineSession` 与浮动 `taskCards`（用户裁决，2026-10-08）。
    - [x] 10.13.3d S-EXT-01 UX 初稿与 spec 就绪（2026-10-12，design §23.15，状态：待确认）：档案 route 由宿主独占页面级边距；
          首屏以同栅格静态骨架覆盖外观与档案并发读取期间，不再把未返回的档案误画成空态。可编辑 HTML、确定性渲染脚本及亮暗加载/内容四图已归档。
    - [x] 10.13.3e 按 S-EXT-01 修复重复页边距与串行首屏：route 根去除第二层页面级 padding；连接后立即预取档案并与外观请求并行，
          React 挂载后复用该请求；未就绪时显示同栅格静态骨架，成功空列表才显示空态。全包 164 个测试文件、890 条用例通过（另 3 条既有跳过），
          类型、lint、surface 构建与 Impeccable 检测通过；三项变异（恢复 20px 横向边距、把预取移回外观请求之后、取消初始 loading）各精确红 1，均逐字节还原；
          亮暗实现真身截图已归档。
    - [x] 10.13.3c 行为与非界面部分（2026-10-10，design §23.23）：绑定即写归属（变异 不写归属 验收红 1）；归属会话召唤
          fail-closed `SUMMON_SESSION_HELD`（放行 Host 红 2）；召唤提供方停用时平台统一取消召唤并收回代管方（不盯排空 验收红 1、
          认领前不补做 验收红 2、External 收回不解绑 验收红 2）；执行导轨 B1（成员帧照旧推送 验收红 1 / External 红 2、出口不按
          任务分 External 红 2、Team 不核归并键 Team 红 1、条目帧往下传 Team 红 1）。续作三处：判据改「提供方不在运行」含加载失败、
          收场不取消（判据退回 Host 红 3、收场不停监听 Host 红 1）；`transcript: false` 刷新与重开都不在顶层再回放（重放不看这一格
          core 红 1 / 验收红 2、External 退回 record 投递 验收红 1 / External 红 2）；过程卡与工具行折法迁入 `@topos/ui`、导轨复用
          （卡内自画工具行 Team 红 1、压缩不报 omitted Team 红 2、记号计入省略数 ui 红 1），实现对照截图逐像素差异只在行内代码那一行；收尾封存历史卡（不封存 Team 红 1 / 验收红 1、不同键 Team 红 1 / 验收红 1、回落在线
          插件 Team 红 1 / 验收红 1、执行体不追加 Team 红 1）。
          均逐字节还原。
    - [x] 10.13.3b′ App 界面迁移部分（2026-10-10，分支 `feat/plugin-hardcut-external-agent-app`，design §23.15「v2 修订」与
          「C8-6 App 界面迁移实现记录」）：平台原语六组（归属插件处境 + `session.holder`、恢复空窗、`@` 停用说明行、`speech`
          帧、输入框放置位/收件人/附注、插件面板）；App `features/external-agent` 整体迁入 External `src/surface`，八块 owner
          界面；App 领域字节门禁零命中；Work 的 App 过渡窄入口删除；真 Host Wire 与 39 张实现截图。遗留见实现记录末尾。
    - [ ] 10.13.3b 界面实现（Red → Green → Refactor → Wire），按 design §23.15「C8-6 实现项」：①宿主拒收只带错误码 + 归属插件标识；
          ②插件目录标题改「Agent 运行时」；③External 自有档案 route、撤 Team 的「Agent 运行时」页签（与 C6 协调）；④**回归修复**
          「智能体 → Agent 运行时」页签自 `e584410b2` 起正文为空，补用例；⑤`NewEngineSession` 与浮动 `taskCards` 删除（用户裁决，2026-10-08）；
          ⑥首项「绑定动作即写入归属」。完成后补「实现验收」截图逐屏对照。
  - [x] 10.13.4 C8-7 收口（2026-10-10，design §23.24）：删 Host `external-agent-{runtime,wiring,rpc}.ts`、
        `legacy-external-session.ts`、`legacy-external-process-scope.ts`、`HostSession.engine/hasExternalTasks`、Host/CLI 依赖、alias
        与审计白名单，owner `ExternalRuntimePlatformPort`；宿主 I/O 改由通用能力 `PLUGIN_USER_RUNTIME_CAPABILITY`（`open()` 受用户作用域
        守卫）供给，owner 自拼；固定引擎会话绑定迁入 owner（`external-agent.session.bind`，取代 `session.create.engine`），委派子会话经
        owner 会话工厂。Desktop 铺包用例改取平台监督器；Host/CLI 点名 External 的门禁迁入验收包；验收约二十份 External 用例改经 owner
        控制方法与通用原语断言。新门禁 `external-agent-platform-domain-bytes`（平台五包整树 + 轨迹源码零命中）。变异（均逐字节还原）：
        Host 恢复 owner import 验收红 2；绑定不写归属 owner 红 1 / 验收红 2；委派会话不经 owner 工厂 验收红 1；宿主不交注入启动口
        验收红 7。删包终验 `--closure` 与 `--empty` 见台账行。
- [x] 10.14 ~~C9 Desktop Pet —— 本轮延后~~ **已取消**：用户裁决（2026-10-11）丢弃桌宠特性，不迁出，整块删除（design §23.4、§23.28），
      台账行记为「已移除」。
  - [x] 10.14a S-APP-30 UX 初稿与 design 就绪（移除桌面宠物的可见入口，design §23.28，状态：初稿）
  - [x] 10.14b 删除：App 界面与偏好、Host 配置字段与 RPC、Desktop 窗口 / 命令 / 指针穿透、插件包与发行条目、素材管线与制作技能、
        验收包桌宠用例与 `KNOWN_APP_DEBT`；用户盘上数据保留不读（design §23.28 实现记录）
- [ ] 10.15 D1 横切收尾：`host-capabilities` 启用判定迁入 plugin-runtime、`capability.*` 并入
      `plugin.*`、文案表插件行、平台包依赖与 alias、Tauri `topos-plugin` scheme/CSP；
      `tools/verify-plugin-removal.mjs` 按依赖闭包逐个删包 + 空 catalog 终验（Desktop Pet 除外，2–4 亿）。

  - [x] 10.15a 能力块退役（非界面）：启用判据迁入 `resolvePluginEnablement`，Host / CLI 两个组合根接线，`capability.*` →
        `plugin.list` 启用栏 + `plugin.set-enabled` / `plugin.set-model`（design §23.27）
  - [x] 10.15b S-APP-29 UX 初稿与 spec 就绪（内置插件卡不再显示包级标识，design §23.27，状态：初稿）
  - [x] 10.15c S-APP-29 界面实现与对照验收（design §23.27 实现验收）

依赖：A1→{A2,A3,A4,B1}；G 依赖 A1、B1；C 各片依赖 G；D1 最后。合计约 49–80 亿（不含 C9）。

### 已知口子（§10）

- **旧前缀插件事件复扫（2026-10-30，`fix/completed-turn-process-fold`）**：按 `topos\.[a-z-]+\.` 复扫插件
  `src/` 里的事件类型。`@topos/plugin-image-generation` 的结果卡曾用 `topos.image-generation.image`，平台解析
  不出归属、也不落盘，**已在本分支迁到 `plugin.<pluginKey>.image` 并封存描述符**（裁决见
  `topos-assistant-process-summary` design 裁决 6）。**仍未关闭一处**：`@topos/plugin-external-agent` 的
  `src/service.ts` 往会话日志追加 `extType: \`${EXTERNAL_AGENT_NAMESPACE}.execution\``（即
`topos.external-agent.execution`），既不走 `plugin.<pluginKey>.*`，也不带 `modelProjection`/`uiPresentation`判定。它是审计记录、不是展示事件，迁移会改变落盘字节与回放判定，需单独评估，未在本分支改动。
其余命中均为告示码、配置键或存储键（如`topos.context.pressure`、`topos.memory.proposal`），不是事件类型。
- **普通会话里的 `@` 提及在 External 停用后按普通文本交给主模型**（C8-3，主会话裁定可接受）：只有整条归属的
  会话（固定执行引擎，认领时 `holdSession`）写入归属事实 `topos.session.holder` 并在认领者缺席时 fail-closed；
  逐句认领的 `@` 直接指挥不写归属。
- **宿主重启后外部任务队列要等 owner 再发布才显示**（C8-3，接受）：attach 不再向运行时拉队列，认领者经
  `publishQueue` 推送快照；重启后首个快照出现在 owner 下次汇报时。
- **归属事实只拦提交，不拦已在内存里接管**（C8-3 补）：宿主重启后、该会话下一次提交读到归属之前，别的插件的
  `sessionControl.adopt` 只受内存认领表约束；提交判据与「只问归属者」始终以日志为准。会话一旦绑定但从未提交过
  （`session.create.engine` 之后停用插件），日志里还没有归属，首句会落主模型——~~归属随 C8-6 改由绑定动作写入~~
  **已关闭（C8-6，design §23.23）**：绑定动作即写归属。
- **App 仍经 `@topos/plugin-work/wire` 过渡窄入口取工作项类型**（C4 引入，C8 删除）：C6 之后只剩外部 Agent 任务列表刷新判据
  （`features/external-agent/data/port.ts`，C8）。Work 归属门禁对这一个窄入口登记了允许项，依赖门禁同。Work 台账行因此未关闭。
- ~~**Subagent 删包验证被 Team 挡住**（C5）~~：C6 第二阶段后已重验通过（删 {team, subagent, workflow, 验收包} 后全仓 build 与
  平台五包 typecheck 零错误），台账行关闭。
- ~~**成员卡里不再有执行导轨**（C6-6，B2 过渡）~~：**已关闭（C8-6 B1，design §23.23）**。成员的执行过程只在它的卡里出现
  （`transcript: false`，刷新与重开同一个答案）；收尾时封存同键历史卡（`steps` 块），重开会话与 Team 撤销后都由它还原。
  残留：历史卡是通用描述符卡，抬头与 Team 卡面不同（与子代理历史卡同一处置）；导轨状态句由 `ProcessSteps` 画一行说明，
  迁移前是 App 的提示行。
- **Team 界面里的 antd 按钮不吃 App 的 `antd-button.css` 全局覆盖**（C6-6，既有形态延续到新界面）：插件 iframe 只加载
  `tokens.css` 与本插件样式，hover 边框宽度钉在同一组变量上那条规则到不了这里（协作页面板从前就是这样）；成员卡样式表里
  已守住「不写 `border: 0 / none`」。
- ~~**`@topos/ui` 仍持有成员语义的 DTO 与措辞表**~~ **已关闭（D1，`af6393928`）**：名单行主理人判定改中性布尔 `lead`，
  `memberIdentityOf` 并入 `seededIdentityOf`，零生产者的 `kind: 'member'` 分支与 `PROCESS_KIND_LABELS` 删除、「成员」退路词迁回
  Team 成员卡；`ASSIGNEE_LABELS['topos.team.member']` 在本基线已不存在。
- **命令行子代理行改按 G2 通用规则**（C5）：开始帧也打一行、收尾只摆结论首行、`topos replay` 历史行只有「称呼 · 终态」，
  不再逐字重放报告全文。
- **会话检视列「任务」分区保留为 App 原生的通用活动分区**（C4，偏离 G 文档 K9，主会话 2026-10-08 已接受）。
- **清单卡归属只活在进程内存**（C4）：进程重启后再动的旧项落进新一轮的卡；转录卡本就不进会话日志。
- ~~`work_update` / `work_waive` / `work_query` 无工具卡摘要~~（C4）：已关闭（2026-10-08，用户裁决），由 owner 发同键吸收卡恢复，
  不新增原语（design §23.9「工具卡吸收」）。CLI 清单卡帧与吸收卡帧按 G2 规则每帧一行。
- **轨迹页工作项注入条目标题由「工作上下文」改为「任务清单」**（C4，主会话 2026-10-08 已接受）。
- **封存描述符型 `presented` 暂无生产写入者**（G2 引入）：键控已由 C4 清单卡、`presented` 的 owner 投影一级来源已由
  C1 Context / C2 Memory / C4 注入事件、命名空间吸收（`absorbsToolCallId`）已由 C4 工具吸收卡首次生产（回放回执随之补带
  `owner`）；封存描述符二级来源已由 C5 子代理报告事件首次生产（撤销后回放由封存历史卡还原，验收包 `subagent-cards-wire` / `subagent-cards-cli-wire`）。
- **CLI 终端只追加，键控替换与吸收工具卡不适用**（G2 偏差）：每一帧照实打一行，design §23.8 已记。
- **派生会话隐藏按格式判，范围比此前略宽**（G4 引入）：此前只认 `--sub-` / `--member-`，现在任何
  `<会话>--<3–16 个小写字母>-<…>` 形状的标识都不进任务列表与对话计数，与有无插件登记无关。界面与 CLI 生成的会话
  标识是 uuid，不会撞上；手工指定的会话名若恰好是这个形状会被当成派生会话隐藏。
- ~~**`extensionEventType` 是否删除仍归 D1**（G1 遗留）：U1 原语已有生产调用者（Context / Memory 写入，App、CLI、
  core 回放解析），旧拼接出口仍在。~~ **已关闭（D1，`23497028c`）**：`@topos/core/extension` 不再转出它；
  函数本身留在 `protocol/events`，唯一调用者是 `extensionDisplayEvent` 的撞名闸。
- **运行级拦截器（agent extension 交出的那几条）不在验收包的座次展开快照里**：它们随派生运行装配，
  静态生成拿不到；座位由公示表数字集合断言与各 owner 自己的用例（如 subagent 的
  `agent-extension-wiring.test.ts`）守着。
- **命令行不再带队**（C6-4，design §23.4）：`TOPOS_TEAM` 删除，CLI 没有召唤入口，Team 的运行贡献在 CLI 下不交团队与管理面配置。
- **Team 停用时 External 显示 degraded**（C6-4）：External 消费 Team 的成员运行时槽并声明可选依赖，平台按「可选依赖缺失」判定。
- **外部运行时接管已归 owner**（C8-4）：Team 经召唤 `transition` + G7 `adoptSession` 交 External 绑定。~~Team 停用时取消召唤
  无法通知 External 解绑~~ **已关闭（C8-6，design §23.23）**：代管方登记 + 平台收回，判据「提供方此刻不在运行」（含加载失败）；
  宿主正常收场不取消。
- **App 成员卡过渡期仍直读成员帧**（C6-1）：经 `@topos/plugin-team/browser` 的 `memberFramePayloadOf`，C6-6 按 §23.18 裁决改造后删除。
- **会话检视分区槽生产零插件贡献**（G5 引入）：平台原语与合成夹具 Wire 已就绪，但任务 / 产出 / 团队三个分区仍由 App
  自带绘制（占 order 100/200/300）。C4 判定「任务」分区已是通用活动投影、不再迁（见上），产出 / 团队由 C3c / C6-5 迁移。
- ~~**surface 槽没有加载超时**（G5 核查）~~：**已关闭（D1，design §23.26）**。全部 surface 槽共用 `SURFACE_LOAD_TIMEOUT_MS`
  （10 秒，至握手为止），会话检视分区另以首次上报为就绪、同一常量计时；超时进入既有「未能加载」态。
- ~~**插件伪造投影已无告警出口**（A1 引入）：旧轨 `fabricatedProjectionSink` 是全仓唯一把投影守卫降级
  说出来的出口，随 `kernel-plugins.ts` 删除；新轨 `plugin-runtime/src/activation.ts` 的守卫降级是静默的。
  bundled 插件今天本来就走静默那一路，不是退化，但「有告警」的路径一条都不剩，待 D1 决定是否补一条 notice。~~
  **已关闭（D1，`2577bca9b`）**：激活改用 core 的 `guardModelVisibleProjector`，每份登记第一次丢弃经
  `PluginRuntimeHostOptions.onProjectionDropped` 报出（只含插件标识、版本、代际、事件类型），宿主写 sidecar 日志、
  命令行写 stderr。
- ~~**`PromptDirectory.thirdParty` 与 `guardModelVisibleProjector` 已零生产消费者**（A3 引入）：二者唯一的
  写入点 / 调用点是被删的旧注册面 `kernel-plugin-contrib.ts`。作为纯原语保留在 core（`prompt/watch.ts`、
  `session/model-visible.ts`），节 id 前缀闸因此无人触发；删闸还是给发行目录打标记、以及新轨
  `plugin-runtime/src/activation.ts` 是否改用该守卫，交 D1 决定。~~ **已关闭（D1）**：`thirdParty` 连同目录侧
  前缀闸删除（`6e4248577`，代码注册的节照旧过前缀闸）；守卫由新轨激活使用并经 `@topos/core/extension` 转出（`2577bca9b`）。
- ~~**`scope/home.ts` 的 `pluginsDir` / `plugin()` 在 A1 之后零生产消费者**，A3 未删（不在本片文件清单内），交 D1。~~
  **已关闭（D1，`d25096017`）**：两格与包名分段校验删除。
- ~~**插件间 control 调用 CLI 未接**~~（G3 引入，C3a 已接）：CLI 插件命令与生命周期都签发 `peers`。残留：
  CLI 的目标侧上下文只有通用运行资源（无工作区/揭示/HTML 预览端口），`dataScope: 'user'` 的 control 在 CLI
  fail-closed；CLI 目前没有外部 Agent 运行时，External→Artifact 在 CLI 下没有生产调用点，只有验收 Wire。
- ~~**D1 小项与审查遗留**~~ **已关闭（D1）**：CLI 插件间 control 调用期判据复用 `isPlatformControlContribution`
  （`29356de77`）；外部任务审阅的收尾等待响应调用方中止（`49a2e9582`），宿主把控制面连接断开作为 `plugin.call`
  的调用方信号与排空信号合并交给 control（`52549b86f`）；Team / External 用例改按错误码与对象身份断言
  （`9de622971`）；零消费者的旧式 `ControlContribution<Context>` 删除（`df2b2ac0e`）。
- ~~**Artifact 三个文件 control 对 `plugin.call` 同样开放**（C3a 引入）~~：**已关闭（D1，design §23.26）**。清单新增
  `declares.peerOnlyControls`，Host `plugin.call` 对其中的方法返回 `PLUGIN_CONTROL_PEER_ONLY`，插件间调用照常；Artifact
  已声明这三个方法。
- **后台服务启用集合仍由 Host 外部推送**（G3）：`setEnabledPluginIds` 的 `runnable` 集合与 registry
  的 active 状态双轨并存。D1 已把集合的**计算**收成一处（`resolvePluginEnablement` 的 `requested` / `runnable`），
  推送仍由 Host 在开放监听前与每次拨动后做（`refreshPluginBackgroundServices`）。
- **CLAUDE.md / AGENTS.md 第 49 行仍写「十三个全部进 `CAPABILITY_BLOCKS`」与 `capability.set-model`**（D1 遗留）：
  项目指令文件由用户改，实现代理不改；应改为「启用判定只有 `resolvePluginEnablement` 一处」与 `plugin.set-model`。
- **命令行不再能以环境键关掉钉死插件**（D1，用户裁决 2026-10-11「钉死项优先」，design §23.27）：桌面端行为不变；
  命令行此前不认钉死，如今 `TOPOS_ARTIFACT=0` 等对钉死插件不起作用。
- **桌面端仍不读清单 `defaultEnabled`**（D1，与迁移前一致）：偏好表只记关掉的那些，桌面端为每个插件给出显式偏好；
  将来随仓出现 `defaultEnabled: false` 的插件时，落盘格式需加「显式打开」一栏。
- **v1 会话与历史所有权账本留在盘上**（B1 引入）：`<ws>/sessions/` 下的 v1 会话不再被列出、读取或写入，
  `<home>/users/<u>/security/legacy-ownership` 也不再被创建或读取；两处都不删除用户数据，也没有任何迁移
  或"打开旧会话"的入口。会话统计与列表从 v2 起重新计数。
- **owner 缺席时原生事件回放降为通用条目**（B1 引入）：canonical fallback 删除后，`work.injected` /
  `subagent.report` / `member.wakeup` 在 owner 停用的会话回放里不再是结构化条目；无回执的插件工具原样
  显示名字。这是 §15 允许的降级，C 阶段各 owner 改写成携带内联判定的扩展事件后消失。
- **技能与主题的旧目录由首个访问的用户整体搬走**（存储布局迁移，用户裁决 2026-10-17，接受）：上一代的 `<home>/skills`
  与 `<home>/desktop/themes` 不分用户，搬进 `users/<uid>/skills` 与 `users/<uid>/themes` 时由**第一个访问它的用户**拿走全部条目，
  别的用户不会再看到这些技能与主题。桌面端只有本机一个用户，缺省的单用户配置下就是那一个用户，因此接受；多用户宿主若要
  按人拆分，需要旧数据里有归属信息，现在没有。搬家规则（新的优先、失败不丢可重试、有标记不再碰）与迁移模块见各包的
  `*-legacy-migration.ts`，入口是各包的 `migrate.ts`；门禁规则见 `control/rules/plugin-boundary.md`「旧布局迁移怎么申请」。

### S-TEAM-01 智能体 owner surface 目录修复（2026-10-12）

- [x] 根因定位：Agent 数量来自跨边界目录，正文依赖不可跨 iframe 的 React `agentCatalogSlot`；小队落入未验收的本地降级列表。
- [x] UX 初稿与 spec 就绪：亮/暗 Agent、Agent 小队、组建弹层及 390px 弹层；设计源与渲染脚本已归档，状态“初稿／待确认”。
- [x] Red：无 React slot 时目录用例先红；入口契约钉住 reset、共享 token、外观读取与根节点写入；真浏览器钉住目录存在、弹层唯一滚动主人和无页面溢出。
- [x] Green / Refactor：owner 用可序列化目录画 Agent 列表；入口接入共享主题；小队四段标题与窄窗口列完成重排，弹层继续复用受视口约束的共享实现。
- [x] Wire：真实 Chromium 验证 1280px / 390px；Agent 25 行、小队 1 行可见，横向溢出为 0，弹层不超视口且页面滚动为 0；设计缺陷检测返回空结果。
- [x] 变异：无 slot 分支改回空白，目录用例精确红 1；移除根节点外观写入，入口契约精确红 1；均逐字节还原。

### S-TEAM-02 智能体卡片、详情与召唤恢复（2026-10-12）

- [x] 根因定位：S-TEAM-01 把跨协议的完整 `SummonCatalog` 压平成 owner 本地行数据，丢弃头像、职业、标签、快捷提示与成员信息；同时 `onSummonTask` 没有对应的 surface 请求，导致详情与召唤链路一起消失。这不是 iframe 的必然后果，而是 owner surface 在改成协议注册时做了有损映射。
- [x] UX v2 初稿与 spec 就绪：恢复三列身份卡片、真实头像、职业、简介与能力标签；点击或键盘打开全局详情弹层，弹层内展示快捷提示和单一召唤主动作；亮／暗、Agent／Agent 小队、窄屏与详情态设计源及验收图已归档。
- [x] Red：卡片点击打开详情、快捷提示携带 `SummonRef` 与提示词召唤、真实头像来源、Enter／Space 键盘进入详情、完整目录跨 standalone context 保真、协议请求解析与 App 通用分发均先建立失败用例。
- [x] Green / Refactor：Team owner 自己渲染完整 `SummonCard`，经 `conversation.create` 协议请求召唤；App 只提供通用 `onCreateConversation` 平台能力并接回既有 `onSummonTask`，没有引入 Team 包、插件 id 分支或具体智能体界面代码；embedded ESM 与宿主共用主题、portal 和页面滚动。
- [x] 验证：Team 100 份／1044 条全量用例通过；App、协议、UI API 与共享 UI 的定向用例、类型、lint、生产构建通过；Team isolated／embedded 双模式构建通过。将键盘进入条件改成 Escape 后精确红 1 条，随后逐字节还原并重跑 Team 全量绿灯。
- [x] Wire：最新 dev desktop 真实数据验收通过：21 个 Agent 恢复三列卡片与真实头像；详情遮罩覆盖整窗，能力介绍、标签、快捷提示和“召唤”动作完整；关闭弹层后页面连续滚动，无 iframe 内层滚动或内容裁切。开发版窗口保持运行，供用户继续验证。

### S-APP-31 整页插件界面改为协议注册的嵌入模块（2026-10-12）

- [x] 根因定位：全量 iframe 把「插件实现不进 App bundle」误写成执行域要求，切断主题、portal、滚动与可组合边界；各 owner 的局部 CSS 修复形成第二套壳，无法保持 main UX 等价。
- [x] UX 初稿与 spec 就绪：智能体、Automation 的亮／暗宽屏与智能体 390px；真实头像、单一页边距、单一滚动 owner、连续工作面；设计源与渲染脚本已归档，状态“初稿／待确认”。
- [ ] 协议 Red：`execution` 闭集、缺省 isolated、embedded 来源／槽位约束、声明与 contribution 同 owner/generation 对齐；App 目录解析不泄露包路径。
- [ ] 资源 Red：Host 签发 session-bound ESM URL；Desktop `topos-plugin:` 只代理该短期会话资源；摘要、路径、generation、MIME、CORS、缓存与撤销逐项 fail closed。
- [ ] App Red：通用加载器不含插件 id 分支；embedded 与 isolated 共用请求 dispatcher、加载失败态和生命周期；卸载调用 disposer，旧 session 请求被拒。
- [ ] Owner Green：Team、Skill、MCP、External Agent、Automation、Artifact、Assistant Channels、Wiki 的 route／页面级 settings 入口注册自包含 embedded 模块；App 不新增任一插件包依赖。
- [x] 应用主题设置回归：插件声明并注册 `embedded` 设置入口；宿主弹窗只保留一层标题、背景、边距与滚动，App 不新增 owner 特例或插件依赖。
- [x] 消息助理回归：route 与会话设置均注册 `embedded` ESM；页面不另刷背景，连接管理弹层 portal 到应用文档并覆盖整窗；App 不新增 owner 特例或插件依赖。插件 88 条用例、类型、lint、双模式 surface 构建与 Impeccable 检测通过；最新开发桌面端验证连续背景和整窗遮罩。变异先揭出子串断言 0 红，收紧为精确导出后同一错误别名精确红 1，均逐字节还原。
- [ ] UX Green：恢复真实头像、列表信息层级、搜索／筛选／详情／编辑等 main 基线能力；删除 owner 根的页面 padding、viewport 高度、不透明页面底与嵌套页面滚动。
  - [x] 技能目录 UX 补稿 S-APP-31-SKILL 已归档：亮／暗宽屏与 390px，列表取代等高卡片，长说明、来源、加入新任务和删除动作均有明确位置，状态保持“初稿／待确认”。
  - [x] 技能 owner 按 S-APP-31-SKILL 实现列表层级；真实 dev desktop 重启后 10 份技能的长名称、长说明、来源、真实头像／降级头像、加入新任务与删除动作均进入同一行列表，目录具有 `list`／`listitem` 语义。搜索、来源筛选、详情、安装、加入新任务与删除由 7 条 Surface 行为用例覆盖；插件全包 33 份、227 条用例、类型、lint、双模式构建与 Impeccable 检测通过。将列表语义改为 `group` 的变异精确红 1 条并逐字节还原；App 未引入插件代码或技能特判。
  - [x] 知识库 owner 改为注册 embedded ESM；独立文档背景、viewport 壳与 iframe 边界退出生产路径，宿主仍是页边距和页面滚动的唯一 owner。真实 dev desktop 重启后空态背景连续、工具栏和空态只保留一层宿主边距；插件 28 份、179 条用例、类型与双模式构建通过。将执行域改回 `isolated` 的变异精确红 1 条并逐字节还原；App 未引入 Wiki 代码或特判。
- [ ] Wire：开发桌面端逐页核对智能体、技能、MCP、Agent 运行时、Automation；亮／暗、1440px、390px、键盘、减少动态效果、弹层与右键菜单；记录加载时序与实现验收图。
- [ ] 变异：至少破坏执行域来源判据、摘要校验、共享 dispatcher 与 disposer 各一次；记录精确红灯数量并逐字节还原。
- [x] 执行域安全裁决落档（2026-10-13 用户裁决）：embedded = 完全信任、只给 bundled；§12.1 / §12.3 / §21 同步修订，port「不暴露 store／transport」改写为 API 约定而非安全边界；`lib.rs` `mint_ticket` 注释改指 §23.30。放开非内置来源前必须回到 isolated 或先做 IPC 调用来源隔离。
- **已知口子：embedded 样式只有两份主样式加了作用域**（2026-10-13 评估；2026-10-15 收口方向变更，见下条缺陷）。`tools/vite-embedded-surface.mjs` 只给
  `standalone.css` 与 `shared/surface.css` 加 `[data-plugin-surface-root]` 前缀、剥掉 antd reset / tokens / markdown；其余静态样式原样
  进 `__toposSurfaceCss`。按当时构建产物审计：assistant-channels、mcp、memory、wiki、app-theme、skill 没有未加作用域的全局选择器；
  trajectory 约 1,500 条 monaco 全局选择器与宿主重复而非污染。**仍未做**：不一刀切给全部静态样式加根作用域——插件的弹层、模态与 monaco
  溢出部件都 portal 到 `document.body`（design §23.30），加根作用域它们会整片失去样式。运行时注入的 antd cssinjs 样式不在此列，已按包隔离（下条）。

- **缺陷 D-EMB-STYLE-01（2026-10-15，`fix/sidebar-jitter`）：点「技能／智能体／定时任务」时左侧目录树抖动。**
  - 现象：进入、离开 embedded 页时，侧栏一级入口图标横移 1px、入口区高度变 4px，约 0.4–0.7s 后复原；「新建任务／我的文件／插件」不抖。
  - 根因（WebKit 逐帧采样 + MutationObserver 定位）：antd cssinjs 把样式节点按**内容哈希**挂进 `document.head`，CSS 变量那一组
    （`.css-var-_r_0_{--ant-*}`、`.css-var-_r_0_.ant-btn{…}` 等 6 个节点）在引用归零时**无条件按哈希删除**。embedded 包与宿主各带一份 cssinjs、
    各有缓存，同一份主题（`antdTheme`）生成的节点内容与哈希相同，于是共用同一个 `<style>`；插件卸载（t≈50–80ms）把宿主正在用的
    变量节点删掉，宿主按钮缺 `--ant-button-*` 等变量，内边距与图标间距跳变，直到下一个插件挂载（t≈450–800ms）重新插入才复原。
    与「静态 CSS 泄漏」「滚动条」「侧栏数据重拉」无关：侧栏元素无重挂载、无动画、宽度恒定。
  - 修法：`embeddedSurfaceBuild` 增加 `embeddedStyleContainer` 构建插件，把 `@rc-component/util` 的 `Dom/dynamicCSS`（`updateCSS`/`removeCSS`）
    默认落点换成**每个 embedded 包自己的** `<div data-plugin-surface-styles>`（置于 `<head>` 首位）；删除只会碰到本包插入的节点。不含任何插件特判。
  - 剩余：`@ant-design/icons` 经 CJS 的 `rc-util` 副本注入图标基础样式，仍落 `<head>`，但从不删除，无害。插件默认主题（不走 `antdTheme`）的
    `css-var-_r_0_` 类名与宿主同名，仍可能让两侧同名规则互相覆盖变量值，本次未处理。
  - 验证：`test/integration/embedded-style-isolation.browser.test.ts`（WebKit，逐帧采样宿主按钮几何与变量）；去掉 `embeddedStyleContainer` 变异，该用例红（2 个不同帧状态 ≠ 1）。

### S-APP-32 目录树状态切换布局稳定（2026-10-12）

- [x] 根因定位：空闲状态移除 13px 图标，非空闲状态插入图标与 8px flex 间距，宿主相位广播导致行内内容横移 21px。
- [x] UX 初稿与 spec 就绪：固定状态轨道；空闲无伪语义；状态字形、颜色、动效与减少动态效果行为保持不变；亮／暗稿已归档，状态“初稿／待确认”。
- [x] Red：相位切换前后状态轨道保持同一 DOM 身份，空闲无状态语义，非空闲状态进入既有轨道；实现前精确红 1 条，既有 2 条同文件用例保持绿灯。
- [x] Green / Refactor：会话行固定保留 13px 状态轨道，不改变选择、attach、归档与状态组件职责。
- [x] Wire：最新 dev desktop HMR 后按无障碍名称连续选择 `researcher` 与“你好”，目录保持同一滚动位置和 32px 行高；标题与时间起点不因选中和 attach 横移。
- [x] 变异：空闲态改回移除固定轨道后稳定性用例精确红 1 条、既有 2 条保持绿灯，随后逐字节还原。

### S-APP-33 内置插件状态排序与紧凑列表（2026-10-12）

- [x] 根因定位：清单直接沿用宿主顺序；模型摘要与配置入口占据正文列，导致状态混排、行高膨胀和动作轴漂移。
- [x] UX 初稿与 spec 就绪：待配置 → 普通 → 固定启用；同档稳定；配置入口统一进入最右动作区；亮／暗稿已归档，状态“初稿／待确认”。
- [x] Red：行为用例约束三档稳定排序与配置入口属于每行末端动作区；实现前精确红 2 条，既有 20 条保持绿灯。
- [x] Green / Refactor：实现通用稳定排序投影和紧凑三列行，不引入插件 ID、包名或 owner 组件特判；模型配置与启停协议保持不变。App 完整 488 份、2987 条用例、类型、lint、生产构建与 Impeccable 布局检测通过。
- [ ] Wire：最新 dev desktop 已 HMR 到本次实现；待系统解锁后核对真实插件顺序、配置入口、开关、固定状态及窄窗口折行。
- [x] 变异：将待配置优先级降为普通后排序用例精确红 1 条、其余 21 条保持绿灯，随后逐字节还原。

### S-APP-34 技能目录、只读 Markdown 详情与新对话（2026-10-12）

- [x] 根因定位：详情是直接绑定 `skill.read`／`skill.write` 的源码编辑器；加号只写当前 composer；`conversation.create` 把召唤引用错误设为必填。
- [x] UX 初稿与 spec 就绪：三列紧凑卡片、真实头像、右上角新对话动作、只读 Markdown 详情；亮／暗、390px 与详情稿已归档，状态“初稿／待确认”。
- [x] Red：详情 Markdown 语义、无编辑／保存、加号创建新对话、通用可选召唤协议与 App 新会话编排先建立失败用例；实现前技能 Surface 精确红 6 条。
- [x] Green / Refactor：技能 owner 使用只含静态语义与安全清洗的轻量 Markdown 阅读器并剥离 frontmatter；不打包转录专用 Shiki／Mermaid，embedded 产物由 16,246.92 kB（gzip 3,248.06 kB）降至 1,764.57 kB（gzip 444.63 kB）。App 只扩展通用新对话 effect，不引入技能代码、技能 ID 或技能语法特判。技能全包 34 份 230 条、协议全包 16 份 165 条、App 全包 489 份 2988 条、三包类型与 lint、双模式构建通过。
- [ ] Wire：最新开发桌面端已完成全量插件发行重建并启动（App `127.0.0.1:5173`、sidecar `127.0.0.1:50367`）；当前 macOS 锁屏，待用户解锁后核对真实头像、三／二／一列重排、详情滚动、Markdown 标题／列表／代码与加号新建对话。
- [x] 变异：把新对话 effect 退回 `composer.insertText` 精确红 1 条；frontmatter 首次在 UI 层变异为 0 红，按规则把断言下沉到正文规范化函数后，同一变异精确红 1 条。两处均逐字节还原。

### S-APP-35 插件页面入口聚合为动态「更多」（2026-10-12）

- [x] 根因定位：协议缺省 route surface 被 App 逐项平铺为一级导航；这不是 iframe 或插件 owner 的限制。
- [x] UX 初稿与 spec 就绪：插件、技能常驻；其余目录页面进入动态「更多」；亮／暗稿已归档，状态“初稿／待确认”。
- [x] Red：缺省页面仅在打开「更多」后可达；primary 页面保持一级；当前子页选中父入口；空集合不画触发器。
- [x] Green / Refactor：App 只消费通用目录元数据；技能 owner 声明 primary，文件 owner 回到缺省档；无插件 ID、包名或组件特判。
- [x] Wire：全量插件发行重新构建，最新 dev desktop 已启动（Vite `127.0.0.1:5173`、sidecar 端口 `51526`）；原生视觉核对因 macOS 当前锁屏待解锁验收。
- [x] 变异：把缺省页面重新平铺后定向行为用例精确红 3 条；逐字节还原并重跑通过。

### S-APP-36 记忆与轨迹弹窗移除独立页面白底（2026-10-12）

- [x] 根因定位：两个 owner 仍以缺省 isolated HTML 进入宿主弹窗，独立文档 `html/body/#root` 再绘制一层 `--card`。
- [x] UX 初稿与 spec 就绪：宿主独占一张连续弹窗表面；owner 正文透明；亮／暗稿已归档，状态“初稿／待确认”。
- [x] Red：两个清单与运行时 contribution 必须注册同一个 embedded ESM；挂载使用宿主签发 client，卸载不关闭宿主 client。
- [x] Green / Refactor：Memory、Trajectory owner 增 embedded 入口并保留 standalone 调试入口；App 无 owner 特判与插件依赖。两包全量
      53 份、357 条用例、类型、lint、双模式 surface 构建与 Impeccable 检测通过。
- [ ] Wire：重建插件发行并在最新 dev desktop 核对亮／暗背景连续、单一滚动、全局 portal 与关闭焦点。
- [x] 变异：Memory owner 退回 isolated 后清单用例精确红 1 条；逐字节还原后 3 条全绿。

### S-APP-35B 我的文件恢复固定一级入口（2026-10-13）

- [x] 根因定位：“我的文件” owner 清单撤掉 primary 声明后被通用规则归入“更多”；宿主绘制顺序也与既有“primary 在插件目录前”裁决不一致。
- [x] UX 初稿与 spec 就绪：“我的文件”由 owner 声明最低 primary order，固定紧邻“新建任务”；App 不识别插件或页面身份。
- [x] Red：清单声明、一级入口顺序与“更多”排除行为先建立失败用例；实现前产物清单与 App 顺序各精确红 1 条。
- [x] Green / Refactor：恢复 owner 声明，并按通用 placement/order 把 primary 与 overflow 投影到各自稳定位置；App 不识别插件或页面身份。
- [x] Wire：重建插件发行并启动最新 dev desktop（Vite `127.0.0.1:5173`、sidecar `127.0.0.1:52991`）；原生窗口核对展开态顺序为“新建任务 → 我的文件 → 技能 → 插件 → 更多”，点击后进入真实文件列表且仅“我的文件”保留选中态；折叠态共用同一 DOM 顺序并由集成用例守住。
- [x] 变异：移除 owner primary 声明、把宿主插件目录移回 primary 前方、让技能 owner 复用 order 0 时，三份定向用例各精确红 1 条，随后逐字节还原。

### S-APP-37 定时任务诊断区在亮色应用下出现整块黑底（缺陷，2026-10-15）

回到既有设计：原稿 `assets/automation-diagnostics-surface-v1.html`（亮／暗两稿，诊断区与设置页同一表面、无独立底色），本条不改设计，只让实现回到原稿。

- [x] 根因定位：`automation-diagnostics` 是隔离 iframe（settings 槽），其 `standalone.css` 以 `@media (prefers-color-scheme: dark)` 与 `color-scheme: light dark` 取明暗。iframe 读不到应用主题，系统暗色而应用亮色时，整页取暗色 token 并被浏览器画上暗色不透明底，与上方亮色内容错位。嵌入模式不受影响（构建工具会剔除 `:root` 规则、沿用宿主 token）。
- [x] 通用性排查：其余带系统媒体查询的 `standalone.css`（wiki、trajectory、app-theme）均为 embedded 入口，该查询随构建剔除；memory 与 context 早已按 `appearance.tokens` 取档。仅此一处。
- [x] Red / Green：样式表不得含 `prefers-color-scheme`，暗色只挂在 `:root[data-scheme='dark']`；入口经 `appearance.tokens` 写 `data-scheme` 与 `color-scheme`。
- [x] 变异：还原样式表后定向用例精确红 1 条，逐字节还原后全绿。
