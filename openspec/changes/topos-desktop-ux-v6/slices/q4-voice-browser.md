# Q4 语音、浏览器操作、媒体与消息渠道：实现 A 回执

日期：2026-11-27。结论：**能力层部分交付，不能按 Q4 全部完成验收**。本轮未新增界面、未提交、未修改锁文件、未新增外部依赖；新增工作区包需要指挥统一安装并更新锁文件。未修改 Rust 文件。

## 已接通的能力与真实入口

| 能力                | 本轮结果                                                                                                             | 入口与验证边界                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| G41 文件转写        | 独立 OpenAI 音频到文本模型槽、真实音频上传、错误分类、取消、请求去重；作业元数据持久化，重启遗留运行态转 interrupted | 注册的 `voice-input.transcription.start/read/cancel` 控制 RPC；无需新界面即可调用。未做真实供应商请求                                  |
| G42 词典与历史      | 带 revision 的本机词典、默认关闭的文本历史、关闭/清空防止迟到结果恢复；不保存音频                                    | `voice-input.library.read/update`。词典尚未进入转写提示；录音、听写及外部文本插入未闭环                                                |
| G67 参考图编辑      | 独立 OpenAI 文本加图片模型槽；真实文件字节 multipart 上传；输出格式检查、源图保护、现有产物出口                      | `image_edit` 工具和 `image-edit.readiness/start` RPC 均已在插件 activate 注册；工具限制当前工作区。RPC 返回图片字节，不自动回填任务    |
| G09、G54 浏览器子集 | 手选本机 Chromium、插件私有 profile、CDP 私有管道、按任务/origin/动作/期限授权、串行队列、取消/断开处理              | 独立插件注册 `browser-operation.open/grant/execute/cancel/read`，仅 desktop 发行、默认关闭；本轮以替身后端验证状态机，真实浏览器待复验 |
| G43 自配渠道        | 新增 Telegram、Slack、Discord、钉钉四个提供方；注册既有聚合扩展点，接通既有鉴权/接收/回复链路；默认关闭、仅文本能力  | 发行清单装配，聚合现有控制入口消费；单次 HTTP、套接字和持久收件共用帮助器。真实账号均未连接                                            |
| G45 来源授权子集    | 新提供方强制空发送者名单默认拒绝，群还需群名单；出队复核来源授权，保留旧适配器兼容行为                               | 既有聚合入站和出队路径；尚未完成本节全部行为策略                                                                                       |
| G51 原生消费适配    | 捕获的内存状态机、用户/工作区隔离、取消和明确未连接降级                                                              | `local-input.readiness/capture.start/read/cancel/handoff.insert` RPC；发行默认关闭。默认没有 Q5 端口，不产生截图或输入结果             |
| G35、G44            | 保持既定范围：无通话、无托管服务连接                                                                                 | 未新增远端控制或模拟服务结果                                                                                                           |

## 公共接口与跨组交接

### Q4 owner：已实现

- 导入 `@topos/plugin-node-api`：`PluginModelCallAccess.invoke<Request, Result>(key: string, adapter: BoundModelAdapter<Request, Result>, request: Request, signal?: AbortSignal): Promise<Result>`；`PluginControlContext.modelCalls?` 为增量可选字段。
- 同一入口的 `controlContribution(methods, handle, { dataScope?, modelSlots? })` 支持贡献认领模型槽；`createOwnedModelCalls(keys, resolve, lifecycleSignal?)` 验证槽认领并传播取消。宿主在真实 `plugin.call` 路径注入，运行时核对贡献 owner 与 manifest 槽。没有绑定或活动代不符时拒绝，密钥仅进入适配器回调。
- 导入 `@topos/plugin-runtime`：`assertOwnerBoundModelSlot` 为宿主装配提供 owner 校验，不引入任何具体能力知识。
- 导入 `@topos/plugin-assistant-channels/transport`：新增 `createDurableInbox`、`channelJson`、`openChannelSocket`、`createSocketConnector` 及公开渠道类型。`ConnectorAdapterContext.documents?/documentNamespace?` 复用公开文档端口；套接字提供方缺文档端口时明确不可用。`ConnectorDefinition.setup.requireAllowlist?`、`Connection.requireAllowlist?` 为增量可选字段。
- 导入 `@topos/plugin-voice-input`：`createVoiceControl()` 与 `VOICE_METHODS`。转写 start 参数 `{id,audioBase64,mediaType,language?}`，返回 `{id,state,text?,reason?}`；read/cancel 参数 `{id}`。完成结果只在本次 RPC 返回，持久作业仅元数据，历史需显式开启。
- 导入 `@topos/plugin-image-generation`：`createImageEditControl()`、`IMAGE_EDIT_METHODS`、`createImageEditor`、`IMAGE_EDIT_SLOT`、`ImageEditInput`。编辑 RPC start 参数 `{operationId,allowUpload:true,referenceBase64,mediaType,prompt,size?}`，返回 `{operationId,mediaType,imageBase64}`；取消通过 RPC signal 传播。编辑工具 operationId 在当前实例去重，跨重启不保证。
- 导入 `@topos/plugin-browser-operation`：`createBrowserControl(openBackend?)`、`BrowserSession`、`BrowserAction`、`BrowserBackend`。open `{executable,taskId}`；grant `{taskId,origins,actions,expiresAt}`（最长五分钟）；execute `{taskId,action}`。动作仅 navigate/inspect/click/type；禁止任意脚本 RPC。宿主会话访问核对任务归属；授权不能跨任务复用，跨 origin 撤销，取消先撤销再终止进程。

