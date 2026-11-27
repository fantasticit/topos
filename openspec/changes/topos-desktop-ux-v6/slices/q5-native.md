# Q5 能力层实施回执（实现 A）

2026-11-26。本轮遵循 design.md 第二阶段裁决及全部推荐选项：系统通知只导航，后台长任务阻止退出，跨平台任务浮窗，默认品牌图标以外的资源必须获授权，Windows 托盘与 macOS 菜单栏消费同一摘要。独立 HTML 已在原索引标为作废。本轮没有新建产品界面、gallery 或样式，没有提交、推送、锁文件或依赖声明变更。

**结论：通用能力与 RPC 已接线；原生部分待指挥编译，若干承载与设备能力尚未闭环，不能把十项功能整体标记完成。** 首轮退出登记缺失的阻断回归已在下文“指挥复验修订”修复；原生编译与整机验收仍需指挥执行。

## 能力与真实入口

| 项目 | 本轮实现及接线                                                                                                                                                                                                           | 未完成／界面阶段事项                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G26  | `@topos/plugin-ui-api` 导出编辑参与者、汇总状态、精确保存回执、冻结/释放及窗口 RPC 客户端；宿主连接拥有窗口，修订不能倒退，未知/失联/脏稿/组合输入/写入均阻止准备。                                                      | 复验修订已接入主窗、浮窗、会话草稿及设置脏状态；未来新增独立编辑器仍须登记。插件不取得任意 HostBridge。                                                                                                                                              |
| G47  | 在 Host 组合根注册生产后台参与者；原 `prepareRestart` 支持取消、迟到屏障释放。新增准备/取消/单次交接令牌，绑定控制连接，期限30秒，退出前重验，失败解冻。Rust 托盘、关窗退出及 ExitRequested 进入安全检查；隐藏路径保留。 | Rust 尚未编译；主窗与浮窗检查点已在复验修订接入，活动后台服务缺 lifecycle 会明确阻止。Q4/Q6 等后台 owner 仍须提交真实忙碌事实。原生重启路径已有实现分支，尚无新的设置界面触发它。                                                                    |
| G13  | 修订化布局存储、结构/深度/重复引用校验、重置/撤销；窗口间唯一内容租约、目标确认、超时回滚；Rust 隐藏内容窗工厂及本窗恢复凭据内存保存。                                                                                   | 新内容窗保持隐藏，`desktopSurface=content` 待 R1 承载；呈现、拖放、窗口位置/尺寸保存恢复尚未接入，不把隐藏工厂当成完整多屏分屏交付。                                                                                                                 |
| G36  | 本机原子策略保存、三档预设；真实 `exec.runner` 装配并发等待/取消、优先级与工具链线程环境，增加并发可唤醒排队命令；保留显式环境。                                                                                         | POSIX 新命令经固定 `/usr/bin/nice` 应用低优先级；Windows 不支持的优先级显式拒绝，已有跨平台配置执行时保留普通优先级。未将策略扩展到所有外部执行器。协作规模属于对应业务 owner，本片不复制其设置或状态。                                              |
| G39  | Rust 提供随包默认图标就绪查询与 macOS 恢复默认图标，拒绝任意资产/路径。                                                                                                                                                  | 当前没有额外授权品牌资源；`additionalAssetsAvailable=false`。可选图标切换未完成，等待发行 owner 提供真实资源。没有复制 Cindy 图标或用占位图片冒充。                                                                                                  |
| G46  | 宿主单一提醒路由、声音去重、原生通知 claim；正文、相位与偏好由宿主取得，隐私时返回中性正文。Rust 后台通知消费 claim，不靠前端拼标题。                                                                                    | 生产 claim 当前保留系统出口，未接浮窗呈现确认以免漏提醒；系统通知没有批准/回复。点击精确回到任务的跨平台原生动作及显示回执仍需接线/真机验证。                                                                                                        |
| G48  | `desktop.summary.read` 消费已有任务与用量 owner 的只读查询；本机今日 token，空/缺失/部分数据区分，外部服务固定未连接，覆盖时隐藏内容。                                                                                   | macOS 菜单栏与 Windows 托盘的摘要呈现留给界面阶段；本轮没有新造托盘页面或云余额。                                                                                                                                                                    |
| G49  | 浮窗请求投影及连接绑定动作票据；只给完整单条低风险读取请求一次批准/拒绝，跨出口第一份有效决定生效，旧请求/换运行/隐私状态拒绝。                                                                                          | 既有跨平台状态窗口保留；新请求依据与操作组件待 R1 后接入。复杂请求回原任务，不做刘海、系统锁屏、皮肤或品牌音效。                                                                                                                                     |
| G50  | 真实受控进程 backend 接入观察登记；固定 OS 采样、树聚合、CPU差分首样未知、RSS、出生身份、退出回收；结束前需范围预览票据与 force 确认，重验身份并调用原监督句柄。缺采样降级、失败保留过期只读快照，应用自身不可结束。     | macOS 精确出生身份已在本机子进程验证；Linux /proc、Windows CIM 尚未实机验证。Windows 缺精确出生身份时只读。普通命令执行器尚未提供 PID 观察接缝，本轮只覆盖已登记进程与宿主自身；任务 owner 的优雅取消适配仍需消费方接入，当前明确是 force 结束路径。 |
| G53  | 继续复用既有隐私控制器，窗口 ready 校验当前隐私代与主题回执，旧代不能移交内容；摘要、提醒正文和资源查询覆盖时收敛；窗口恢复后必须重报状态。                                                                              | 原生首帧与全部窗口遮罩需真机；旧 `desktop.privacy.input` 仍依赖现有前端可信事件转发，未新增 OS 输入证明，不声称完成原生输入信任加固。系统锁屏不在范围。                                                                                              |

