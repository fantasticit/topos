# Q5 原生壳与安全生命周期 · 界面实施回执

日期：2026-11-27。范围 G13、G26、G36、G39、G46–G50、G53；事前依据为已通过第二轮审阅的九个 gallery 主界面，入口与偏离逐项见 [UX 索引](../specs/q5-native/ux/index.md)。未提交、未修改锁文件、未增加依赖；产品不引用 gallery 样例。

## 已落到真实入口

- 设置→通用：执行资源的真实能力位、三种宿主预设、并发/优先级/线程策略与显式保存；失败保留输入。草稿上报位于稳定承载层，保存后的表单换代不会留下永久脏检查点。
- 设置→通用→窗口与任务：macOS 防误触保存期望值，读取原生实际值；待生效时进入已有安全重启事务。通知权限、开关、浮窗设置、闲置隐私屏继续消费已有真实入口。
- 设置→通用→桌面外观：读取发行 Dock 能力并恢复默认；不支持的平台明确降级，不显示未授权图标或虚构预览。
- 任务标题栏：分屏和重置的图标动作；真实对话与右侧工作面满高；布局读取、比例恢复、串行修订保存；键盘/指针结束后保存，重置不卸载内容实例。
- 任务右侧→资源：真实 CPU/内存/进程树快照，首次 CPU 未知不估算；整行鼠标/键盘选择；取得结束凭据后二次确认。采样失败保留旧值但暂停危险操作。
- 资源工作面标题旁→独立窗口：源窗预检、原生目标登记、隐私/主题就绪、唯一租约移交、移回主窗；交接期间源窗暂停展示。失败原窗保留，未承载内容的目标回收；目标连接超时销毁空窗。关闭已承载窗口仅隐藏，主窗可恢复其显示。
- 菜单栏/托盘→任务摘要：真实独立窄窗，本机今日用量与任务，部分数据与空态分别表达；任务按钮导航原归属。云服务未连接；失焦/隐藏停止轮询，恢复焦点刷新，Esc 关闭。
- 任务浮窗：完整单次低风险只读请求显示完整依据，只消费一次宿主凭据；过期、复杂、连接失败及已变化请求返回原任务。系统通知仍只导航，不新增系统内批准动作。
- 设置离开与原生退出继续使用已有真实守卫；隐私屏覆盖摘要/内容窗/浮窗。换连接首帧立即遮挡，外观和隐私回执不跨连接复用。

## 公共接口与导入

- 宿主新增 `desktop.surfaces.pending({ windowId }) → { token, surfaceRef }[]`，实现 `packages/topos-host/src/native/rpc.ts`；只返回该连接拥有且 ready 的目标窗口的待接项。接受仍走既有 `desktop.surfaces.accept`，不能通过查询取得其他窗口权限。
- 原生新增 `desktop_summary_ready()`、`desktop_safe_restart()`、`desktop_content_window_target({ label }) → windowId`、`desktop_content_window_show()`、`desktop_content_window_reveal({ windowId })`、`desktop_content_window_discard({ label })`。目标查询不返回恢复密钥；回收拒绝仍持有内容租约的窗口。命令进入双端白名单；摘要窗口进入既有 capability 范围。
- app 功能公共入口 `@/features/native-desktop/index.js`：`ExecutionResourceSettings`、`DockIconSettings`、`ProcessMonitor`、`TaskAttention`、`MenuSummary`、`useDesktopLayout`、`NativeCall`。组合层提供稳定 RPC 回调，页面使用宿主事实，不导入宿主内部实现。
- UI 公共 `PaneResizeOptions` 新增 `resetRevision?: number`、`onCommit?: (width, available) => void`；`useTranscriptPreviewResize(resetRevision?, onCommit?)` 接到真实任务工作面。旧调用者不提供新增参数时保持原行为。
- 窗口生命周期适配扩为 `main | status | content`，使用已有公开生命周期协议；隐私 hook 返回形状保持不变。

## 定向验证

以下仅为本切片及直接受影响用例，没有运行全仓测试。

首次使用 `pnpm --filter @topos/app test -- test/features/native-desktop/ui/native-settings.test.tsx` 时，过滤参数被置于 Vitest 的 `--` 后，导致包内无关用例开始执行；发现后立即中断，未用该输出验收。后续统一使用下方 `exec vitest run <文件列表>` 的明确过滤方式。

