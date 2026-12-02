# Q5 原生壳与安全生命周期

版本：0.1，2026-11-26。状态：功能契约提案／UX 初稿，待指挥审阅；不是已实现或用户已确认。只覆盖 G13、G26、G36、G39、G46、G47、G48、G49、G50、G53，共十项。以 change `design.md` 第二阶段裁决为准：本机闭环、跨平台任务窗口，不做刘海灵动岛、系统锁屏或云端余额。

本次仅设计；下述新增文件、RPC、类型、行为用例均为后续实现任务，不代表当前已有能力。只读源码能够确认机制，不能证明真机行为。主要界面及状态见 [UX 索引](ux/index.md)，影响实现的开放决定见 [待裁决](open-questions.md)。

2026-11-27 更新：能力层已另行实施并汇入集成分支；本轮只做真实组件 gallery 初稿。旧独立 HTML 已删除，入口与状态以 [UX 索引](ux/index.md) 为准。按本轮用户指令，gallery 默认使用确定性本地样例展示主态，生产数据来源约束保持不变。浏览器亮暗对照评审仍待指挥执行。

## 证据与设计依据

参考根 C = `/tmp/topos-cindy-ux-reference/apps/desktop/src/`；下文 `M/` 为 C 下 `main/`，`R/` 为 `renderer/`。Cindy 截图根为用户指定 `scratchpad/device/cindy/`，已看 `settings-general-dark.png`、`settings-appearance-dark.png`、`settings-agent-island-dark.png`。截图集没有菜单栏展开、进程监视器、分屏或离开守卫实机图；这些页面依据源码设计，不声称像素对等。

已核对 v6 095、142、171 亮暗图；交互以设计包 `assets/v6/ux6-system-pages.js`、`ux6-controller.js` 为依据。095 只是可编辑设置的视觉参照，不是 G26 现成守卫。142 的样本任务不沿用；171 改为中性亮暗表面。原型的“模拟重启”不进入产品。现有 Topos 证据：`packages/topos-host/src/restart-readiness.ts`、`task-status.ts`、`desktop-privacy-rpc.ts`；桌面 `src-tauri/src/{status-window,quit,background_notifications}.rs`；app `src/platform/desktop/{status-window,notify}.ts`。当前生产参与者覆盖不足，不得宣称安全重启已接通。

视觉权威：`packages/topos-app/DESIGN.md` 末尾 R0 与 `slices/r0.md`。导航 260px／行高36px，阅读轨道920px／边距32px，标题20px、组名16px、行名13px、说明12px，行内边距16px／分组圆角12px。原型为无依赖静态 HTML：用原生语义控件表达 antd 的结构与尺寸，产品实现必须使用 antd；不把原型控件搬进产品。为满足自包含、内联 CSS 和离线要求，将当前 `theme-palette.json` 中性语义值内联为 token 快照（不是新增产品调色板）。这是对常规初稿外链 token 规则的本次授权覆盖。

## 先冻结：G26/G47 共享契约 v1

这里“冻结”指供其他组开发对齐的候选基线；须经指挥审阅后才可标记已冻结。Q5 为唯一 owner，其他组不复制类型、守卫或重启入口。术语、错误码仅用于协议，界面显示可读原因。平台只认识 surface、运行、窗口、请求、进程与生命周期，不认识具体插件。

### 作用域与数据

所有桥接调用绑定受信壳连接的 `userId + hostEpoch + windowId + windowGeneration`；不能信任前端自行传入的身份。任务作用域继续为 `workspaceId/sessionId/runId`，不把任务窗口当成新会话。窗口类型为 main、task、content、status、monitor；每个窗口先登记、再准备、再显示。

```ts
// 拟议公共数据；不持久化令牌或正文。
type SurfaceCheckpoint = {
  surfaceInstanceId: string;
  windowId: string;
  revision: number;
  dirty: boolean;
  composing: boolean;
  pendingWrites: number;
  canSave: boolean;
  canDiscard: boolean;
};
type LifecycleIntent = {
  kind: 'navigate' | 'close-window' | 'quit' | 'restart' | 'move-surface';
  target?: string;
  operationId: string;
};
type LifecycleBlocker = {
  kind:
    | 'dirty'
    | 'composing'
    | 'writing'
    | 'running'
    | 'approval'
    | 'queued'
    | 'background'
    | 'unavailable'
    | 'coverage-missing';
  ownerRef: string;
  windowId?: string;
  surfaceInstanceId?: string;
  recovery: 'open' | 'retry' | 'wait';
};
type PreparedLifecycle = {
  token: string;
  operationId: string;
  hostEpoch: string;
  expiresAt: number;
  registryRevision: number;
};
```