## 跨组公共接口

### 编辑与窗口承载（Q1/Q3/Q6 等消费）

公开导入为 `@topos/plugin-ui-api`：

```ts
interface SurfaceCheckpoint { revision: number; dirty: boolean; composing: boolean; pendingWrites: number }
interface SurfaceLifecycleParticipant {
  read(): SurfaceCheckpoint;
  save?(): Promise<{ revision: number }>;
  discard?(): Promise<void>;
  freeze(): Promise<() => void>;
}
new SurfaceLifecycleRegistry(); // register / checkpoint / leave / freeze
connectWindowLifecycle(port, kind, recovery?);
// 返回 identity、windowId、surfaces、publish、markReady、synchronize、close。
```

`port` 由应用承载层使用既有受信控制连接提供；插件只交自己的参与者，不把任意宿主 RPC 权限交给插件。每次输入同步更新参与者状态；保存回执必须等于当前输入 revision。卸载不能掩盖组合输入或在途写入。界面订阅到 desktop 事件后调用 `synchronize()`；收到 barrierId 时冻结、flush 精确状态再确认，取消后释放。`markReady(privacyGeneration, covered, themeReady)` 只能在真实主题及遮罩已应用后调用。

宿主 RPC 均已并入 `packages/topos-host/src/control.ts` 的真实分发表，具体签名在 `src/native/rpc.ts`：

- `desktop.windows.register({kind})` → `{windowId,generation,recoveryKey,hostEpoch,privacy}`；`checkpoint({windowId,revision,dirty,composing,pendingWrites,barrierId?})`；`ready({windowId,privacyGeneration,covered,themeReady})`；`close({windowId})`。
- `desktop.windows.reconnect({windowId,recoveryKey})` 只恢复已失联的本窗，轮换凭据并清空旧检查点。Rust 的 `desktop_window_identity_remember/read` 只保存、读取当前调用窗口的内存凭据；不落盘、不进 URL，销毁即删除。承载层对照 hostEpoch 决定重连，宿主重启后重新登记。
- `desktop.surfaces.register({windowId,surfaceRef})` → 唯一租约；`transfer({surfaceRef,sourceWindowId,targetWindowId,generation})` → token；目标窗口 `accept({token})`，源窗口可 `cancel({token})`；`read()` 返回租约，不复制正文或业务状态。
- `desktop.layout.read/save/reset/undo`；写入携带 expectedRevision，save 另带 root。只保存布局引用，不扫描插件私有存储。

