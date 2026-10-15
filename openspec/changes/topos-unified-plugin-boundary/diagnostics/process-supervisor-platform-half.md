# 3.3a 身份无关 Process Supervisor 专项诊断

> 诊断基线：`feat/unified-plugin-boundary` / `3ac30a04`。
> 本文只核对 3.3a 的平台半边，不实现代码、不勾选任务，也不把 Desktop Pet companion 的
> 5.4a 前置工作冒充为已经完成。

## 结论

当前仓库已经有两块可复用地基：

1. `@topos/plugin-node-api` 拥有身份无关的 `ProcessSupervisor` / `PluginProcessAccess` 类型与通用
   Node 进程树回收实现；
2. Host 有按后台服务建立、关闭 `PluginProcessScope` 的生命周期骨架。

但它们还不是 design §13 和任务 3.3a 所说的平台能力。生产组合根没有完整具体化它，发行 policy 没有
进入 runtime candidate，插件 manifest 也没有原生能力请求；现有 scope 只按后台贡献对象和 plugin id
管理，未绑定完整 `{id, version, generation}` 与 data-scope epoch。更关键的是，MCP、External Agent、
Desktop Pet 三个指定消费者中，当前通过这条生产链闭合的数量是 **0/3**：

- External Agent 仍在 owner 的 standalone runtime 内创建 Node backend，Host 又保留一条 owner 专用
  runtime scope；
- MCP 的 stdio client 直接使用 SDK 自带的 `StdioClientTransport` 启动进程；
- Desktop Pet 尚无 companion executable、签名资产声明或进程贡献。

所以 3.3a 保持未完成是正确的。下一刀不能继续移动类型或改名，而要完成“manifest 请求 → catalog 授权
→ deployment policy 裁决 → 组合根具体化 → generation/scope 受限 handle → 一个真实消费者”的最小纵切。

## 1. 当前真实所有权

| 层                     | 当前事实                                                                                                                  | 正确归属                                                               | 缺口                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `plugin-node-api`      | `ProcessLaunch` 直接含 `command/args/cwd/env`；`PluginProcessAccess.launch()` 与全局 backend 使用同一输入                 | 插件可见的窄 handle 契约；身份无关 backend 契约                        | 插件仍能自行决定全部启动参数；无 signal、ready、health、restart budget；“已经裁决”只存在于注释                                       |
| `plugin-node-api/node` | `createNodeProcessSupervisor()` 负责 program 解析、cross-spawn bootstrap、Unix process group、Windows Job、stdio 与树回收 | 通用 Node 机械实现                                                     | `resolveProgram` 是调用方回调，不是 manifest/catalog/deployment policy broker                                                        |
| `plugin-contract`      | manifest 的 `runtime` 只有入口；`capability.dependencies` 是插件依赖                                                      | 声明插件请求的原生能力与可执行资产                                     | 没有 process/native capability request，不能表达 executable digest、env/cwd、network/GUI/signal                                      |
| `plugin-runtime`       | bundled catalog 能解析 `policy.nativeCapabilities`                                                                        | 汇合 manifest 请求、发行/安装授信、部署 profile 与活跃 identity        | bundled loader 构造 `PluginCandidate` 时丢掉 `entry.policy`；candidate/runtime catalog 都不携带 policy；installed 无显式原生能力授信 |
| Host                   | `ToposHost` 可选接收 supervisor；后台服务可得到按记录建立的 process scope                                                 | 桌面/远程 Host 组合根具体化 backend 与 policy broker，拥有全局 dispose | `startDaemon()` / `createDesktopHost()` 生产链不创建 supervisor；后台记录只保留 plugin id                                            |
| CLI                    | 插件命令上下文没有 process access                                                                                         | CLI 组合根按一次命令/会话 scope 签发受限 handle，并在收场回收          | 生产根不具体化；External Agent standalone runtime 在 owner 内 fallback 创建 backend                                                  |
| 插件 owner             | External Agent/MCP/Pet 各自解释私有协议                                                                                   | 只拥有命令发现、协议编解码、领域状态和重启策略请求                     | 不得创建 backend、拿全局 dispose、绕过 catalog policy 或让 Host 解释 owner 协议                                                      |

这里的边界不是“把 `spawn` 包一层”这么简单。node-api 可以拥有跨插件通用的机械能力；只有两个组合根
可以把它与本次部署的信任事实、路径解析、环境和生命周期具体化。插件只能得到已经绑定 identity 与 scope
的 `PluginProcessAccess`，不能得到 `ProcessSupervisor`，也不能向 backend 递交未经裁决的任意启动描述。

