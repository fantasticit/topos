# 硬切 C9（Desktop Pet）与 D1（横切收尾）诊断

> 基线：worktree `feat-plugin-hardcut-decisions`，HEAD `13681913`（叠在 PR #234 上）。
> 只定位、不实现。权威裁决按 design §23 > §13/§20.1 > 旧诊断。行号均为本基线实测，A/B1/C1–C8
> 落地后会漂移，实施代理开工前用文中给出的 `rg` 复核。

## 0. 结论

1. **C9 的真实工作量在 App 与 Desktop，不在插件包。** 插件包已经拥有引擎（13 个模块）、偏好、目录 control、
   设置/composer surface 和迁移入口。App 还有 25 个生产文件、约 30 个测试文件涉及宠物；Desktop 的 `lib.rs`
   有 105 处命中，另有 `desktop_pet_pointer.rs` 整个文件、两份 tauri 配置、capability 和 TS allowlist；
   Host 剩 `desktop-config.ts` 加一条 `desktop.remember-pet-independent` RPC。
2. **「通用插件窗口能力」与旧诊断冲突。** `desktop-pet-companion-gap.md` §9 末段把「`desktop_pet_*` 改名
   `overlay_*` / Desktop 动态创建任意插件窗口 / 继续加载 App `index.html`」判为伪迁移。现在既然选了窗口能力，
   **必须先在 design 增补 §23.5**（见 §2.6）：写清楚它为什么不是改名，并把它列为 §13「零插件成立或两个
   独立生产消费者」的显式例外——它目前只有一个消费者。不补这一节，C9 按现有文本就是违规。
3. **D1 比原估轻。** 生产代码里已经没有 `CAPABILITY_BLOCKS`（只剩测试夹具 `topos-host/test/capability-fixture.ts:28`）；
   `host-capabilities.ts` 已从 catalog manifest 投影；静态 prompt 只剩 core 和 host 自己的节；`lazySurface`
   （`topos-app/src/app/routing/lazy-surface.tsx:18`）全仓零调用者。实际要做的是四件：capability RPC 并入
   `plugin.*`、删工具文案表里的插件行、收掉 C 系列遗留的 alias 与依赖、把「九包删包构建 + 空 catalog」做成可重复的命令。
4. **会炸掉 `pnpm test` 的隐患**：根 `package.json:23` 的 `test:tools` 靠
   `pnpm --filter @topos/plugin-desktop-pet exec vitest` 跑 `tools/*.test.ts`。删掉或改名桌宠包，根测试会失败，
   报错看不出原因。

## 1. C9 精确文件清单

### 1.1 Desktop（Tauri / Rust / 配置）——全部要改