### Q4 消费：最小适配点，尚未装配

- `@topos/plugin-voice-input` 导出的 `NativeInputPort`：`available`、`captureAudio(signal) -> {bytes,mediaType}`、`insertText({leaseId,identityDigest},text,signal)`。这是 Q5 正式端口出现前的消费边界，没有录音接线；readiness 区分 `transcriptionReady` 和 `recordingReady:false`，整体 `ready:false`。
- `@topos/plugin-local-input` 导出的 `LocalInputPort.capture(signal) -> {bytes,mediaType,width,height}`、`insert(target,text,signal)`，通过 `createLocalInputControl(port?)` 注入；默认未连接。Q5 应按正式公共契约适配，Q4 不实施原生机制。
- 同包 `CaptureAttachmentPort.attach({ticketId,bytes,mediaType},signal) -> {reference}` 是 Q1 附件消费适配声明，尚无调用者和装配，**不算 Wire 完成**。本轮没有擅自实现 Q1 单次输入票据、媒体引用或 Q3 伙伴定位。

## 未完成与阻塞

1. G41/G42：Q5 原生音频、权限、目标租约和文本插入未提供，不能做麦克风/全局听写闭环；Q1 草稿票据未接，返回文本不能自动投递到会话。词典到转写请求的提示接线亦未完成。
2. G67：跨重启作业去重、恢复和结果回收未完成。尝试私有 DocStore 作业日志时，既有 `test/public-surface.test.ts` 明确禁止该包使用 DocStore；已撤回该尝试、保留守卫原样。需指挥确认由公共作业 owner 提供契约，或按项目流程裁决存储边界。现有 RPC 只拦并发重复，完成后同 id 可再次请求；工具仅当前实例记忆去重，不得宣传幂等重放安全。
3. G09/G54：尚未接通任务执行工具与逐运行授权交接、手动接管状态和持久操作日志；当前真实入口是本机 RPC。Chromium 进程、管道及真实页面操作未实测，不算浏览器端到端验收。
4. G43：Discord 无 Gateway session resume，离线事件不保证补收；其余套接字也不承诺服务端历史重放。持久队列只保证本机已收到且成功写入的事件可重放。四渠道目前仅文本，附件不支持，不把媒体能力伪装为已实现。
5. G45：人格补充、回应/引用配置、每群激活策略及“新任务默认快照”仍未完成；不能将已有 Connection 字段或来源名单当作完整 G45。需要继续能力实现，不属于界面延期项。
6. G51：标注、钉图、二维码、终端请求识别与附件交接未完成；Q5 缺席只解释采集/插入，不能解释全部缺项。G52 快捷键和配件映射未实现，原生动作依赖 Q5。以上能力需另轮补齐，不能只等待新界面。

## 测试与验证

本轮只运行受影响包相关 Vitest、包级 lint/typecheck，没有全仓测试、打包或全量联调。下面 12 组相关测试加 HTTP 失败测试合计 **75 条通过、0 失败**。聚合包最后一项 HTTP 测试单独运行，表中合并展示命令。