## 2. 权限裁决为什么尚未成立

`distribution/topos-plugin-bundles.json` 的每条 selection 都有 `nativeCapabilities`，但当前全部为空。
`bundled-catalog.ts` 会解析并把它写进 `BundledPluginCatalogEntry.policy`；紧接着
`bundled-loader.ts#candidateOf()` 创建 candidate 时没有携带 policy。`PluginCandidate` 与
`PluginRuntimeCatalogEntry` 也没有对应字段。

因此生产 runtime 当前无法计算下面这组交集：

```text
manifest request
∩ bundled/installed trust grant
∩ deployment policy
∩ active plugin generation
∩ active user/workspace/session/run scope
```

最小裁决至少必须覆盖：

- executable 身份、catalog 内相对路径与内容摘要；
- 允许的参数形状、环境变量键、cwd 类型；
- network 与 GUI 权限；
- 可用 signal/stop 权限；
- ready deadline、health policy 与有限 restart budget；
- bundled 授权和 installed 显式授信的来源差异；
- 当前 deployment profile 是否提供该能力。

只有 policy broker 可以把插件请求变成 backend 内部的 authorized launch。插件侧公开类型不应继续把
`ProcessLaunch` 描述成“组合根已经裁决过”，同时又允许插件直接构造全部字段。

### 2.1 已裁决的 deployment policy

实现不再猜测“system command 是否可以因 bundled/trusted 自动放行”。裁决已经写入 design §13.1：

- manifest request 只是插件所求上限；distribution `nativeCapabilities` 只是部署 eligibility，二者都不是
  executable 执行授权；
- packaged executable 由 manifest 声明 catalog-relative path+sha256，并且仍须当前 deployment profile
  的 packaged-process grant；每次启动前重验 package root、符号链接边界与摘要；
- system executable 由 Host 解析成 canonical absolute path 并计算 sha256，必须有用户 grant 精确绑定
  plugin id/package digest/capability/request/executable/path/digest；PATH 目标或 binary bytes 改变即失效，
  不按命令名静默迁移；
- args、env key、cwd kind、network、GUI、signals、ready、health 与 restart budget 分项取 manifest 与
  deployment grant 的交集；任何未声明项缺省拒绝或为零；
- grant 账本与插件代码 trust 分离，只保存身份、path/digest、权限 ceiling、revision 和审计时间；不保存
  argv、cwd 实值、stdio、环境值或 secret 明文，secret 只保存允许引用的 opaque slot；
- 撤销、策略收窄、package/binary digest 变化、generation 或 data-scope epoch 结束时，先令旧 handle
  fail-closed，再终止该 exact identity/scope 的进程树。

因此后续 Red 可以直接断言“缺任一交集项时 backend launch 为 0”，不再用 Host 按 PATH 放行或
`trusted: true` 代替尚不存在的执行授权。system grant 以 DocStore 原子写入
`<home>/users/plugin-native-grants.json`，desktop、remote-host 与 CLI 的只读 deployment ceiling 分别由各自
组合根注入；grant 不跨数据根或部署 profile 复制。

同进程可信 Node 插件技术上仍可直接 import `node:child_process`。3.3a 建立的是官方能力的权限裁决、
可观测性和生命周期纪律，不是硬 sandbox；若要阻断任意 Node import，必须另做独立进程/realm 隔离，
不得在本任务里虚报。

## 3. 作用域、回收与身份

### 已有证据

- `createNodeProcessSupervisor()` 的全局 `dispose()` 会停止全部 active child；
- `createPluginProcessScope()` 不把全局 dispose 暴露给插件，覆盖 close/launch race，并让 child `stop()`
  幂等；
- background controller 先关闭 owner service handle，再兜底关闭它的 process scope；停用和重新启用
  不复用同一 scope；
- `PluginDataScopeHandle.assertActive()` 已经能返回完整 plugin identity、scope kind/id/epoch，且每次代理
  方法调用前可 fail-closed。

### 尚缺的约束

- `ServiceRecord` 只保存 `pluginId`，丢掉 version/generation；同 id 换代后无法证明旧 process handle
  失效；
- `createPluginProcessScope()` 不接收 `PluginDataScopeHandle` 或 live generation guard；只知道本地布尔
  `closed`；