| 文件:行                                                            | 现状                                                                                                                      | 处置                                                                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/src/lib.rs:29`                                          | `mod desktop_pet_pointer;`                                                                                                | 换成 `mod surface_window;`                                                                                                        |
| `lib.rs:68,72-79`                                                  | `INVOKE_ALLOWLIST` 中 9 条 `*desktop_pet*`                                                                                | 删除；加入 §2.3 列的通用命令                                                                                                      |
| `lib.rs:83`                                                        | `DESKTOP_PET_VISIBILITY_REQUEST` 事件                                                                                     | 删除；改为 `surface-window-close-requested`                                                                                       |
| `lib.rs:166-170,182`                                               | `Daemon` 上的 3 个 pet `AtomicBool` 和可见性 DTO                                                                          | 删除；改由 `surface_window::Registry` 管理状态                                                                                    |
| `lib.rs:238-410`                                                   | 可见、缩放、几何、位置、光标、命中区、忙碌共 8 条 command，尺寸常量 `DESKTOP_PET_*`（273-278），`desktop_pet_window_size` | 删除。尺寸公式归插件所有，Rust 只按 manifest 声明的上下限做钳制                                                                   |
| `lib.rs:411-446`                                                   | 透明度强制（macOS objc）                                                                                                  | 泛化为 `surface_window::enforce_transparency(&WebviewWindow)`，对 `transparent:true` 的窗口执行                                   |
| `lib.rs:1514-1525`                                                 | `close_behavior(bg, pet_independent, pet_visible, tray)`                                                                  | 改为 `close_behavior(bg, resident_window_visible, tray)`                                                                          |
| `lib.rs:1622,1656-1667,1673,1679`                                  | 注册 PointerState、handler，setup 中启动透明度与 pointer 线程                                                             | 改成按需启动：第一个设了交互区的窗口出现时才起                                                                                    |
| `lib.rs:1742-1760,1775-1787`                                       | `CloseRequested` 里按标签 `"desktop-pet"` 走分支，主窗口关闭时读 pet 状态                                                 | 改为按标签前缀 `surface-window-` 分支，把事件发给 main；主窗口改读 registry 的 `any_resident_visible()`                           |
| `lib.rs:1826-1840,1851-1867`（tests）                              | `独立桌宠窗口随缩放同步尺寸`；`close_behavior` 四参断言                                                                   | 删掉前者；后者改成三参表格                                                                                                        |
| `src-tauri/src/desktop_pet_pointer.rs`（148 行）                   | 60ms 光标轮询 + `decide_ignore`                                                                                           | 文件改名为 `surface_window/pointer.rs`；`decide_ignore` 纯函数和它的测试保留，窗口来源改为 registry 里每个开了 passthrough 的窗口 |
| `src-tauri/src/taskbar_icon.rs:28-30,299`                          | `theme_for_window` 只认 `main`；测试写死了 `"desktop-pet"`                                                                | 逻辑不动，测试标签换成合成的 `surface-window-1`                                                                                   |
| `src-tauri/tauri.conf.json:29-49`、`tauri.windows.conf.json:18-20` | 静态的 `desktop-pet` 窗口                                                                                                 | 删除，改为运行时用 `WebviewWindowBuilder` 创建                                                                                    |
| `src-tauri/capabilities/default.json:4`                            | `"windows": ["main","desktop-pet"]`                                                                                       | 改为 `["main"]`，另建 `capabilities/surface-window.json`，用 glob `surface-window-*`，只授 §2.3 里自限定的那几条命令              |
| `src/invoke-allowlist.ts:35,40-47`                                 | TS 镜像                                                                                                                   | 与 Rust 同步                                                                                                                      |
| `test/standalone-pet-window.test.ts`（整个文件）                   | 断言静态窗口配置                                                                                                          | 删除，由 §3.2 的新用例替代                                                                                                        |
| `test/daemon-shell.test.ts:158-168`                                | 读源码断言 pet 可见性补偿逻辑                                                                                             | 删除；补偿逻辑改由 Rust 用例覆盖                                                                                                  |
| `test/page-credentials.test.ts:87`                                 | `topos-plugin:` 方案                                                                                                      | 不归 C9，见 §5 冲突 A2                                                                                                            |

### 1.2 App——生产代码清零

- `package.json:56`：删除对 `@topos/plugin-desktop-pet` 的依赖。
- `src/main.tsx:2-42`：`?surface=desktop-pet` 分支换成通用的 `?surface-window=<instanceId>` 外壳，只渲染一个
  全幅透明的 `PluginSurfaceHost` iframe，不出现任何插件 id。
- 整文件删除：
  - `src/platform/desktop/standalone-pet-window.ts`（228 行）
  - `features/conversation/application/use-standalone-pet-sync.ts`（104 行）
  - `features/conversation/ui/composer/` 下的 `{DesktopPet,StandaloneDesktopPet,PetShell,PetThemeAura}.tsx`、
    `use-pet-{director,video-director}.ts`、`desktop-pet-particles.ts`、`pet-sprite-style.ts`、
    `{desktop-pet,standalone-desktop-pet}.module.css`
  - `features/preferences/data/desktop-pet-control.ts`

  这些文件里的可见字节要逐字节搬进插件（§2.4）。

- 需要修改的文件：
  - `features/conversation/index.ts:7-11`、`application/index.ts:5`：删导出。
  - `app/composition/use-current-session.ts:2,53-59`：删除同步。
  - `app/composition/app-state.ts:5,11,14,35-38,67-94,255-263,418-420`：删四个字段和 reducer 分支。
  - `features/preferences/model/{preferences-state.ts:5-43,index.ts:15-28}`。
  - `features/preferences/data/appearance-sync.ts:15-20,45,51,73,78,123-149,170-178`、
    `application/use-appearance-sync.ts:35-37`、`app/composition/use-workspace-appearance.ts:22-37`。
  - `app/bootstrap/first-paint.ts:3,49-63,107-121,142-144,200-204`：读到旧缓存里多余的字段时直接忽略，不抬版本。
  - `app/composition/desktop-preferences.ts:7,19,30-41,131-160`：`desktopPetEnabled` 是按能力 id
    `'desktop-pet'` 的硬编码判断，删除；`useDesktopPetIndependentSynchronization` 也删除。
  - `AppWorkspace.tsx:165,193,196`、`live-state.ts:52,217,283`、`host-commands.ts:134`、
    `platform/desktop/desktop-system.ts:89-93`。
- 新增，且不得含插件词：
  - `platform/desktop/surface-window.ts`：唯一调用 `surface_window_*` 命令的地方。
  - `app/routing/surface-window-bridge.ts`：校验 manifest slot 与 catalog 授予。
  - `PluginSurfaceHost.tsx:237-371` 的能力分发里加入 `window.*`。
- Gallery：
  - `gallery/preview-pets.ts` 删除。
  - `gallery/preview-plugin-dispatch.ts:14-65` 里的 `fixture.desktop-pet` 换成合成插件。
  - 官方宠物画廊回到 `packages/topos-plugin-desktop-pet/gallery/`（§20.1）。

### 1.3 Host

- `src/desktop-config.ts:39-41,96,111,159,181-182,207-220`：删除 `petVisible/selectedPetId/petScale/petIndependent`。旧文件里如果还有这些字段，读取时忽略，**不做迁移**（§2.5）。
- `src/control.ts:194-195`：删除 `desktop.remember-pet-independent`，此后返回 `UNKNOWN_METHOD`。
- `src/control-appearance-params.ts:23-30`：删除三个 pet 参数。
- `test/{desktop-settings,control-desktop-rpc}.test.ts`：删除相应断言。

### 1.4 插件包 `@topos/plugin-desktop-pet`

- `declares.surfaces` 加 `{ id:"desktop-pet-window", slot:"window", layout:"floating", entry:"dist/surface-app/window/index.html", lifecycle:"runtime", window:{…} }`（§2.2）；`vite.surface.config.ts:15-17` 加 `window/index` 入口。
- 新增 `src/surface/window.tsx`（由 App 的 `StandaloneDesktopPet` 与 `PetShell` 搬来，改调 `host.window.*`）和 `src/browser/window-size.ts`（Rust `lib.rs:273-291` 的公式与用例数值）。
- 删除 `src/browser/standalone-protocol.ts` 里的 BroadcastChannel 和 storage key 常量，以及 `browser.ts` 中对应的导出。
- 从 App 迁入 `standalone-desktop-pet` / `desktop-pet` / `pet-theme-aura` 三个测试、`desktop-pet-{video,webgl}.browser.test.ts`（含 fixture 与 html）、`use-standalone-pet-sync.test.ts` 的有效部分。插件包需要新增 `vitest.browser.config.ts`。

### 1.5 仓库根与工具

- `package.json:23` 的 `test:tools` 改为根目录直接跑 vitest。这条原属 D1，但 C9 删包时就会触发，**建议 C9 顺手修掉**。
- `tools/affected-test-scope.mjs:70`、`tools/desktop-ux-test-targets.mjs:11-77`：测试路径随文件搬迁一起改。
- 宠物素材工具链 `tools/{topos-pet-publish,assemble-pet-motion-strip,audit-pet-keyframes,make-pet-motion-qa}.mjs` 和 `tools/pet-video/` 不在受保护集合内，但删包构建会碰到它们。建议迁到插件包的 `scripts/`（可选）。

### 1.6 验收包 `@topos/plugin-acceptance`

- `test/package/desktop-pet-*-ownership.test.ts`（5 个）、`desktop-pet-ownership-scanner.test.ts` 及其 support 文件守的是迁移中间态。台账这一行改为关闭后，由 `platform-plugin-ownership.test.ts:401` 的「已关闭 owner 的 manifest 标识零命中」整树扫描接管，届时**删除这些用例，不要留作回归**。
- `test/host/desktop-pet-wire.test.ts`：保留 control 部分，删除 Host 配置字段的断言。

## 2. 通用插件窗口能力：最小设计

### 2.1 不变量（这是它和「改名」的区别）

1. Desktop（Rust/TS/配置）**不认识任何插件**：没有插件 id，没有尺寸常量，不预建窗口，没有按插件
   标签写的分支。窗口标签只能是壳生成的 `surface-window-<n>`。
2. 窗口里加载的是**插件自己的 surface 产物**：一个 App 通用外壳，加上 iframe sandbox 和 MessagePort。
   App bundle 里没有任何宠物字节，用空 catalog 构建扫描可以证明。
3. 能力必须同时满足**manifest 声明 ∩ 发行 profile 授予 ∩ 运行时存在 Tauri**，缺一项就降级（见 §2.5），
   不报错，也不回退到别的实现。
4. 所有参数在壳侧按 manifest 上限钳制。插件不能扩大尺寸上限、不能取消 `focus:false`、不能拿到别的窗口
   的句柄（命令只作用于调用者自己的窗口，open/close 只接受 main 发起）。

### 2.2 契约（`@topos/plugin-contract`）

- `manifest.ts:83-90`：`SURFACE_SLOTS` 加 `'window'`，`SURFACE_LAYOUTS` 加 `'floating'`。`slot:'window'` 必须带 `window: { minWidth, minHeight, maxWidth, maxHeight, transparent, alwaysOnTop, skipTaskbar, passthrough, resident }`，每项都是有限数或布尔值；出现未知键拒收，非 window slot 带了这个字段也拒收。
- 原生能力的资格判定**放在 surface 级，不放在插件级**。现在的 `native-capability-policy.ts:17` 只看 `runtime.nativeCapabilities`，而那里只接受 process v1（`process-capability.ts:224`）。做法是在 surface materializer 里新增 `surfaceNativeUnavailable(candidate, surface)`：发行 profile 没有 `"window"` 时，只把这个 surface 标成 `unavailable / PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE`，插件的其余贡献照常激活。
- `distribution/topos-plugin-bundles.json:185`：desktop profile 里的桌宠条目写上 `"nativeCapabilities":["window"]`。
- `PLUGIN_SURFACE_PROTOCOL`（`plugin-ui-api/src/index.ts:1`）从 1.0 升到 1.1，新增 host→surface 方向的 `topos.surface.event`。旧 surface 遇到不认识的消息直接忽略。

### 2.3 Tauri 侧命令与事件（名称不含插件领域词）

| 命令                                                                                                | 调用方                      | 语义                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `surface_window_open({instanceId,url,options})`                                                     | 仅 main                     | 用 `WebviewWindowBuilder` 创建标签为 `surface-window-<n>` 的窗口。`url` 只能是 App 自己的 `index.html?surface-window=…`。选项先按上限钳制：透明、置顶、跳过任务栏、无边框、不可缩放、不抢焦点、初始隐藏 |
| `surface_window_close({label})`                                                                     | 仅 main                     | 销毁窗口，回收它的交互区                                                                                                                                                                                |
| `surface_window_set_visible({visible})`                                                             | 自身                        | 首次显示前先做透明度强制                                                                                                                                                                                |
| `surface_window_set_size({width,height})`                                                           | 自身                        | 按登记的上限钳制，越界时报错                                                                                                                                                                            |
| `surface_window_geometry()` / `surface_window_cursor()`                                             | 自身                        | 返回逻辑坐标：窗口与工作区 / 全局光标                                                                                                                                                                   |
| `surface_window_set_position({x,y})`                                                                | 自身                        | 位置限定在工作区内                                                                                                                                                                                      |
| `surface_window_set_interactive_region({rect?})` / `surface_window_set_pointer_capture({captured})` | 自身，且 `passthrough:true` | 区外点击穿透 / 原 input-busy                                                                                                                                                                            |

事件 `surface-window-close-requested {label}` 用 `emit_to` 发给 main。`resident:true` 的窗口可见时，关闭主窗口
只隐藏不退出；托盘约束（`lib.rs:1520`）不变。`resident` 取代 `petIndependent`。

Rust 新模块 `src-tauri/src/surface_window/{mod.rs,pointer.rs,limits.rs}`：

- `limits.rs` 是可单测的纯钳制函数；
- `Registry` 维护「标签 → {limits, passthrough, resident, hit, captured}」；
- 「只作用于自身」靠 `tauri::WebviewWindow` 参数的 `label()` 查 registry 实现，没登记的标签（包括 main）一律拒绝。

### 2.4 App 与 surface 侧

- **请求面**：任何 slot 的 surface 都可以对本插件声明过的 `window` surface 发 `window.open/close`。只有窗口内的 surface 能发 `window.setVisible/setSize/geometry/setPosition/cursor/setInteractiveRegion/setPointerCapture`。
- **`surface-window-bridge`**：校验 pluginId、surfaceId、generation，维护 `instanceId→label`。插件停用或 generation 变化时自动 `surface_window_close`——「停用后关闭全部宠物窗口」由这一条兑现，Host 不需要知道窗口存在。
- **推送事件**（经 `topos.surface.event`）：
  - `window.closeRequested`：由 owner 决定怎么处理（桌宠先把 `visible:false` 写进偏好，再关窗）。500ms 没有应答，App 强制隐藏。
  - `preferences.changed`：接到现有 plugin topic 上，替代 BroadcastChannel 和 localStorage。
  - `conversation.status`（`idle|queued|running|needs-input|error`）：替代 snapshot 里的 `phase`。这是通用 surface 能力。
- **谁来开窗**：composer-addon surface 随主窗口挂载，读到 owner 偏好 `visible` 为真就调用 `window.open`。不新增 autoOpen 字段。
- **可见字节**：按 `desktop-pet-companion-gap.md` §8.1 做零视觉等价搬迁，DOM、CSS、动画参数、4 秒工具栏、Esc、右键/双击、拖拽阈值、尺寸都不变。对照图用 `topos-desktop-pet-plugin/assets/ux-02/10/12/13`。

### 2.5 companion 推迟后的明确降级

- **桌面版、有能力**：与今天行为一致。渲染仍在 Topos 进程的 webview 内，不是独立签名进程；App 退出时窗口随之关闭，`resident` 只决定关主窗口时是隐藏还是退出。台账要写明「宠物不能脱离 Topos 进程存活」这一已知代价。
- **没有 Tauri**（浏览器开发 / vite，以及将来的网页或远程 profile）：`window` surface 判为 `unavailable`，设置页和 composer 照常（目录、安装、选择）。composer 收到结构化的 `NATIVE_CAPABILITY_UNAVAILABLE` 后隐藏显示类操作，并给一行原因——这是**新状态，需要 UX 初稿**。不回退到在 composer 里内嵌整只宠物。
- **Linux / 不支持透明**：沿用现有非 macOS 的 no-op，不新增分支。
- **旧数据**：Host `desktop/config.json` 的 pet 字段、`topos.first-paint.v2` 的 pet 字段、`topos.desktop-pet.snapshot` 都不读、不迁移。唯一权威是 `plugin-settings/desktop-pet.json`，`migrate.ts` 不改。代价是只在旧通道里改过选择的用户会回到默认宠物。§23 没有覆盖用户偏好，**需要用户确认**（§7）。
- **Signed companion**：另立 change，届时整体替换 `window` surface。本片不为它预留字段。

### 2.6 需要写进 design 的增补（23.5，C9 第一个提交）

- 通用 `window` surface 能力是 §13 的显式例外：单一消费者，但满足 §2.1 的四条不变量。
- 第二个消费者出现之前，不允许扩充它的参数面。
- 用它取代 `desktop-pet-companion-gap.md` §9 第 2、3、8 条，以及该节末尾「伪迁移」那一段；
  companion 改由新 change 承接。

## 3. 测试删改与新增（Red → Green → Wire）

### 3.1 契约与运行时（Node）

- **Red**：`plugin-contract/test/manifest.test.ts` 加四条拒收用例：window slot 缺 `window`、其他 slot 带了 `window`、上下限倒置、出现未知键。
- **Red**：`plugin-runtime` 加一条：发行 profile 没给 `window` 时，只有这个 surface 是 `unavailable`。变异检验：把判定改成插件级，用例要变红。
- **Wire**：`plugin-acceptance/test/catalog/` 用真实的 `stageWorkspaceBundledPluginCatalog` 验证——desktop profile 授予了能力，cli profile 不包含该插件。

### 3.2 Desktop

- **Rust**（`cargo test`）覆盖：
  - `limits` 的钳制与越界；
  - `close_behavior` 三参真值表；
  - `pointer::decide_ignore` 的原有用例；
  - Registry 的自身限定：未登记标签被拒，main 被拒；
  - 按需起线程：重复调用只起一份。
- **本机 SDK 欠账**：凡是会链接的命令，都加前缀 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`。
  这个前缀**不写进脚本**（CLAUDE.md 明令），PR 描述里注明用了哪个 SDK。
