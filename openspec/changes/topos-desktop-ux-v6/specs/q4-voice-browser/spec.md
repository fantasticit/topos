# Q4：语音、浏览器操作、媒体与消息渠道

状态：事前功能规格与 UX 初稿，待指挥审阅；不代表产品能力已实现。日期：2026-11-27。

## 1. 范围、依据与交付

本目录覆盖 11 个 G 编号。实现范围为 G09、G41–G43、G45、G51、G52、G54 的浏览器子集、G67 的参考图编辑；G35 通话明确延期，G44 官方托管服务仅冻结未连接契约。桌面自动控制、Android、视频生成、云同步、官方机器人后台均不实现。BYOK 指本机使用用户自己的凭据请求供应商，不建设 Topos 托管服务，也不承诺离线推理。

权威顺序：用户本轮指令 → change design.md 末尾第二阶段裁决及消息渠道入口汇聚裁决 → R0 中性主题 → Cindy 源码机制 → 原型字段。只写本目录；不修改平台、插件、发行清单、依赖或 lockfile；本轮不运行产品测试与构建。按更窄范围要求，回执置于本目录 §15，不另写 slices/q4.md。

源码根目录记为 `C=/tmp/topos-cindy-ux-reference/apps/desktop/src`。下文 C 路径是本次读取的证据，不是 Topos 运行依赖。证据不能证明 Topos 已接线或供应商账号可用。

既有场景关联：24 语音输入、25 快捷键、96 快捷键编辑、141 消息渠道。新增界面用 Q4-V1～V10 标识，不擅自扩充 routes.csv。G09 不把 iframe 预览升级成执行器；“自动操作”原有归档/计划语义保持不变，新执行能力走独立插件设置贡献。

## 2. 共同边界与接口提案

以下全部为待实现提案，除明确标为“既有”者，不得据此宣称公共接口已存在。

- 平台只解释通用贡献、目标票据、授权、取消与结果；供应商、渠道品牌、浏览器后端知识归具体插件。平台包源码、测试、CSS、文档不得点名具体插件。
- 壳只提供通用本机设备与权限端口；host 装配公开端口与贡献，不按插件键分支。CLI 没有桌面端口时明确 unavailable。
- 用户 → 工作区 → 会话 → 运行归属不变。所有异步回调带 requestId、generation；切换用户、工作区、输入目标或插件代次时重新校验，迟到结果不写新目标。
- 设置按 expectedRevision 乐观写入，失败保留草稿；与当前任务无关的偏好不静默改写既有任务。跨插件通过 manifest 依赖和公开 peers，不读对方文件。
- 密钥使用现有凭据/模型绑定资源，只传 credentialRef；不回显明文，不进日志、历史、HTML 初稿或普通 DocStore。插件存储由公开 layout/dataDir 与 storage 提供，仅写自己的命名空间。
- 作业终态只能落定一次；取消后迟到结果只可归入隔离回收，不得交付、重启或重新计费。供应商不支持服务端取消时显示“已停止等待；服务端可能继续处理”，不承诺撤回请求。

### 2.1 与各组交换的形状

```ts
// 提案：中性票据，不包含渠道、供应商或输入方式知识。
type TargetTicket = {
  id: string;
  userId: string;
  workspaceId: string;
  sessionId: string;
  draftRevision: number;
  generation: number;
  expiresAt: number;
};
type OperationReceipt = {
  requestId: string;
  generation: number;
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  resultRef?: string;
  reason?: string;
};
// 提案：壳的临时能力令牌，操作前再核对目标身份与期限。
type LocalTargetLease = {
  id: string;
  deviceRef: string;
  windowRef?: string;
  identityDigest: string;
  expiresAt: number;
};
```

| 接口         | 所属及消费者                          | 操作与不变量                                                                                               |
| ------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 单次输入票据 | Q1 输入 owner；语音、捕获消费者       | issue → commit(ticket,text/attachments) → consumed；消费一次，draftRevision 不符返回 stale；不自动提交任务 |
| 本机设备端口 | Q5 壳；语音、捕获、输入映射消费者     | enumerate、permission、acquire、release；独占资源有租约；失焦/锁屏/进程退出通知消费者                      |
| 外部输入端口 | Q5 壳；听写、人工交接消费者           | inspectTarget → confirm → insert(lease,text)；不读密码值，不将密文交给模型；只向用户确认的字段输入         |
| 通用授权请求 | 既有审批机制 owner；浏览器/外发消费者 | request(scope,operationId) → decision；撤销触发 signal；有目标与动作摘要，批准不是无限期授权               |
| 媒体引用     | Q1 附件 owner；捕获、图像、渠道消费者 | import/readAuthorized/release；所有权固定到用户、工作区、会话；引用计数与作业日志一致                      |
| 渠道提供方   | 既有聚合 owner；4 个具体适配器        | 复用 ConnectorProvider/ConnectorAdapter，能力声明和实际接线一致；详见 §6                                   |
| 伙伴定位     | Q3 owner；渠道消费者                  | resolveLocalConversation(instanceId) → sessionRef；Q4 不复制伙伴身份或另建执行队列                         |
| 远端传输     | Q7 owner                              | readiness 恒未连接，未来需授权/能力协商；本轮禁止发送任何远端控制请求                                      |