- process capability 目前只挂在 background-service context，CLI command 和 MCP 所在 run attachment
  context 都没有它；
- 权限撤销、插件 disable、generation drain 与 scope close 之间没有统一原子失效点；
- Host 的全局 supervisor 没有生产创建和 unwind dispose 证据。

实现时应直接复用 `PluginDataScopeHandle` 的 identity/epoch 守卫，不再发明第二套 epoch。每次 launch、
write、end、signal、health 与 stop 都先校验同一个 scope handle 和 live generation；scope 失效先拒绝新调用，
再排空/终止已登记 child。后台贡献记录必须保留完整 `PluginIdentity`。

## 4. 三个消费者复扫

### 4.1 External Agent

owner 的 `src/node/supervisor.ts` 只是把自身 program discovery 注入 node-api backend；这说明机械实现已经
迁出，却不等于组合根具体化完成。`createStandaloneExternalRuntime()` 仍会在没有注入时调用 owner 的
`createNodeProcessSupervisor()`。Host 的 `external-agent-runtime.ts` 还手工建立 process scope，并把它塞入
owner 专用 platform port。

profile-check background service 在缺少 `context.processes` 时会 fail-closed，且已有关闭、在途排空、
重新启用和迟到结果保护用例；这些是首个真实 Wire 的最佳落点。但现有多数 Host/CLI 测试由 fixture
手工注入 supervisor，不能证明 `startDaemon()` 或 CLI 生产组合根真的提供了能力。

### 4.2 MCP stdio

`sdk-client.ts` 直接构造 `@modelcontextprotocol/client/stdio` 的 `StdioClientTransport`，进程不经过共享
supervisor。现有 stdio 用例证明 JSON-RPC、环境、关闭、超时和取消行为，不证明 identity-bound handle
或 Host 回收。

后续必须由 MCP owner 用 `PluginProcessAccess` 实现 SDK `Transport` 适配；MCP 自己保留 JSON-RPC
framing 与协议错误语义，平台只看字节、进程终局和健康，不得解释 MCP payload。

### 4.3 Desktop Pet companion

manifest 当前 `sidecarAssets: false`，没有 companion source/binary、平台/架构资产、摘要、签名要求、
background contribution 或 owner 私有 companion 协议，因此它还是 **0 个 process consumer**。

5.4a 必须在 3.3a 平台半边成立后，按 `desktop-pet-companion-gap.md` 的三层边界接入：平台验证签名资产
并监管进程，owner 解释版本化 companion 协议，窗口/命中/cursor/input-busy 留在 companion 内部。

### 4.4 当前测试矩阵

| 证据                         | 已证明                                           | 未证明                                              |
| ---------------------------- | ------------------------------------------------ | --------------------------------------------------- |
| node-api supervisor 测试     | 调用方 resolver、stdio、后代进程回收             | catalog policy、identity、scope epoch、ready/health |
| Host process-scope 测试      | double stop、close/launch race                   | generation 换代、撤权与生产组合根                   |
| Host background-service 测试 | fake supervisor 下的关闭顺序、按插件停用/重启    | 真实 catalog 授权和真实 child Wire                  |
| External profile-check 测试  | 缺能力 fail-closed、在途排空、迟到写保护         | Host/CLI 生产根创建能力                             |
| MCP SDK stdio 测试           | MCP 协议与 SDK 直接 spawn 行为                   | 共享 supervisor                                     |
| desktop sidecar bundle smoke | staged bundle 能加载 Node backend 并启动受管进程 | `startDaemon()`、任一真实插件消费者                 |

## 5. 为什么绝不能复用 `exec.runner`

`@topos/core` 的 `ProcessRunner.run(request): Promise<ProcessRunResult>` 是单次执行接缝。`exec.runner`
明确经过 agent sandbox；`exec.searchRunner` 又因搜索用途单独不经过该 sandbox。它们表达的是 agent 工具
执行策略，不是插件长驻服务生命周期。

MCP、External Agent 与 companion 需要持有 child、持续写 stdin、流式读取 stdout/stderr、发送受限
signal、检查 ready/health，并在 generation/scope 结束时终止整棵树。即使现有 request 含 `detached` 或
`streamOnly` 一类选项，也不会把一次性 `Promise<ProcessRunResult>` 变成双向长活 handle。

复用 `exec.runner` 只会造成两个错误之一：