`surfaceInstanceId` 是当前挂载实例，不等于贡献 id。`revision` 每次输入即同步增加，不能等 debounce 或保存后才标脏。正文留在内容 owner，不上传到生命周期聚合器。需恢复的草稿由 owner 使用公开数据端口原子保存，schema 含 revision；平台不读其存储目录。窗口 bounds/布局偏好存本机用户设置，运行态/令牌不持久化。

### 公共端口（均为拟议接口）

| 端口                                               | owner／调用者                          | 契约                                                                                                                                                   |
| -------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `surface.lifecycle.register/checkpoint/unregister` | app 通用承载层；内容贡献和内置设置消费 | 注册读状态、flush、save、discard、freeze/release 回调；回执含 revision。首次至少接设置编辑器与一个动态内容编辑器。插件经公开 UI API，不能 import app。 |
| `desktop.lifecycle.inspect/prepare/commit/cancel`  | host；壳、导航及 Q6 安装/维护消费      | 单一意图事务；inspect 只读，prepare 建立全覆盖屏障并返回短期令牌，commit 在屏障内重验后执行，cancel 幂等释放。                                         |
| `desktop.windows.register/ready/transfer/close`    | 壳与 host 窗口登记簿；Q1/Q3/Q4消费     | windowGeneration 防旧连接复活；ready 必须含隐私 epoch、主题和生命周期登记回执。                                                                        |
| 后台参与者注册                                     | host 公共注册；组合根装配              | 为派生运行、排队、设备输入、文件写入、安装/清理事务登记 read+prepare+release；具体业务 owner 只汇报通用 blocker。                                      |

不另建取代 `registerRestartParticipant` 的第二份状态源：扩展现有模块，公共 RPC 是它的授权适配器。后台消费者若必须通过新增公开 plugin-node-api 端口登记，由组合根接入；至少两类消费者（后台执行与维护事务），不按插件分支。

### 时序及不可破坏的不变量

1. 导航、菜单退出、窗口关闭、更新重启、维护重启均先请求同一个协调器。关闭副窗只覆盖该窗；退出/重启覆盖全部窗、所有本机工作区活跃运行和后台服务。隐藏不等于关闭，不丢弃草稿。
2. prepare 阻止新窗口、新运行、新写入与目标导航；对每窗投递屏障序号。renderer 在处理完已入队输入及组合输入结束后报告精确 revision；仍在组合输入、未响应、在途保存均返回 blocker，不能伪造 flush 成功。
3. 有脏稿时由用户选“保存并继续／放弃修改／返回编辑”；保存逐 owner 执行，只认持久化确认的 revision。确认后若出现新输入，撤销旧确认并重检。批量保存部分失败保留失败项，已保存项不回滚、不重复写。
4. 运行、队列、待确认及未知后台覆盖阻止退出/重启；本轮不提供“强制重启”。不能把“放弃修改”理解成取消运行。取消任务走原任务取消入口，收到终态后重新准备。
5. 全部参与者冻结并再次读取任务及注册表代数后，才签发绑定意图的单次令牌。建议有效期30秒（设计参数，非样本事实）；过期、主进程重启、窗口代变化、注册者丢失、解冻或新操作均使令牌失效。commit 在持锁范围验证并消费，实际交接前不释放；交接失败释放全部屏障并保留原进程。
6. 用户取消、断连、超时、保存失败、安装器拒绝、令牌过期，都逆序幂等释放。窗口失联仍属 unknown，不能通过注销失联窗口消除 blocker。OS 强杀/断电无法守卫；依赖 owner 已落盘草稿恢复，不能承诺最后未落盘输入可恢复。
7. 状态为 `idle → inspecting → blocked | preparing → prepared → committing → handed-off`；任一步可进入 failed/cancelled 并释放，重试分配新 operationId。并发意图只允许一个；排队菜单意图不得复用前一次用户批准。

## G26 跨页与关窗离开守卫

**用户价值与 Cindy 机制**：避免切文件、切页、关窗丢最后输入。`R/features/skillhub/SkillhubDetailView.tsx:1605–1617` 用 editMode+dirty 包装文件切换并弹出放弃确认；同文件取消编辑也走 guard。`M/windowConfirmationBridge.ts` 的请求按窗口绑定，发送失败、abort、timeout 不授权。源码确认的是局部确认与确认桥；没有证据证明 Cindy 已做到本规格的全窗输入屏障。

**归属／作用域／存储**：平台中性 UI 承载原语＋host 协调；内容 owner 持有正文、保存及草稿。单次导航针对当前 surface；退出覆盖全窗。checkpoint 只在内存，草稿使用各 owner 已有 schema，不另存正文副本。