- **TS**：
  - 新增 `test/surface-window-shell.test.ts`：两份配置都只有 `main` 窗口；`default.json` 只授给 main；
    `surface-window.json` 用 glob，只授自限定命令；TS 侧 allowlist 与 Rust 的 `INVOKE_ALLOWLIST` 集合相等。
  - Desktop 整树中不得出现发行 catalog 的 id、control 或 tool id。直接复用 `platform-plugin-ownership` 的
    scanner，不另写正则。

### 3.3 App

- **删除**：
  - `test/platform/desktop/standalone-pet-window.test.ts`
  - `features/conversation/application/use-standalone-pet-sync.test.ts`
  - `ui/composer/{desktop-pet,standalone-desktop-pet,pet-theme-aura}.test.tsx` 和两条 browser 用例（迁到插件）
  - `preferences/data/desktop-pet-control.test.ts`
  - `assets/pets/builtin-atlas.test.ts`（迁到插件）
  - `model/desktop-pet-catalog.test.ts`
  - `package/desktop-pet-engine-ownership.test.ts`
  - `test/{desktop-pet-*.fixture.tsx,*.html,pet-theme-aura-preview.tsx}`
  - `gallery/preview-plugin-dispatch.test.ts` 中的宠物部分
- **修改**（去掉宠物断言，或换成合成 id）：
  - `first-paint*.test.*`、`use-current-session.test.tsx`
  - `integration/{app-state,appearance-sync,use-appearance-sync,desktop-settings-wire,memory-settings}`
  - `fake-host.ts:23,58`、`capability-pane.test.tsx:265`、`desktop-system.test.ts:47`、`dependency-audit.test.ts`