1. 把宿主后台服务错误塞进 agent sandbox 与一次性输出收集语义；
2. 为迁就长进程破坏 `exec.runner` / `exec.searchRunner` 已有的安全分工。

所以平台半边必须留在 plugin-node-api/runtime/Host/CLI，**不新增 core seam，不修改 Core，也不 import
`PROCESS_RUNNER_SEAM` / `ProcessRunner` / `@topos/core/node`**。边界用例应直接扫描并钉住这条禁令。

## 6. 3.3a 实施分片

按 `tasks.md` 的 3.3a.0–3.3a.8 顺序实施；只有最后一片满足三消费者证据后才勾 3.3a。第一刀仍是可独立
验收的 Host 最小纵切，完成后不勾 3.3a：

1. **声明与传递安全事实**
   - manifest 增加身份无关的 native/process capability request；
   - bundled catalog 的 `nativeCapabilities` 原样进入 `PluginCandidate` 和 runtime catalog；
   - installed 插件在没有显式 trust grant 时 fail-closed；
   - 不把 `capability.dependencies` 冒充原生权限。
2. **拆开 request 与 authorized launch**
   - 插件只提交受 schema 限制的 process request；
   - 组合根 policy broker 按 exact identity/generation/scope、catalog source/digest、request/grant、
     deployment policy 裁 executable/args/env/cwd/network/GUI/signal；
   - 只有 broker 能构造传给 Node backend 的内部 authorized launch；插件永远拿不到全局 dispose。
3. **复用 data-scope identity/epoch**
   - `PluginProcessAccess` 的每次操作都经 `PluginDataScopeHandle.assertActive()` 和 live generation guard；
   - background service record 保留完整 `PluginIdentity`；disable/revoke/drain/close 使旧 handle 同步失效，
     随后只回收该 identity/scope 的进程。
4. **桌面生产组合根具体化**
   - `startDaemon()` / `createDesktopHost()` 创建 generic Node backend 与 policy broker；
   - startup unwind 和正常 close 都 dispose 全局 backend；
   - Host 不 import External Agent、MCP 或 Desktop Pet 的 resolver/type，也不按 plugin id 分支。
5. **首个真实消费者 Wire**
   - 让 External profile-check background contribution 通过 manifest 已声明/已授权能力取得 handle；
   - 从真实 bundled catalog 和 `startDaemon()`/Host 入口启动一个真实 child；
   - disable 或 Host close 后证明整棵进程树回收；
   - 删除这条路径上 owner 内创建 backend 或 Host owner 专用 process port 的剩余部分。

这刀只建立 Host 平台半边与第一消费者。随后再分别做：

1. CLI 组合根按 invocation scope 具体化并把 access 加入插件命令 context，删除 External standalone fallback；
2. MCP owner transport 改走 run-scoped access；
3. Desktop Pet signed companion 改走 user/background-scoped access。

只有三条生产 Wire 同时成立，且任一 generation 结束只终止自己的进程，3.3a 才能勾选。

## 7. Red、Wire 与变异证据

### Red

- manifest 请求 process capability、bundled policy 未授权：候选在执行插件代码前进入稳定 unavailable 状态；
- policy 授权但 manifest 未请求：不签发 handle；
- installed 插件请求能力但没有显式 trust grant：不签发 handle；
- executable/path/digest、args、env key、cwd、network、GUI 或 signal 超出 policy：backend launch 计数保持 0；
- 旧 generation、过期 epoch、disabled/revoked scope：launch/write/signal/health 全部拒绝；
- close/launch 竞态：迟到 child 立即停止，且不影响其他 plugin identity；
- production daemon：已声明的 External profile-check 得到 handle，未声明 fixture 得不到；
- package boundary：Host/CLI 的 broker 不 import 三个消费插件，process capability 不 import/reuse Core runner。

### 必须闭合的 Wire

```text
startDaemon
→ createDesktopHost
→ generic policy broker + Node backend
→ exact PluginIdentity + data-scope epoch
→ PluginProcessAccess
→ External profile-check background contribution
→ real child
→ disable / host close
→ process tree cleanup
```

这条 Wire 必须使用真实 catalog entry、真实 background registration 和真实 child。只给 `ToposHost`
手工塞 fake supervisor、只测 `createPluginProcessScope()`，或只证明 sidecar bundle 能加载，都不能算 Wire。

### 变异

逐项改坏并要求至少一条精确用例变红，之后逐字节恢复：