**入口与状态**：所有路由、设置分类、关闭按钮、快捷键及副窗回收统一经过共享契约。clean 直接继续；dirty 显示 `/gallery/q5-native-preview.html?view=leave`，首焦点在“返回编辑”；saving 禁重复提交，error 保留内容及可重试入口。Esc=取消离开，焦点回原输入；不支持 save 的 owner 只提供放弃/返回，不出现假保存。

**失败／取消／恢复／降级**：保存响应落后输入 revision 就重检；窗口未响应不销毁。缺 guard 的可编辑贡献标记覆盖缺失，禁止安全关闭的放行，不误报“已保存”；只读 surface 无需伪造参与者。崩溃恢复只读 owner 已提交草稿。

**接口与验收**：Q1/Q3/Q6 编辑器消费公开生命周期 API，至少验证：IME 尚在组合时关窗不丢内容；最后一次输入未 debounce 时切页被阻止；部分保存失败停留；旧 revision 保存回执不能放行；副窗关闭不影响另一窗；公开插件贡献与内置设置都从真实入口注册，无孤儿端口。

**实现任务／文件**：新增 plugin-ui-api 的 `src/surface-lifecycle.ts` 公共类型与导出；app `src/features/lifecycle/{model/surface-registry,application/leave-coordinator}.ts`、`ui/LeaveDialog.tsx`；接 app 路由与设置承载层；host `src/surface-lifecycle.ts`。内容 owner 各自接 save/flush，不由平台指定业务清单。核心用例镜像到各包 `test/`。

## G47 安全重启与激活防误触

**用户价值与 Cindy 机制**：避免更新/设置重启中断工作，点击后台窗只激活。`M/updateRelaunchSafety.ts` 异步查询前后双读同步 busy，调度读取失败视为 busy；更新后窗口恢复与健康分开。`M/windowFocusClassifier.ts` 标记内容窗；`M/secondary-windows.ts` 建窗时 `acceptFirstMouse: !swallowActivationClick`，各窗读同一偏好。不能把焦点分类器本身当误触实现。

**归属／数据／作用域**：host 复用 `restart-readiness.ts`，壳持有原生退出/重启出口。`desiredSwallowActivationClick` 与 `effectiveSwallowActivationClick` 分开，本机用户偏好持久化；实际生效值以原生确认回执为准。安全令牌只在内存，覆盖全部受信窗口与后台服务。

**入口／状态**：设置→通用→应用行为，重启提示有“检查并重启”；菜单退出、维护和更新同入口。设置保存→待重启→检查→blocked（可定位）或 prepared→真实重启；没有成功重启回执不写“已重启”。`/gallery/q5-native-preview.html?view=leave` 同屏设计；防误触见通用初稿。

**失败／取消／恢复／降级**：遵循共享屏障。只读查询不能代替 prepare；缺生产参与者阻止重启并给重试/定位。macOS 构造期设置需统一重建/重启后确认；Windows 实现未确认，能力位 false 时说明当前不可用，不保存假有效值；不在 DOM 用“忽略第一下任意点击”模拟原生语义。

**接口／验收**：Q6 安装/清理/更新只拿上述令牌，不直接调用 restart。Q4 长音频/设备事务登记为后台参与者。验证 busy 在异步查询中出现、失联窗口、缺后台覆盖、过期/重放令牌、新窗登记、取消后能继续输入、重启交接失败解冻；真机验证主窗/任务窗首击不触发危险动作，焦点键盘操作正常。实现时进行屏障反例变异。

**任务／文件**：扩 host `src/restart-readiness.ts`，新增 `src/desktop-lifecycle-rpc.ts` 与组合根生产注册；app `src/platform/desktop/desktop-lifecycle.ts`；壳新增 `src-tauri/src/lifecycle.rs`、`window-focus.rs`，接 `quit.rs`/`lib.rs` 的受控出口；设置继续使用现有配置 owner。不复制守卫、不绕原生出口。

## G13 分屏、内容移窗与布局恢复

**价值／Cindy**：多屏查看内容且保留位置。`R/layout/LayoutRoot.tsx` 基于树渲染可见面板、在场份额归一化；缺贡献保留布局份额而不占空白。`PanelDragController.tsx` 拖动期间不改树，松手一次提交，Esc 取消。`M/right-sidebar-window/controller.ts` 使用 renderer-ready/presentation-ready 双握手、隐藏暂停；`M/secondary-windows.ts` 复用会话事件而不是复制业务状态。`R/components/settings/LayoutResetControl.tsx` 调 main 原子 reset+broadcast。

