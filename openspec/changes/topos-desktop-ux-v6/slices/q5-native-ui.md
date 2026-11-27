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