- 删除 generation 或 epoch 校验；
- 允许未请求/未授权 capability；
- 把原始 env 或任意 cwd 直接传给 backend；
- 跳过 executable digest/path 验证；
- 把实现切到 `exec.runner`；
- 省略 Host startup unwind 或 close 时的 supervisor dispose；
- 把回收键从 exact identity 降成 plugin id。

## 8. 实施文件与冲突隔离

平台半边预计触及：

- `packages/topos-plugin-contract/src/{types.ts,manifest.ts}` 及镜像测试；
- `packages/topos-plugin-runtime/src/{bundled-loader.ts,candidate-pipeline.ts,host-runtime-contract.ts,host-runtime.ts}`
  及 catalog/activation 测试；
- `packages/topos-plugin-node-api/src/{process-supervisor.ts,data-scope.ts,index.ts,node/supervisor.ts}` 及镜像测试；
- `packages/topos-host/src/{main.ts,host-options.ts,plugin-process-scope.ts,plugin-background-services.ts}`，以及新增的
  generic process policy broker 与生产 Wire 测试；
- `distribution/topos-plugin-bundles.json`；
- 首个消费者只限 External Agent 非 replay 的 profile-check/manifest 接线。

当前并行工作需要避开的文件/区域：

- **Core fork**：不改 `packages/topos-core/**`，也不借机新增 core seam；
- **External Agent replay/history**：不改 replay、history、presentation/materializer 及其 acceptance；
- **Memory**：不改 Memory owner、控制面或模型窗口验收；
- 当前共享树里的 `packages/topos-plugin-acceptance/test/{catalog/prompt-run-owner.test.ts,
cli/external-delegation.test.ts,host/external-skill-references.test.ts,host/memory-*.test.ts,
package/external-agent-cli-ownership.test.ts}` 属于并行工作，不纳入本切片；
- `packages/topos-plugin-node-api/src/index.ts`、`packages/topos-cli/src/cli.ts`、External legacy/standalone 文件近期刚经
  CLI 迁移，进入 CLI 后续刀前必须取得独占交接并基于最新 HEAD 重扫。

首刀应优先落 manifest/catalog/policy、node-api 受限请求、Host production composition 和 External
profile-check 非 replay Wire；CLI、MCP、Pet 各自另开后续独占切片，避免同时占用高冲突组合根。

## 9. 完成边界

平台半边完成不等于 3.3a 完成。任务只能在下列事实同时成立后勾选：

1. Host 与 CLI 两个组合根都具体化同一 identity-neutral backend/policy，而非插件 owner 自建；
2. manifest request、bundled/installed trust、deployment policy 和 active scope 的交集真实生效；
3. handle 绑定 exact identity/generation/data-scope epoch，撤权与收场 fail-closed；
4. MCP stdio、External Agent 长进程、Desktop Pet signed companion 三条生产 Wire 共用同一平台能力；
5. Host/CLI 没有消费插件类型或 plugin-id 分支，Core `exec.runner` 完全未被复用或修改；
6. signal、ready、health、取消、有限重启和整棵进程树回收都有真实生命周期证据。

下一实施顺序固定为：**Host 平台半边 + External profile-check → CLI composition → MCP transport → signed
Pet companion**。任何只搬文件、只改类型名、只新增 fake-supervisor 用例或把 Tauri/owner 能力塞进插件
browser 的方案，都不减少平台所有权缺口。

### 9.1 3.3a.4 的兼容隔离

External profile-check 的 background context 只允许拿声明式 `PluginProcessAccess`：请求只含
`requestId/executableId/args/env key/cwd kind` 与 stdio consumer，不含 executable path、环境值或 cwd
实值；Host background controller 必须用 contribution 的 exact `PluginIdentity` 与 user-scope epoch 经 broker
签发，禁止从 `host.processSupervisor` 回退。

External user task runtime 现有的动态 workspace cwd 尚不能由上述 v1 schema 表达，因此它使用 raw
`ProcessSupervisor/ProcessLaunch` 的路径仍是明确 legacy 债务，不得进入 background context、不得新增调用点，
也不得冒充 3.3a.4 已迁消费者。后续 3.3a.5+ 先补 run/workspace-scoped cwd reference，再删除这条 raw
路径；在此之前 3.3a 与 3.3a.5–3.3a.8 均保持未完成。

### 9.2 当前停在发行 ceiling，而不是 Host broker