### 退出与后台（Q4/Q6 等消费）

宿主模块可从 `@topos/host` 使用 `registerRestartParticipant(host,id,participant)`、`prepareRestart(host,signal?)`、`nativeLifecycleOf(host)`。插件不得依赖 host：后台贡献句柄通过 `@topos/plugin-node-api` 的 `PluginBackgroundServiceHandle.lifecycle?: BackgroundLifecycleParticipant` 提供 `read():Promise<readonly string[]>`、`prepare():Promise<()=>void>`。活动贡献缺端口为 `background-state-unknown`，不会假定空闲；零活动贡献有确定的空闲事实。

- `desktop.lifecycle.inspect()`；`prepare({kind:'quit'|'restart'})`；`cancel({token?})`；`commit({token})` 供组合根已安装 `NativeLifecycleHandoff` 的环境使用。
- 生产 Rust 使用同一受信长连接 `prepare → desktop.lifecycle.handoff({token}) → 原生退出/重启`，保留连接及屏障到交接；窗口失联、过期、重放、取消、变化均拒绝。
- 重启期间会话提交/派发继续使用既有 `assertRestartAllowed`；新增命令入口也登记实际活动并检查屏障。后台 owner 的 prepare 必须阻止自身新工作，并在返回前完成屏障，不能把“取消已发送”当成已终止。

### 摘要、请求与进程

- `desktop.summary.read({timeZone})`：`external:'disconnected'`，任务覆盖信息、今日真实 token 或 null、隐私覆盖状态；消费已有用量实现，没有另读账本路径。`@topos/host` 同时导出 `desktopSummary`。
- `desktop.resources.read/save/preset/capabilities`：save 带 `{expectedRevision,patch}`，preset 带 `{expectedRevision,preset}`，预设只保存底层字段；只读能力报告逻辑核数与优先级支持范围。
- `desktop.attention.read({workspaceId,sessionId})` 返回本次连接的 requestRevision 票据及完整依据；`answer({requestRevision,decision:'allowed-once'|'rejected'})`。用户决定不由文案推断。系统路径 `desktop.notifications.claim({sessionId,phase,foreground})` 从宿主重取事实；`route` 是可供呈现适配器消费的通用路由。
- `desktop.processes.read()`；`termination-preview({opaqueRef,sampleRevision})` → `{token,scope,forceRequired:true,expiresAt}`；`terminate({token,force:true})`。不接受自由 PID。`@topos/host` 导出 `processObservationOf` 与 `ProcessObservation` 供组合根/受控 owner 登记监督句柄，插件不可据此 import host。
- Node 公共底座 `@topos/plugin-node-api/node` 新增 `readNodeProcessBirth(pid)`；`DuplexProcess.pid?` 只用于观察，结束仍走监督句柄。macOS 结构与本机 SDK `sys/proc_info.h` 对照，并运行了真实子进程验证。

### Q4 原生端口隔离点

当前分支未包含 Q4 功能 spec，音频格式、捕获会话及文本交接回执的跨组签名无法核对。本轮没有猜测实现采集或文本注入：`desktop_native_ports` 明确返回音频、屏幕捕获、通用全局快捷键及文本插入未装配；窗口唤起快捷键继续使用已有端口，单独报告。需指挥提供 Q4 原生契约后接实现，本项未完成，不能将就绪查询算成设备能力。

## 验证与变异

使用既有 Sumi、feature、systematic-debugging、verification-before-completion 流程；边界登记成功。新增核心路径已登记 `control/rules/core-modules.json`，没有放宽守卫。

- 工作区缺 dist 导致首次测试未能收集；追到 package exports 后补建 `@topos/host` 的8个既有 workspace 依赖，没有安装新依赖或改锁。该次失败不计为行为 Red。
- 新服务用例确认三个 RPC 尚不存在而失败后实现；生命周期取消用例曾因“迟到读取重新建立屏障”失败，加入可取消读取及晚到释放后通过；隐私代用例曾因未检查 readyGeneration 失败，修复后单独复验。
- 变异：把窗口归属判断 `entry.owner !== owner` 改坏为 false；`test/native/lifecycle.test.ts` 当时 **1失败、5通过**，跨连接检查点被错误接受。随即逐字节还原；还原 SHA-256 为 `0aca7d2a2724721f7affac12facb7d451f014632d9dcb7f2a6fdb4892bc69dd8`。之后另加隐私代校验，最终文件因真实修复而变化，不把该摘要冒充最终版本摘要。

