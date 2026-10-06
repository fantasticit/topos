# Desktop Pet App/Desktop/companion 剩余边界审计

> 日期：2026-10-06
>
> 性质：只读诊断；不修改 `design.md`、`tasks.md` 或生产实现
>
> 对照裁决：`topos-unified-plugin-boundary` §7、§12.7、§12.8、§13、§14.2、§18.1；
> `topos-standalone-desktop-pet` S1；`topos-desktop-pet-plugin` S2/S3/S4/S5/S7–S13/S18/S19；
> `topos-desktop-pet-choreography` S2；`topos-xiaoda-brand-pet` 的固定品牌资产裁决；
> `topos-plugin-desktop-pet-ownership` 的插件生命周期基线。

## 1. 结论

Desktop Pet 还没有完成 App/Desktop 所有权迁移。当前最危险的事实不是“还有几条 import”，而是
**同一个用户偏好已经存在四个可分叉的状态面**：

1. 插件自己的现有 `plugins/desktop-pet/preferences.json`（该路径又与 installed plugin 根冲突，必须先迁到
   `plugin-settings/desktop-pet.json`）；
2. Host 的 `<home>/desktop/config.json`；
3. App 的 `topos.first-paint.v2`；
4. App 的 `topos.desktop-pet.snapshot`。

插件 settings/composer surface 已经读写第 1 份；独立窗口仍由 App 状态、第 2–4 份和 Tauri 专用
command 驱动。也就是说，插件设置页改完的选择、显隐或倍率，当前独立窗口并没有一条已证明的生产
Wire 必然跟着变；独立窗口关闭后写回的显隐，又仍可落回旧 Host 外观配置。这不是“迁移尚未清理”
这么轻，而是迁移中途已经形成双权威。

另一个硬断点是 companion 的平台底座只完成了一半：

- `ProcessSupervisor`、`PluginProcessAccess` 和按插件回收的 `createPluginProcessScope()` 已经是身份无关
  类型，后台贡献也能取得独占进程作用域；
- 但桌面生产入口 `createDesktopHost()` 没有注入 `processSupervisor`，所以 bundled Desktop Pet 在真实
  sidecar 中拿不到这一能力；
- 当前接口也还没有 manifest 资产摘要/代码签名、平台/架构选择、GUI/网络/环境/cwd 策略、ready/health
  与崩溃退避的完整裁决，不能把“能 spawn”冒充“能安全运行签名 companion”。

正确终态必须是：

```text
插件 Node runtime（偏好与生命周期权威）
  ├─ settings/composer surface（隔离 iframe）
  └─ PluginProcessAccess ──> 签名 Desktop Pet companion
                              ├─ 自带 renderer、DOM/CSS/资产
                              ├─ 自带透明原生窗口
                              ├─ 自带 cursor/hit-region/input-busy
                              └─ 只走 owner-private 版本化协议

Topos Host sidecar：只提供通用进程监督、受限资源和应用生命周期能力
Topos Desktop：只保留主应用壳与通用 native transport，不含 pet/window command
Topos App：只托管通用 surface，不含宠物状态、renderer、localStorage 解释或独立窗口分支
```

`AppEffect` 不是这条迁移的捷径。统一边界 design 已明确禁止用 AppEffect 承载 Desktop Pet 或其他单插件
状态；把 `desktop-pet.snapshot` 改名为一个 effect 只会把侵入从 App reducer 搬到通用 effect contract。

## 2. 当前逐文件调用图

### 2.1 App：首帧、偏好与旧状态权威

| 文件                                                                             | 当前职责与调用边                                                                                                                                                                                                             | 边界问题                                                                                           |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/topos-app/src/app/bootstrap/first-paint.ts`                            | `readFirstPaintHint()` 读取 `localStorage['topos.first-paint.v2']`；解释 `petVisible`、`selectedPetId`、`petScale`；`useFirstPaintHint()` 在 Host/外观 ready 后把 App pet 状态写回同一键                                     | App 解释并持久化插件字段；这份虽名为绘制缓存，启动时仍参与宠物状态选择                             |
| `packages/topos-app/public/first-paint.js`                                       | 同步读取同一键，但只应用 `scheme`                                                                                                                                                                                            | 与 pet 字段共用文档，清理必须做字段级 CAS，不能删整键而误伤主题首帧                                |
| `packages/topos-app/src/app/bootstrap/use-plugin-nav.tsx`                        | `usePluginNav()` 把整个 App state 当 `FirstPaintVisualHint` 传给 `useFirstPaintHint()`                                                                                                                                       | 通用导航 hook 被迫知道 pet 三字段                                                                  |
| `packages/topos-app/src/app/composition/app-state.ts`                            | `initialState()` 按 `firstPaint → standalone snapshot → 默认值` 取 pet 初值；`reducePetPreferences()` 持有显隐、选择、倍率、目录；`hydrateAppearance()` 再接受 Host 外观中的 pet 字段覆盖                                    | App reducer 是第二套领域 store；最终 Host hydration 的优先级又高于启动缓存                         |
| `packages/topos-app/src/features/preferences/model/preferences-state.ts`         | `AppearanceSnapshot`、`StoredAppearance`、`PreferenceAction` 直接含 pet 字段和宠物目录                                                                                                                                       | 把插件偏好伪装成通用外观字段                                                                       |
| `packages/topos-app/src/app/composition/use-workspace-appearance.ts`             | `appearanceSnapshotOf()` 从 App state 拼 pet 三字段，交给 `useAppearanceSync()`                                                                                                                                              | 通用外观同步链携带插件领域状态                                                                     |
| `packages/topos-app/src/features/preferences/application/use-appearance-sync.ts` | `snapshotKey()` 把 pet 三字段列入去重键；状态变化后调用 `service.pushAppearance()`                                                                                                                                           | 任意独立窗口显隐变化会继续触发旧 Host 外观持久化                                                   |
| `packages/topos-app/src/features/preferences/data/appearance-sync.ts`            | `pullAppearance()` 同时读 `desktop.settings`、主题目录和 `desktop-pet.pets.list`；`asSettings()` 解释 Host pet 字段；`pushAppearance()` 写 `desktop.remember-appearance`；`adoptAppearance()` 再把 pet 显隐/倍率派回 reducer | App 仍编排插件 control、Host 旧配置和 UI store；`selectedPetId` 的 live adopt 甚至与另外两格不对称 |
| `packages/topos-app/src/features/preferences/data/desktop-pet-control.ts`        | 用 App 私有 wrapper 调通用 `plugin.call('desktop-pet.pets.list')`，并按插件 disabled 特判空清单                                                                                                                              | control transport 已通用，但 App 仍按具体插件方法、错误和返回语义分支                              |
| `packages/topos-app/src/features/preferences/model/index.ts`                     | 向 App 内部重导出 Desktop Pet DTO/校验器                                                                                                                                                                                     | 让 App 其余模块继续把插件 DTO 当自己的 model                                                       |

冷启动当前实际顺序是：

```text
App initialState
  ├─ readFirstPaintHint(localStorage)
  └─ readStandalonePetSnapshot(localStorage)
       ↓ 先画 App 内存状态
Host bootstrap / pullAppearance
  ├─ desktop.settings -> appearance.pet*
  └─ plugin.call(desktop-pet.pets.list)
       ↓ hydrate App reducer（Host 字段覆盖缓存）