Host 已只消费 catalog 中的版本化 `nativeCapabilityPolicies.process` 纯数据；解析时严格拒绝未知字段，
并把每项绑定到 catalog 的 exact plugin id 与 package digest。Host 源码不再硬编码 External 的 request id 或
四个程序名，也不会从 manifest 请求自动放大 deployment ceiling。没有发行 ceiling 时，生产缺省仍是空集合，
因此在 resolver/backend 之前 fail-closed。

External profile-check 已把 `agy` 显式映射到声明 id `antigravity`，只向声明端口提交固定的探测 argv，且 owner
观察到的环境视图当前只含 `PATH`。但 desktop 发行 profile 尚未写入四个 system executable 的持久 ceiling：
这一步是发行级权限扩张，当前执行环境要求人类用户在了解范围后显式批准，不能用 Host 硬编码、从 manifest
推导或测试注入冒充。因此 `startDaemon → 默认 backend → External profile-check → real child` 的生产 Wire 仍未
闭合，3.3a.4 保持未完成；下一步必须先取得该发行授权，再预置 explicit executable grant 完成真实 daemon
用例，并另行裁决 CLI 登录发现所需的 `HOME/XDG_CONFIG_HOME/APPDATA/LOCALAPPDATA/USERPROFILE` 最小集合。

### 9.3 3.3a.5 的 CLI 组合根前置片

CLI 的真实插件命令分派现在按 registry 中的 exact `PluginIdentity` 创建独立 run/invocation scope，并通过
通用 `PluginProcessAccessProvider` 把声明式 `PluginProcessAccess` 放进命令 context。Host 现有 broker 也适配
到同一 provider 接口；两边只共享 `owner + scope → access` 的组合契约，不共享 Host 实现或消费插件协议。

CLI 缺省 provider 明确表示空 deployment ceiling 与空 executable grant：它不解析路径、不创建 backend，任意
launch 都在作用域检查后 fail-closed。命令 settle 后 invocation scope 立即失效。源码门禁同时钉死 CLI 不得创建
raw `ProcessSupervisor`，也不得直接 import/call External standalone runtime。这是可验证的 default-deny 组合原语，
没有扩大任何系统可执行权限。

3.3a.5 仍不能勾选。External standalone user-task runtime 需要动态 workspace cwd 与任务级命令，而当前 v1 声明式
端口只能表达预声明的 `requestId/executableId` 和枚举 cwd kind；此外 policy broker、grant ledger 与 Node resolver
目前仍由 Host 组合根拥有，CLI 尚无可复用的 identity-neutral 生产实现。下一片应先把这些平台部件抽成 Host/CLI
均可具体化的通用工厂，并为 workspace cwd 引入受 scope 约束的引用；完成真实 CLI command → broker → backend
Wire 后，才能删除 External standalone fallback。此前不得把 raw supervisor 塞进命令 context，也不得用 owner 自建
backend 绕过空 ceiling/grant。

### 9.4 identity-neutral provider 工厂与 workspace cwd 引用

`@topos/plugin-node-api` 现在提供身份无关的 `createPluginProcessAccessProvider()`：Host 与 CLI 都经该工厂
把 exact owner、data-scope handle 与声明式 launch 组合成插件可见 access。工厂未注入 launcher 时代表零
ceiling/零 grant，且会在 workspace root resolver 之前默认拒绝；它不创建 backend，也不复用 Core runner。

workspace cwd 不接受字符串路径。工厂只在 invocation/run scope 上签发一个对象身份受 WeakMap 约束的
`PluginProcessWorkspaceCwdReference`；引用跨 scope 重放、伪造、过期或用于非 workspace 请求都会在 launcher
之前拒绝。真实工作区根由组合根闭包延迟解析，解析前后都复验同一 scope identity/epoch；Host policy 只在
manifest、deployment、grant 与 executable 复核通过后调用该闭包，随后才把解析结果交给 backend。

这仍只是 3.3a.5 的可替换接缝，不删除 External standalone fallback。当前 grant ledger、授权 broker 与
executable resolver 的实现文件仍位于 Host 包；下一片需把三者迁到 Node 平台实现入口，并由 CLI 用自己的
DocStore/catalog/deployment profile 具体化同一组合，在真实 CLI command Wire 成立后再退役 fallback。发行
ceiling 与 executable grant 仍保持空集合，本片没有修改 distribution policy。