- **新增**：
  - Red：`surface-window-bridge.test.ts`，四个场景：未声明 slot 时拒绝；generation 变化后旧实例被拒；
    插件停用后调用 close；`closeRequested` 超时后强制隐藏。变异检验：去掉 generation 校验，至少要红一条。
  - Wire：`?surface-window=` 下外壳只挂 `PluginSurfaceHost`，用合成插件验证。
  - 空 catalog bundle 扫描，见 §4.3。

### 3.4 插件包

- 迁入的行为用例改用 `host.window.*` 的 test double。`window-size.test.ts` 的数值沿用原 Rust 用例：0.7 → 248×234.4，1.0 → 248×292，4.0 → 824×868，4.1 报错。
- **Wire**：`surface/window.tsx` 接真实 ui-api client 和假 parent，走一遍「`closeRequested` → 写偏好 → `window.close`」。

## 4. D1：现状位置、消费者与处置

### 4.1 `CAPABILITY_BLOCKS` / `host-capabilities`

- **定义**：`topos-host/src/host-capabilities.ts`（259 行）。
  - 导出的函数：`capabilityBlocksFromManifests`:136、`capabilityBlocksOf`:147、`capabilityEnabled`:155、
    `capabilityStatesOf`:203、`capabilityEnabledSet`:242、`enabledModelBindingKeys`:250；
  - `HOST_ENV_KEYS={}`（:9）已经是空的；
  - `host.ts:99,122` 用 `export *` 再导出，`host.ts:822` 有一处调用。