**归属／数据／存储**：app 布局引擎＋桌面壳窗口。`LayoutDocument {schemaVersion,revision,root}`，节点为 split(axis,ratios,children) 或 pane(surfaceRef,scopeRef)；`WindowPlacement {displayRef,bounds,state}`。本机用户/工作区布局按现有公开设置布局端口原子保存；贡献只给 surfaceRef 与可移窗能力，不保存插件内部路径。会话事实仍为原 session，内容实例每时每刻只由一个承载者拥有。

**入口／状态**：内容标签菜单“向右分屏／在独立窗口打开／移回主窗口”，设置→外观→恢复布局。键盘通过菜单操作，不要求拖动。attached→transferring→detached 或 rollback；转移期间原实例暂停交互，目标完成主题/隐私/守卫 ready 后交出唯一编辑 lease；成功后原处移除而非复制。

**失败／取消／恢复／降级**：失败保留原布局和草稿、销毁未接管目标。拖动取消不写盘。显示器移除时约束到可用工作区；丢失贡献显示可关闭的“内容当前不可用”条目，可见空间回流，保留可恢复引用。窄窗不压扁双列，临时单列页签，不覆盖保存的宽窗布局。重置先走 G26，并备份上一布局供撤销；不会删除内容数据。

**接口／验收**：依 G26/G47/G53；Q1/Q3 surface 通过公开贡献登记。测一次移窗只有一个可编辑实例、移窗在途退出阻止、目标崩溃回滚、撤销恢复、缺贡献、跨屏缩放、窄窗键盘操作；初稿入口见 `/gallery/q5-native-preview.html?view=split`（无任务时保留空工作面）。

**任务／文件**：app 新 `src/features/window-layout/{model/layout-tree,model/layout-transfer,application/layout-controller}.ts`、`ui/WindowLayout.tsx`；host `src/desktop-window-registry.ts`；壳 `src-tauri/src/content-window.rs`；复用 `window_rescue.rs`。公开可移窗贡献类型入 plugin-ui-api。树与转移逻辑镜像行为测试，不测 CSS。

## G36 执行资源策略与协作规模

**价值／Cindy**：让后台任务受控地消耗资源。`R/components/settings/AgentResourceSection.tsx` 的全速/均衡/后台只是三字段组合，不存档位名；数字编辑中间态不落盘。`M/maker-host/agent-resource-settings-store.ts`、`toolchain-thread-cap.ts`、`M/agent-process-priority.ts` 是执行侧机制。`R/components/settings/CollaborationSection.tsx` 单独设置软/硬上限与空闲释放，软≤硬。

**归属／数据／存储**：host 通用受控进程策略，不进入 core 业务；协作规模属于相应既有插件（平台不得有专名或字段特判）。`ExecutionPolicy {revision,maxConcurrentCommands:number|null,priority:normal|low|lowest,capToolchainThreads:boolean}`；插件自己持有 `{softLimit,hardLimit,idleReleaseMinutes}` 并由公开设置贡献呈现。设置本机用户级；任务只消费启动时 policyRevision。

**入口／状态**：设置→通用→执行资源；协作设置由贡献入口生成，不能塞进平台通用资源组。loading→ready→draft→applying→ready|failed；未连接时禁写且提供重新读取。默认沿用既有执行器策略，不在升级时自动改档。拟议预设：全速=null并发/normal/不限线程；均衡=min(64,max(2,ceil(核数/2)))/low/限线程；后台=2/lowest/限线程。数字为新策略参数，不是设备或任务样本。并发只接受null或1–64整数；限线程建议normal/low为ceil(核数/2)、lowest为ceil(核数/4)，至少1。线程环境只消费工具链声明，保留已有同名变量，不改应用运行时线程语义，Windows不注入GNU Make参数。均衡根据宿主读出的逻辑核数计算，不能用 navigator 猜；无核数则不提供该预设。保存只提交合法整值；预设三字段原子 patch。`/gallery/q5-native-preview.html?view=resources`。

**失败／恢复／降级**：优先级不支持则报告 effective 与 desired 差异；POSIX 提权受限，切回normal只对新进程生效，不向用户承诺运行中可逆；线程限制仅对已声明支持环境端口的工具链生效，不承诺硬 CPU 配额。并发收缩只阻止新命令，不杀已有进程；协作硬上限收缩也不强杀已有成员。执行器缺能力时明确不支持，不只保存档位。写失败回读权威 revision，旧响应不覆盖新值。

**接口／验收**：Q1/Q4/Q6 受控进程创建端口消费 policy，Q3 具体协作贡献自行实现规模策略，经 peers 声明依赖。验证空输入/非法数字不触发不限并发、原子预设不会混合、并发真正排队及取消释放、优先级应用到实际子树、环境变量按声明传递、缩小上限不中断现有工作、软硬约束与闲置释放由 owner 保护。