### 9.5 ledger、broker 与 executable resolver 的平台归属

严格授权决策、DocStore grant ledger 与 Node executable resolver 的实现及镜像测试已从 Host 迁入
`@topos/plugin-node-api/node`。三者不 import Host、CLI、Runtime catalog 或任何消费插件类型；catalog、deployment
ceiling、DocStore、PATH 与 backend 仍由组合根注入。Host 源码门禁要求原三份实现文件消失，且禁止通过相对
路径重新引入同名模块；Host 现在只从 node 平台入口取通用实现并具体化桌面策略。

CLI 已依赖同一 node 平台入口，后续可以用自己的 DocStore/catalog/deployment profile 具体化同一实现；本片没有
在 CLI 创建 ledger、resolver 或 backend，缺省 provider 仍是零 grant/零 ceiling 的默认拒绝。External standalone
fallback、发行权限与 Runtime installed 路径均未改动。剩余平台所有权是 `host-process-policy.ts` 内的 active handle
registry/launch orchestration；下一片若要让 CLI 真正复用完整 broker，应把该 lifecycle policy 也迁到 node 平台入口，
再由两个组合根分别注入作用域与环境事实。

### 9.6 CLI 组合根与 standalone fallback 退役

active handle registry、授权到启动的复验以及 scope/revoke/close 回收编排已从 Host 下沉到
`@topos/plugin-node-api/node`。`createNodeProcessPlatform()` 统一组合 ledger、resolver、policy、Node backend 与
声明式 provider；Host 和 CLI 只注入各自的 DocStore、catalog、环境、deployment ceiling 与可选工作区解析事实。
Host 不再拥有 `host-process-policy.ts`，CLI 的真实顶层插件命令入口会为每次 invocation 具体化并关闭同一平台。

CLI 缺省 deployment ceiling 仍为空，且没有 grant issuance UX，因此任何请求都会在 resolver/backend 前拒绝。
本片尚未修改任务 executable 的发行权限。External 顶层 `check` 命令只消费 CLI 签发的声明式 access；owner 内的
`createStandaloneExternalRuntime()` 不再自行创建 Node supervisor，组合根未提供能力时改为明确拒绝。Host 的
External owned runtime 继续消费 Host 注入的 legacy user-task scope，不受 CLI 缺省拒绝影响。

legacy `run --agent` 与普通 run lifecycle 现均通过通用 `PluginProcessRunAttachmentFactory`，按当前 data-scope 的
exact `{id, version, generation}` 绑定 owner。External user runtime 只从当前 run lease 取得 attachment provider；
没有平台能力时继续明确拒绝，不恢复 raw fallback。发行清单允许 External 请求 `process` 原生能力，只解决目录
激活资格，不签发任何 task executable：CLI 生产 deployment ceiling 与 grant 仍为空，外部任务继续在
resolver/backend 前 fail-closed。后续只能为 task executable/cwd 单独裁决，不得把 profile-check 的窄授权扩成
任意任务启动权限。

### 9.7 legacy 与普通 run attachment 的安全边界

CLI legacy 分派现在从 active compatibility contribution 取得 exact `PluginIdentity`，只向该 owner 提供
`PluginProcessRunAttachmentProvider`。External 每次 Git/provider launch 都以实际工作目录打开独立 run scope，
随后只提交 `external-task-runtime` 的声明式 request；child settle、stop 或 runtime close 会失效该 scope。
standalone runtime 没有恢复自建 Node supervisor，也没有把 raw executable/cwd/env value 注入命令 context。

普通 agent run 在同一 generation 快照内打开插件 run scope，并把组合根的 attachment factory 作为通用平台能力
传入；lifecycle 用自己的 scoped identity 取回 provider，再交给 user runtime。一次性运行与 REPL 共用这条接线，
各自都先关闭插件 data scope、再关闭进程平台，避免长活 child 越过组合根生命周期。

产品 manifest 与 distribution 只声明/允许 `process` 能力类别，**没有**增加 External task executable 权限。CLI
生产 deployment ceiling 与 grant 仍为空，因此 legacy 与普通 run 的真实任务启动继续在 resolver/backend 前
fail-closed；3.3a.5 仍未完成。
四条既有 CLI 生命周期用例使用测试目录内的最小发行 profile：只声明 `git rev-parse` 与 fixture Codex
`app-server`，并通过真实 ledger、resolver、broker、backend 与 run scope，不能被产品代码或发行资产加载。