票据、媒体引用的最终公共导入路径需 Q1/Q5 汇聚确认。先复用既有契约，确有缺口再增加中性原语；不得因本 spec 直接在平台放入浏览器、ASR 等专用协议。

### 2.2 视觉与可操作性

设置壳侧栏 260px、行高 36px；阅读轨道最大 920px、边距 32px。组标题 16px、行名 13px、说明 12px；组圆角 12px、行内边距 16px。标准控件实现必须使用 antd。离线 HTML 是控件几何/状态初稿，因不新增依赖且不得联网，不载入 antd 运行库，不可把 HTML 控件复制为产品自绘组件。

每张稿默认展示实际未配置状态；`state=main|empty|loading|error` 是设计审阅控制，不是连接模拟。涉及素材和文本时，只显示用户在该 HTML 本地选择或输入的内容。没有样本账号、设备、金额、诊断编号、模型使用量、录音历史或生成图。

三帧：静止控件 → 原控件 loading 且禁止重复提交 → 原位结果或固定标题的详情；状态切换 160ms，详情淡入不做大位移，返回保留来源焦点。减少动态时无过渡；全部实底，减少透明不改变可读性。430/640px 下侧栏转横向、操作换行；键盘 Tab 顺序沿阅读轴，Esc 关闭顶层/取消录音，关闭还焦点。状态以文字表达，颜色仅辅助。

## 3. G09：任务内浏览与登录

> 标注（2026-12-03）：本节已被 change `topos-browser-automation` 取代，对应实现已随旧浏览器插件整包删除；以下为历史记录，不再生效。

**用户价值与证据。** 在任务旁查看当前页面、人工登录并将已确认的目标交给执行器。Cindy：`C/renderer/features/right-sidebar/plugins/web-browser/index.tsx`（WebBrowserState）、`BrowserChrome.tsx`、`BrowserTabBody.tsx`；地址栏、加载/崩溃提示与页面控制分别管理。登录入口/后端健康见 `C/renderer/components/settings/ComputerUseSection.tsx`。

**归属、数据与作用域。** app 通用预览继续只读；新浏览器执行插件拥有可控页面 surface、导航与登录入口。插件记录 `{browserSessionId, workspaceId, taskSessionId, profileRef, pageRef, url, title, generation}`，页面内容和登录凭据不写任务历史；本机 profile 由插件自己的公开数据根管理，Cookie 不跨用户/工作区复制。URL、标题来源于实际浏览器事件，不取模型自报值。

**入口与主态。** 任务工作面由真实 surface 贡献打开“浏览器”；已打开时显示地址、刷新、当前授权和“停止操作”。初态为“尚未打开页面”；只有真实后端就绪才启用“打开浏览器”。人工登录在可见独立窗口完成，不截取密码；完成后用户明确返回并授权当前任务。

**状态、失败、取消、恢复。** empty → opening → loading → manual-login/ready → handoff → operating → ready；任意活动态可 cancelling → cancelled；浏览器退出变 disconnected，加载出错可重试。切任务不迁移授权；导航跨 origin 中止原授权并重新审批。重连只恢复窗口定位，不自动重放动作。缺 G54 后端时保留原只读预览和外部打开路径，不显示“可操作”。

**跨组与验收。** Q1 提供工作面承载与会话票据，Q5 提供窗口聚焦/退出信号。用例：人工登录内容不进事件；任务 A 的迟到页面事件不能更新 B；跨域前等待新授权；关窗口导致进行中动作中止；预览可用不使操作 readiness 为 true；停止后任何点击均不再发给后端。

**实现拆分。** 新包候选 `packages/topos-plugin-browser-operation/src/{plugin,control,settings,browser-session,authorization}.ts`；surface `src/surface/BrowserTask.tsx` 与同目录样式；`test/browser-session.test.ts`、`test/authorization.test.ts`。真实组合通过发行清单贡献；最终包名须守现有命名及依赖门禁，不改 app 注册表点名接线。UX：Q4-V5。

## 4. G35：语音通话（明确延期）

**价值与证据。** 连续交流、插话与任务交接；`C/main/voice-conversation/{service,callCoordinator,realtimeSession,speechQueue,taskBridge}.ts`。已核对 taskBridge 的反向注入调度：沿主任务队列派发，不另建执行器。这套机制不能由输入槽假装替代。

**归属、数据与作用域。** 后续独立通话插件拥有 callId、语音上下文、ASR/TTS、交接关联；Q3 拥有伙伴实例。本轮不新增数据、通话入口、麦克风占用、TTS、声纹或后台调用。未来仅可通过稳定 requestId/任务回执关联，不在平台硬编码通话。