已跑命令与结果（仅受影响范围）：

| 命令                                                                                                                                                                                                                                                                                                                                                 | 结果                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @topos/host exec vitest run test/native test/restart-readiness.test.ts test/preference-rpc.test.ts test/plugin-background-services.test.ts test/plugin-background-generations.test.ts test/plugin-process-scope.test.ts test/desktop-privacy.test.ts test/desktop-behavior.test.ts test/task-status.test.ts test/usage/query.test.ts` | 最后一次整组：14文件49用例通过；新增隐私代用例另行 Red/Green 复验，见后续最终记录。                                                                   |
| `pnpm --filter @topos/plugin-node-api exec vitest run test/node/supervisor.test.ts test/node/process-policy-broker.test.ts test/node/process-birth.test.ts`                                                                                                                                                                                          | 3文件31用例通过，包含本机真实进程身份/退出验证。                                                                                                      |
| `pnpm --filter @topos/plugin-ui-api exec vitest run test/surface-lifecycle.test.ts`                                                                                                                                                                                                                                                                  | 2用例通过；之后追加在途卸载保护用例，见最终记录。                                                                                                     |
| `pnpm --filter topos-desktop exec vitest run test/shell.test.ts`                                                                                                                                                                                                                                                                                     | 5用例通过；只证明 invoke 接线/资源声明，不是 Rust 编译或真机。                                                                                        |
| 四包 `@topos/host`、`@topos/plugin-node-api`、`@topos/plugin-ui-api`、`topos-desktop` 的 `typecheck`、`lint`                                                                                                                                                                                                                                         | 已分别通过；最后增补的验证记录见文末。                                                                                                                |
| 增含 `test/host-process-policy-wire.test.ts` 的受影响尝试                                                                                                                                                                                                                                                                                            | 该文件9用例在 tempHome 监听预检失败，业务断言未执行；其余48用例通过。单次 Node 监听探针返回 EPERM，确认为沙箱权限，不是随机端口占用；未重试或改夹具。 |

## 指挥复验与后续接入

1. 在允许监听端口的环境单独跑 `pnpm --filter @topos/host exec vitest run test/host-process-policy-wire.test.ts`；相关 BDD/真实控制 socket 集成由指挥汇聚后选择，本轮不在沙箱反复起监听。
2. 编译下列 Rust 文件（本轮未执行 cargo）：`src-tauri/src/lib.rs`、`background_notifications.rs`、`quit.rs`、`lifecycle.rs`、`focus-guard.rs`、`dock-icon.rs`、`content-window.rs`、`window-lifecycle.rs`、`native-ports.rs`。新增退出取消门闩的 Rust 单测亦待运行。
3. 主窗由壳统一构造，`tauri.conf.json` 的 main 改为 create:false；验证 macOS/Windows/Linux 启动、首帧底色、失焦首击、后台隐藏与退出。`ExitRequested` 现在也走安全检查；首轮“未登记客户端即阻止退出”已由复验修订替代：无窗口不虚构忙碌；主窗与浮窗启动即登记。
4. R1 后在真实应用壳挂载编辑注册、窗口 ready、恢复凭据、内容租约及原生呈现；完成全部入口、IME最后输入、跨页/关窗/重启、断连、超时、取消、失败、全窗遮罩与读屏验收。当前不以独立 HTML 或源代码证明原生首帧安全。
5. 菜单栏/托盘摘要、资源表、请求依据和动作、图标选择等全部界面留待下一阶段。授权额外品牌资源、Q4 采集/文本交接契约、外部执行器进程登记及优雅取消适配为明确未完成项。

## 最终验证记录

- 最后增补后复验：`pnpm --filter @topos/host exec vitest run test/native test/restart-readiness.test.ts test/preference-rpc.test.ts`：7文件20用例通过；`pnpm --filter @topos/plugin-ui-api exec vitest run test/surface-lifecycle.test.ts`：3用例通过；`pnpm --filter topos-desktop exec vitest run test/shell.test.ts`：5用例通过。
- 最后改动后，`@topos/host` 与 `@topos/plugin-ui-api` 的 `typecheck`、`lint` 均退出0；其余两包沿用本轮上述已通过记录。
- `git diff --check` 通过。`sumi run check`：`PASS check#r20261127042056071-aa5286 tier=delta`；5条 protected-paths 提示为信息级，未放宽守卫。
- 未改 `pnpm-lock.yaml`，未提交或推送；Rust 编译、监听用例、原生与跨组承载接线仍按前节复验。