- **Host 消费者**：
  - `run-wiring.ts:66,229-230`、`enabled-plugin-set.ts:3,47-48`、`run-host-tools.ts:2,11-12`、`summon.ts:64,638-639`
  - `summon-external-runtime.ts:56,223-224`、`plugin-command-rpc.ts:52,124-125`、`model-rpc.ts:24,366,406`、`model-doc.ts:20`
  - `capability-rpc.ts:27-31,47-48,133-151`、`capability-state.ts`（落盘）
  - `control.ts:354`（`capability.list/set/set-model`）
- **App 消费者**：`features/capabilities/data/capability-commands.ts:24,39,182`。
- **测试**：
  - `topos-host/test/{capability-fixture,capability-blocks,capability-model-slots,capability-optional-models,capability-manifest-projection,summon-capability}`
  - acceptance 的 `provider-platform-ownership.test.ts:9`、`app/automation-capability.test.tsx`
- **注释与文档**：
  - `plugin-automation/src/{types.ts:113,node/loop.ts:91,surface/application/use-automation.ts:57,423}`
  - CLAUDE.md / AGENTS.md 第 49 行「十三个全部进 `CAPABILITY_BLOCKS`」，D1 负责改写。
- **处置**：
  1. 把「级联、拓扑、启用集合」迁入 `@topos/plugin-runtime`，形成唯一的 `resolveEnabledPlugins(catalog, state)`。
     这段逻辑零插件也成立。上面 9 个 Host 消费者改为调用它，然后删除 `host-capabilities.ts`。
  2. RPC 调整：
     - `capability.list` 并入 `plugin.list` 的行，增加 `enabled/effect/missing/bindings` 字段；
     - `capability.set` 改名 `plugin.set-enabled`；
     - `capability.set-model` 改名 `plugin.set-model`；
     - 旧方法返回 `UNKNOWN_METHOD`，不保留别名（§23 硬切）。
  3. `capability-state.ts` 的落盘格式可以不变。
  4. 新增扫描：`capabilityBlocks`、`capability.list` 在五个平台包里零命中。