**任务／文件**：host 新 `src/execution-resource-policy.ts`、`execution-resource-rpc.ts`，接组合根 runner 包装；app 新 `src/features/preferences/{model/execution-resource-policy,application/use-execution-resources}.ts` 与 `ui/ExecutionResources.tsx`；OS 策略适配放受控进程端口实现。具体协作设置由其 owner 改自己的插件，不由平台 import。

## G39 Dock 图标选择

**价值／Cindy**：用户选择 Dock 的品牌外观。`R/components/settings/DockIconPicker.tsx` 从共享 APP_ICONS 读取授权资源，44px tile，单选键盘方向导航，串行写队列避免旧广播覆盖新选择。实际资源与 `app.dock.setIcon` 使用同一映射。

**归属／数据／作用域**：桌面壳＋发行品牌资源；`DockIconChoice {assetId,revision}`，`DockIconCapability {supported,choices:[{assetId,label,previewDigest}],effectiveAssetId}`。只允许发行随包签名资产，不允许任意路径；本机用户偏好，不同步到任务。

**入口／状态**：设置→外观→Dock 图标，`/gallery/q5-native-preview.html?view=appearance`；loading→ready→applying→ready|failed。现有仅默认资产时显示默认项与“尚无其他可用图标”，不画未经授权的变体。macOS 专属；Windows 文案说明不支持 Dock，保留其他外观设置。

**失败／取消／恢复／降级**：系统应用失败回滚 confirmed；选择串行化，重启读取并恢复。资源缺失回退默认并说明，不把预览当实际 Dock 成功。额外品牌变体尚未提供，见开放问题 Q5-03。

**接口／验收**：Q6 发行打包负责授权资产与路径；Q5 只读发行列表。验证恶意 assetId 被拒、旧保存回执不能覆盖新值、失败恢复、主题缩略图清晰、macOS 重启后 Dock 一致。系统缓存行为未确认，须真机。

**任务／文件**：壳新 `src-tauri/src/dock-icon.rs`；app 外观设置 `ui/DockIconPicker.tsx` 和原生端口薄封装；发行层 `distribution/desktop-icons.json`（拟议，不能复制 Cindy 资产）。最终资源清单由发行 owner 定，实施前不新增依赖。

## G46 通知动作与跨出口去重

**价值／Cindy**：从提醒直接处理，且同一事实只响一次。`M/agent-island/notificationPolicy.ts` 只有会话通知过滤，不是全局去重算法；工具细节来自 `toolDetail.ts`，通知动作归属规则见参考 `docs/product-rules/notification-actions.md`。该文档实际面向移动通知，要求完整操作、单一请求、拒绝高风险动作、到达后再验和一次消费；不能视为桌面 OS 动作证据。Cindy 通用截图说明浮窗承接提醒，错误保留系统通知；不把配置说明当已验证动作交付。

**归属／数据／存储**：host 统一事实投影＋壳通知 action。`AttentionEvent {eventId,epoch,revision,scope,kind,requestRef?,expiresAt}`；`RequestRef {requestId,requestRevision,runId}`；`ActionTicket {opaqueId,windowAudience,expiresAt}`，完整授权上下文只在 host。通知正文脱敏，不放完整命令/路径/私密输入。去重短期账本本机用户级，有限时长保留，不存正文；过期后不可借重启重发旧动作。

**入口／状态**：设置→通用→通知；系统提醒默认“查看／处理”，点击回对应任务；可信通用审批且完整依据可展示时浮窗就地处理。系统通知第一期只导航，系统内直接批准/自由回复属 Q5-02 待裁决。`/gallery/q5-native-preview.html?view=notifications` 展示权限、出口规则与无请求态。

**路由状态**：前台正在看该请求→页内；后台且浮窗已报告可见可交互→浮窗；浮窗不可达→系统通知（有权限）；错误事件总走一次系统提醒；全部出口不可用→应用内待处理中心留存。deliver-pending→delivered→opened/consumed/expired/withdrawn。不能因“已开启浮窗”就提前抑制系统提醒；必须有显示回执。

**失败／取消／恢复／降级**：同一 eventId/revision 共享一次声音 lease；跨出口的视觉列表可以是同一投影，但不重复弹出或发声。请求取消/运行结束撤销动作；旧 toast 点击只导航并重新读取，不执行旧批准。系统权限拒绝显示设置状态与页内路径；隐私开启只发中性提醒。失败不会自动重试危险 action。

**接口／验收**：Q1/Q3/Q4 提交通用 attention 投影，具体细节由公开贡献；G49 共用 CAS 请求消费。验证浮窗失败的替代出口、旧 revision、同时双窗批准只一次、生效前请求撤销、通知权限拒绝、隐私内容不泄露、同事件不重复发声。