## 指挥复验修订（2026-11-27）

### 本轮根因与修复

1. **平台编译口子**：无条件调用 `window_background::system_scheme()`，定义却只有 Windows。补齐 macOS 实现（NSUserDefaults 的 AppleInterfaceStyle，读取失败回到明确未知）、其余平台明确返回 None；Windows 注册表实现保留。macOS 使用既有 objc2/NSString，无新增依赖。本轮修改的 Rust 文件只有 **`packages/topos-desktop/src-tauri/src/window_background.rs`、`packages/topos-desktop/src-tauri/src/lifecycle.rs`**。未运行 cargo，不把源码核对算成编译成功。
2. **真实前端接线缺失**：主窗 `useHostRuntime`、浮窗 `TaskStatusWindow` 都调用新的 `useWindowLifecycle`。启动登记并立即发布空闲检查点；同一宿主按 hostEpoch + 一次性 recoveryKey 重连，旧连接尚未退场则按1秒轮询再试，换宿主重新登记；恢复信息仍只存本窗 Rust 内存与 WebView 内存。事件驱动更新，串行确认屏障；断连/卸载释放本地冻结。正文与附件、组合输入、上传在途状态来自真实编辑承载；设置壳既有 setDirty 汇总与模型槽编辑的 dirty/saving 亦接入，不把搜索框当未保存草稿。
3. **僵尸窗口无退场期限**：宿主始终登记窗口集合参与者，集合为空有确定空闲事实；失联先保留10秒宽限期，此后旧的 IME/前端写入标志不代表持续活动，不再永远阻塞。**已知草稿继续阻止，只有用户明确确认才忽略本次退出中的 dirty**；真实后台任务仍由运行预算、会话及后台参与者核对。恢复凭据没有因宽限期而被伪造为保存成功。
4. **退出受阻必须有出路**：托盘退出、关窗退出、Cmd+Q 仍汇入同一个 Rust 守卫。复用已有原生对话框；仅有草稿时提供“仍要退出 / 返回应用”，重验后台事实并在本事务忽略 dirty；不清空正文，不绕过组合输入/写入/后台任务。其他阻塞提供“隐藏到后台 / 返回应用”，隐藏窗口而不关闭后台服务。二次检查若出现任务则拒绝，不把草稿同意升级为强退任务。同一时刻只开一轮原生检查。
5. **最后输入失效**：冻结后收到新修订，不继续使用旧的空闲检查点；取消窗口屏障，handoff/commit 必须重新确认屏障仍有效。失败与取消释放冻结状态，不删除草稿。

### 公共接口补充

- 新增公开窄入口 **`@topos/plugin-ui-api/surface-lifecycle`**（既有模块的导出，没有新增依赖），供无 DOM 的协议消费者使用；根入口继续兼容。宿主回归用例通过测试别名指向该公开模块源码，没有让宿主运行时代码依赖浏览器 API。
- `desktop.lifecycle.prepare({ kind, discardDrafts?: boolean })`：只在本次事务忽略 dirty；其余检查保持有效。`desktop.lifecycle.inspect()` 增加 `discardDrafts: boolean`，客户端据此冻结并提交真实 dirty，而非伪报已保存。
- `SurfaceLifecycleRegistry.freeze(allowDirty?: boolean)` 与连接的 `detach(): void`：前者仍拒绝组合输入和在途写入，后者仅释放本地冻结；不注销或清空业务草稿。
- 应用内部接线位于 `src/platform/desktop/window-lifecycle.ts`、`use-window-lifecycle.ts`、`window-edit-state.ts`、`use-window-draft.ts`。未向插件交付任意宿主 RPC 端口。