| 命令                                                                                                                                                                                              | 通过数 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----: |
| `pnpm --filter @topos/plugin-voice-input exec vitest run test/transcription.test.ts test/transcription-jobs.test.ts test/settings.test.ts test/control.test.ts test/library.test.ts`              |      6 |
| `pnpm --filter @topos/plugin-image-generation exec vitest run test/edit.test.ts test/edit-control.test.ts test/plugin-entry.test.ts test/wiring.test.ts test/public-surface.test.ts`              |     17 |
| `pnpm --filter @topos/plugin-browser-operation exec vitest run test/session.test.ts test/control.test.ts`                                                                                         |      3 |
| `pnpm --filter @topos/plugin-local-input exec vitest run test/control.test.ts`                                                                                                                    |      1 |
| `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/durable-inbox.test.ts test/strict-source-policy.test.ts test/engine.test.ts test/provider.test.ts test/channel-http.test.ts` |     24 |
| `pnpm --filter @topos/assistant-channel-telegram exec vitest run test/adapter.test.ts`                                                                                                            |      2 |
| `pnpm --filter @topos/assistant-channel-slack exec vitest run test/adapter.test.ts`                                                                                                               |      1 |
| `pnpm --filter @topos/assistant-channel-discord exec vitest run test/adapter.test.ts`                                                                                                             |      1 |
| `pnpm --filter @topos/assistant-channel-dingtalk exec vitest run test/adapter.test.ts`                                                                                                            |      1 |
| `pnpm --filter @topos/plugin-node-api exec vitest run test/model-call-access.test.ts test/model-binding-access.test.ts`                                                                           |     11 |
| `pnpm --filter @topos/plugin-runtime exec vitest run test/control-model-slots.test.ts test/control-contract.test.ts`                                                                              |      7 |
| `pnpm --filter @topos/host exec vitest run test/plugin-model-calls.test.ts`                                                                                                                       |      1 |

12 个受影响包均执行 `pnpm --filter <包名> lint`，全部退出码 0。正常 `typecheck` 通过范围：node-api、voice-input、image-generation、browser-operation、local-input、四个新渠道包。

宿主、plugin-runtime 的常规 `typecheck` 因工作区依赖公共 exports 指向尚不存在的 dist 出现 TS2307 及衍生错误；未为此修改产品代码。通过 `/tmp` 中临时 tsconfig 将公共 exports 映射到源码，分别执行 `pnpm exec tsc --noEmit -p /tmp/q4-topos-{host,plugin-runtime}-tsconfig.json` 核对宿主及运行时。聚合包完整源码映射检查触发当前 TypeScript Debug Failure；仅本次能力文件及相关测试的源码映射检查通过，不代表整个聚合包类型检查已通过。临时配置不是仓库交付文件，指挥统一安装/构建依赖后仍须跑这三个包常规 typecheck。

新增包仅引用既有工作区包和已有版本开发工具，没有新增外部依赖。当前未跑 pnpm install、锁文件原样；本机复用既有依赖目录支持验证，不能代替干净安装验收。

### 核心变异

对 `packages/topos-plugin-browser-operation/src/session.ts` 暂时关闭 `grant.origins.has(origin)` 授权判定，运行 `test/session.test.ts`：2 条中 **1 条失败**，失败为跨来源导航本应拒绝却成功返回；证明用例能区分来源授权失效。随后逐字节还原并核对 SHA-256，一致；正常浏览器相关 3 条通过。未将变异保留在工作区。

### 汇聚与真机复验

- 统一安装工作区依赖、更新锁文件并生成相关依赖 dist；复跑宿主、运行时、聚合的常规 typecheck。无 cargo/原生新增编译项。
- 真实 OpenAI 绑定分别验证音频转写与参考图编辑：不兼容绑定、无效凭据、限流、超时/取消、迟到结果、请求不自动重试；调用可能计费，单元替身不证明服务可用。
- 手选已安装 Chromium，验证真实导航/登录、授权后读写、跨域撤销、取消队列、退出与崩溃；私有 profile 不读取其他浏览器数据。实现使用私有 pipe，不监听调试端口；本次无新增需要监听端口的单元用例。
- 四渠道实际账号的鉴权、文本收发、协议确认、断线重连、撤权、限流与网络不确定发送；当前连接状态须以真实响应为准。
- 指挥汇聚时复验宿主 RPC 服务器的既有网络集成用例（需要监听端口，本轮未跑），并验证发行清单发现与插件启停回收。守卫未绕过，未改为放行。
- Q1/Q5 正式接口到位后按 owner 契约接线并补票据过期、切用户/工作区、锁屏、目标变化、迟到输入竞态验证。