- **冲突**：C4、C5、C6、C8 都会修改 run-wiring 和 summon，所以 **D1 必须最后做**。

### 4.2 静态 prompt 目录与 flags

- 静态插件节**已经清零**：core 的 `prompts/` 只有 8 个核心节，唯一的 `when` 是 `41-mode.md:4 readOnly`；host 只有 `05-persona.md`。
- 残留一：`pluginPromptFlag` 定义在 `topos-core/src/composition/kernel-plugin-contrib.ts:78`，经 `composition/index.ts:253` 导出，被 `topos-host/src/catalog-plugin-prompts.ts:1,99` 和 `topos-cli/src/commands/catalog-plugin-contributions.ts:1,55` 使用。**A3 删掉这个文件时必须把它挪到稳定出口**，否则 host 和 cli 编译失败。
- 残留二：上面两个文件里的 reserved flag 冲突逻辑几乎相同（CLI 一份在 19-55 行）。D1 把它们合并成 plugin-runtime 的一个函数；合并后有两个生产消费者。
- `kernel-plugins.ts:601-623` 的 `workspacePromptDirs`（消费者是 `workspace-creation.ts:4,19` 和 `host-workspace-context.ts:4,21`）归 A1。D1 只验证：空 catalog 下只剩 core 节和 host 节。

### 4.3 App 的 `PLUGIN_SURFACES`、lazy route 与工具文案表

- `PLUGIN_SURFACES` 和 `builtinControls` 在生产代码里零命中，只剩 `WorkspaceRoutes.tsx:176` 的一句注释。
- `lazy-surface.tsx` 零消费者，整文件删除。`lazy-routes.tsx:12`（PluginsPane，平台自己的页面）保留。
- **工具文案表**：`topos-ui/src/shared/lib/process-names.ts:8-56` 的 `TOOL_LABELS`。
  - 第 9-19 行和第 32-56 行是插件工具；`PROCESS_KIND_LABELS`（108 行起）和 `ASSIGNEE_LABELS`（144 行起）里的
    `subagent` / `member` 也是插件领域词。
  - App 侧的 `shared/lib/process-names.ts:1` 只是再导出。共 11 个消费者，最重的是 `model/transcript/tool-input.ts`
    （17 处工具名）和 `team-activity-data.ts`（9 处）。
  - 处置：`toolLabelOf` 改为先查 manifest 的 `declares.tools[].title`，查不到就显示原名。C1–C8 各删自己的行，
    D1 删掉剩余行并改为只走 descriptor。
- **空 catalog 的 App bundle 门禁**：新增 `plugin-acceptance/test/app/empty-catalog-bundle.test.ts`。
  - 在合成的空 catalog 上执行 `vite build`；
  - 扫描 chunk、map、d.ts，要求所有 manifest 的 id、control、tool、surface id 都不出现；
  - 词表由发行 JSON 加各包 manifest 动态生成。

### 4.4 Vitest alias 与平台包依赖（本基线；C 系列落地后应自动缩小）