```sh
pnpm --filter @topos/app exec vitest run test/features/native-desktop test/features/preferences/application/use-desktop-privacy.test.tsx test/features/conversation/ui/transcript-preview-resize.test.tsx test/app/composition/task-status-window.test.tsx test/platform/desktop/use-window-lifecycle.test.tsx test/platform/desktop/window-lifecycle.test.ts test/features/conversation/model/task-island-state.test.ts
```

结果：12 文件、21 用例通过。覆盖修订保存、草稿登记/清除、保存失败保留、串行布局比例、无卸载重置、租约冲突、目标失败回收、只读观察不受草稿干扰、确认后结束进程、旧采样禁操作、一次性批准、过期回原任务、摘要导航/隐私、连接更换首帧遮挡和既有窗口检查点回归。

- `pnpm --filter topos-desktop exec vitest run test/shell.test.ts test/page-credentials.test.ts`：20 用例通过，包含 invoke 白名单与凭据接线。
- `pnpm --filter @topos/host exec vitest run test/native/surface-transfer.test.ts test/native/services.test.ts`：租约单元 1 条通过；服务集成文件因缺少 `fflate` 未能收集。已新增真实控制入口登记→ready→移交→目标查询→接受用例，须安装已批准依赖后复验，不计为通过。
- `pnpm --filter @topos/app typecheck`、`lint`：通过。
- `pnpm --filter @topos/host typecheck`、`lint`：通过。首次 typecheck 命中依赖包旧声明，刷新 `@topos/plugin-contract`、`@topos/plugin-node-api` 后通过；`@topos/plugin-runtime build` 仍因未安装 `fflate` 失败，未通过修改声明、锁或依赖规避。
- `pnpm --filter @topos/ui build`、`typecheck`、`lint`：通过；共享拖条行为在 app 的实际调用者用例验证。
- `pnpm --filter topos-desktop typecheck`、`lint`：通过。这些不代表 Rust 编译或真机验收。
- `git diff --check`：通过。Sumi boundary 已登记，task/context 已查询；`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS，`check#r20261127080449339-b99ed8`，delta 档。五项 finding 均为集成分支既有保护路径的信息项，本工作区没有改动 control 或锁文件。补记本结果后再复核最终文档更新。

### 变异

1. 将 `surface-ownership.ts` 的“旧窗口归属或已有交接”判断改为恒假：定向 2 条中 1 条失败，错误版本会创建不该出现的第二个窗口。逐字节恢复（2401 字节），后续预检与目标失败回收用例一并纳入最终通过集。
2. 将 `use-desktop-privacy.ts` 的连接归属校验移除：首帧回归 1 条失败，确实读到旧连接的可见事实。逐字节恢复（6473 字节），最终重新运行通过。

## 限制、未完成与待复验

- G13 目前只有资源监视器提供完整独立窗口承载；任意编辑贡献的正文/草稿承载与恢复适配仍需对应 owner 提供，不能宣称已支持任意内容移窗。未接的工作面保持原位。
- G13 分屏比例可以跨启动恢复；独立内容窗只能恢复当前进程内的隐藏窗口。能力层工厂尚未提供跨重启窗口位置的持久化/屏幕恢复协议，这部分未实现，不能把当前进程的“显示所在窗口”当作跨重启位置恢复。
- G26 已覆盖设置分类离开与原生全窗退出/重启；其他编辑贡献的局部导航需要其 owner 消费既有公开生命周期协议，待各组 UI 汇聚后验证，没有加入粗暴清除所有窗口草稿的全局丢弃器。
- G39 的 Dock 组暂位于通用“桌面外观”，原因是现有外观贡献没有平台附加区入口。最终归位需外观 owner 提供附加点；额外授权图标与准确预览仍不可用，保持真实降级。
- 指挥安装已批准的 `fflate` 后重跑宿主服务集成；没有监听端口，本轮未重试已知受限端口。需真实宿主验证摘要部分失败、移窗超时/断连、采样失败与进程退出竞态。
- Rust 由指挥代编译：`src-tauri/src/lib.rs`、`content-window.rs`、`window-lifecycle.rs`、新增 `summary-window.rs`；还修改 `capabilities/default.json` 与 TypeScript invoke 清单。本轮不改主窗 `create:false` 或其首帧建立路径；新增窗同样隐藏创建、先有主题实色底再呈现。
- 真机：macOS/Windows 的托盘摘要定位、失焦与 Esc、跨屏/DPI/拔屏恢复、默认 Dock、原生安全重启（运行任务只隐藏、草稿可明确丢弃）、主窗与新增窗首帧、隐私恢复输入吞并、焦点返回。亮暗与 ≤900px 需截图对照；本轮不把 jsdom 或既有 gallery 截图算作产品真机证据。