## 留给界面阶段

本轮无 UI 变化，无新场景视觉验收。场景 24/25/96/141 及 G09/G54/G67 新界面，待 R1 合入后在 `packages/topos-app/gallery` 使用真实组件设计、亮暗与窄窗验收；不复用作废独立 HTML。界面不能掩盖前述能力缺项，必须先补齐对应行为。

## Sumi

本会话已登记 `design.md` 边界，按 task/context 读取约束。收尾 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS，`check#r20261127041458522-171fbb`，delta 档；5 条信息级受保护路径记录，无阻断项。`git diff --check` 通过。

## 第二阶段：gallery UX 初稿（2026-11-27）

本附录记录新的设计轮次，前文为能力层实施时的历史回执。本轮仅新增 preview/gallery 与对应预览工具配置，未修改产品 src、页面行为、manifest、依赖或 lockfile；三个包的常规 tsconfig 补齐与现有测试一致的公开源码入口，避免依赖缺失的 dist；未提交。

- 初稿 10 个：Q4-V1 语音设置、V2 听写回填、V3 词典历史、V4 浏览器设置、V5 浏览器工作面、V6 渠道目录、V7 连接配置、V8 截图交接、V9 快捷键设备、V10 参考图编辑。对应 G09/G41–G45/G51/G52/G54/G67 设计范围及场景 24/25/96/141；G35 通话不设计新页，G44 官方服务始终未连接。
- 完整路由和 Cindy 源码/实机图映射见 [gallery 索引](../specs/q4-voice-browser/ux/index.md)。删除该目录原有 10 张独立 HTML。
- 通用真实应用入口 `packages/topos-app/gallery/surface-draft-preview.html` 由参数声明 title、entry、placement；仅合成贡献，不包含任何领域知识。它装配真实 App，使用已有 settings、composer-addon、conversation-tab 承载机制；设置导航、输入器、任务右栏均为产品组件。
- owner 预览分别在五个插件的 `gallery/`。仅导出开发期 `mountPluginSurface`，不进入现有发布构建或插件清单。正文使用 antd、产品 SettingsGroup/SettingsRow、公开 SurfaceConfigProvider 和主题 token。没有新增产品公共接口。
- 主态给出明确标记的确定性样例；五态和亮暗通过查询参数/页内选择器切换。所有模拟操作仅组件内存，真实壳的 Web Storage 在夹具中换成内存端口。图片为本地文档素材，不把样例带入产品数据。
- `vite.gallery.config.ts` 为独立前端服务器，复用已存在的公开源码别名并去重 React/antd，不装配宿主开发插件。`/__gallery/` 只解析本仓 packages 目录内的 owner 入口。`tsconfig.gallery.json` 是应用工具链的预览检查，不向插件引入宿主依赖；插件代码没有 import 平台内部路径。

### 本轮检查命令与结果

| 命令                                                                                                                                                                                                                                                                                                                   | 结果                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `pnpm --filter @topos/app exec tsc --noEmit -p tsconfig.gallery.json`                                                                                                                                                                                                                                                  | 通过；覆盖通用初稿、实际应用壳的依赖闭包及全部五个 owner 的 gallery |
| `pnpm --filter @topos/app lint`                                                                                                                                                                                                                                                                                        | 通过                                                                |
| `pnpm --filter @topos/app exec eslint ../topos-plugin-voice-input/gallery ../topos-plugin-assistant-channels/gallery ../topos-plugin-browser-operation/gallery ../topos-plugin-local-input/gallery ../topos-plugin-image-generation/gallery vite.gallery.config.ts --ext .ts,.tsx --env browser,node --max-warnings=0` | 通过；包原 lint 不包含新 gallery，因此另做此检查                    |
| `pnpm --filter @topos/plugin-voice-input typecheck`、同包 `lint`                                                                                                                                                                                                                                                       | 通过                                                                |
| `pnpm --filter @topos/plugin-browser-operation typecheck`、同包 `lint`                                                                                                                                                                                                                                                 | 通过                                                                |
| `pnpm --filter @topos/plugin-local-input typecheck`、同包 `lint`                                                                                                                                                                                                                                                       | 通过                                                                |
| `pnpm --filter @topos/plugin-image-generation lint`、`pnpm --filter @topos/plugin-assistant-channels lint`                                                                                                                                                                                                             | 通过                                                                |
| `pnpm --filter @topos/app typecheck`                                                                                                                                                                                                                                                                                   | 首轮缺少 dist；补齐公开源码别名后通过，不修改产品源码               |
| `pnpm --filter @topos/plugin-image-generation typecheck`                                                                                                                                                                                                                                                               | 首轮缺少公开子入口的 dist；补齐对应源码别名后通过                   |
| `pnpm --filter @topos/plugin-assistant-channels typecheck`                                                                                                                                                                                                                                                             | 首轮依赖产物缺失；补齐公开依赖闭包源码别名后通过                    |
| `.agents/skills/impeccable/scripts/impeccable detect --json <本轮 gallery 路径>`                                                                                                                                                                                                                                       | 返回 `[]`，退出码 0                                                 |
| `git diff --check`                                                                                                                                                                                                                                                                                                     | 通过                                                                |