**任务／文件**：host 新 `src/attention-router.ts`、`request-action-tickets.ts`；app `src/platform/desktop/notify.ts` 与通知偏好；壳复用 `background_notifications.rs`、`macos_notifications.rs`、`windows-notifications.rs` 适配动作，不嵌业务文案判定权限。

## G48 菜单栏本机摘要

**价值／Cindy**：不开主窗查看今日用量与任务，快速新建。`M/menubar/snapshot.ts` 为纯投影、`collect.ts` 安全汇集单来源失败仅丢该来源、`service.ts` 仅转发 native helper。来源选择不承诺实际账号路由。Topos 不照搬其余额与订阅账户字段。

**归属／数据／持久化**：host 中性摘要、桌面菜单栏呈现；`DesktopSummary {epoch,revision,observedAt,usage:{dayStart,dayEnd,timeZone,inputTokens?,outputTokens?,cachedTokens?,coverage},tasks:TaskStatusItem[],external:'disconnected'}`。当日按当前本机 IANA 时区区间由宿主计算；没有记录为 empty，采样失败为 unavailable，不能把两者都写0。菜单栏启用偏好本机持久化，摘要只缓存内存、显示 observedAt/过期状态。

**入口／状态**：设置→通用→菜单栏摘要；macOS 状态项打开 `/gallery/q5-native-preview.html?view=summary`（360px建议宽）。首页有今日 token、任务入口、新建任务；新建只激活主窗输入器，不自动执行。云余量固定“未连接”，不出现余额图或伪账号。Windows 建议托盘摘要复用同投影，见 Q5-04。

**失败／取消／恢复／降级**：loading→ready|empty|partial|stale|disconnected；来源失败保留最近读数并标时间且禁相关危险动作。任务已删返回主窗空工作面；新建走 G26 以免覆盖编辑。摘要关闭停止轮询；隐私开启清空任务标题/数值，仅保留“打开应用”。数据未接时显示未连接而非样本。

**接口／验收**：消费现有 `taskStatusSnapshot` 与用量 owner 的公开查询，Q7 仅留外部能力接口、不调用云。测试本地跨日/DST区间、空与未知区分、单源失败不抹其他源、切用户销毁缓存、隐私同步、来源选择不保证账号、新任务不自动发起。

**任务／文件**：host 新 `src/desktop-summary.ts`、`desktop-summary-rpc.ts`；壳 `src-tauri/src/menubar-summary.rs`，接 `tray_icon.rs`；app 新 `src/features/desktop-summary/ui/DesktopSummary.tsx`。用量 owner 只需公开只读聚合，不由 Q5 读账本路径。

## G49 跨平台任务浮窗与就地处理

> **已撤销（R39，2026-12-01）**：任务浮窗及其就地处理整体删除；G46 中以「浮窗可见」为条件的出口一并撤销。本节保留为历史记录，删除清单见 [R39 回执](../../slices/r39.md)。

**价值／Cindy**：工作在后台时看到状态、依据并处理请求。`M/agent-island/toolDetail.ts` 权限场景要求原命令可见，摘要不替代依据；`soundFallback.ts`、`liveActivity.ts` 是原生岛特有能力。本轮仅借状态与出口机制，不移植 helper、ActivityKit、刘海形态、皮肤或未经授权音效。

**归属／数据／作用域**：扩现有 host task-status 投影和 Tauri `status-window.rs`；`StatusWindowItem {scope,state,statusRevision,requestRef?,detail?:{title,body,format},allowedActions}`，细节由通用贡献提交并脱敏。窗口位置/启用偏好本机持久，动作与正文不另存；与主窗同用户/任务事实源。

**入口／状态**：设置→任务状态浮窗，位置顶部或右下，可拖动并回到屏幕安全区。`/gallery/q5-native-preview.html?view=task-window`：主态无请求时“暂无待处理事项”，连接缺失“尚未连接任务状态”；运行/排队/等待输入/已完成/失败/已取消/未产出由真实投影穷举。展开后先依据再操作；依据不完整、复杂提问或 owner 不支持就地答复时只“返回任务处理”。

**失败／取消／恢复／降级**：请求 fetch→ready→submitting→consumed|expired|failed；提交携带完整 scope+requestRevision+actionId，host CAS 一次消费；后到动作显示请求已处理。不能根据按钮文案批准。浮窗失联触发 G46 替代出口；失败保留输入。隐私 epoch 更新先遮罩、禁动作；没有窗口权限则主窗保留入口。音效建议用系统默认且初始关闭，不引入新资产。

