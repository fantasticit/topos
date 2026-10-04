# App / 网页部署 / 原生能力 / desktop-pet 诊断

> 诊断日期：2026-10-03  
> 分支：`feat/unified-plugin-boundary`（诊断时 HEAD `87b4a4d9`）  
> 范围：任务 2A、4、5、7.10 中的 App/Core/Host/Desktop 边界。本文只记录事实与实施切片，不修改任务清单，不把既有实现或截图冒充完成。

## 0. 结论

四块都没有完成，而且不能把它们拆成互不相关的尾工：

1. **2A 只有 local-host 的一部分安全地基**。当前有 loopback 随机端口、一次性短票、surface 摘要复核、精确 MIME、`no-store/no-referrer/nosniff`；但 App client 仍硬编码 `ws://127.0.0.1`，没有 remote-host、TLS/用户身份/origin 校验、协议与能力协商、连接 epoch、桌面实例票据绑定，也没有独立 surface origin。
2. **4 只有 iframe 握手和少数 slot 的纵切**。生产启动仍把旧 `ui/index.js` 用动态 import 装进 App 主 realm；`appActions`、通用 `PresentationDescriptor`/`surface-instance`、management configuration/secret bridge、AppEffect 全部缺失，App 仍拥有大量具体插件 DTO、页面、工具文案和桌宠实现。
3. **5 基本尚未开始**。清单没有原生能力声明，所有发行 profile 的 `nativeCapabilities` 都是空数组；App 仍直接调用具名 Tauri command，Desktop 仍实现宠物窗口、透明命中、光标轮询和 channel。
4. **7.10 仅完成安装工具/run contribution 那一刀**。desktop-pet 已有 Node 入口、设置/composer surface 和插件 DocStore 偏好，但没有 companion executable；App、Host、Desktop 仍各自保留一套宠物状态或实现，旧 RPC 与 localStorage 仍在。

因此最高优先级不是直接搬 Rust 文件，而是依次建立：**统一 host endpoint/epoch 与隔离 surface 端点 → 通用 App 呈现/管理协议并关掉旧主 realm loader → 通用 process/native 能力后迁 companion 与数据**。跳过前两层会把桌宠重新做成一个更隐蔽的特例。

## 1. 已确认成立的地基

以下事实可以复用，不应推倒重来：