| 平台包        | package.json 中的具体插件依赖                           | vitest/tsconfig alias                                      |
| ------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| host          | subagent、team、artifact、external-agent，dev 依赖 work | `vitest.config.ts:27,31,89-93`；`tsconfig.json:21`（work） |
| cli           | subagent、team、artifact、external-agent                | `vitest.config.ts:24-32,71-74`                             |
| app           | desktop-pet（C9）、subagent、team                       | `vitest.alias.ts:69-80,92`                                 |
| core、desktop | 无                                                      | 无                                                         |

D1 的判据：这张表全部为零。只允许出现 `plugin-{contract,runtime,node-api,ui-api}`。门禁复用
`platform-plugin-ownership` 的 metadata 扫描。

### 4.5 Build staging

`topos-desktop/scripts/build-sidecar.mjs:244-251,289`：`SIDECAR_PACKAGES` 取自 Host 运行依赖闭包，
`DESKTOP_CATALOG_PACKAGES` 取自发行策略。两者目前有 6 个重叠：Work、Subagent、Team、Memory、Artifact、
External Agent（`desktop-pet-next-2.md` §3.1）。C 系列把 Host 的依赖删掉之后，这个重叠集合自然变空。
D1 落门禁：`sidecar-bundle.test.ts` 加一条「`DESKTOP_CATALOG_PACKAGES ∩ SIDECAR_PACKAGES = ∅`」，
不留白名单。`stage-legacy-ownership-release.mjs` 和对应测试归 B1（历史所有权撤销）。

### 4.6 Tauri 与插件相关的命令和协议

- **宠物命令**：归 C9，见 §1.1。
- **`topos-plugin` 自定义协议**（旧 kernel 的 `/plugin-asset`）涉及以下位置：
  - Rust：`lib.rs:104,558-600,1635`，测试在 `1954-1996`；
  - CSP：`tauri.conf.json:54-74`；
  - Desktop 测试：`test/page-credentials.test.ts:87`；
  - Host：`http-face.ts:9,22`、`plugin-assets.ts:60`；
  - App：`features/capabilities/data/plugin-surface.ts:47,129-134`。
- **归属**：§23.1 已裁定删除 `/plugin-asset`。Host 那一半归 A1，App 归 A2，**但 Rust 协议和 CSP 没有归属**。
  建议并入 A2，随 App 的消费者一起删除。D1 只做终验：Desktop 整树中 `topos-plugin:` 零命中。

### 4.7 终验：九包删包构建 + 空 catalog，做成可重复的命令

新增 `tools/verify-plugin-removal.mjs`，根脚本 `verify:plugin-removal`。参数 `--plugin <pkg>`、`--all` 或 `--empty`。`--all` 覆盖 context、memory、artifact、work、subagent、team、workflow、external-agent、desktop-pet 九个包。每个包按以下步骤跑：

1. `git worktree add --detach <scratch>/rm-<pkg> HEAD`，跑完 `worktree remove`。隔离，可重复运行。
2. 删除集合 = 该包加上依赖它的工作区包的传递闭包（例如删 work 会连带 subagent、team、workflow、context）。闭包里只要出现平台五包就判失败。`@topos/plugin-acceptance` 不进构建集合，它的测试在原树跑。
3. 从发行 JSON 的所有 profile 中删除这些条目，再物理删除目录。
4. `pnpm install --offline --no-frozen-lockfile`，只用本机 store，装不上即失败。
5. 依次跑 `pnpm -r --filter './packages/*' --filter '!@topos/plugin-acceptance' run build`、同范围的 `typecheck`、平台五包的 `test`。desktop 只跑 vitest；cargo 需要的 SDKROOT 由调用者传环境变量，脚本里不写死。
6. 检查 `stagePluginCatalog` 的产物里没有被删的包。

`--empty` 模式：清空所有 profile 后执行第 4–6 步，再加跑 `empty-catalog.test.ts` 和 §4.3 的 bundle 扫描。

配套改动：

- `empty-catalog.test.ts:17-28` 现在手写了 10 个 `STATIC_PLUGIN_TOOLS`，改为从全部 manifest 的 `declares.tools` 生成。
- 脚本自带 `tools/verify-plugin-removal.test.ts`，测删除闭包和 JSON 裁剪两个纯函数。整套流程太重，不进 `pnpm test`，九次运行的输出作为 D1 PR 的证据贴出。

## 5. 与其它切片的冲突