**接口／验收**：Q1/Q3/Q4 经 attention 与公开 detail/action 贡献扩展，不把领域工具解析写进平台。测双出口只一次消费、依据不全无法批准、运行切换旧请求失效、任意任务标题长文、状态回退、隐私恢复输入吞并、跨屏拖动、减少动态/透明。浮窗显示确认作为 G46 路由条件。

**任务／文件**：host 扩 `src/task-status.ts`，新 `src/task-attention-projection.ts`；app 扩 `src/platform/desktop/{status-window,use-status-window}.ts`，新 `src/features/task-attention/ui/TaskAttention.tsx`；壳扩 `src-tauri/src/status-window.rs`。公开 detail 形状放 plugin-ui-api，提交始终由 host 验权。

## G50 资源监视器与安全结束进程

**价值／Cindy**：定位哪个任务占用资源并有范围地结束。`M/process-monitor/sampler.ts` 合并应用与 OS 树，慢扫描缓存且共享 in-flight；`ipc.ts` 仅可信窗口订阅，订阅清零停采样，终止前新鲜扫描重验归属；`safe-posix-process-tree.ts` 使用 startIdentity 防 PID 复用。`R/features/right-sidebar/plugins/resource-usage/ResourceUsageBody.tsx` 紧凑单层表格，可按CPU/内存/PID排序并确认结束。

**归属／数据／作用域**：host 受控进程观察与终止，壳采集自身 OS 进程数据，app 显示。`ProcessIdentity {pid,startIdentity,spawnGeneration}`；`ProcessEntry {opaqueRef,identity,parentRef?,scope?,displayName,cpuPercent:number|null,rssBytes:number|null,observedAt,canTerminate,reason?}`。CPU按单逻辑核100%可大于100，首次差分为null，不能显示0冒充测得值。根树汇总去重，同一进程不能重复加总；RSS是驻留量非唯一物理内存总量。只内存环形样本，不记录命令行或自动落日志。

**入口／状态**：应用菜单→资源监视器；内容标签可独立窗口，`/gallery/q5-native-preview.html?view=monitor`。首态loading→partial/ready/empty；失败保留最近样本及时间，提供重试。主表列名称、归属任务、CPU、内存、PID；窄窗横向局部滚动，操作列可达。生产界面缺少 OS 接口时显示未连接与空表。当前 gallery 初稿按用户新指令使用隔离的确定性本地样例，不接真实采样或结束端口。

**终止／失败／取消／恢复**：选中可终止根→显示范围和未保存风险→先请求 owner 取消→等待退出回执；仍在运行才允许二次确认强制结束。客户端只传 opaqueRef+sampleRevision，不允许自由PID。执行前新鲜扫描并核对出生身份/登记世代/父树/用户；身份变化、权限不足、主壳/宿主/关键共享服务一律拒绝。POSIX 终止需先建立受控冻结与身份重验步骤，失败恢复已冻结且仍属原身份的进程；Windows 使用绑定出生身份的进程句柄与受控作业范围，不在异步检查后仅凭PID发信号。适配器做不到时canTerminate=false。树终止失败不宣称结束；已终止部分列回执，解除临时冻结；支持能力不足只读。不能只 `kill(pid)` 或照抄 Cindy 命令品牌识别，须受控 spawn 登记。

**接口／验收**：Q4/Q6 外部进程 owner 经公开登记上报 scope 和 cancel，不写平台目录。2秒可见采样／5秒OS树刷新为初始设计参数；隐藏/隐私时停标题投影与非必要采样，无订阅停止采样。验证 PID复用、换代、进程退场与后代 fork 竞态、未登记进程不可结束、强制确认取消不发信号、首样本未知、树不重复计算、后台暂停、权限不足。

**任务／文件**：host 新 `src/process-observation/{registry,sampler,termination}.ts` 与 `src/process-monitor-rpc.ts`，受控 runner 接登记；壳 `src-tauri/src/process-metrics.rs`（按 OS 分模块，使用已授权依赖；缺 API 先提裁决）；app 新 `src/features/resource-monitor/{model/process-sample,application/use-process-monitor}.ts`、`ui/ResourceMonitor.tsx`。核心终止用例与真实临时子进程验证，真机三平台可用性分开报告。

## G53 应用内隐私屏与首帧保护

**价值／Cindy**：暂时遮住应用内容。`R/components/settings/AwayFromComputerSection.tsx` 有权限失败、预览、闲置时间设置，且包含系统锁屏/保持唤醒联动；Topos 按 U9 只取应用遮罩，不能复制“代替锁屏”承诺，也不申请系统锁屏权限。