## 解除阻塞续做（2026-11-27）

### 本轮新增入口与接线

1. **设置→外观→Dock 图标**：移除通用中的临时组。外观贡献内使用真实 antd 封装控件，通过公开外观桥读取原生发行能力并恢复默认图标。未授权资源仍不出现；非 macOS 明确不可用；失败保留原有效状态，由用户重试，无自动重复写入。没有在平台引用贡献标识或显示名。
2. **主输入器→新建任务、切任务/工作区、路由或配置切换→离开确认**：接入真实应用组合根、工作区命令与任务运行时入口。确认前不创建会话或切换宿主工作区；返回保留输入；确认由 owner 清空输入及附件，然后导航。上传、组合输入、旧修订均拒绝放行。相同会话的流式投影不反复触发导航确认。导航与退出分别持有冻结，先结束的一方不能解除另一方的屏障；异步导航即使承载卸载，也在实际请求完成时清除待写入事实。
3. **任务→资源→独立窗口→调整/关闭或退出→再次打开**：宿主原子保存实际几何，重新打开按当前显示器和缩放恢复，支持最大化状态；同名显示器按实际交集选择，拔屏回到可见工作区。只持久化位置与不透明工作面引用，不存正文、令牌或恢复密钥。退出前位置写入有 2 秒总上限，位置元数据不能把安全退出无限卡住。恢复失败使用系统默认窗口并提示；仍有真实内容租约的窗口不能作为空目标回收。

### 公共接口与边界

- `@topos/plugin-contract` / `@topos/plugin-ui-api` 导出 `DockIconState`。新增平台能力 `appearance.dockState({})`、`appearance.selectDockIcon({ assetId })`；请求参数闭合校验，只接受资产标识，不接路径。`AppearancePlatformPort` 增加可选 `dockState()` / `selectDockIcon(assetId)`；组合根接到既有原生命令，缺方法明确失败，不影响其他外观项。
- `desktop.placement.read({ surfaceRef }) → { revision, placement }`；`desktop.placement.save({ surfaceRef, expectedRevision, placement })`；`desktop.placement.restore({ surfaceRef, displays }) → { revision, maximized, placement }`。实现位于 `packages/topos-host/src/native/window-placement.ts`，经真实控制分发接线。`placement` 包含物理几何、采集时的显示器工作区/缩放及最大化事实。存储由宿主的公开本机文档机制管理，贡献不得自行读取或拼接布局。
- `desktop_content_window_create({ surfaceRef? })` 增量接受不透明引用，旧无参调用仍可用；app 的 `SurfaceWindowPort.create(surfaceRef)` 已使用真实租约引用。原生先移动到目标屏，再设置相应物理尺寸；显示器/位置失败保留可用窗口，不宣称已恢复。
- app 内置编辑者可使用 `useWindowDraft(text, pendingWrites, navigationOwner?)`，第三参包含 `active()`、可选 `discard()` / `focus()`。`WindowEditState.update` 增加输入修订选项，连续处于 dirty 的新输入也会使旧检查点失效。新增 `NavigationGuardProvider`、`NavigationGuardDialog`、`useNavigationGuard()`，真实应用根部和导航命令已消费。**这些 app 内部路径不提供给插件导入**；插件继续通过公开 SDK 生命周期协议和自身 owner 适配，不跨边界读平台状态。
- 前端原生位置错误/成功事件只携带状态，不带路径和正文。对话框消费真实主题与中性提示；减少动态效果仍由既有主题机制处理。gallery 未被产品代码引用或改为数据来源。
- 本轮仅在外观贡献的 devDependencies 声明锁文件已有的 `jsdom: ^26.0.0`，版本与 app 一致，用于组件行为测试；当前安装能解析。未新增仓外依赖、未改锁文件，也未执行安装。

### 本轮验证与变异

- **宿主缺包已解除**：`pnpm --filter @topos/host exec vitest run test/native/window-placement.test.ts test/native/services.test.ts test/native/surface-transfer.test.ts`：3 文件、8 条通过。包括真实控制入口的位置保存/恢复、修订冲突、非法几何、缺屏、缩放、同名屏幕和租约移交。前轮因 `fflate` 未收集的服务文件，本轮已通过。
- app 定向分批共 **19 文件、40 条通过**。完整首批命令如下输出 39 条通过；之后新增“承载卸载后实际请求结束清除待写入”一条，并复跑相关导航、检查点和状态窗用例通过。没有运行 app 全包或全仓测试。