useAppearanceSync
       ↓ 后续 App 状态又写回 desktop.remember-appearance
```

插件的新路径与上图并行而不是串联：

```text
desktop-pet settings surface
  -> plugin.call(desktop-pet.preferences.write)
  -> plugins/desktop-pet/preferences.json（当前冲突路径）

desktop-pet composer surface
  -> 每秒 plugin.call(desktop-pet.preferences.read)
  -> plugins/desktop-pet/preferences.json（当前冲突路径）

App 独立窗口路径
  -> App reducer / Host desktop config / App localStorage
  -> 不读取插件 preferences.json
```

这是当前最具体的 split-brain 证据。

### 2.2 App：独立窗口同步与 renderer

| 文件                                                                                         | 当前职责与调用边                                                                                                                                                 | 边界问题                                                                                                                    |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-app/src/app/composition/host-commands.ts`                                    | 首轮 `desktop.settings` 读取 `petIndependent`，派发到 LiveState                                                                                                  | App/Host 仍解释插件生命周期偏好                                                                                             |
| `packages/topos-app/src/app/composition/live-state.ts`                                       | 持有 `petIndependent` 并接受 `hydrate`                                                                                                                           | 通用连接 live store 含单插件字段                                                                                            |
| `packages/topos-app/src/app/composition/desktop-preferences.ts`                              | 按 capability id 字面量 `desktop-pet` 判断；保存 independent 时先调 Tauri，再写 `desktop.remember-pet-independent`，失败反向回滚；启动时再次把 Host 值推给 Tauri | App 是 Host 配置与 native 壳之间的插件专用两阶段协调器；`onSavePetIndependent` 当前没有可见 UI 调用者，但同步 effect 仍在线 |
| `packages/topos-app/src/features/preferences/data/desktop-commands.ts`                       | 把 `pet-independent` 纳入通用桌面偏好 union，拼 `desktop.remember-*` 方法名                                                                                      | 通用 wrapper 中保存插件专用 RPC 成员                                                                                        |
| `packages/topos-app/src/platform/desktop/desktop-system.ts`                                  | `setDesktopPetIndependent()` 直接 invoke `set_desktop_pet_independent`                                                                                           | App 平台层暴露具名 pet native API                                                                                           |
| `packages/topos-app/src/app/composition/AppWorkspace.tsx`                                    | 从 capability 表算 `petEnabled`；调用 `useDesktopPreferenceSynchronization()` 和 `useCurrentSession()`                                                           | 根组合层按插件 id 接线                                                                                                      |
| `packages/topos-app/src/app/composition/use-current-session.ts`                              | 订阅 Tauri `desktop-pet-visibility-request`/查询 native visibility；把关闭事实派回 App reducer；调用 `useStandalonePetSync()`                                    | 会话 hook 同时负责独立原生窗口生命周期                                                                                      |
| `packages/topos-app/src/features/conversation/application/use-standalone-pet-sync.ts`        | 由当前会话 phase、App pet 偏好与宠物目录拼快照；写 localStorage；通过 `BroadcastChannel` 发状态/大资产；直接 set native visible                                  | App 持有跨窗口 owner protocol；会话状态与插件窗口强耦合                                                                     |
| `packages/topos-app/src/platform/desktop/standalone-pet-window.ts`                           | 定义 channel/storage/event 常量；读写 `topos.desktop-pet.snapshot`；封装 9 条 pet/window invoke 和可见性竞态收敛                                                 | 整个 companion transport 仍在 App；错误大多折成 `false/null`，无法表达 generation、ack 或降级原因                           |
| `packages/topos-app/src/main.tsx`                                                            | 解析 `?surface=desktop-pet`，选择渲染整个 App 还是 `StandaloneDesktopPet`；向后者注入 localStorage、BroadcastChannel、Tauri window ports                         | Desktop Pet companion 仍是主 App bundle 的特殊启动模式，不是插件资产                                                        |
| `packages/topos-app/src/features/conversation/index.ts`                                      | 从 App feature 公开 `DesktopPet`/`StandaloneDesktopPet`                                                                                                          | 所有权仍公开落在 App                                                                                                        |
| `packages/topos-app/src/features/conversation/ui/composer/StandaloneDesktopPet.tsx`          | 持有 toolbar、4 秒自动关闭、Esc、ResizeObserver 命中区、串行 resize-before-show、资产请求、关闭/显示/打开主窗口                                                  | 独立 companion 的真实 UI 和交互状态机仍在 App；它加载 Ant Design、品牌常量和 App CSS                                        |
| `packages/topos-app/src/features/conversation/ui/composer/DesktopPet.tsx`                    | 选择 preview/video/atlas renderer，装配 reduced-motion 与窗口拖拽 port                                                                                           | 目前生产调用者只剩 App 的 standalone renderer；仍是 companion 的渲染入口                                                    |
| `packages/topos-app/src/features/conversation/ui/composer/PetShell.tsx`                      | 持有按钮语义、指针/键盘/右键事件、任务特效、主题光效、ARIA 文案                                                                                                  | 可见 DOM、交互和文案仍不归插件 companion                                                                                    |
| `packages/topos-app/src/features/conversation/ui/composer/PetThemeAura.tsx`                  | 解释 owner DTO 并渲染主题光效                                                                                                                                    | 可见实现仍在 App                                                                                                            |
| `packages/topos-app/src/features/conversation/ui/composer/use-pet-director.ts`               | 把插件 owner 的纯行为 engine 装到 App DOM/WebGL refs                                                                                                             | 行为 owner 已迁，但生产 renderer/Wire 仍在 App                                                                              |
| `packages/topos-app/src/features/conversation/ui/composer/use-pet-video-director.ts`         | 把插件 owner 的视频 engine 装到 App `<video>` refs                                                                                                               | 同上                                                                                                                        |
| `packages/topos-app/src/features/conversation/ui/composer/desktop-pet.module.css`            | 宠物 DOM、光效、视频、WebGL 和 reduced-motion 可见样式                                                                                                           | companion 可见字节仍在 App bundle                                                                                           |
| `packages/topos-app/src/features/conversation/ui/composer/standalone-desktop-pet.module.css` | 透明页面根、舞台、toolbar、焦点与尺寸                                                                                                                            | 独立窗口页面样式仍在 App bundle                                                                                             |
| `packages/topos-app/src/features/conversation/ui/composer/desktop-pet-particles.ts`          | 任务粒子参数                                                                                                                                                     | 可见动画参数仍在 App                                                                                                        |
| `packages/topos-app/src/features/conversation/ui/composer/pet-sprite-style.ts`               | preview/DOM 图集样式投影                                                                                                                                         | renderer 仍在 App                                                                                                           |

`PetClipPlayer`、director、stage、video/WebGL surface 等纯行为实现已迁到
`@topos/plugin-desktop-pet/browser`，这是正确的 owner-move；但上表说明当前 Wire 是“插件 engine 被 App
renderer 消费”，不是“插件/companion 拥有完整可见行为”。这一步不能被记成 companion 已完成。

### 2.3 Host sidecar：旧配置与尚未闭合的进程能力