**状态与降级。** 本轮 unavailable(reason=out-of-scope)，用户继续文字对话或单向语音输入；不放可点击但永远不可用的“拨打”按钮。失败/取消/恢复本轮无运行状态；未来需独立 spec，不能隐含重用 G41 的取消语义。

**接口、验收与任务。** 与 Q3 仅保留 §2 OperationReceipt 的方向约定；验收 G41 录音不会启动双向通话或创建另一伙伴主任务。无产品实现文件；范围说明位于本节，UX Q4-V1 仅解释“语音输入只生成草稿”，不新增通话页。

## 5. G41：BYOK 麦克风录音与转写

**用户价值与 Cindy 机制。** 将一段真实录音转换为当前草稿。`C/renderer/components/settings/VoiceInputSection.tsx`（设备、提供方测试、语言与润色）；`C/main/voice-input/LiteLlmTranscriptionProvider.ts`（停止后合并 PCM，封装 WAV，multipart 获取稳定文本）；`ElevenLabsScribeProvider.ts` 是另一条实时适配路线，不是首版要求。`VoiceInputSessionRecorder.ts` 是开发诊断录音，不照搬为产品持久录音。

**归属与单一提供方。** 扩既有语音输入插件。首版提案选择 OpenAI BYOK 文件转写，非实时 ASR；适配器归插件，模型来自绑定的实际档案，不把源码中的 Cindy 网关或示例模型当默认数据。官方文件转写文档确认 `/v1/audio/transcriptions` 的文件请求机制；具体账号可用模型、限制与费用必须在实现时核验，不靠连接测试推断。[OpenAI 文件转写文档](https://developers.openai.com/api/docs/guides/speech-to-text)。该供应商选择待 Q4-01 拍板。

**数据、持久化和作用域。** 在现有 settings `{revision,enabled,language,shortcut}` 兼容增加 `{microphoneId?,bindingRef?,refinement:'off'|'selected-model'}`；录音 `{requestId,ticket,generation,mimeType,byteLength,state}` 在内存/私有临时资源中，终态释放；不默认保留音频。用户设置属用户，设备选择属本机；目标票据属当前会话。润色必须另行选择已有文本模型，默认关闭；失败保留原转写，不阻断回填。

**入口与状态机。** “插件 → 配置 → 语音输入”复用设置贡献及既有输入贡献，不加平台品牌分支。状态分别建模配置 readiness 和一次录音：unconfigured/permission-required/ready；idle → acquiring → recording → stopping → transcribing → review → committed。transcribing 不展示假实时文字。连接测试上传用户明确选定的真实短音频或本次测试录音；只校验鉴权不标“转写已验证”。

**失败、取消、恢复与缺依赖。** 未选模型/无凭据时不请求麦克风。设备拔出释放流并保留可用音频供本次重试；401 引导重配，429 保留结果上下文、用户重试；重试可能计费须明确操作。Esc/取消 abort、停轨、释放资源；取消后不写历史/草稿。目标草稿变化或 IME 合成中不覆盖，转入 review，允许复制或明确插入当前草稿。断电后录音不续跑，残留临时音频启动时清理。OS 权限不可用则保留键盘路径。

**接口和验收。** Q1 的输入票据只消费一次；Q5 的音频端口实际枚举/授权；Q2 模型绑定只读资源复用。用例：真实音频转写并插入但不发送；录音中切任务、改草稿、IME 均不误写；取消与最终响应竞争时不交付；同一设备不能双录；无语音返回未产出而非空成功；润色失败仍可插入原文；从未配置态不能启动录音。

**实现拆分。** `packages/topos-plugin-voice-input/src/{settings,control,readiness,transcription,transcription-adapter,recording-session}.ts`，`src/surface/{VoiceInputSettings,VoiceCapture}.tsx`；对应 `test/{recording-session,transcription-adapter,input-ticket}.test.ts`。壳端只在 Q5 的公开设备端口实现通用音频传输；接口不存在时先补契约，不从插件导入 desktop 内部。UX：Q4-V1、V2。

## 6. G42：全局听写、词典与本机历史

**用户价值与证据。** 在当前应用输入听写结果并重用术语。Cindy `C/main/voice-input/{global,ShortcutHoldPhaseController,VoiceInputDataStore}.ts`、`C/main/app-shortcuts/AppShortcutStore.ts`；词典、历史和设置分离，按住释放与按键激活不能重复启动。

**归属、数据和作用域。** 语音插件拥有 `{entryId,term,replacement?,updatedAt}` 和 `{entryId,createdAt,text,targetLabel?,outcome}`；本机用户级独立文档，经公开数据根持久化。词典只作为实际协议支持的提示，不承诺强制替换；本地精确替换需单独开关且保留原文。首版历史默认关闭，开启后保留最近 100 条文本（产品策略上限，非样本数据），支持逐条与全部删除；不保存音频、密码、窗口内容或跨设备同步。

**入口与状态。** 语音设置内“词典 / 历史”页签，全局快捷键跳“设置 → 快捷键”。快捷键激活 → 锁定前台目标 → recording → transcribing → preview → confirm-insert → inserted/copy-only。首版跨应用回填必须用户确认；不能把突然变化的前台焦点作为目标。静音系统音频属可选能力：有 lease 才设置，释放时只恢复自己改动且未被用户再次改过的值；提示音为本机偏好，不得在录音中污染输入。

**失败/取消/恢复与降级。** 没有辅助权限、目标退出、焦点/身份变化或安全字段时不插入，显示转写文本供复制；显式点击复制才改剪贴板。取消释放按键/设备/静音 lease，不留粘键。休眠/锁屏中断，唤醒不自动录音；历史删除不可被迟到结果复活。词典加载失败仍可普通转写，历史写失败不丢 review 中的文本。

**接口与验收。** Q5 LocalTargetLease 与键盘端口；Q1 仅在目标是本应用草稿时使用 TargetTicket。用例：前台进程被替换后拒绝回填；密码框不注入；两次 keydown 仅一录音；释放发生在授权等待中不误录；清历史后迟到任务不重建已删项；用户手动调音量后清理不覆盖；无权限可复制但不自动粘贴。

**实现拆分。** 语音包 `src/{dictionary,history,dictation-session}.ts`、`src/surface/{VoiceLibrary,DictationReview}.tsx`；`test/{dictation-session,history,dictionary}.test.ts`；Q5 壳实现设备无关的受限文本插入端口。UX：Q4-V2、V3。

## 7. G43：本机自配消息渠道

**用户价值与 Cindy 证据。** 在常用通讯工具里继续本机任务。`C/renderer/components/settings/{TelegramBotSection,DiscordBotSection,DingTalkBotSection}.tsx`；Telegram 是 BYO token 长轮询（TelegramRemoteDevices 注释明确单 token 单轮询者），Discord token 与独立连接状态，钉钉凭据/连接恢复。Slack 官方连接见 HookConnectionsSection，是 OIDC+官方服务，不等同于本机自配；首版 Slack 本机 Socket Mode 方案是 Topos 提案，其 Cindy 自配传输实现本次未确认，不以官方 UI 作实现证据。

**归属与既有接口。** 具体渠道各独立插件，声明依赖既有聚合插件；聚合使用 `packages/topos-plugin-assistant-channels/src/provider.ts` 的 ConnectorProvider 及 `types.ts` 的 ConnectorAdapter：authorize、receive(cursor,signal)、send、close。实例由聚合拥有，不在平台维护品牌列表。既有 media store/documents/documentNamespace 可用，不能自拼用户目录。

**数据和持久化。** 聚合既有 Connection 的 id/provider/revision/workspaceId/assistantId/allowedSenders/allowedGroups/receive/send/sandboxMode，及 Binding、InboxItem、Delivery 沿用。适配器仅保存其协议 cursor、event 去重键与必要投递回执，凭据进入既有 credential owner；不另造一个连接真相。去重键为 connection + 远端事件身份，不能只用显示用户名；收件入队持久化后才推进 cursor。账号/连接/群与工作区隔离，权限收紧立即影响尚未开始的队列。

| 提供方提案 | 用户配置与本机传输                                         | 明确边界                                                             |
| ---------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| Telegram   | Bot token；Bot API 长轮询；发送者/群 allowlist             | 单 token 冲突停止轮询并提示用户在其他实例下线，不自动抢占            |
| Discord    | Bot token；Gateway 接收，REST 发送；需用户开启必要 intents | 不支持的消息内容能力显示不可用，不用空消息新建任务                   |
| 钉钉       | Client ID/Client Secret；Stream 模式接收及对应回复接口     | SDK/协议分发是否可复用待实现核对；无依赖不得假装连接成功             |
| Slack      | Bot token + App token；Socket Mode 接收，Web API 发送      | 与官方托管 OIDC 区分；具体权限、事件与重连协议实施前依据官方文档确认 |

本机运行指连接与凭据由本机管理，真实通讯仍依赖各平台网络/API。四条均需真实账号验收；不把假适配器通过算投递通过。

**入口、状态与失败恢复。** 按汇聚裁决“插件 → 配置 → 消息渠道”，slot=settings、settingsPlacement=plugin，不声明 route/pane。目录只展示实际已装配提供方；初稿中的候选清单明确尚未安装，非宣称可连接。配置页：unconfigured → authorizing → connecting → connected → reconnecting/offline/auth-required/conflict；只有实际鉴权及传输建立才 connected。停止收件不等于删凭据；断开与删除分别操作。授权取消关闭 auth session；退避受取消 signal 约束；网络恢复沿已持久 cursor，不重新派发已入队消息。Delivery uncertain 不盲目重发，人工明确重试；服务端 accepted 也不等于对方已阅读。

**接口与验收。** Q3 提供真实伙伴实例/主会话，缺席时沿既有会话绑定路径；Q1 请求/回答票据必须绑定原 requestId。用例：重复 event 只派发一次；未授权发送者/群不建任务；跨连接同 ID 不串；取消授权后迟到 confirmed 不连接；429 遵循退避；断网重启 cursor 不丢单；uncertain 不自动复制消息；过期回答不回答新问题；附件类型/大小不符拒绝并保持文本路径。

**实现拆分。** 候选新包 `packages/topos-plugin-channel-{telegram,discord,dingtalk,slack}/src/{plugin,provider,adapter,auth,transport,delivery}.ts`，各自 `test/{receive,delivery,authorization}.test.ts`；聚合包仅按共性补 `provider.ts/types.ts`、能力渲染与既有设置 surface，平台零品牌改动。新包/SDK/依赖由指挥统一决定，本轮不创建。UX：Q4-V6、V7。

## 8. G44：官方机器人与服务（未连接）

**价值与机制。** 免建机器人接入。Cindy `C/renderer/components/settings/HookConnectionsSection.tsx` 的 confirmed 绑定、OIDC、授权取消门与解绑；`C/main/host-settings/appSettingsSections.ts` 的 officialHooks 只描述配置，不能证明本机有网关。

**归属、数据、作用域。** 后续官方适配插件+Q7 网关，不归平台品牌分支。本轮只定义 `{availability:'not-connected',reason:'service-not-configured',capabilities:[]}` 的提供方读取结果；不生成绑定码、二维码、账号、设备、外部请求或本地“已绑定”记录。未来认证归用户和连接，撤销须同时清理本机授权与网关状态。

**入口、状态与降级。** 消息渠道页单独一段说明“官方渠道服务未连接”，可转到自配渠道；无连接/登录/启用假按钮。只存在 not-connected，失败/取消/恢复均无活跃流程；未来服务实际装配后另行定义。缺依赖不阻断本机自配。

**跨组、验收与任务。** Q7 拥有身份/网关/解绑协议，Q4 只消费 readiness。用例：打开页面零认证请求，无法误启托管服务；空能力列表不产生渠道任务；G43 仍可配置。文件仅聚合 surface 的可用性说明，具体未来插件不在本轮创建。UX：Q4-V6。

## 9. G45：渠道行为、默认路由与群授权

**价值与源码。** 限制群聊参与、设引用与回应、选择新任务目录/模型。`C/renderer/components/settings/{TelegramBehaviorSettings,ImDefaultSettingsSection,TelegramRemoteDevices}.tsx`：回应 off/minimal/expressive；群引用 off/first/all、私聊 off/first；默认路由只作用后续新会话；远端设备仅能停轮询，不能取/删凭据。

**归属、形状与持久化。** 聚合持有共性的 Connection/Binding 与新任务默认 `{workspaceId,modelProfileId,permissionMode,assistantId?}`；具体渠道持有 `{revision,connectionId,personaRef?,reactions,groupQuote,dmQuote,activationByGroup}`。仅在适配器能力声明支持时呈现选项，不把所有品牌枚举塞入平台。personaRef 是本连接的行为补充，不能修改 Q3 伙伴定义；值为空继承实际默认，不展示虚构人格。

**入口与状态。** 消息渠道 → 某个真实连接 → “新任务默认 / 接收权限 / 回应与引用”分组，页内呈现，不用折叠隐藏重要权限。群从真实发现结果与用户输入标识选择；空 allowlist 默认拒绝。loading → editable → saving → saved/conflict/failed；保存说明“用于新建任务”，旧绑定不静默迁移。

**失败/取消/恢复/降级。** 保存冲突重读并保留差异，不覆盖别人修改；取消不落草稿；断线可改本机偏好但不谎报远端生效。群退出/撤权使待处理任务重新过授权；无群权限时保留私聊。远程设备段恒未连接，不显示虚构设备或远程下线按钮；Q7 后续实现。

**接口与验收。** Q3 伙伴选择/Q2 模型档案为可选公开资源，缺失说明并保留可用默认。用例：默认变更仅影响新任务；明确 mention 才参与默认群；撤销群权限后已排队但未开始消息被拒；reactions unsupported 不调用 API；行为保存失败保留输入；跨连接 persona 不泄漏；无远端能力时不发控制。

**任务文件。** 聚合 `src/{connection-defaults,connection-policy}.ts` 与 `src/surface/ui/ChannelPreferences.tsx`；具体适配器 `src/{behavior,group-policy}.ts`；各自行为用例。能力扩展只加可选字段、保留旧适配器无能力时的文本路径。UX：Q4-V7。

## 10. G51：本机截图、标注、钉图与人工输入交接

**价值与证据。** 把本机屏幕上下文交给任务，并让用户自己完成敏感输入。Cindy `C/main/region-screenshot/{session,pins,compose}.ts`、`C/renderer/features/region-screenshot/{RegionScreenshotOverlay,PinView}.tsx`；`C/main/input-handoff/{types,service,session,qrCode,terminalPrompt}.ts`。输入交接持有 PID/窗口/控件指纹；安全输入不取值，目标移动、锁屏、歧义会拒绝；二维码与终端提示是独立路径，不能把截图附件等同闭环。

**归属与数据。** Q5 壳提供屏幕枚举、捕获、窗口/输入租约；新捕获与人工交接插件拥有业务 UI。截图 `{captureId,ticket,displayRef,rect,scale,mediaRef,annotations}`；pin 仅内存引用，关 pin 释放，首版重启不恢复；标注操作可撤销/重做，最终 flatten 成新素材不覆盖原图。敏感交接 `{requestId,sessionRef,targetLease,purpose,revision,state}` 只保存脱敏回执；密码/一次性码只在壳内存及受限输入端口传递，不写日志、历史或模型事件。二维码原文只本机显示，链接不自动打开。

**入口与状态。** 输入附件菜单“截取屏幕”、快捷键动作；调用前绑定输入票据。idle → permission → selecting → annotating → preview → attached/pinned/exported；Esc 返回/取消。人工交接卡从任务等待请求进入：select-target → inspect → owner-input → confirm → completed；可“在原窗口处理 / 取消请求”。终端仅接收本次受验证进程提出的提示，不监听任意终端输入。

**失败/取消/恢复与缺依赖。** 拒绝屏幕权限则不捕获，提供系统权限位置并保留选文件；多屏缩放按物理像素映射并裁剪边界。切工作区票据失效，预览保留本机素材供用户重新选择；确认前不交给任务。锁屏/目标退出/窗口移动/控件指纹改变立即停止输入，重新选择确认，不自动续跑。二维码无结果返回未识别；终端请求过期只回 cancelled，不填后续请求。系统 API 不支持则说明原因，保留手工在原应用处理路径；不绕过 G54 只做浏览器的裁决加入桌面自动操作。

**接口与验收。** Q5 共同拥有 LocalTargetLease，Q1 媒体导入及输入票据，Q4 插件只消费公开端口。用例：多显示器不同缩放裁剪正确；取消不留下 pin/附件；遮挡/锁屏不误捕获；pin 关闭释放引用；截图 A 不写任务 B；密码不进入任何持久化/事件；二维码不自动导航；终端 PID 链不符拒绝；目标移动后旧 revision 无法输入。权限和本机驱动至少 macOS/Windows 分别验收，不能用 HTML 替代。

**实现拆分。** 新捕获插件候选 `src/{capture-session,annotations,pins}.ts`、`src/surface/{CaptureReview,HandoffReview}.tsx`；交接插件候选 `src/{handoff-session,target-validation,qr-reader,terminal-prompt}.ts`；Q5 `packages/topos-desktop/src-tauri/src/` 内实际模块命名待 owner 确定，不在本 spec 伪造已存在路径。各插件 test 镜像相关状态机。UX：Q4-V8（页签分两个流程，不共用一个状态机）。

## 11. G52：全局快捷键与配件输入

**价值与证据。** 系统动作和配件按键有一致映射。Cindy `C/main/input-devices/{registry,previewLease}.ts`、`C/main/app-shortcuts/AppShortcutStore.ts`、`C/renderer/components/settings/{WorkLouderCodexKeyboardLayout,XboxGamepadLayout,SwitchProGamepadLayout}.tsx`；布局预览租约绑定窗口生命周期，窗口毁坏后释放。

**归属、数据与作用域。** Q5 壳提供中性设备事件和快捷键注册；具体硬件映射归插件。`{revision,deviceFingerprint?,bindings:[{controlRef,actionRef,scope,trigger}]}` 存用户本机配置；actionRef 来自真实动作贡献；不在平台新增设备品牌判断。不承诺硬件 SDK 已分发；无适配器没有虚构设备。

**入口与状态。** 设置 → 快捷键，增加“输入设备”入口到贡献 surface。空列表显示“尚未连接支持的输入设备”；实际枚举后才呈现布局。键位编辑 capture → validating → committing → registered/conflict/permission-required；录入时暂停该窗口动作派发，避免录入按键触发原动作。冲突先显示已有占用，不静默覆盖。

**失败/取消/恢复与降级。** 系统保留键、注册失败恢复旧绑定；Esc 取消录入；设备断开释放按住/预览租约；睡眠/锁屏暂停、唤醒后重枚举，禁止回放积压输入。无驱动/硬件时保留普通键盘与窗口快捷键。配件映射可以先做软件行为用例，未拿到硬件不能宣称实机通过。

**接口与验收。** Q5 的动作目录、设备枚举、锁屏生命周期，语音/捕获插件提供动作贡献。用例：冲突不覆盖旧绑定；重复注册不双触发；窗口退出释放 preview；断线期间无动作；不可用动作不残留可执行映射；不按设备显示名推断身份；同一按键事件按作用域只派发一次。

**实现拆分。** Q5 中性快捷键端口；新设备映射插件 `src/{mapping-store,mapping-runtime,preview-lease}.ts` 与 `src/surface/InputDevices.tsx`；`test/{mapping-runtime,preview-lease}.test.ts`。动作来源缺席时仅禁用该项。UX：Q4-V9。

## 12. G54：独立浏览器操作、单次授权与取消

> 标注（2026-12-03）：本节已被 change `topos-browser-automation` 取代，对应实现已随旧浏览器插件整包删除；以下为历史记录，不再生效。

**价值与机制。** Agent 对用户看得见的浏览器执行真实导航/读取/点击。Cindy `C/renderer/components/settings/{ComputerUseSection,BrowserBackendSubsection,BrowserRealProfileSubsection}.tsx` 有内置/独立/用户浏览器及健康恢复；real profile 是复制登录态的单独同意，不是普通“启用”的附带行为。

**首版决策与归属。** 独立新执行插件，复用 G09 包 owner；推荐仅独立本机 Chromium 专用 profile，不复制用户 profile，不首发扩展后端或嵌入 webview 控制。后两项作为未来 backend 能力接口，首版不渲染假可选项。该取舍需 Q4-02 确认。驱动使用已有可用依赖优先；若无可用驱动，实施须由指挥统一处理依赖，不自改 lockfile。协议/浏览器安装包和许可未确认，不承诺已可分发。

**数据、作用域与入口。** 插件设置 `{revision,enabled,backendRef,profileRef}`；运行 lease `{grantId,userId,workspaceId,sessionId,runId,pageRef,origins,actions,expiresAt,generation}`。授权存在内存，不跨运行/重启保存；审计保存动作类型、目标 origin、结果与取消，不保存密码、Cookie、完整表单值。入口“插件 → 配置 → 浏览器操作”，当前任务页内审批；配置启用只决定是否贡献工具，不等于批准一次操作。

**状态与取消。** readiness=disabled/missing-browser/starting/ready/disconnected；执行 idle → awaiting-consent → running → completed/failed；取消 awaiting/running → cancelling → cancelled；超时/崩溃 → interrupted。审批列出真实 origin、当前任务、允许动作和有效期；默认仅本次运行，导航跨 origin、文件上传/下载、对外提交等扩张范围重新询问。用户随时“停止操作”，先撤销 lease、abort 命令队列、停止新事件，再关闭/隔离受控页面；已发生的外站写入无法回滚。手动接管先停自动动作，用户“继续”要重新授权。

**缺依赖与恢复。** 未安装浏览器显示实际探测结果，不自动下载；从安装位置手选后重查。浏览器崩溃/权限撤销/锁屏释放授权，重开需再次审批，不重放上次点击。平台只提供现有通用授权及进程/设备端口，具体动作、驱动与健康归插件。没有该插件时通用运行时和只读预览仍成立。

**跨组与验收。** 与 G09 共用唯一 BrowserSession，不复制目标真相；Q5 负责本机进程/窗口生命周期，Q1 负责运行取消传播。用例：未批准无任何后端动作；批准 A 不能操作 B；跨域和扩张动作等待重新批准；用户停止后排队命令全部被拒；手动接管期间无后台点击；浏览器崩溃不自动恢复写操作；只有真实页面操作结果算验收，健康接口不算。CLI 无端口正确降级。

**实现拆分。** G09 新包增加 `src/{backend,command-queue,grant-lease,operation-log}.ts`、`src/surface/BrowserOperationSettings.tsx`；`test/{command-queue,grant-lease,cancellation}.test.ts`；manifest/发行清单汇聚统一接入。需实际浏览器集成验证、取消竞态变异检验；本轮不运行。UX：Q4-V4、V5。

## 13. G67：BYOK 参考图编辑（无视频）

**价值与证据。** 基于用户授权的图片修改并保留来源。Cindy `C/main/cindy-media/{mediaCapabilities,providerMediaRuntime}.ts`：image.edit 必须 text+image 输入和 image 输出，readiness 与真正 invoke 分离，imagePaths 与 signal 入运行；`C/renderer/components/chat/ChatImageView.tsx` 是媒体查看入口，不等于编辑执行成功。Topos `packages/topos-plugin-image-generation/src/types.ts` 现只有 prompt/size，不能通过“已有生图”推断参考图可用。

**归属和提供方。** 扩既有图像生成插件，不在 app/host 写模型或插件分支。首版提案选择 OpenAI BYOK Image API 文件编辑，单参考图、单结果，不提供蒙版、批量或视频；参数模型来自实际绑定且须有编辑能力。`POST /images/edits` 的文件/文本机制见[官方编辑接口](https://developers.openai.com/api/reference/resources/images/methods/edit)，账号能否调用仍需真实验证。具体模型不固化原型示例；候选提供方待 Q4-01 确认。

**形状与持久化。** 新增 `ImageEditInput={prompt,reference:{mediaRef,digest,mediaType},size?}` 和包内 `edit(input)` 端口，不破坏既有 generate。作业日志 `{operationId,userId,workspaceId,sessionId,bindingRevision,inputDigest,promptDigest,state,resultRef?,retryOf?}` 持久化在插件自己的数据根；引用素材经公开媒体读取授权。源图永不覆盖，结果作为新附件/制品；实际媒体类型由字节校验，不信扩展名。密钥只在适配器端解析，URL 不携密钥写回事件。

**入口与状态。** 真实图片附件/查看器通过插件贡献“编辑图片”，或输入附件菜单打开编辑 surface；无能力不出现平台统一占位。empty → validating → ready → authorizing-upload → uploading → processing → importing → completed；失败/未产出/取消各独立。预览源图，填写修改要求，显示实际模型来源，发送前明确“参考图将发送至所选服务”，用户确认后调用。无模型时按钮禁用且可去配置；本稿用户本地选图不触发网络。

**失败/取消/恢复与降级。** 首版使用真实字节 multipart 上传，不依赖供应商拉取本机/私网 URL；若以后提供方只能拉 URL，必须新增供应商可达性验收，本机签名下载成功不算。校验尺寸、解码、MIME、文件限额；具体限额从适配器能力得出，不抄样本。上传前绑定 revision 与素材授权复验。401/超时保留源图/要求，retry 必须新 operationId 并显式提示可能再次计费；不得自动重复 POST。取消本地等待与服务端取消能力分开显示，迟到结果不得交付。重启进行中作业标 interrupted；供应商无查询凭据时不伪造恢复进度。媒体导入失败保留私有暂存并允许重新导入、不重新生成；取消/删除后清理无引用暂存。

**接口与行为验收。** Q1 公开媒体授权与附件/制品导入，Q2 绑定快照，Q5 暂存生命周期。用例：实际上传参考图字节与授权 digest 一致；没有参考图拒绝 edit；越用户/工作区引用拒绝；重复点击仅一次 POST；取消后不产生附件；供应商空响应未产出；导入失败重试不再请求生成；重启不重计费；源图 hash 不变；仅 preview/下载通过不算生成验收。真实 BYOK 出图、取消/迟到处理和结果字节一致分别验收。

**实现拆分。** 图像包 `src/{types,model-adapter,edit,edit-job-store,edit-delivery}.ts`、`src/surface/ImageEdit.tsx`；`test/{edit,edit-job-store,edit-delivery}.test.ts`。公共贡献按既有工具/surface API 装配，不在平台写特殊图片编辑路由。UX：Q4-V10。

## 14. 实施顺序与验收门

1. 指挥审阅本 spec 与 10 张 HTML，裁决 Q4-01/02/03；将最终接口合并给 Q1/Q3/Q5/Q7。确认之前不改产品代码。
2. 锁定 Q1 输入/媒体票据、Q5 原生权限/租约，再做语音提供方与浏览器适配器的包内状态机。渠道适配器可独立推进，原有契约不足时只增共性可选字段。
3. 各功能先 Red→Green，再 Wire 到真实贡献/设置/输入入口；平台包无品牌分支。核心状态机与取消竞态做变异检验，断言真实副作用数量/目标/归属，不断言文案、CSS 或颜色。
4. 按功能仅跑修改包相关 Vitest、typecheck/lint；界面按亮暗、430/640/1280px、空/加载/失败、键盘与减少动态/透明核对。不得由某一切片跑全仓测试。
5. 真机：macOS/Windows 麦克风权限/拔出、锁屏、全局按键、跨应用焦点、截图多屏缩放、钉图、浏览器进程崩溃与取消；四渠道真实收发/重复消息/权限撤销；ASR 真实音频；编辑真实参考图与结果。不具备账号/硬件时明确未验证，不用假提供方替代验收。

## 15. 本轮设计回执

- 场景：对照 24/25/96/141 的设计来源；新增 Q4-V1～V10 为事前 HTML，不代表现有场景产品验收完成。
- 交付：11 个功能编号的范围/机制/归属/形状/状态/降级/验收/任务拆分；10 张可亮暗切换初稿；3 项待裁决见 open-questions.md。
- 公共接口：仅提出 TargetTicket、OperationReceipt、LocalTargetLease 及媒体/设备操作方向；复用现有 ConnectorProvider/ConnectorAdapter。未修改任何已导出公共接口。
- 本轮不跑产品测试、构建或供应商调用；按任务只核对文档、HTML 本地完整性与范围，并执行一次 Sumi 检查。实际命令/结果与浏览器预览限制记录在 ux/index.md 末尾。
- 参考截图仅有 Cindy 消息渠道、快捷键等暗色实机图；语音、浏览器、捕获、编辑没有对应 Cindy 截图，不冒称逐像素对照，机制以所列源码为准。