| 对象    | 冲突点                                                                                                                | 建议                                                                                                              |
| ------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A1      | `kernel-plugins.ts` 的 `workspacePromptDirs`；Host `/plugin-asset`                                                    | A1 负责删除；D1 只验证                                                                                            |
| A2      | App `plugin-surface.ts` 与 Rust `topos-plugin` 协议、CSP                                                              | 由 A2 一起删，在 A2 诊断中写明                                                                                    |
| A3      | `pluginPromptFlag` 随 `kernel-plugin-contrib.ts` 一起被删                                                             | A3 必须保留稳定出口，否则 host 和 cli 构建失败                                                                    |
| B1      | 桌宠安装工具的 legacy v1 展示 fallback；`stage-legacy-ownership-release.mjs`                                          | B1 负责，C9 不碰                                                                                                  |
| B1      | 协议版本                                                                                                              | B1 改的是会话协议主版本；C9 改的是 surface 协议次版本（1.1），两者独立，但都要更新 CLAUDE.md 的协议段落，注意合并 |
| C1–C8   | `process-names.ts`、Host/CLI 的 `package.json` 与 vitest alias、run-wiring 与 summon（`capabilityBlocksOf` 的消费者） | C 系列各删各的行；D1 最后做                                                                                       |
| C9 ↔ D1 | 根 `test:tools` 过滤器；`tauri.conf` CSP                                                                              | C9 改 `test:tools`；D1 只验证                                                                                     |

## 6. 风险

1. **iframe 透明与 WebGL**：sandbox iframe 在 WKWebView 和 WebView2 上能否透明叠加，目前没有实证，
   `ux-12-standalone-transparency` 可能回归。**C9 第一刀先做合成插件的透明窗口 spike**，macOS 和 Windows 各截一张图。
   如果失败，只能改为窗口直接加载 surface URL，但这样会丢掉 MessagePort 握手，需要重新裁决。
2. **动态窗口的时序**：capability 的 glob 要能匹配运行时创建的窗口；macOS 透明要在创建之后强制设置。时序不对会闪一下白底。
3. **单一消费者例外**：§2.6 没先写进 design，按 §13 这一片会被判违规。
4. **偏好被重置**（§2.5）；插件包要新建 browser 测试配置，会牵动 `tools/browser-test-plan.mjs`。
5. **删包脚本依赖本机 pnpm store**：缺包时直接失败，不会出现假阳性，这是有意的设计。

## 7. 需要 UX 初稿的部分

- **必须出初稿**：
  - `window` 不可用时，composer 和设置页里显示宠物类操作如何禁用、原因怎么写（亮色 / 暗色 / 390px）；
  - `closeRequested` 超时后强制隐藏时是否提示（建议不提示，在图上确认）。
- **不需要初稿**：宠物窗口本身、设置页、composer，按零视觉等价对照既有资产即可。
- **需要用户裁决**：
  1. 旧偏好不迁移，接受重置；
  2. §23.5 的单一消费者例外。

## 8. 关闭判据与验证命令

C9（台账一行改为「关闭」的四件证据，加上本片新增的门禁）：

```sh
cd /Users/custw/Documents/code/topos-worktrees/<c9-worktree>
rg -n -i 'desktop[-_]?pet|petVisible|petIndependent|selectedPetId|petScale' \
  packages/topos-{core,host,app,cli,desktop} packages/topos-ui --glob '!**/dist/**'   # 期望 0
rg -n 'plugin-desktop-pet' packages/topos-{core,host,app,cli,desktop}/{package.json,vitest*.ts,tsconfig*.json}  # 0
pnpm --filter @topos/plugin-contract --filter @topos/plugin-runtime --filter @topos/plugin-desktop-pet test
pnpm --filter @topos/app test && pnpm --filter @topos/host test
pnpm --filter topos-desktop exec vitest run
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk \
  cargo test --manifest-path packages/topos-desktop/src-tauri/Cargo.toml --quiet
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts
node tools/verify-plugin-removal.mjs --plugin @topos/plugin-desktop-pet   # 若 D1 已提供；否则手工步骤同 §4.7
pnpm -r run typecheck && pnpm -r run lint
```

D1：

```sh
rg -n 'capabilityBlocks|host-capabilities|CAPABILITY_BLOCKS|PLUGIN_SURFACES|lazySurface|topos-plugin:' \
  packages/topos-{core,host,app,cli,desktop} --glob '!**/dist/**'   # 0
node tools/verify-plugin-removal.mjs --all && node tools/verify-plugin-removal.mjs --empty
pnpm --filter @topos/plugin-acceptance test
```

## 9. Token 预估修正

| 切片 | 原估   | 修正       | 依据                                                                                                                                                                                                                                                                                                                                             |
| ---- | ------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C9   | 4–8 亿 | **5–8 亿** | 下限上调，因为多了三件事：surface 协议推送（1.1）、插件包新的 browser 测试配置、透明 iframe spike（两个平台）。上限不变，因为 companion 已经排除，Host 只剩不到 1 亿的工作量。如果 spike 失败需要重新裁决，另加 1–2 亿                                                                                                                           |
| D1   | 3–5 亿 | **2–4 亿** | `CAPABILITY_BLOCKS` 与静态 prompt 已基本清零，`lazySurface` 是死代码。主要成本在三处：capability RPC 并入 `plugin.*`（App 的 capabilities 功能和 9 个 Host 消费者）、删包脚本（九次运行很耗墙钟时间，但 token 消耗低）、App 空 catalog bundle 门禁。前提是 C1–C8 把各自的 alias、依赖和文案行都清掉；如果它们没清干净，按每个插件约 0.2 亿往回加 |