```sh
pnpm --filter @topos/app exec vitest run test/features/native-desktop test/shared/ui/navigation-edit-state.test.ts test/shared/ui/navigation-guard.test.tsx test/shared/ui/window-draft.test.tsx test/app/composition/guarded-workspace-commands.test.tsx test/app/routing/plugin-surface-dock.test.ts test/app/composition/settings-registration.test.tsx test/app/composition/appearance-theme-identity.test.ts test/app/composition/effective-appearance.test.tsx test/app/composition/task-status-window.test.tsx test/platform/desktop/use-window-lifecycle.test.tsx test/platform/desktop/window-lifecycle.test.ts test/features/preferences/application/use-desktop-privacy.test.tsx test/features/conversation/ui/transcript-preview-resize.test.tsx
pnpm --filter @topos/app exec vitest run test/shared/ui/navigation-edit-state.test.ts test/shared/ui/navigation-guard.test.tsx test/shared/ui/window-draft.test.tsx test/app/composition/guarded-workspace-commands.test.tsx
pnpm --filter @topos/app exec vitest run test/app/composition/task-status-window.test.tsx test/shared/ui/navigation-guard.test.tsx
```

- `pnpm --filter @topos/plugin-contract exec vitest run test/surface-bridge.test.ts`：4 条通过；新增能力接线、资产标识与非法路径/额外字段拒绝，并保留原有能力参数校验。
- `pnpm --filter @topos/plugin-app-theme exec vitest run test/surface/dock-icon-settings.test.tsx`：2 条通过，包含原生失败不重试与平台不支持时禁写。
- `pnpm --filter topos-desktop exec vitest run test/shell.test.ts test/page-credentials.test.ts test/cargo-test-wiring.test.ts`：25 条通过；不代表 Rust 编译。
- app、host、plugin-contract、plugin-ui-api、plugin-app-theme、desktop 的包级 typecheck/lint 均通过。合同入口超过 500 行时，将外观请求解析按职责移到 `surface-appearance-requests.ts`；没有修改限额或守卫。
- `pnpm --filter @topos/plugin-app-theme build`：独立页及 embedded 两次 Vite 构建通过。`pnpm --filter @topos/app build`：通过；其后仅补了原生错误提示区的高度分配，已补验 typecheck/lint 与真实状态窗组件用例。构建有既有的大块体积、第三方模块级指令警告，没有调整构建守卫或阈值。
- `@topos/plugin-contract build`、`@topos/plugin-ui-api build`：通过，用于更新本轮新增类型的工作区声明。未把缺包当作通过，也未以修改检查豁免替代验证。
- 将位置恢复的缩放比强制设为 1：2 条中 **1 条失败**，逐字节恢复 **6413 字节**后复跑通过。将编辑状态更新中的修订比较移除：4 条中 **2 条失败**，分别检出旧确认放行与最后输入没有生成新检查点；逐字节恢复 **3915 字节**后复跑通过。
- `git diff --check` 通过。最终 Sumi 检查在本回执写入后执行，状态以本轮简报为准。

### 仍需汇聚与真机复验

- **剩余接口缺口**：任意编辑贡献尚未提供可恢复工作面引用、作用域与保存/丢弃/恢复适配声明。本轮不能替其读取私有状态、复制正文或自拼存储布局；因此仍只有资源监视器具备完整独立窗口承载。请指挥协调对应 owner 输出适配后汇聚；新增 app 内置导航守卫不能冒充所有贡献已经接线。
- Rust 文件由指挥代编译：新增 `src-tauri/src/content-placement.rs`，修改 `content-window.rs`、`lib.rs`、`lifecycle.rs`。显示器实际定位、DPI 事件先后、最大化/最小化、退出后重开、拔屏、元数据损坏/服务失联降级均需真机。未执行 Cargo，不把 TypeScript 用例当原生编译证据。
- Dock 已归位外观页；默认资产的系统效果、系统缓存仍需 macOS 验证，Windows 应为不支持态。请截取产品亮/暗、≤900px、离开取消/确认、位置恢复/失败反馈；保留的 gallery 截图是设计证据，不是产品验收。
- 本轮无需要新增外部包或更改既有用户裁决的事项；无提交、无锁文件改动。前置 hook 曾一次超时，随后正常恢复，未修改守卫或配置。