### 首帧、底色与恢复依据

- `create_main_window` 仍从 main 原配置克隆，经 `WebviewWindowBuilder::from_config` 构建；主窗 label、尺寸、标题栏、交通灯和 URL 没有重置。已核对本机 Tauri 2.11.5 源码：from_config 委托 WindowBuilder/WebviewBuilder，不以 create:false 跳过显式 build。create:false 只避免配置自动建窗与 setup 手动建窗重复。
- setup 仍先建 main，再装配材质/任务栏/快捷键；随后执行原有 `rescue_main_window`，Moved 时的屏幕外救援和单实例/Dock 重新打开路径未改。系统原有窗口恢复逻辑保留，没有增加新的位置存储或第二份 main。
- Windows 实色底色仍从桌面外观配置和注册表算出；macOS 继续保留原生材质选择，新增系统配色读取可供内容窗实色底色使用；其余平台无系统读口时明确回退，已有显式 light/dark 配置优先。首帧预涂及主题文件未改。
- 上述是源码与配置依据，**不等同于 WKWebView/WebView2 首帧和多屏恢复真机验收**。指挥重编译后需覆盖亮/暗/跟随系统、显式实色/原生材质、最小化与屏幕外恢复。

### 本轮验证与变异

- Red：新增 `test/native/exit-regression.test.ts` 初始3用例中2失败，分别为无窗口空闲退出被拒绝、失联空闲窗口永久阻塞。Green 后扩充到6用例：主窗与浮窗的公开客户端 → 真 control 分发表 → 冻结回执 → 原生交接端口；真实运行预算阻止退出且不会结束任务；草稿默认阻止/显式确认可交接；失联草稿不被当作已保存；屏障失效后拒绝旧令牌。
- Host 受影响整组命令 `pnpm --filter @topos/host exec vitest run test/native test/restart-readiness.test.ts test/preference-rpc.test.ts`：8文件26用例通过。追加真实运行预算断言后单独复验 `test/native/exit-regression.test.ts`，结果见本轮最终检查。没有启动监听服务。
- App 命令 `pnpm --filter @topos/app exec vitest run test/platform/desktop/window-lifecycle.test.ts test/platform/desktop/window-draft.test.tsx test/platform/desktop/use-window-lifecycle.test.tsx test/platform/desktop/status-window.test.ts test/app/composition/task-status-window.test.tsx test/app/composition/settings-registration.test.tsx test/features/conversation/ui/composer/composer-beam.test.tsx`：7文件14用例通过，含登记、重连重试、IME、冻结/释放、在途写入、设置脏状态与浮窗既有行为。
- UI API：`pnpm --filter @topos/plugin-ui-api exec vitest run test/surface-lifecycle.test.ts`：3用例通过。Desktop：`pnpm --filter topos-desktop exec vitest run test/shell.test.ts test/daemon-shell.test.ts`：2文件32用例通过。后者只证明壳接线，不证明新增 Rust 对话框在系统中显示。
- 变异：把失联条件 `< 10_000` 改成 `< Number.POSITIVE_INFINITY`，退出回归6用例 **2失败、4通过**，能够识别“永久卡死”错误。逐字节还原 True，SHA-256 `c4d1e08bb2f021282ba0a7f246979d48e7933deb6f5fc0492d8f850082d2b3e4`，还原后再复验。
- 初次 App typecheck 因本 worktree 缺现有 UI/API dist 而失败；补建两个已有依赖后通过，没有安装或新增依赖。最终四包 typecheck/lint 及 Sumi 结果见本轮最终检查。Impeccable 对实际改动组件的一次检测输出 `[]`；无新网页样式或视觉替换，不能据此宣称原生视觉验收通过。

### 指挥复验（本轮仍未执行）