本轮是可逆的事前设计夹具，没有修改核心逻辑，不新增或重跑业务测试，不进行变异检验。能力层的历史 75 条测试不充当本轮视觉验收。

### 待指挥复验与限制

- `pnpm --filter @topos/app exec vite --config vite.gallery.config.ts` 启动受沙箱监听限制，返回 `listen EPERM 127.0.0.1:5374`。没有浏览器渲染截图；不宣称亮暗、窄窗、尺寸或完整交互已通过。尝试离线 Vite 模块转换时五个 owner 均可转换，但 Vite 的 HMR 初始化也触发端口限制，该尝试不计作浏览器验收。
- 需在可启动服务器的环境打开索引 10 个入口，逐张核对 1280×800 亮暗、640/430px、右栏窄列、浮层/抽屉/弹窗、Tab/Escape 与返回焦点。需特别确认输入器浮层默认展开、右栏默认选中相应页签，以及状态切换后样例重置符合审阅需要。
- 三个包补齐公开源码类型入口后，常规 typecheck 已全部通过；发布构建仍使用原有配置，本轮未做打包。
- 本轮无新增需要裁决的问题，稿件等待指挥审阅。真实能力接线、原生采集和模型/渠道联调不在本轮。
- 本轮最终 Sumi：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 返回 PASS，`check#r20261127062708359-589703`，delta 档，5 条信息级记录，无阻断项。

## 界面初稿第一轮返工（2026-11-27）

### 取证与根因

- 已逐张查看 `device/gal/q4-36`～`q4-45` 的亮、暗 20 张 PNG，均为空白；`report.tsv` 记录 20 次同一 `.enabled` 异常和正文长度 0。原图没有可供密度/主题评估的界面内容，不视为视觉验收证据。
- 首步已 boundary confirm；尝试 `git merge --ff-only codex/desktop-ux-v6` 因 ORIG_HEAD 锁写权限失败，按指挥要求跳过。只读核对当前 HEAD 已为 `866fbbeac`，不再尝试写 git 元数据。
- 失败回归真实复现 `useTaskIslandEnabled` 访问 `preferences.enabled` 的原堆栈。旧夹具对所有未配置调用返回 undefined，导致真实组件将其当成有效偏好保存。已在夹具源头提供默认关闭、顶部位置和主显示器的偏好，提供有效空状态快照；未知调用明确拒绝，不修改或削弱产品协议。
- 同时核对了真实壳的其他必需读取：本地隐私状态明确 visible、背景为空、快捷键用产品 DEFAULT_APP_SHORTCUTS、外观用 DEFAULT_APPEARANCE 加所选 scheme，命令表返回合法空列表形状。避免崩溃修复后又被错误隐私遮罩或初始化提示盖住。

### 返工结果