| 文件                                                         | 当前职责与调用边                                                                                                             | 边界问题                                                                                                                |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-host/src/desktop-config.ts`                  | `DesktopAppearance` 解析/写入 pet 三字段；`DesktopConfig` 解析/写入 `petIndependent`；`writeDesktopBoolean()` 把它列为宿主键 | Host 解释并持久化插件 schema                                                                                            |
| `packages/topos-host/src/control-appearance-params.ts`       | `appearancePatchOf()` 显式挑 `selectedPetId`、`petScale`、`petVisible`                                                       | 通用外观 RPC 解释插件字段                                                                                               |
| `packages/topos-host/src/control.ts`                         | 暴露 `desktop.settings`、`desktop.remember-appearance` 和 `desktop.remember-pet-independent`                                 | Host 控制面保留插件专用 RPC/字段                                                                                        |
| `packages/topos-plugin-node-api/src/process-supervisor.ts`   | 定义身份无关 `ProcessSupervisor`、`PluginProcessAccess` 与双向 stdio 句柄                                                    | 类型方向正确；尚无 companion 资产/策略/health 语义                                                                      |
| `packages/topos-plugin-node-api/src/node/supervisor.ts`      | 用 Node child process 启动并回收进程树                                                                                       | 能 spawn/stdio/stop；不验证 manifest 资产、签名、GUI/网络授权，也没有 ready/health/退避                                 |
| `packages/topos-host/src/plugin-process-scope.ts`            | 给每个插件建立不可关闭全局 supervisor 的独占句柄集合，停用时兜底 stop                                                        | generation 级回收方向正确                                                                                               |
| `packages/topos-host/src/plugin-background-services.ts`      | 后台贡献启动时把 `processScope.access` 放进 `context.processes`；停用/关闭回收                                               | Desktop Pet 可用的正确注入点已经存在                                                                                    |
| `packages/topos-host/src/host-options.ts` / `host.ts`        | `HostOptions` 可接 `processSupervisor`，Host 保存它                                                                          | 只是可选口，没有生产具体化就等于能力不存在                                                                              |
| `packages/topos-host/src/main.ts`                            | `createDesktopHost()` new `ToposHost` 时没有传 `processSupervisor`                                                           | 真实桌面 sidecar 的 Wire 断在这里；测试里的 fake supervisor 不能替代生产 Wire                                           |
| `packages/topos-plugin-runtime/src/migration-coordinator.ts` | 已有独立 `migration.entry`、DocStore journal/总 receipt、pending/failed gate                                                 | 当前只识别 `doc:` locator；app-local import、逐 source receipt、CAS/retention barrier 尚未实现，不能直接迁 localStorage |

这里必须区分两个进程：

- **Topos Host sidecar** 是桌面组合根的通用 Node daemon，拥有插件运行时、DocStore、catalog 与进程监督；
- **Desktop Pet companion** 是插件随包提供的 GUI 子进程，只拥有宠物窗口和 renderer。

不能把 companion 继续塞进 Tauri 主进程，也不能把整个插件 runtime 复制进 companion；后者不应取得
Host bearer token、工作区、模型、工具、网络或任意文件系统。

### 2.4 Desktop：全部 pet/window 专用实现

| 文件                                                          | 当前职责与调用边                                                                                                                   | 边界问题                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `packages/topos-desktop/src-tauri/tauri.conf.json`            | 静态声明 `desktop-pet` 透明、无边框、置顶、跳过任务栏窗口，URL 指向 `index.html?surface=desktop-pet`                               | 壳必须预知插件窗口并加载 App bundle                            |
| `packages/topos-desktop/src-tauri/tauri.windows.conf.json`    | Windows 重复声明同一窗口                                                                                                           | 同上                                                           |
| `packages/topos-desktop/src-tauri/capabilities/default.json`  | 默认 capability windows 列出 `desktop-pet`                                                                                         | 通用壳授权表含插件窗口身份                                     |
| `packages/topos-desktop/src/invoke-allowlist.ts`              | 白名单列出 independent/visible/scale/geometry/position/cursor/hit/input-busy 共 9 条 pet command                                   | TypeScript 审计面也认识插件 API                                |
| `packages/topos-desktop/src-tauri/src/lib.rs`                 | invoke allowlist/handler、3 个 pet AtomicBool、窗口尺寸/显隐/位置/光标/透明、close event、主窗口 close policy、setup/start pointer | 单一文件同时拥有插件窗口状态机、协议、文案和主应用生命周期特判 |
| `packages/topos-desktop/src-tauri/src/desktop_pet_pointer.rs` | 60ms 轮询全局光标，按 hit/busy 裁 `set_ignore_cursor_events`                                                                       | 这是 companion 内部原生实现，不是可泛化给任意插件的 capability |
| `packages/topos-desktop/src-tauri/src/taskbar_icon.rs`        | 明确跳过 `desktop-pet` 窗口主题图标                                                                                                | 又一个按插件窗口标签分支                                       |

Native 当前调用链为：

```text
App StandaloneDesktopPet
  ├─ resize/hide/show/move/cursor/hit/input-busy -> Tauri named invoke
  ├─ BroadcastChannel/localStorage              -> 另一 App WebView
  └─ close                                      -> visibility-request Tauri event -> main App reducer

Tauri setup
  ├─ 预创建 desktop-pet WebView（加载 App index.html）
  ├─ enforce transparency
  └─ start 60ms pointer thread

Tauri main-window CloseRequested
  -> close_behavior(backgroundEnabled, petIndependent, petVisible, trayInstalled)
  -> Hide 或 shutdown sidecar + Exit