- 对上述2个 Rust 改动文件重新 cargo check；运行新增 system_scheme 偏好判定、only_drafts 安全策略 Rust 用例及既有 quit/close_behavior/window-rescue 用例。
- 真机行为：空闲状态分别从托盘、关窗、Cmd+Q 退出成功；真实长任务运行中退出被阻止，选择隐藏到后台后任务继续、重新打开可回到应用；未发送草稿退出时取消保留，确认仅丢弃草稿，不结束刚开始的任务。
- 主窗/浮窗重载与控制连接断开：10秒宽限后无真实忙碌可退出，已知草稿仍需明确确认；宿主重启后使用新登记，不沿用旧代凭据。
- 维持首轮9条需监听用例的复验项。本轮没有 cargo 编译、监听权限或真机，不把协议端到端用例冒充完整 Tauri 整机验收。

### 本轮最终检查

- 变异还原及真实运行预算断言增补后，`test/native/exit-regression.test.ts` 再次6用例通过。
- `@topos/host`、`@topos/app`、`@topos/plugin-ui-api`、`topos-desktop` 四包的 `typecheck` 与 `lint` 均通过。
- `git diff --check` 通过；未改锁文件、未新增依赖、未提交或推送。Rust/真机待复验项如上，不以 TypeScript 验证替代。

- 本轮 `sumi run check`：`PASS check#r20261127043828284-918ae4 tier=delta`；5条 protected-paths 为信息级，未改守卫。

## 第二阶段 · Gallery 界面初稿（2026-11-27）

本轮只改 `packages/topos-app/gallery/q5-native-*`、Q5 spec 的旧入口引用、UX 索引与本回执。能力层已由集成分支同步，不修改产品页面行为或能力实现，不接真实宿主、原生调用、网络服务或存储。没有新增依赖、锁文件变更、提交或推送。

### 交付与评审入口

覆盖 G13、G26、G36、G39、G46–G50、G53 十项，共9个主要界面及任务浮窗/隐私的设置变体；已覆盖原 v6 142、171。全部 URL、状态参数、Cindy 源码与截图参照统一记录在 [Q5 UX 索引](../specs/q5-native/ux/index.md)，不再维护独立 HTML。9份旧稿已删除，新增 HTML 仅是 Vite 的 React 挂载入口。

真实复用 AppShell、AppSidebar、WorkspaceHeader、AppComposer、MarkdownBody、SettingsShell、SettingsGroup/SettingsRow、AppModal、PrivacyScreen。局部新界面用 antd；有数据为缺省，可切空态/加载/失败/未连接及亮暗。菜单栏320px、浮窗400px；资源监视器在任务右侧，失败保留旧样本且禁用结束；分屏在任务工作面，使用 antd Splitter 调整比例。预览浮层限定在画布内，顶部状态/主题控制始终可访问。通用/外观/浮窗设置均位于真实设置壳，不另做一套导航。

### 数据与范围

- 所有任务、用量和受控进程是 gallery 内存中的确定性样例；顶部明确标注本地样例，不从生产读取，也不能作为生产默认数据复制。外部服务固定未连接。
- Dock 只展示已授权默认品牌图像；没有复制 Cindy 资产或伪造其他已授权图标。默认头像作为布局示意，最终 Dock 图像仍由发行资源确认。
- 离开确认分草稿、后台运行及连接中断；加载和失败不放行，运行中仅提供隐藏。确认/隐藏只改变本地预览，不触发系统操作。
- 无产品行为或公共能力接口变更；无新核心逻辑，按用户范围不追加产品测试，只运行受影响包 typecheck/lint。原生窗口、焦点及跨屏仍由后续界面实现与真机验收处理。

### 验证回执

- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：通过。首次 typecheck 发现集成后的 UI 构建产物过期，补跑已有 `pnpm --filter @topos/ui build` 后复验通过，没有安装依赖。
- 直接针对本轮 gallery 执行 Impeccable detect：发现2条圆角建议（16px消息气泡、9px内层图像）；内层图像改为8px，消息气泡保留现有操作型内容圆角。未把静态检测算成浏览器视觉验收。
- 已看 Cindy 通用、外观、浮窗设置暗色图，以及 v6 142/171 亮暗图；核对 renderer 对应设置/布局/资源组件与原生菜单栏窄版宽度。
- 所有新增 TSX 文件均低于500行，CSS 颜色与字体只用主题 token；`git diff --check` 通过。未启动新的监听服务，未把浏览器/原生效果标记为已验收。
- 按用户安排，指挥在既有 Vite 服务逐入口截取亮暗、430px与失败态；完成 Cindy 对照评审后才能进入产品界面接线。仍需真机确认菜单栏/托盘、图标缓存、窗口焦点、隐私首帧与跨屏行为。