- 全部 10 个入口现在从常规开发服的 `/gallery/surface-draft-preview.html?entry=<owner 包目录>&view=<场景>` 打开，完整表见 [UX 索引](../specs/q4-voice-browser/ux/index.md)。删除旧的插件 HTML 跳转和专用 `vite.gallery.config.ts`。
- app 内入口通过 `import.meta.glob` 静态发现 owner 模块并加载；模块公开开发期 previewScenes/previewEntryUrl，真实嵌入式会话复用已编译模块 URL。构建图覆盖所有 5 个 owner，不再依赖直接打开 `/@fs/` HTML 时缺失的 React preamble。常规 Vite 复用已有公开源码别名并去重 React/antd，不新增依赖。
- 单一审阅小面板固定在右下角，包含本地样例说明、场景、状态、主题，可收起；不挤占标题栏或导航。应用壳直接指定视口高度，修正中间 Provider 包装导致的百分比高度不成立。内容留出底部操作安全空间。
- 内部任务与工作区标识换成中文用户任务/工作区名称，品牌为梅莉。默认初始焦点移到 owner 的首个可用控件；初稿层记录键盘/指针输入方式，Tab 时保留 focus-visible，指针打开时不在关闭按钮画焦点框。快捷键编辑器使用输入框 autoFocus。没有改动产品共用的焦点行为。
- 公共 `PluginSurfaceIcon` 仅补充通用 globe/keyboard/camera/image-square 四个映射；owner 自己选择语义图标，平台不识别或分支具体插件。未改设置导航注册、业务行为或其他组的稿件。
- 未新增依赖、未改 lockfile、未提交。能力层无变更。图稿仍待指挥视觉复审，不冒充原生验收或产品能力接线完成。

### 本轮验证

| 命令或核对                                                                                                                                                                                                                                                                                 | 结果                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 修复前 `pnpm --filter @topos/app exec vitest run test/gallery/surface-draft-preview.test.tsx`                                                                                                                                                                                              | 1 条按原 `.enabled` 堆栈失败；修复后同一路径不再崩溃                                                                                                  |
| `pnpm --filter @topos/app exec vitest run test/gallery/surface-draft-preview.test.tsx`                                                                                                                                                                                                     | 2 条通过；包含真实壳缺省状态及 10 场景 × 亮暗的 20 次挂载/交互节点/销毁自查。jsdom 出现高度 NaN 提示，不将该 DOM 环境当作尺寸验收                     |
| `pnpm --filter @topos/app exec vitest run test/integration/vite-plugin-host.test.ts test/package/core-from-src.test.ts`                                                                                                                                                                    | 39 条通过；使用替身依赖，不监听网络端口                                                                                                               |
| `pnpm --filter @topos/app typecheck`                                                                                                                                                                                                                                                       | 通过                                                                                                                                                  |
| `pnpm --filter @topos/app exec tsc --noEmit -p tsconfig.gallery.json`                                                                                                                                                                                                                      | 通过，覆盖全部 owner 稿件                                                                                                                             |
| `pnpm --filter @topos/app lint`                                                                                                                                                                                                                                                            | 通过                                                                                                                                                  |
| `pnpm --filter @topos/app exec eslint ../topos-plugin-voice-input/gallery ../topos-plugin-assistant-channels/gallery ../topos-plugin-browser-operation/gallery ../topos-plugin-local-input/gallery ../topos-plugin-image-generation/gallery --ext .ts,.tsx --env browser --max-warnings=0` | 通过                                                                                                                                                  |
| 基于常规 `vite.config.ts` 的 Vite `build({ build: { rollupOptions: { input: .../gallery/surface-draft-preview.html }, outDir: '/tmp/q4-gallery-review-build' } })`                                                                                                                         | 通过，最终构建 46.07 秒；完整分析 11331 模块，无缺导出。保留已有大 chunk 与第三方 eval 警告，不在本轮重构                                             |
| 构建静态检查                                                                                                                                                                                                                                                                               | 应用 HTML 存在、5 个 owner chunk 均导出 mountPluginSurface/previewScenes/previewEntryUrl、无开发 preamble 依赖、10 个常规路由存在、无专用配置及旧入口 |
| `git diff --check`                                                                                                                                                                                                                                                                         | 通过                                                                                                                                                  |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                                                                                                                                                                                                                              | PASS `check#r20261127070301808-d45dd7`，delta 档，无阻断项                                                                                            |

没有跑全仓测试，没有再次尝试监听端口。需指挥从新入口重截 1280×800 亮暗，并核对窄窗、右栏窄列、输入区浮层、设置初始焦点、关闭/返回焦点和实际内容滚动。DOM 回归及成功构建不能替代这一步。

五个 owner 包（voice-input、browser-operation、local-input、image-generation、assistant-channels）本轮也分别执行 `pnpm --filter @topos/plugin-<包名> typecheck` 与 `lint`，共 10 条命令退出码均为 0。
