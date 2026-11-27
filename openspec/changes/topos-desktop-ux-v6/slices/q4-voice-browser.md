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