**归属／数据／作用域**：维持现有 host `desktop-privacy-rpc.ts` 与 `desktop-behavior.ts` 控制器，壳窗口登记和首帧门；`PrivacyState {hostEpoch,generation,covered,windowAcks}`，偏好 `{idleEnabled,idleMinutes}` 继续现有本机用户配置。覆盖所有主窗、内容窗、状态窗、监视器及菜单栏摘要；不停止任务、不影响 OS 安全设置。

**入口／状态**：设置→通用→离开电脑时→立即遮住；可选闲置触发。`/gallery/q5-native-preview.html?view=privacy` 显示实底、单一“返回应用”，无任务标题、用户信息或底层 DOM 可访问内容。uncovered→covering→covered→uncovering→uncovered；任一窗口未确认时不宣称全部已覆盖，原生应保持该窗隐藏。

**失败／恢复／降级**：新窗先读隐私 epoch，再挂载覆盖并确认，最后 show；预热缓存窗同样重验，断连默认盖住。恢复只接受当前受信本机窗口的有意键/点击，吞掉本次输入且恢复事件不得继续触发底层按钮；mousemove、程序事件、远程消息不能恢复。覆盖时隐藏内容与读屏树，禁通知正文、系统缩略图尽力抑制并报告 OS 限制。不能将前端传来的 trusted=true 当作原生信任证据。任意本机人均可恢复，因此不是身份验证或系统锁。

**接口／验收**：G13/G48/G49/G50 统一使用登记及隐私快照；Q4 截图/采集能力必须知晓应用遮罩边界，不能称其为系统安全措施。测试开窗首帧、隐藏窗复现、主副窗同时遮罩、断连、旧epoch、恢复输入不透传、程序输入不能恢复、读屏不含正文。真机首帧与系统通知历史/缩略图残留必须单独确认。

**任务／文件**：扩 host `src/{desktop-privacy-rpc,desktop-behavior}.ts`；app `src/features/preferences/application/use-desktop-privacy.ts` 与统一根遮罩；壳窗口管理接首帧 gate，新增 `src-tauri/src/privacy-window-gate.rs`。不建第二隐私控制器。

## 实施顺序、跨组交接与验收门

1. 指挥先审 G26/G47 候选契约及 Q5-01；Q5 接生产参与者、两个真实编辑消费者与后台消费者，完成取消/失败屏障，才允许其他组新增窗或直接重启入口。
2. G13/G53 共用窗口登记与首帧 gate；Q1/Q3 内容贡献、Q4 长输入、Q6 安装维护逐 owner 接线，不能由平台枚举领域类型。Q7 只消费通用窗口与安全接口，云能力维持未连接。
3. G46/G49 共用 action CAS 与提醒出口；G48 消费用量公开聚合；G50 使用通用进程登记；G36 真正接受控 runner；G39 等授权图标列表。
4. 实施期只跑相应包受影响核心 Vitest/BDD、包 typecheck/lint；核心屏障、动作CAS、进程身份终止各做一个能杀死关键错误的变异并逐字节恢复。薄界面不写文案/颜色断言。
5. 真机矩阵：macOS/Windows 亮暗、430px窄窗、长标题、键盘/IME、多屏缩放、系统通知拒绝、减少动态/透明、重启失败与新窗首帧。OS能力不支持须列具体禁用项；截图不是行为测试。

## 本轮设计回执

仅在本目录交付十项功能设计与九张 HTML 主要界面；没有改产品代码、接口实现、锁文件或依赖，没有测试/构建/提交。新能力没有旧场景号的，使用 Q5-UX 编号；既有142/171与通用相关场景只标关联，不冒称整组场景实现完成。所有 HTML 默认使用未连接/无记录的真实能力边界，有输入的离开守卫仅在内存编辑并明确为设计交互，不生成生产保存/重启成功回执。验证记录随 UX 索引补充。

### Q5 复验修订：退出回归（2026-11-27）

复用桌面壳既有原生对话框版式与系统配色，不新增业务页面。主窗、浮窗启动时登记同一控制连接的检查点，草稿正文、附件、IME 与上传形成真实忙碌事实；连接恢复按 hostEpoch 与一次恢复凭据重新上报。失联先等待10秒宽限期，此后旧的组合输入/前端写入标志不作为持续运行事实；已知草稿仍要求确认。未打开窗口没有虚构客户端忙碌事实。

原生退出检查失败时，先返回主窗。只有阻塞事实全部为未保存草稿，才显示“仍要退出 / 返回应用”，说明未发送内容将丢失；确认只在本次退出事务中忽略草稿，不清空正文、不绕过在途写入或后台任务。后台任务或未知运行状态显示“隐藏到后台 / 返回应用”，不提供强制终止。取消保留输入与任务，重新检查失败也保留草稿。此处按本轮用户复验裁决直接修复既有退出通路，沿用系统原生对话框，不恢复已作废的独立 HTML。