```

仓内没有找到桌宠位置的显式持久化实现：`set_desktop_pet_position` 只移动窗口，配置也没有
window-state 插件或位置文档。旧 S1 写了“松手保存位置、重启恢复”，但现有代码最多只能依赖未在仓内
证明的系统行为，不能把它列为已实现保证。迁移时应把“保持当前可观察行为”和“补齐已确认的持久位置
规范”分成两条验收，避免用 owner-move 偷带行为变化。

### 2.5 插件包当前拥有与缺失

| 文件                                                             | 已拥有                                                                                                                                                                                                 | 仍缺失                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `packages/topos-plugin-desktop-pet/src/preferences.ts`           | 目标 schema 合理：`visible`、`independent`、`selectedPetId`、`scale`；现有 `plugins/desktop-pet/preferences.json` 会被 installed discovery 当作候选目录，目标应迁到 `plugin-settings/desktop-pet.json` | 旧 owner 文档、App/Host 四源迁移与 source precedence                                                 |
| `packages/topos-plugin-desktop-pet/src/control.ts`               | 偏好读写、宠物目录 control                                                                                                                                                                             | 偏好变更 topic/后台 runtime 通知 companion；当前 surface 轮询读取                                    |
| `packages/topos-plugin-desktop-pet/src/surface/settings.tsx`     | 插件自有 settings surface                                                                                                                                                                              | companion 可用性/错误恢复 UX 尚无统一裁决                                                            |
| `packages/topos-plugin-desktop-pet/src/surface/composer.tsx`     | 插件自有 composer-addon surface，按插件偏好渲染                                                                                                                                                        | 当前是自己的 CSS strip 路径；本迁移不得为了复用 App engine 擅自改变其输出                            |
| `packages/topos-plugin-desktop-pet/src/browser/**`               | 快照校验、时间轴、director、gesture/stage/video/WebGL 等纯行为 owner                                                                                                                                   | companion renderer、DOM/CSS、toolbar/native window                                                   |
| `packages/topos-plugin-desktop-pet/src/plugin.ts` / `runtime.ts` | control、run、tool、surface 注册                                                                                                                                                                       | background service、process access 消费、companion lifecycle                                         |
| `packages/topos-plugin-desktop-pet/package.json`                 | 普通 runtime/surface/tool/control 声明                                                                                                                                                                 | companion/native asset 声明、platform/arch/digest/signature/权限；`topos.sidecarAssets` 仍为 `false` |

## 3. 状态所有者与数据分类

### 3.1 字段级所有权

| 状态                                           | 当前写者/镜像                                                                       | 目标唯一所有者                                                    | 持久性                              |
| ---------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------- |
| `visible`                                      | plugin prefs；App reducer；Host appearance；first-paint；snapshot；Tauri AtomicBool | Desktop Pet plugin preferences；companion 只持 revisioned mirror  | 用户持久偏好                        |
| `independent`                                  | plugin prefs；Host `petIndependent`；App LiveState；Tauri AtomicBool                | Desktop Pet plugin preferences；平台只看到匿名 residency lease    | 用户持久偏好                        |
| `selectedPetId`                                | plugin prefs；App reducer；Host appearance；first-paint；snapshot                   | Desktop Pet plugin preferences                                    | 用户持久偏好                        |
| `scale`                                        | plugin prefs；App reducer；Host appearance；first-paint；snapshot；Tauri 窗口尺寸   | Desktop Pet plugin preferences；companion 只派生窗口尺寸          | 用户持久偏好                        |
| 安装宠物目录/资产                              | plugin control/store；App `pets` 镜像；BroadcastChannel 可发送完整用户资产          | Desktop Pet plugin store；companion 取得摘要绑定只读资源句柄      | 目录/资产持久，句柄临时             |
| 会话 `phase`                                   | App current session；snapshot/BroadcastChannel                                      | Host/plugin runtime 提供的只读瞬时投影；companion mirror          | 临时，不迁移                        |
| toolbar open/关闭计时                          | `StandaloneDesktopPet.tsx`                                                          | companion renderer                                                | 临时                                |
| 动画 clip、generation、timer、WebGL/video 状态 | 插件 engine + App hooks/DOM                                                         | companion renderer/owner engine                                   | 临时                                |
| hit region/input busy/ignore cursor            | App ResizeObserver + Tauri `PointerState`                                           | companion 单进程内部 renderer↔native IPC                          | 临时，不进入平台协议                |
| 窗口 geometry/cursor                           | Tauri command 每次读取                                                              | companion 原生窗口层                                              | 临时                                |
| 窗口位置                                       | 当前仅移动，仓内无可靠持久落点                                                      | 插件 companion 的平台分档位置文档                                 | 应为用户持久偏好；需单独补齐既有 S1 |
| first-paint pet cache                          | App localStorage                                                                    | 删除；companion 在 ready 前不 show，composer surface 未读完先不画 | 派生缓存，不是权威                  |
| snapshot pet cache                             | App localStorage                                                                    | 删除；owner prefs + 资源摘要 +初始握手替代                        | 派生缓存，不是权威                  |
| native visible/independent atomics             | Tauri 主进程                                                                        | 删除；companion runtime mirror + 通用 residency lease             | 临时                                |
| process generation/epoch/health                | 目前 companion 不存在                                                               | Host generic process scope + owner runtime                        | 临时、可审计 receipt                |

### 3.2 迁移时的确定性优先级

迁移入口必须由 Desktop Pet owner 解释字段；Host/App 只能搬运声明过的 selector。建议的确定性规则是：

1. 若迁移后的 `plugin-settings/desktop-pet.json` 已存在且 schema 有效，视为用户已经在新 owner surface
   上做过选择，完整保留，不允许旧源回盖；现有 `plugins/desktop-pet/preferences.json` 只作为待清理
   legacy source；
2. 否则 Host `<home>/desktop/config.json` 的 `appearance.petVisible`、`selectedPetId`、`petScale` 和
   `petIndependent` 优先。当前 App cold-start 最终也是 Host hydration 覆盖缓存；
3. Host 某字段缺失时，按现有 App 初值规则以 `topos.first-paint.v2` 对应字段补缺；
4. first-paint 某字段仍缺失时，以 `topos.desktop-pet.snapshot` 补缺；
5. 全部缺失或字段坏掉才使用插件默认值；`phase`、完整临时资产、toolbar、hit/busy 一律不迁；
6. 每个来源的坏字段逐项丢弃，不能因一个坏倍率把有效显隐和选择一起丢掉；
7. 源清理必须等总 receipt、保留期和目标可读性成立；`topos.first-paint.v2` 只能字段级 CAS 删除 pet
   selectors，绝不能删除仍承载 `scheme/surfaces` 的整键。

当前 `migration-coordinator.ts` 只能读 `doc:`，尚不能兑现第 3–4 步。必须先完成通用
`app-local:<source>` import：App 按 manifest 声明读取精确 localStorage key/selectors，提交
`{sourceId,digest,value}`；Host 持久化 source receipt 后才回复；App 收到 receipt 前不得删除或标记已
导入。App 不解释 pet 字段，插件 migration entry 才解释。App 离线时 migration 保持 pending，行为
activation 被阻断，不能用默认值跳过后再覆盖用户旧选择。

## 4. AppEffect 与 generic native capability 的裁决

### 4.1 AppEffect 为什么不够

| 需求                                                  | AppEffect 是否适用                                     | 原因                                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 将 `visible/selectedPetId/scale/phase` 同步到独立窗口 | 否                                                     | 这是单插件状态和 companion 私有协议；design §12.8 明确禁止                                 |
| 创建/控制透明窗口、hit region、cursor、input busy     | 否                                                     | 这是插件自有 native UI；用 effect 会迫使 App/contract 理解宠物窗口                         |
| 插件停用后关闭 companion                              | 否                                                     | 应由 generation-bound process scope 强制回收，不依赖某个 App 客户端在线或 ack              |
| 通用系统通知                                          | 是，但与 companion 窗口无关                            | `notification.show` 是零插件仍成立的通用 command effect                                    |
| 请求主 App 导航到某个平台目标                         | 可用通用 navigation effect/handle，但不能携带 pet 身份 | 如果动作从 Host 插件发往已连接 App，可走已有通用目标句柄；不能变成 `show-desktop-pet-main` |

AppEffect 的目标是“Host 插件请求客户端执行通用 App 动作”，而 companion 必须在 App 未打开、远程 App
或插件停用时仍有确定生命周期。两者的可用性和收场语义根本不同。

### 4.2 现有 generic 能力哪里足够

- `PluginSurfaceHost`/surface bridge 足够承载 settings 和 composer-addon；不需要 App 专用 pet 组件。
- `PluginProcessAccess` 的 stdio/stop/进程树回收形状足够作为 companion 的底层运输；不需要第十一个 core
  seam，也不能复用一次性且穿 agent sandbox 的 `exec.runner`。
- 通用只读插件资源/Blob handle 足够交付 renderer 资产；不应再用 BroadcastChannel 克隆几十 MB data
  URL，也不应把 Host 路径给 companion。
- `application.activate-main` 可以成为通用 native capability：托盘、单实例、系统 Reopen 本来就在使用
  同一平台动作，零插件也成立。companion 只能拿一个受限 opaque handle，不能得到裸 Tauri invoke。
- 系统通知、外链等继续用 §13 已裁决的通用能力；companion 不自行出网。

### 4.3 现有 generic 能力哪里不足

1. **签名 executable 策略不足。** 需要在 manifest/catalog 声明 platform/arch 资产、内容摘要、代码签名
   要求、GUI/network/env/cwd/signal policy；组合根验证后才能把已解析 launch descriptor 交给 supervisor。
2. **生产 Wire 不足。** `createDesktopHost()` 当前没有具体化 `ProcessSupervisor`。MCP、external-agent、
   Desktop Pet 三条真实生产 Wire 未同时成立。
3. **ready/health/restart 不足。** `exited` 只能说明终局；还需 ready deadline、健康探针、有限退避、崩溃
   预算和 `degraded/unavailable` 投影。协议错误不能无限重启。
4. **主应用驻留语义不足。** 当前 Tauri close policy 直接读 `petIndependent && petVisible`。删除 pet 字段后，
   若仍要兑现已确认的“独立运行桌面宠物”，平台需要一个身份无关的 **application residency lease**：
   companion 可用且 owner 判定 `independent && visible` 时持有；Desktop 只看“是否有有效 residency lease”
   与通用后台偏好、tray 可用性，不知道谁申请。后台任务/监听服务也是其真实消费者候选，必须按 §7 的
   非插件性审查落地；不能只把变量改名为 `pluginKeepsAlive`。
5. **App 激活链不足。** companion 工具栏“打开小搭”不能再 invoke Tauri。应通过 owner-private 事件请求
   Host 使用受限 `application.activate-main`；若主客户端已退出，平台按稳定应用身份激活/拉起，而非
   companion 硬编码窗口标签。

`application residency lease` 与 `application.activate-main` 都是应用壳生命周期能力，不是“通用插件
窗口”。它们不提供创建任意窗口、透明 overlay、hit region、cursor 或独立 surface window，因而不违反
§13/任务 5.3 的禁令。

## 5. 签名 companion 的最小协议

### 5.1 资产与启动声明

不能复用 `topos.sidecarAssets: true/false` 作为全部契约；那个布尔值表达不了多平台资产和最小权限。
需要一个通用 companion/native executable declaration，至少包含：

```text
id（插件内稳定 id）
platform + arch
relative executable path
content digest
code-signing requirement / signer policy
protocol major/minor
gui: true
network: none（Desktop Pet 首版）
allowed environment keys（缺省空）
cwd policy（插件只读资源根或专用数据根）
ready deadline / health policy / restart budget
```

bundled catalog 在打包时证明文件存在、平台/架构吻合并记录摘要；启动时重算摘要并验证 macOS/Windows
代码签名。任一不符直接 `unavailable`，绝不退回 App 的 `?surface=desktop-pet`。

### 5.2 三层边界

1. **平台层**：Host 按 manifest/trust/deployment policy 解析 executable；generic supervisor 只接收已
   裁决的 program/args/env/cwd，绑定 plugin generation，负责 stdio、stop、tree cleanup、ready/health。
2. **owner 协议层**：Desktop Pet Node runtime 与 companion 使用版本化、鉴权、带 revision/ack 的私有
   协议。Host 平台不解释 payload。
3. **companion 内部层**：renderer 与 native window 的 geometry/cursor/hit/input-busy IPC 完全留在
   companion 内部，不上升为 Host/App contract。

### 5.3 v1 最小消息集

下面是语义下限，不要求照抄字段名；关键是协议不把逐帧原生细节泄到平台：

| 方向              | 消息                   | 必需语义                                                                                                                 |
| ----------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| owner → companion | `hello`                | protocol major/minor、plugin generation、connection epoch、instance nonce、platform/arch；major 不同拒绝，minor 前向兼容 |
| companion → owner | `ready`                | 已验证 renderer digest、支持的 owner protocol feature、当前 window placement 能否恢复；ready 前不得显示窗口              |
| owner → companion | `state.apply`          | 单调 `revision`；`visible/independent/selectedPetId/scale`；瞬时 `phase`；摘要绑定只读 asset handle；同 revision 幂等    |
| companion → owner | `state.ack`            | 已应用 revision；owner 只有收到 ack 才把 companion mirror 记为 current                                                   |
| companion → owner | `preference.request`   | 用户在 toolbar 关闭窗口等动作产生的 patch、base revision、request id；owner 校验并写 plugin prefs，再用新 revision 回推  |
| companion → owner | `action.activate-main` | 幂等 request id；owner 只能调用受限通用 application activation capability                                                |
| companion → owner | `placement.changed`    | platform/display identity、逻辑坐标、scale、revision；仅用于 owner 的位置文档，不与动画 phase 混存                       |
| 双向              | `error` / `ack`        | 稳定 code、是否可重试、相关 request/revision；不含路径、token 或用户资产正文                                             |
| owner → companion | `shutdown`             | 优雅收场 deadline；超时由 process scope 强制 stop                                                                        |

进程健康、退出、信号、重启预算属于 generic supervisor，不重复发明 owner 消息。大资产不走 JSON/stdio
正文，只发摘要和短期只读 handle。companion 不接受任意路径、shell command、环境表、URL 或 Host bearer
token；首版不需要网络权限。

### 5.4 生命周期

```text
migration complete + plugin active + local GUI companion capability available
  -> verify platform asset/digest/signature/policy
  -> acquire plugin process scope
  -> launch hidden
  -> hello / ready
  -> state.apply(initial revision)
  -> ack
  -> visible=true 时才 show

plugin disabled / trust revoked / generation replaced
  -> revoke residency lease
  -> shutdown deadline
  -> process-scope stop tree

companion crash
  -> revoke visible/current mirror and residency lease
  -> bounded restart policy
  -> 超预算后 degraded/unavailable，绝不启动 App fallback

remote host / web profile / no GUI capability
  -> settings/composer 可按各自要求继续可用
  -> standalone contribution unavailable
  -> 不创建 App/Tauri 特例
```

## 6. 迁移顺序：每一刀的 Red、Wire 与删除证据

下面的顺序不能颠倒。特别是不能先删 App localStorage 或 Tauri close policy，再补 migration/lease。

### 刀 0：冻结现状与所有权门禁

**Red**

- 为 App/Host/Desktop 建立 Desktop Pet 完整领域字节清单，覆盖本诊断 §2 的文件与字段；当前应红。
- 把现有 standalone 组件/browser/desktop Rust 用例作为 parity 基线：DOM 层级、事件入口、缩放尺寸、
  resize-before-show、4 秒 toolbar、Esc、右键/双击、drag threshold、reduced-motion、透明与点击穿透。
- 明确区分当前生产行为与旧规范欠账：位置持久化单列失败测试，不能混入 owner 清零计数。

**Wire**

- 仅建立测试基线，不改生产路径；证明当前真正调用链仍是 `main.tsx → StandaloneDesktopPet → Tauri`。

**删除证据**

- 此刀不删除；产出可机检 allowlist，后续每刀只能递减。

### 刀 1：完成通用 migration saga 的 app-local 纵切

**Red**

- manifest 声明 `app-local:` 必需源、App 不在线时插件 `migration-pending` 且行为不 activate。
- App 提交 `{sourceId,digest,value}` 后，Host 先持久化 source receipt 再应答；应答前 App 源不清理。
- Host 写已成功而 receipt 前崩溃，重试不得重复/冲突；digest 改变必须重新规划。
- shared `topos.first-paint.v2` 只按 selectors + digest/version CAS 清字段，不删 `scheme/surfaces`。

**Wire**

- 用一个非 Desktop Pet fixture 先证明通用 App→Host import；再由 Desktop Pet manifest 声明
  `topos.first-paint.v2` 和 `topos.desktop-pet.snapshot`，App 无 plugin-id 分支。

**删除证据**

- 当前先不删 localStorage；只有 source receipt、总 receipt、保留期与目标可读性均满足后，通用清理器
  才删除已声明字段/键。

### 刀 2：补齐通用 ProcessSupervisor 策略与桌面生产 Wire

**Red**

- 摘要不符、签名不符、平台/架构不符、GUI/网络权限未授权都拒绝 launch。
- plugin disable/reload/Host close 必须回收完整进程树；旧 generation 句柄写入失败。
- ready 超时、health 失败、崩溃预算耗尽产生稳定 degraded/unavailable，不无限重启。

**Wire**

- `createDesktopHost()` 真实注入通用 Node backend；MCP、external-agent、Desktop Pet 三个生产消费者各有
  独立 lifecycle 用例，不能用三个 test fixture 冒充。
- 打包测试从 catalog/manifest 动态发现 executable，验证每个平台产物的架构、摘要和签名元数据。

**删除证据**

- Host 不 import Desktop Pet 类型、常量或资产路径；process API/实现不出现 `pet` 字节。

### 刀 3：补齐通用 application activation 与 residency lease

**Red**

- main close policy 只看通用后台偏好、有效 residency lease、tray 可用性；输入类型不含 pet。
- lease 绑定 generation/epoch；companion crash、disable、撤权、Host exit 自动撤销。
- `application.activate-main` 能覆盖已隐藏、最小化、未启动三态，并由稳定 opaque handle 授权。

**Wire**

- 托盘、single-instance/System Reopen 与 companion 共用同一 activate primitive；至少一个非宠物后台
  服务与 companion 共用 residency 机制，完成 §7 非插件性证明。

**删除证据**

- `close_behavior` 参数、Daemon 字段和 App/Tauri invoke 不再含 `petIndependent/petVisible`；不能只换成
  `pluginIndependent/pluginVisible`。

### 刀 4：Desktop Pet owner 偏好与四源迁移

**Red**

- 覆盖 §3.2 的逐字段优先级、损坏字段降级、目标文档已存在不被旧源覆盖、phase 不迁移。
- App 离线保持 pending；任一源失败不出现半份 preferences；重复运行得到同一 plan digest。
- 插件 settings 写入后，composer 与 companion 都收到同一 owner revision；不再轮询/读旧 Host 配置。

**Wire**

- 插件 manifest 增加独立 `migration.entry`；control/background service 共用一次 `activate()` 闭包内的
  preferences runtime/topic，companion `state.apply` 也消费它。
- migration 完成后插件 owner 文档是唯一持久写点。

**删除证据**

- App 停止把 pet 字段写 `desktop.remember-appearance`；Host 停止新增 pet 字段。旧字段在保留期内可只读，
  但不能双写。

### 刀 5：在插件包内建立隐藏启动的 companion

**Red**

- hello major、generation/epoch/nonce、revision/ack、asset digest、ready-before-show、bounded restart。
- toolbar close 必须先请求 owner 写 `visible=false`，owner ack 后再保持隐藏；旧 revision 不得复活窗口。
- geometry/cursor/hit/input-busy 测试在 companion 包内，Host/Desktop contract 看不到这些消息。

**Wire**

- Desktop Pet background service 真实取得 `context.processes` 并启动 catalog 解析出的签名 executable；
  settings preference、会话 phase、用户资产摘要真实到达 companion。
- companion 自带 renderer HTML/JS/CSS/资产，不加载 `@topos/app` 或 `index.html?surface=desktop-pet`。

**删除证据**

- companion source/binary 的依赖闭包中没有 `@topos/app`；App build 清单中不再是独立窗口 renderer 的
  资源来源。

### 刀 6：切换 standalone 生产路径并搬迁可见字节

**Red**

- 把 App 现有 standalone/renderer/component/browser 测试先镜像到插件 companion，确认在实现迁移前红。
- 逐项对照现有 DOM/CSS/资产/动画参数/文案/窗口尺寸/交互；reduced-motion 和透明窗口实机用例必须在
  macOS/Windows 对应 runner 上执行。
- Mutation：改坏 5px drag threshold、60ms pointer poll、4 秒 toolbar、phase 映射或 resize-before-show
  之一，必须有区分力地红。

**Wire**

- 真实 Desktop 启动后由 Host/plugin launch companion；App 关闭、断连或不打开时按 residency 裁决仍
  可运行；插件 disable 立即关闭。
- 当前 plugin composer surface 保持原实现。不得为了“两个面都消费 engine”改它的输出或加空调用；
  standalone companion 的真实 Wire 已足够证明 owner engine 不是孤儿。

**删除证据**

- 删除 App `StandaloneDesktopPet.tsx`、`DesktopPet.tsx`、`PetShell.tsx`、`PetThemeAura.tsx`、两个 director
  hook、两个 pet CSS、particles/sprite helper、旧导出及对应 App 专用测试/fixture。
- App package ownership gate 禁止上述 DOM data 属性、toolbar timeout、pet engine/director/native window
  定义回流；保留通用 surface iframe 测试。

### 刀 7：删除 App localStorage、reducer 与专用偏好链

**Red**

- 主 App 冷启动不读/写 pet 字段，主题 `scheme/surfaces` 首帧仍通过。
- plugin settings/companion/standalone close 三条路径只写 owner preferences；App state 不出现 pet action。
- 空 catalog/App build 不包含 Desktop Pet package/字符串/资产。

**Wire**

- composer 只由 catalog `composer-addon` surface 托管；settings 只由 catalog settings surface 托管；
  companion 由 Host 插件生命周期托管。App 不需要替代实现。

**删除证据**

- 删除 §2.1/2.2 中 first-paint pet 字段、AppState/reducer、appearance snapshot/sync、desktop pet control、
  `useCurrentSession` pet sync、`standalone-pet-window.ts`、`main.tsx` surface 分支、LiveState independent、
  `setDesktopPetIndependent` 与 App 对 `@topos/plugin-desktop-pet` 的直接依赖。
- `rg`/AST gate 允许 catalog 中不透明 id 值出现于 fixture 数据，但 App production 不得出现
  `desktop-pet`/`petVisible`/`selectedPetId`/`petScale`/`petIndependent`、owner DTO import 或 Tauri pet invoke。

### 刀 8：删除 Desktop 全部 pet/window 专用实现

**Red**

- Desktop invoke allowlist 与 Rust handler 枚举不含任何插件业务名；配置只声明 `main` 窗口。
- remote/no-GUI profile 明确 standalone unavailable，且没有 App fallback。
- companion disable/crash 后 native 窗口与进程均不存在；主壳仍能正常关闭/隐藏/重开。

**Wire**

- 主壳只消费通用 activation/residency transport；companion 自己完成透明、置顶、skip-taskbar、尺寸、位置、
  cursor/hit/input-busy。

**删除证据**

- 删除两份 Tauri config 的 `desktop-pet` 窗口、capability window、9 条 invoke、3 个 atomics、专用窗口函数、
  close-event 分支、`desktop_pet_pointer.rs`、taskbar label 分支及对应 Desktop 专用测试。
- Rust/TS/config 全树严格扫描 `desktop_pet|desktop-pet|DesktopPet` 为零；发行 catalog/插件包自身除外。

### 刀 9：保留期后清理 Host legacy

**Red**

- 总 receipt 前、CAS 失败、未知 consumer、降级保留期未过时，一个旧 selector 都不能删。
- 清理后 Host 仍能读写通用外观/后台偏好，Desktop Pet owner preferences 可读。

**Wire**

- 通用 migration coordinator 完成 source/total receipt 与 retention barrier；不是 Desktop Pet control 自己去
  改 `<home>/desktop/config.json`。

**删除证据**

- `DesktopAppearance`、`DesktopConfig`、appearance params、control RPC、测试 fixture 中不再有 pet 字段或
  `desktop.remember-pet-independent`；Host production 全树 Desktop Pet 领域字节为零。

## 7. 变异矩阵

| 故意改坏                                                            | 必须杀死它的用例层                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------- |
| companion executable digest 改 1 byte                               | catalog/package + process policy；launch 计数必须仍为 0    |
| 旧 generation/epoch 发 `state.apply`                                | owner protocol；窗口状态不得变化                           |
| ack 前把 source 标为 imported 或删除 localStorage                   | app-local migration saga                                   |
| 将 legacy precedence 改成 snapshot 覆盖 Host                        | Desktop Pet migrate 单测                                   |
| App 离线时用默认值激活                                              | runtime migration-pending/activation gate                  |
| remote/no-GUI 时回退 `main.tsx` pet surface                         | acceptance profile + App ownership gate                    |
| plugin disable 不 stop companion                                    | background lifecycle/process-scope acceptance              |
| companion crash后 residency lease 未撤销                            | application lifecycle acceptance                           |
| hit region 或 input busy 上升到 Host contract                       | contract/Host/Desktop forbidden-symbol gate                |
| 改坏 drag threshold、reduced-motion、phase 映射、resize-before-show | companion behavior/browser parity tests                    |
| first-paint 清理删掉整键                                            | App theme first-paint 回归 + selector CAS 测试             |
| 为满足 Wire 给 composer surface 加无行为 engine 调用                | owner Wire 测试要求可观察调用；lint/覆盖不能把空调用算消费 |

## 8. 零视觉变化与必须新增 UX 初稿的分界

### 8.1 可以按现有裁决做零视觉/行为等价迁移

以下工作是所有权和运输变化，不授权改 UI：

- 将 `StandaloneDesktopPet` 的现有 DOM 层级、CSS module、Phosphor 图标、Ant Design 控件语义、ARIA/标题
  文案、4 秒 toolbar、Esc、右键/双击入口逐字节搬到 companion renderer；
- 保持当前宠物资产、光效、动画参数、phase 映射、WebGL/video/DOM 降级、reduced-motion、drag threshold、
  窗口尺寸、透明/置顶/skip-taskbar、hit/input-busy 算法；
- 把 localStorage/BroadcastChannel 换成 owner preferences + versioned companion protocol，且窗口在 ready +
  initial state ack 前保持隐藏，从而不产生默认宠物闪烁；
- 把 Tauri 原生实现搬进 companion，保持 macOS/Windows 现有可见行为；
- 删除 App first-paint pet 字段。当前 `public/first-paint.js` 本来只应用 scheme，且 companion 不应由 App
  第一帧绘制；只要 theme/surface 字段仍在，删除 pet cache 不应产生主 App 视觉变化；
- 保持当前 plugin composer surface 原样。把 App standalone engine 搬给 companion 不等于授权替换
  composer 的 CSS strip renderer；
- 按已经确认的 `topos-standalone-desktop-pet` S1 补齐位置恢复，可作为“兑现既有规范”的独立行为刀，
  但必须与纯 parity owner-move 分开测试和发布说明，不能伪称当前代码已经具备。

这些迁移的视觉对照可直接复用既有已归档图与规范，特别是：

- `topos-standalone-desktop-pet/assets/ux-01-standalone-pet-reference.png`；
- `topos-desktop-pet-plugin/assets/ux-02-standalone-pet-scale-dark.png`；
- `topos-desktop-pet-plugin/assets/ux-03-pet-lifecycle-settings-dark.png`；
- `topos-desktop-pet-plugin/assets/ux-10-pet-pointer-interactions.png`；
- `topos-desktop-pet-plugin/assets/ux-12-standalone-transparency.png`；
- `topos-desktop-pet-plugin/assets/ux-13-independent-pet-clips.png`；
- 已确认的亮/暗、三帧与 reduced-motion 行为规范。

固定品牌资产不得被 Desktop Pet 或 companion 替换；`topos-xiaoda-brand-pet` 的 sidebar/app icon/品牌锁定
继续属于 App/Desktop 品牌层，而不是插件资产。

### 8.2 必须先在统一 change 补新 UX 初稿

既有图没有覆盖下列新状态，不能借“技术迁移”直接发明：

- local desktop 上 companion 缺失、摘要/签名不符、协议不兼容、ready 超时、反复崩溃后的设置卡状态、
  错误说明、恢复/重试入口；
- remote-host、网页 App、Linux 无透明 GUI 能力时，“settings/composer 可用但独立窗口 unavailable”的信息
  层级与操作禁用方式；
- migration-pending、旧数据冲突、App 长期未连接、保留期清理失败的用户可见恢复流程；
- 新增权限确认、网络/文件访问、后台驻留提示或代码签名信任 UI；
- 改变“关闭主窗口/关闭宠物/系统退出”的生命周期、toolbar 操作、单击/双击/右键、拖拽/甩抛、窗口
  默认位置、尺寸范围、工具栏内容或文案；
- 用 App 旧 full engine 替换当前 plugin composer surface 的 CSS strip、改变 composer 尺寸/占位/动画；
- companion 重启时增加 loading/skeleton/toast、自动重现窗口或新降级画面。

新初稿必须覆盖亮/暗、390px/窄面、正常/失败/不可用、键盘/读屏、三帧 motion 与
`prefers-reduced-motion`。尤其不能用一个“不可用”徽章替代问题、影响和恢复动作。

## 9. 完成判据

只有同时满足以下证据，Desktop Pet ledger 才能从“待迁出”改成完成：

1. 插件 preferences 是四个用户偏好的唯一持久写点，旧四源 saga 有 source/total receipt 与安全清理；
2. Desktop Pet plugin 的 background service 真实启动签名 companion，且 production Desktop Host 注入通用
   process backend；
3. companion 自带 renderer/native window，App 不加载它，Desktop 不声明它；
4. remote/no-GUI 明确 unavailable，无 App/Tauri fallback；
5. disable/reload/revoke/crash/Host exit 都能撤销 residency 并回收进程树；
6. App production 不含 Desktop Pet state/DTO/renderer/localStorage/native invoke/依赖；
7. Host production 不含 Desktop Pet config/RPC/schema；
8. Desktop Rust/TS/config 不含 Desktop Pet command/window/event/state/pointer 分支；
9. 现有可见行为完成零视觉对照，任何新增状态已先有 UX 初稿；
10. 变异矩阵逐项被有区分力的测试杀死，真实 surface build、companion platform build/签名校验、
    typecheck/lint/format/diff check 全部通过。

在这些条件之前，单纯把 `desktop_pet_*` command 改成 `overlay_*`、把 snapshot 改成 AppEffect、让
Desktop 动态创建“任意插件窗口”，或让 companion 继续加载 App `index.html`，都只是伪迁移。

## 10. 2026-10-06 App browser 入口复扫：当前没有可单独删除的旧链

### 10.1 精确计数与生产可达性

当前 App 生产源码共有 **15 条** `@topos/plugin-desktop-pet/browser` 静态 import，落在 14 个文件中；
`features/preferences/model/index.ts` 有两条 import，所以“15 条”不能误写成“15 个文件”。逐条按真实
消费者归并如下：

| 组                          | import 条数 | 文件                                                                                                             | 当前生产 Wire                                                                                                                                                         |
| --------------------------- | ----------: | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 独立窗口 transport/protocol |           3 | `main.tsx`、`use-current-session.ts`、`standalone-pet-window.ts`                                                 | Tauri 两份配置仍打开 `index.html?surface=desktop-pet`；主 App 经 `AppWorkspace → useCurrentSession → useStandalonePetSync` 写 snapshot、广播并调用 9 条 pet invoke    |
| 独立窗口 renderer/行为      |           5 | `StandaloneDesktopPet.tsx`、`DesktopPet.tsx`、`PetShell.tsx`、`use-pet-director.ts`、`use-pet-video-director.ts` | standalone 分支真实渲染 `DesktopPet`，后者真实构造 owner player/director/surface/stage；不是未调用的旧 composer 组件                                                  |
| 旧持久状态与首帧            |           2 | `first-paint.ts`、`app-state.ts`                                                                                 | `initialState()` 仍按 first-paint/snapshot 初始化四项旧状态；`useFirstPaintHint()` 仍写回三项 pet 字段；这些状态随后驱动 standalone 同步                              |
| 目录、类型与外观 hydration  |           5 | `appearance-sync.ts`、`desktop-pet-control.ts`、`preferences-state.ts`、`preferences/model/index.ts`（两条）     | `useRootDerivations → useWorkspaceAppearance → useAppearanceSync` 仍读取旧 appearance、经通用 `plugin.call` 列目录并灌入 App reducer；结果由 standalone snapshot 消费 |

复扫同时确认，应用内输入区已经走 catalog 驱动的 `PluginComposerAddons` 与 owner
`desktop-pet-composer` surface。App 的 `DesktopPet.tsx` 已不再由主输入区渲染，但它仍是
`StandaloneDesktopPet.tsx` 的真实下游。因此这里不存在一条可以只删而不改变行为的“旧内嵌 composer
链”；剩余整条 App renderer 是尚未切走的独立窗口实现。

不含 browser import、但与上述链同生共死的 `petIndependent` 也不是死状态：Host 启动设置仍经
`host-commands.ts` hydrate 到 `LiveState`，`AppWorkspace` 再调用
`useDesktopPetIndependentSynchronization()`，最终写入 Tauri `desktop_pet_independent` atomic；主窗口
close policy 正在读取该 atomic。owner settings surface 目前只写插件偏好文档，没有把 revision 回推到
这条旧链。这证明现状是双权威，不证明旧链可以提前删除。

### 10.2 为什么本轮不能从中切一个“最小迁移”

四组分别被已经裁决的完整纵切约束住：

1. transport/protocol 与 renderer 必须一起进入按平台签名 companion。把
   `standalone-pet-window.ts` 或 `__TAURI__.core.invoke` 搬进 owner browser，只是把 App 侵入挪进与主
   webview 同 realm 的插件代码，并让插件直接持有被 §13 明令禁止的平台窗口能力；它既没有 executable
   摘要/签名，也没有 generation/process scope/health/stop Wire。
2. first-paint、snapshot、appearance hydration 与 owner preferences 必须经 §6“刀 1/刀 4”的 migration
   saga 和 owner revision 一次切换。提前删任一读取会丢启动恢复；提前删任一写入会让仍在运行的 Tauri
   standalone 状态无法持久化；只换常量、barrel 或 adapter 不减少状态所有权。
3. `petIndependent` 必须与 application residency lease 和 companion 生命周期一起切换。提前删除会改变
   当前关主窗口后的存活行为；把字段泛化改名则仍由平台解释宠物语义。
4. 直接删除 standalone route/renderer 属于可见功能退化；引入 companion unavailable/degraded 状态又触及
   §8.2 尚未补图的新 UI。现阶段唯一允许零视觉变化的是 parity companion 迁移，但它以签名 executable、
   通用 process supervisor 与 owner 私有协议已经可用为前提。

因此当前 15 条 import 中没有一条能形成“不新增旁路、保持真实 Wire、删除整段所有权”的独立 Green。
单删 owner control 常量 import、再在 App 抄一份字符串，会倒退所有权；包一层 App adapter 或中性 barrel
则只会藏住依赖；把 Tauri 能力放进插件 surface/browser 更违反既有设计。

### 10.3 从当前共享分支继续实施的顺序

当前 `@topos/plugin-node-api`、External Agent owner 与 CLI 的长进程/兼容链正在同一共享工作树修改，Desktop
Pet 不应抢改这些文件。等该批稳定后，下一实施顺序是：

1. **先完成 3.3a 的身份无关 process supervisor 平台半边。** 由 Host 组合根注入 generic Node backend，补齐
   executable digest/signature、平台架构、GUI/网络/env/cwd、generation scope、ready/health、崩溃预算与
   tree cleanup；先接通 MCP 与 External Agent 两个现有真实消费者。此时仍不切换 App standalone、不删旧
   状态，3.3a 也仍保持未完成，直到第 3 步 pet companion 成为第三个真实消费者。
2. **接通通用 app-local migration saga 与 application activation/residency lease。** 先让共享
   `topos.first-paint.v2` 做 selector CAS，让 snapshot/Host legacy 有 receipt、保留期和幂等恢复；再让主壳
   close policy 只消费 opaque lease，不出现 pet 字段。
3. **建立 owner preferences runtime + signed companion。** control/background/surface 共用同一 activation
   闭包与 revision；companion 自带 renderer/native window，只用 owner-private 协议，Desktop/App 不加载
   companion 代码。缺能力时明确 unavailable，不回退 App/Tauri 专线；其真实 lifecycle Wire 与前两类消费
   者共同闭合 3.3a 的非插件性证明。
4. **一次切换生产 Wire，再整组删除 App。** 先用既有 UX 图完成 parity 验收，再按 §6 刀 6/刀 7 删除上表
   四组、`petIndependent` 旧链与 App package dependency；禁止逐文件留两条同时可写的轨。
5. **最后删除 Desktop/Host legacy。** Tauri pet window/command/pointer/atomics 全删；receipt 与保留期满足后
   再删 Host legacy 字段。只有此时 App 的 15 条 import 才应一起归零。

在第 1 步落地前，Desktop Pet 下一刀应停在此处；继续移动 browser/standalone 文件不会减少所有权，只会
制造第二条尚无签名、监督和回收语义的过渡轨。