- Gallery 最终 Sumi：`PASS check#r20261127062912352-10b459 tier=delta`，退出0；5条 protected-paths 信息属于集成基线，未修改这些规则或清单。此前一次检查因执行期间文件变化中止，已在改动静止、最终 typecheck/lint 通过后重跑。

## Gallery 第一轮审阅修订（2026-11-27）

### 取证与基线

- 逐张查看 `device/gal/q5-46` 至 `q5-56` 的全部22张亮暗1280×800截图，并核对 report.tsv。Q5 页面错误列为空，视觉审阅不通过；本轮不能将旧截图用作通过证据。
- 已尝试 `git merge --ff-only codex/desktop-ux-v6`，ORIG_HEAD.lock 因沙箱权限拒绝写入，按指令不重试。只读核对当前 HEAD 已是 `866fbbeac`，本轮基于该工作区继续。

### 修订范围

- 预览控制由占位顶栏改为右下角可收起小面板。画布与真实应用壳满视口；监视器场景将面板上移以避让底部操作区。
- 移除重复注入的“梅莉”文字标题；输入器补齐工作区显示名“客户端迭代”，不再露出内部标识。
- 菜单栏摘要在独立中性桌面场景中呈现，上方为 macOS 菜单栏示意，弹出宽度320px；不再挂载应用壳。
- 分屏工具移入真实工作栏右侧的图标组，保留可访问名称与提示；用户气泡右对齐，右侧文档表面满高、内容充实并支持局部滚动。
- 资源表使用整行鼠标/键盘选择，不使用单选圆圈；选中后才出现无红框的底部危险操作。应用自身只读，结束仍需二次确认；选中表面使用中性底和正文色。
- 共用 `SettingsShell.tsx` 将首焦点从返回按钮移至搜索框；`settings-nav-icon.tsx` 补齐外观的调色盘图标。Q5 各对话框明确聚焦有意义的按钮，预览仅键盘导航显示焦点环。本轮未改变共用 AppModal 的 DOM 或焦点陷阱。
- 没有新增能力接口、依赖或锁文件变更；其余生产行为未改，不修改其他组预览。

### 验证

- Red：在 `test/app/composition/settings-registration.test.tsx` 增加实际焦点断言，3条中1条失败，准确显示焦点错误落在返回按钮。修复后3条通过。
- `pnpm --filter @topos/app exec vitest run test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx`：2文件4用例通过。
- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：通过；仅受影响包，没有运行全仓测试。
- 在 `packages/topos-app` 执行 `node --input-type=module` 调用 Vite `build`，使用常规 `vite.config.ts`，仅将 `rollupOptions.input` 指向 `gallery/q5-native-preview.html`；`outDir=/private/tmp/topos-q5-gallery-review-build`，`emptyOutDir=true`。生产构建退出0，10991模块转换，耗时50.95秒；没有专用配置或监听端口。
- 构建入口静态检查：2个入口资源均存在，无 `/@fs/` 或 `/@react-refresh` 开发入口依赖；无缺导出错误。构建保留既有预览 SDK 的 eval 与大块体积警告，本轮未扩展到共享依赖优化。
- `git diff --check` 通过；新增 TSX 均低于500行。未提交或推送。

### 交回指挥

入口不变，完整路由见 Q5 UX 索引。当前修订仍需再次截亮暗1280×800及430px，复核控制面板避让、工作栏图标、右对齐气泡、文档满高、资源行选择/确认，以及键盘焦点。构建成功不等于浏览器截图或 Tauri 真机验收通过。

本轮最终 `sumi run check`：`PASS check#r20261127070134884-5d5fe2 tier=delta`，退出0；5条 protected-paths 为集成基线信息，未放宽守卫。