- `packages/topos-app/src/app/routing/PluginSurfaceHost.tsx` 已使用 `<iframe sandbox="allow-scripts">`；握手核对 `event.source + nonce + protocol.major + surfaceId + generation`，成功后转交独占 `MessagePort` 并移除全局 `message` 监听。对应 4.5 可保留。
- `packages/topos-host/src/plugin-surface.ts` 已做到 package realpath 边界、每次取资源前复核 `pluginPackageDigest`、精确 MIME 白名单、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`，且 URL 含 192-bit 随机 session token。
- `packages/topos-app/src/platform/host/host-endpoint.ts` 与 Host ticket book 已把长期令牌留在壳/开发服务端，一张短票只建立一条连接并在重连时重新签发。
- desktop-pet 已有插件归属的 `packages/topos-plugin-desktop-pet/src/{plugin,runtime,control,preferences,surface/*}.ts(x)`，偏好写入 `plugins/desktop-pet/preferences.json`；manifest 已声明 settings、composer-addon、controls 和 run contribution。
- `distribution/topos-plugin-bundles.json` 与 `packages/topos-plugin-runtime/src/bundled-catalog.ts` 已有发行策略层的 `nativeCapabilities` 字段，虽尚未形成 manifest 声明、裁决与句柄。

这些只证明局部机制存在，不证明 2A/4/5/7.10 完成。

## 2. 2A：网页部署与 host endpoint 的真实缺口

### 2.1 App client 仍是 local-only

精确位置：

- `packages/topos-app/src/platform/host/host-endpoint.ts`
  - `HostEndpoint` 只有 `port` 与 `mintTicket()`，没有 endpoint kind、HTTPS/WSS origin、认证策略、协议版本或 connection epoch。
  - `controlUrl()` / `agentUrl()` 硬编码 `ws://127.0.0.1:${port}`。
  - discovery 只认 `window.__TOPOS_PORT`、Tauri `host_port/mint_ticket` 和 Vite `/__topos-host`、`/__topos-ticket`。
- `packages/topos-app/src/platform/host/host-bridge.ts`
  - `previewOrigin` 硬编码 `http://127.0.0.1:${port}`，它同时被当作 surface 资源 origin。
- `packages/topos-host/src/listen.ts`
  - 只监听 `127.0.0.1`；升级路径没有 remote TLS/user session/origin policy，也没有协议协商握手。

后果：同一 App build 不能连接 remote-host；所谓 surface endpoint 与控制 API 共用同一 loopback origin；网页 profile 不存在。

### 2.2 票据没有可证明的桌面实例绑定

短期、单次使用已经存在，但 `HostEndpoint` 与连接握手都不携带 desktop instance identity；当前只能证明“票据来自掌握长期令牌的一方”，不能证明 2A.3 要求的 `{desktopInstance, channel, connection}` 绑定。实现时不要用端口号充当实例身份；端口重用和多窗口会使它不成立。

### 2.3 没有协议/平台能力协商和 connection epoch

代码搜索没有发现 host protocol negotiation、platform capability handshake 或 connection epoch：

- surface session 的 `generation` 在 `packages/topos-host/src/plugin-surface.ts#openPluginSurface` 中硬编码为 `1`；
- App 只验证 protocol major 为 `1`，但 host 建连前不协商双方版本；
- catalog/runtime policy 不依据 local/remote profile 的 native/process 能力把 contribution 判为 unavailable/degraded；
- 重连后没有统一 epoch 使 control/surface/native/presentation/AppEffect 旧句柄 fail-closed。

### 2.4 surface endpoint 的 CSP / nonce / epoch 缺口

`packages/topos-host/src/plugin-surface.ts` 的局部安全措施有效，但与 design §12/§13 仍有以下明确差距：

- surface 从与 control/preview 相同的 `previewOrigin` 提供；remote-host 要求独立 HTTPS origin，local 也应使用语义相同的独立端点或经审计只读协议。
- CSP 是静态 `script-src 'self'; style-src 'self'`，没有 per-session nonce/hash，也没有 `frame-ancestors`。catalog digest 会在每次资源读取前复核，但 CSP 本身并未把可执行资源约束到具体 digest/nonce。
- 握手 nonce 放在 query string：`?nonce=...&generation=1`。设计明确要求 nonce 在 URL fragment，避免进入 HTTP 请求、访问日志与中间层；session bearer token 已在 path，更不能再让 handshake nonce进入 query。
- session 只有固定 5 分钟 TTL；没有 plugin generation、catalog digest change、connection epoch、App window/connection identity 的主动撤销。插件升级/停用/重连后旧 URL 和 MessagePort 不会因权威 epoch 自动失效。
- `assertPluginSurfaceControlSession()` 只核对 token/plugin/runtime lifecycle；没有核对 surface id、声明过的 method、当前 generation/connection epoch。方法声明校验不能只依赖调用下游碰巧拒绝。
- broker 只有 `MAX_IN_FLIGHT = 8`；没有消息字节上限、请求超时、取消、topic subscription 的 schema/rate/permission 管理。

### 2.5 management surface 状态判定过宽

`packages/topos-host/src/plugin-surface.ts#available` 对所有 management surface 无条件返回可用；App 的 catalog 选择也允许 management surface 越过 runtime active 状态。它没有落实“仅 trusted + compatible + digest valid 才执行 JS”，因此 approval-required/incompatible/revoked 状态存在执行插件 JS 的风险。状态矩阵必须由 Host 的权威 catalog 决定，App 只渲染结果，不能两边各猜一份。

## 3. 4：App 通用容器的真实缺口

### 3.1 旧主 realm loader 仍在生产启动路径，优先级 P0

精确链路：

- `packages/topos-app/src/features/capabilities/data/plugin-surface.ts`
  - `PLUGIN_SURFACE_ISOLATION = 'none'`；
  - `PLUGIN_UI_ENTRY = 'ui/index.js'`；
  - `loadPluginSurfaces()` 动态 import `topos-plugin://...`，插件代码与 App 同 realm。
- `packages/topos-app/src/app/composition/host-commands.ts#loadInitial`
  - `loadKernelPlugins()` 后调用 `loadTrustedPluginSurfaces()`，因此这不是死代码或测试兼容层，而是生产 bootstrap。

在这一条删除前，iframe broker 不能被称为 App 插件隔离边界。删除顺序必须是：先让所有仍依赖 legacy UI entry 的插件有 manifest surface，再删生产调用、loader、Tauri 自定义协议允许的主-realm JS 路径和对应测试；不允许把 loader 留作“兼容”。

### 3.2 五类 slot 并未齐全

当前已有 catalog surface 解析、route/settings/composer-addon/conversation-overlay 的若干挂载点；但代码搜索未发现可工作的 `transcript-card` 通用渲染链，也没有 `PresentationDescriptor`、`uiPresentation`、`surface-instance`、`presentation.read` 实现。4.4 不能因已有四个容器名就勾选。

具体缺口：

- `packages/topos-app/src/features/conversation/model/transcript/transcript-model.ts` 仍按具体事件类型分支。
- `packages/topos-app/src/features/conversation/model/transcript/tool-input.ts` 的 `SUMMARIES` 仍硬编码 subagent/work/memory/team/workflow 工具参数解释。
- `packages/topos-ui/src/shared/lib/process-names.ts` 的 `TOOL_LABELS`、`PLAIN_TOOL_OUTPUT` 与 `packages/topos-ui/src/shared/lib/agent-identity.ts#TOOL_IDENTITY` 仍拥有具体插件工具的文案、图标和颜色身份。
- `packages/topos-app/src/features/conversation/model/transcript/transcript-groups.ts` 认识 `subagent_start`；`ActiveDock.tsx` 认识 `work_create`；team/work/subagent/artifact 活动与卡片仍在 App 源码。

这些应由 tool display descriptor + 持久 `uiPresentation` 取代。App 只能保留平台工具和闭合 presentation 原子，不能把当前 switch 改名后继续留着。

### 3.3 appActions 只有 manifest 占位，没有 registry

manifest/catalog 把 `appActions` 当未知数组或只保留 id；代码中没有覆盖 `command-palette`、`composer-slash`、`settings-index` 的通用 registry/执行器，也没有“只打开声明 surface / opaque navigation handle / 本插件声明 control”的对账。skill picker 等现有 App reducer 不能在没有 registry 时先删，否则会丢功能。

### 3.4 management configuration / secret bridge 缺失

`packages/topos-app/src/app/routing/PluginSurfaceHost.tsx#performRequest` 在 `surface.lifecycle !== 'runtime'` 时直接拒绝所有请求。因此 management settings surface 可以显示 iframe，却不能合法读取/校验/patch 配置，更不能进行 secret set/clear/status、model binding 或 migration status。

`packages/topos-plugin-contract/src/surface-bridge.ts` 目前只定义 workspace/composer/catalog/preference/navigation/conversation/input-request/external/appearance/control；缺少 design §12.7 的 configuration、presentation、diagnostics 以及受控 native 能力。现有 `preference.read/write` 还硬编码唯一键 `keepAwake`，这不是开放插件配置协议。

### 3.5 AppEffect 完全缺失

App/Host/contract 中没有 `AppEffectPort`、effect envelope、desired-state owner table、command TTL/idempotency/ack、tombstone/reset 或 capability handshake。4.12 与 3.14 都未开始。桌宠不能借 AppEffect 填这个空缺；design 已明确 AppEffect 不承载单插件窗口状态。

### 3.6 App 仍直接拥有 desktop-pet

生产依赖与源码残余：

- `packages/topos-app/package.json` 直接依赖 `@topos/plugin-desktop-pet`。
- `packages/topos-app/src/main.tsx` 解析 `?surface=desktop-pet`，直接渲染 `StandaloneDesktopPet`。
- `packages/topos-app/src/platform/desktop/standalone-pet-window.ts`
  - 定义宠物 DTO、`topos.desktop-pet` BroadcastChannel、`topos.desktop-pet.snapshot` localStorage；
  - 直接调用 `set_desktop_pet_visible/scale/position/hit_region/input_busy`、`desktop_pet_geometry/cursor/visibility_state`。
- `packages/topos-app/src/features/conversation/ui/composer/` 中 `DesktopPet.tsx`、`StandaloneDesktopPet.tsx`、`PetShell.tsx`、`PetThemeAura.tsx`、全部 `pet-*` 动画/视频/WebGL/手势实现及样式均由 App 拥有。
- `packages/topos-app/src/features/conversation/application/use-standalone-pet-sync.ts` 与 `src/app/composition/use-current-session.ts` 负责窗口同步和 localStorage。
- `src/app/composition/app-state.ts`、`src/app/bootstrap/first-paint.ts`、preferences model/data 仍拥有 `petVisible/selectedPetId/petScale/pets/petIndependent`。
- `src/features/conversation/ui/queue/ComposerQueue.tsx` 的 `--desktop-pet-clearance` 是插件专用布局耦合。

既有 `packages/topos-plugin-desktop-pet/src/surface/{composer,settings}.tsx` 只是轻量控制界面，尚未接管上述动画与交互字节。4.10a 与 7.10 不能只靠删除 App import；必须先把行为迁到插件 surface/companion，再用 app 空 catalog 构建门禁证明 app bundle 不含这些字节。

### 3.7 现有所有权门禁覆盖不足

`packages/topos-app/test/package/plugin-ownership.test.ts` 只守 model `defaultSize` 和 assistant-channels 两类泄漏。它没有全局禁止 manifest-bearing 包依赖、插件 id、具体 control/RPC、具体 DTO、pet 窗口代码、工具映射。应新增结构化 gate，而非继续逐插件追加一个正则用例：

- App production dependency graph 不可解析任何具体插件包；
- `src/` 不得出现发行 catalog 中的 plugin id/control/method/tool id（平台冻结兼容测试与 fixture 另列显式 allowlist）；
- 空 catalog build 的 chunks/source maps/d.ts 不得含具体插件字节。

## 4. 5：通用原生能力代理的真实缺口

### 4.1 目前只有散落的 App→Tauri 直调

代表文件：

- `packages/topos-app/src/platform/desktop/pick-native.ts`：调用方传入任意 command 字符串；没有插件身份、scope、epoch、取消、超时或权限句柄。
- `packages/topos-app/src/platform/desktop/open-link.ts`：直接 `invoke('open_external')`；协议白名单在 Rust，校验方向正确，但没有统一 capability session。
- `packages/topos-app/src/platform/desktop/desktop-system.ts`：直接调用 `desktop_system_state`、`set_keep_awake`、`set_background_enabled`、`set_autostart`、notification；同时仍含插件专用 `set_desktop_pet_independent`。
- 其它文件/目录选择调用仍以具名 Tauri command 组织，而非稳定能力 id + 最小句柄。

实现目标不是把这些 command 包一层同名 RPC。必须有 Host/contract 声明与裁决、surface/native session 的最小能力集合、调用者/plugin/scope/epoch 校验、AbortSignal/timeout、参数 schema、资源所有权和撤权回收。

### 4.2 manifest 与发行策略没有完成对账

`distribution/topos-plugin-bundles.json` 的每条 `nativeCapabilities` 当前均为空；`packages/topos-plugin-runtime/src/bundled-catalog.ts` 只解析发行 policy。`packages/topos-plugin-contract` 的 manifest 类型/校验没有插件所需原生/进程能力声明，也就无法做“manifest request ∩ trust ∩ deployment policy ∩ active scope”的裁决。

desktop-pet manifest 的 `requires: []` 和发行 profile 的空 `nativeCapabilities` 意味着 remote-host 不能把独立窗口 contribution 准确判成 unavailable；它现在只能靠 App/Desktop 特例恰好存在。

### 4.3 Desktop 仍是 desktop-pet 宿主

精确残余：

- `packages/topos-desktop/src/invoke-allowlist.ts` 列出全部 pet command。
- `packages/topos-desktop/src-tauri/tauri.conf.json`、`tauri.windows.conf.json` 定义 `desktop-pet` 窗口与 `index.html?surface=desktop-pet`。
- `packages/topos-desktop/src-tauri/capabilities/default.json` 授权 `desktop-pet` window。
- `packages/topos-desktop/src-tauri/src/lib.rs`
  - `mod desktop_pet_pointer`；
  - `Daemon` 保存 visible/initialized/independent；
  - 实现 visibility/scale/geometry/position/cursor/hit-region/input-busy/transparency；
  - setup 启动 pointer poller，close/run event 有 pet 专用分支。
- `packages/topos-desktop/src-tauri/src/desktop_pet_pointer.rs` 是整套宠物透明窗口命中轮询。
- `packages/topos-desktop/src-tauri/src/taskbar_icon.rs` 有 pet window 特判。

这些必须整体搬到 desktop-pet 的按平台 companion；不能把它们改名为 `native.overlay.*`，因为 design 明令平台不得暴露插件窗口、透明 overlay、命中区、cursor channel 或独立 surface window capability。

## 5. 7.10：desktop-pet 的剩余迁移账本

### 5.1 插件已经拥有的内容

- 安装工具和用户宠物目录；
- `desktop-pet.runtime` run contribution；
- preferences/list controls；
- settings/composer-addon surface 声明与轻量实现；
- 浏览器侧 motion/physics/video/choreography 纯模块和内置宠物资产。

### 5.2 Host 仍拥有的内容

- `packages/topos-host/package.json` 直接依赖插件，`vitest.config.ts` 直接 alias。
- `packages/topos-host/src/host.ts#listDesktopPets` 导入 `readUserPets` / `StoredDesktopPet`。
- `packages/topos-host/src/desktop-pet-rpc.ts` 读取 legacy capability key 并代理列表。
- `packages/topos-host/src/control.ts` 暴露 `desktop.pet.list` 和 `desktop.remember-pet-independent`。
- `packages/topos-host/src/desktop-config.ts` 仍保存 `appearance.petVisible/selectedPetId/petScale` 与 `petIndependent`。
- `packages/topos-host/src/control-appearance-params.ts` 仍解析宠物字段。

这些源与 App localStorage 必须通过 3.12/3.13 migration saga 迁入插件配置，完成 receipt 后字段级 CAS 清理；不能在启动时“读旧写新”后立即删源，也不能让未连接 App 时把 localStorage 默认为空。

### 5.3 companion 完全不存在

`packages/topos-plugin-desktop-pet` 没有 companion source、platform binary、签名/摘要声明或打包验证；`package.json#topos.sidecarAssets` 仍为 `false`。现有 surface Vite build 只产 `dist/surface-app`。因此 5.4a 的核心实现是空白，不是半成品。

companion 最少需要：

- macOS/Windows 各自源码与产物，透明窗口、拖拽、命中区、全局光标、快捷栏、关闭/恢复主窗口交互均归它；
- manifest 资产声明含 platform/arch/path/digest/signature/GUI/network/stdio/signal/health 要求；
- 经 3.3a 通用 ProcessSupervisor 启动，句柄归 desktop-pet generation；停用、撤权、host 退出只回收该插件进程；
- 与 Node 插件通信使用 companion 自有、有版本且鉴权的 stdin/stdout 或局部 IPC；不得经过 App BroadcastChannel/Tauri event；
- remote-host 或缺少 GUI/process capability 时独立窗口 contribution 明确 unavailable，composer/settings surface 可按自身能力继续工作，不回退 App 实现。

## 6. Core/Host 的共享前置依赖

本轨不应与其他迁移代理同时修改这些热点，但实现 desktop-pet/App 前必须等待它们提供稳定契约：

- **3.3/3.3a/3.6**：统一 registrar、ProcessSupervisor、generation/drain。没有它就无法安全启动 companion。
- **3.8a/3.8b/3.11***：通用模型/UI projection receipts 与冻结 v1 compat。当前 `packages/topos-core/src/session/types.ts`、`session/replay.ts`、`observability/replay.ts` 仍认识 memory/work/subagent；`SessionLog.append` 仍是首次 append 即 emit。presentation 不能在其上另造旁路。
- **3.12/3.13**：迁移 saga 与 app→host digest/receipt。pet localStorage/desktop config 不得自己发明迁移协议。
- **3.14**：AppEffectPort。App 的 effect handler依赖它，但桌宠 companion 不依赖也不消费它。
- **catalog generation / connection epoch**：surface、presentation、native、effect 必须共用同一权威 epoch 模型，不能四套计数器。

共享高冲突文件：

- `packages/topos-plugin-contract/src/{types,manifest,surface-bridge}.ts`
- `packages/topos-plugin-runtime/src/{bundled-catalog,host-runtime}.ts`
- `packages/topos-host/src/{listen,control,host,plugin-surface}.ts`
- `packages/topos-app/src/app/routing/PluginSurfaceHost.tsx`
- `packages/topos-app/src/platform/host/{host-endpoint,host-bridge}.ts`
- `packages/topos-desktop/src-tauri/src/lib.rs`
- `distribution/topos-plugin-bundles.json`

这些文件一次只能由一个批次占有；并行代理应以新增模块/测试/插件目录为边界，最后由 owning 批次做窄接线。

## 7. 建议实施批次、依赖与每批验收

### 批次 A（P0）：统一 endpoint、协议/能力协商、epoch 与隔离 surface origin

依赖：1.4 generation/epoch 的权威类型；可与具体插件迁移并行，但独占 host endpoint/surface 文件。

实施：

1. 在 plugin-contract 定义版本化 host handshake、deployment profile、platform capabilities、connection epoch；App 只用一个 Tauri-free client adapter。
2. local endpoint 保留 loopback/短票，增加 desktop instance + channel binding；remote endpoint 增加 HTTPS/WSS、用户 session、Origin allowlist、远程工作区选择。
3. surface 端点分离 origin；nonce 移到 fragment；session 绑定 `{pluginId,surfaceId,digest,generation,connectionEpoch,connection/window}`；升级/停用/重连主动撤销 URL 与 port。
4. CSP 加入明确 `frame-ancestors` 策略，并采用与产物摘要对账的 nonce/hash策略；保持 `connect-src/form-action/frame-src/object-src/base-uri` 封闭。
5. management 状态矩阵改为 trusted+compatible+digest-valid；approval-required/incompatible/revoked 只返回静态通用状态，不签发 JS session。

Red：

- 同一 App client 对 local fixture 与 TLS remote fixture 跑 protocol/auth/reconnect；remote 错 Origin、错用户、明文 HTTP、URL 长期凭据均拒绝。
- 旧 connection epoch 的 control/surface handle 在重连后稳定返回 `SCOPE_EXPIRED`；digest/generation 变化后旧 URL 404/410 且旧 MessagePort 失效。
- nonce 不出现在 HTTP request target；surface origin 与 app/control/user-content 均不同。

Green/Wire：

- 桌面 Tauri 和普通浏览器使用同一 client build 完成 catalog、control、surface；插件看不到 profile 差异。
- remote 缺 GUI/native/process 能力时 catalog 给明确 unavailable/degraded，不给空表。

变异：

- 去掉 Origin 校验、把 epoch 固定、恢复 query nonce、复用一张 ticket、让 management 无条件可用，相关测试必须分别红；逐字节还原。

截图/验证：

- 需要先补 `S-WEB-HOST-01`（见 §8）后截 1440/390、亮/暗的首次连接、认证失效、断连保留输入、重连恢复。
- 协议 fuzz、surface header 快照、URL 泄漏扫描、local/remote e2e；不得只测 React mock bridge。

### 批次 B（P0）：通用 App 契约闭环并删除主-realm loader

依赖：批次 A 的 endpoint/epoch；3.8/3.11 presentation materialization 契约。

实施：

1. 完成五类 slot，尤其 transcript-card；实现闭合 descriptor renderer 与只读 surface-instance handle / `presentation.read`。
2. 实现 appActions registry 三种 placement；manifest 对账 action target/control/surface。
3. 扩展 surface bridge：runtime topic/cancel/timeout/size/schema；management 独占 configuration/secret/modelBinding/migration/diagnostics；native 只收批次 C 颁发的最小句柄。
4. 实现唯一状态枚举与通用 failure/degraded/disabled-with-leaks；App 不解释插件 id。
5. 所有 legacy UI entry 完成迁移后，删除 `features/capabilities/data/plugin-surface.ts` 的主 realm loader、`host-commands.ts#loadTrustedPluginSurfaces` 生产接线及对应协议/测试。
6. 建立 app 空 catalog 物理门禁；具体插件包、DTO、tool id/label/icon、页面/store/hook/component 均不得进入 App bundle。

Red：

- 新 fixture 插件只改 manifest/package 即可出现 route/settings/transcript/composer/overlay 和 appActions；App 源码不改。
- approval-required/incompatible/revoked 不执行 fixture JS；disabled trusted management 只能访问 configuration 能力，control/native/topic 全拒绝。
- presentation handle 跨 plugin/surface/event/generation/epoch 复用全拒绝；插件缺失时只画封存 fallback。
- 空 catalog build 不可解析任何 manifest-bearing package，产物与 sourcemap 不含官方插件 id/DTO/文案。

Green/Wire：

- 真实 sidecar + App 完成打开、订阅、禁用、重连；旧 main-realm loader 的生产引用为零。

变异：

- 放开 `allow-same-origin`、跳过 action target 对账、允许 management `control.call`、让 App 按事件名 fallback，门禁必须红。

截图/验证：

- S-APP-01/02 可用于**通用容器 chrome 与既有 slot 布局**的实现对照；仍需补 management recovery、appActions/transcript-card 的新图（§8）。
- Playwright 对照 1440/390、亮/暗、键盘路径、减少动态、断连保留本地输入。

### 批次 C（P0）：通用 ProcessSupervisor + native capability proxy

依赖：3.3a；批次 A 的 profile/capability/epoch。独占 node-api/runtime/desktop invoke 接线。

实施：

1. 在 node-api 定义 identity-neutral scoped process handle；Host Node backend 裁 executable digest、argv/env/cwd、GUI/network、stdio/signal/health/cancel。
2. manifest request 与 distribution policy 对账 native/process capabilities；激活前判 profile compatibility。
3. 定义稳定 native capability ids 与最小句柄：file/directory pick、notification、clipboard、external open、keep-awake/autostart/system appearance。Desktop command 不出现插件业务名。
4. 句柄绑定 plugin/surface/scope/epoch，统一参数 schema、路径/协议壳侧校验、AbortSignal、timeout、撤权资源回收。

Red：

- 未声明、未授权、错 scope、旧 epoch、超时、取消、参数越界、危险 URL/path 均拒绝。
- MCP/external-agent/desktop-pet 三个 fixture 共用同一 process backend；结束一个 generation 只杀其自有进程。

Green/Wire：

- App/iframe 不再传任意 Tauri command string；Desktop invoke allowlist 只剩稳定平台 command。

变异：

- 移除 owner/epoch/digest/timeout 任一校验，测试必须红；逐字节还原。

截图/验证：

- 权限提示沿 S-APP-01 状态层级；若新增原生授权交互，编码前补图。
- macOS/Windows 都跑代理入口与资源完整性；本机 Rust 链接验证需显式 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`。

### 批次 D（P1）：desktop-pet companion 与三源数据迁移

依赖：批次 C；3.12/3.13 migration saga；插件自身 UX 图先补齐。

实施：

1. 把 App `composer/DesktopPet.tsx`、`pet-*`、独立窗口交互移入插件 surface/companion；保持行为，不借迁移重设计。
2. companion 接管 Desktop Rust pet window/pointer/taskbar 逻辑，以签名、摘要绑定的按平台资产交给 ProcessSupervisor。
3. 迁移源：App `topos.desktop-pet.snapshot`、Host `desktop/config.json` 的 appearance pet 字段/petIndependent、旧宠物目录 RPC；目标为插件配置与 companion 临时状态。App 离线时标 migration-pending 并阻断需要该源的 activation。
4. 删除 Host `desktop.pet.list`/pet config、App pet state/localStorage/channel/Tauri call、Desktop pet command/window/capability/module/config。
5. composer clearance 必须删掉；若真实需求是所有 composer-addon 的尺寸避让，应先形成通用 slot 尺寸协议与 UX 裁决，不能把 pet 常量改名。

Red：

- 三源任一缺席、坏 JSON、崩溃中断、重复运行、App 离线、字段共享/CAS 冲突均有 migration receipt 行为测试。
- remote-host/无 GUI profile：独立 companion unavailable，但插件设置/composer 可用部分保持可解释；不得回落到 App pet 窗口。
- 停用/撤权/Host 退出回收 companion；重启恢复用户选择、缩放、可见性与 independent 设置，临时动画相位不持久化。

Green/Wire：

- 真实发行 catalog 启停 desktop-pet；App/Host/Desktop 对 `@topos/plugin-desktop-pet` 的 production import、pet id/RPC/Tauri command/window 配置归零。
- macOS/Windows 产物用 `file -b`、摘要/签名、启动/健康/退出 smoke 验证；不能只跑 TypeScript tests。

变异：

- companion digest 不匹配仍启动、旧 epoch 可控制、migration 提前删源、remote profile 回退 App 窗口、停用不终止进程，测试必须红。

截图/验证：

- 必须先补 S-PET-01/02（§8）；再做 App composer/settings 和两平台原生窗口截图/三帧 motion/reduced-motion 对照。

### 批次 E（P1）：AppEffect 与剩余具体插件 UI 清场

依赖：3.14、批次 A/B。可与 companion 实现主体并行，但不能同时改 `PluginSurfaceHost.tsx`。

实施：

- effect capability handshake、desired state replay、command TTL/idempotency/ack、owner transfer、tombstone/reset/deadline、多窗口/no-client。
- 按 effect kind 分派，不按 plugin id；desktop-pet 不进入 effect schema。
- 其他插件迁移代理完成 presentation/surface 后，删除 App/Topos UI 的具体工具表、team/work/subagent/artifact/external-agent 页面和 DTO。

验收：断连、多窗口、旧 generation、漏 tombstone、主动 reset、用户接管分别 Red/Green/变异；真实 app-theme/automation 纵切，desktop-pet 反例测试确保不能发布 pet/window effect。

## 8. UX 前置门禁：哪些图已够，哪些必须补

现有图不能一概视为本轨已通过 UX 门禁：

- **可复用且只覆盖既定范围**：S-APP-01/02 覆盖通用插件容器、基础 settings/route/transcript/composer slot、状态/暗色/窄窗；S-APP-04/05 只覆盖 trajectory 现有 overlay 可见行为。
- **不能冒充前置设计**：App 现有 pet gallery、Vitest fixture、浏览器截图和当前桌宠实现都是存量实现证据，不是本 change 的事前 UX 初稿。

编码前必须新增或明确版本化：

1. **S-WEB-HOST-01**：网页首次连接 remote-host、endpoint/组织身份选择（若产品要求用户选择）、认证过期、Origin/版本不兼容、无 host、断连保留输入与重连。至少 1440/390、亮/暗、键盘、减少动态。
2. **S-APP-06（建议编号）**：management JSON Schema 恢复编辑器、write-only secret 的未设置/已设置/轮换/清除、migration-pending、surface 崩溃；若 S-APP-01 源图没有这些操作细节，不能只引用一张总览。
3. **S-APP-07**：appActions 在 command palette/composer slash/settings index 的排序、禁用/不可用与键盘路径；transcript descriptor/surface-instance/fallback 三态。
4. **S-PET-01**：插件 settings/composer-addon 行为等价，三档密度、窄窗、亮暗、状态不只靠颜色；明确 composer 空间占用的通用 slot 行为。
5. **S-PET-02**：独立 companion 窗口的启动、关闭、拖拽、快捷栏、不可用 remote profile、崩溃/重启/停用；macOS/Windows 差异、三帧 motion 与 reduced-motion。
6. 若批次 C 新增统一原生授权/权限管理 UI，再补 **S-NATIVE-01**；纯粹复用 S-APP-01 的已有权限态且可见行为完全不变时，应在 design 明确引用范围，而不是重新命名旧图。

所有新图须先写回本 change 的 design/spec 并标明“UX 初稿/日期/待实现对照”，再开始对应可见实现；本文不是设计批准。

## 9. 推荐验证矩阵

最低矩阵不是“各包 test 一次”，而是跨边界契约：

| 轴           | 必测值                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| App 宿主     | Tauri local-host / browser remote-host                                                                                                                |
| 连接         | 首连 / 断连 / 重连 / host 重启 / 旧 epoch                                                                                                             |
| 插件状态     | approval-required / disabled / migration-pending / active / degraded / unavailable / draining / failed / incompatible / revoked / disabled-with-leaks |
| surface      | runtime / management / crash / digest change / generation change / oversized message / cancel / timeout                                               |
| presentation | descriptor / surface-instance / none / plugin missing fallback / legacy receipt                                                                       |
| native       | granted / undeclared / revoked / wrong owner / cancelled / timed out / bad path or scheme                                                             |
| pet profile  | local macOS / local Windows / remote no-GUI / companion crash / plugin disable                                                                        |
| UI           | 1440 / 390；亮 / 暗；键盘；reduced-motion                                                                                                             |

最终物理门禁：

- App、Core、Host、Desktop production graph 对具体插件包依赖为零（插件发行 catalog 除外）；
- App bundle/source map/d.ts 不含官方插件页面、DTO、工具文案或 pet 字节；
- Desktop invoke/config/Rust source 不含 `desktop_pet`/`desktop-pet`；
- Host control/config/source 不含 pet RPC/字段；
- 同一 App build 的 local/remote e2e 使用同一协议夹具；
- desktop-pet companion 是 catalog 中独立、签名/摘要可验的按平台资产。

## 10. 不应采用的伪修复

- 不要把 `desktop_pet_*` 改名为 `overlay_*` 后留在 Tauri；单消费者透明窗口 API 仍是插件业务。
- 不要让 companion 继续加载 App 的 `index.html?surface=desktop-pet`；那仍把插件 UI 字节和权限留在 App/desktop。
- 不要用 AppEffect 搬运宠物快照或窗口命令。
- 不要保留主-realm loader 当 legacy fallback；它使隔离承诺失真。
- 不要把 `nativeCapabilities: []` 解释为“不需要声明”；这会让 remote profile 静默缺功能。
- 不要让 management surface 复用 runtime `control.call` 或读取 secret 明文。
- 不要用 query 参数承载 surface nonce，不要把固定 `generation: 1` 当作版本字段。
- 不要在 App/Host 各保留一份 plugin state 判定；权威状态必须来自同一 catalog generation。
- 不要为迁移直接删除 localStorage/desktop config；必须等 app→host digest/receipt 与字段级 CAS 清理完成。
