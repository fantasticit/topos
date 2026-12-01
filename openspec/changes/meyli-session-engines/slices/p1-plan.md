# P1 实现方案：引擎入口（模型优先下拉、整会话持有、四档权限、删除 @ 派发）

2026-12-01 · 诊断/设计代理 · 只读调查 + 方案，不改产品代码、不提交。路径一律相对仓库根。
依据：`specs/engine/boundary.md`（含补充裁决与 P0-C 裁决）、`approval.md` 末尾「用户审批结果」、`design.md` §3–§4、`tasks.md` P1、`research/plan.md` 修订裁决、`research/verification.md`（V01–V12 状态）、`research/cindy-cli-dispatch.md`、`slices/p0a.md`、`slices/p0c-diagnosis.md`、获批初稿 S01/S02/S10/S13（另参照 S06 看恢复态在引擎会话里的位置）。
基线：工作区 `codex-ux6-engine` 当前树。P0-C 正在同一棵树上实现（core 次版本 7、`executor` 字段、work `performer`），本方案以 P0-C 合入为前提，下文标「P0-C」处表示依赖它的结果。

---

## 0. 先读这一段

**P1 的本质是在平台上补一条「模型行 → 插件整会话持有」的中性通道，再把插件现有的「固定引擎会话」接到这条通道上。** 平台里已经有三块现成的积木：下拉的来源分组与来源图标（`ComposerModel`）、会话输入认领与整会话归属（`claim` + `holdSession` + 日志归属事实）、插件自己的固定引擎会话与按档位的参数映射（`bound-session.ts`、`ExternalAccess`）。缺的是把它们连起来的四样东西：

1. **插件贡献模型行的声明与列表**：今天下拉里的行只来自用户配置的模型档案（`model.list`），插件无法贡献「带执行引擎的模型行」。
2. **一种新的模型选择**：今天 `ModelSelection` 只有 `profile | group`，宿主对第三种直接报「模型选择类型无效」（`packages/topos-host/src/session-submit-rpc.ts:13-15`）。
3. **「交给指定插件、否则拒收」的提交约束**：今天的认领是「谁认领都行，没人认领就交主模型」，选了引擎行却无人认领时会静默落到主模型——违反「不静默互换」。
4. **被持有会话里模型与权限控件不再收起**：今天会话一旦有归属插件，模型菜单与权限按钮整体不渲染（`AppComposer.tsx:456-457`、`:1038`、`:1098-1100`；`ComposerFooter.tsx` 的 `external`），而获批的 S01/S02/S13 在引擎会话里都保留了它们；P0-A 的 N16「选择其他模型」也正因此至今不出现。

另有两处**会直接卡住第一次使用**的现状事实，需要用户裁决（§8）：程序未授权时插件列不出任何模型行（先有鸡还是先有蛋）；会话归属事实「一经写定不转让」，选了引擎的会话在 P4 之前回不到主模型。

切片：P1-a 契约 → {P1-b 宿主、P1-c 下拉、P1-d 权限、P1-e 插件} 可并行 → P1-f 恢复行接线 → P1-g 删除 @ 派发（原子收口）→ P1-h 合并验收。平台切片在没有插件声明时不改变任何现有行为，可以先合入（详见 §6）。

---

## 1. 现状核对（文件:行）

### 1.1 模型下拉：来源分组、来源图标、触发器

| 事实                                                                                                                                 | 位置                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 平台通用下拉组件，属性含 `groups`（模型组）、`renderSourceIcon(channelId)`、`sourceOrder`、`hiddenProfileIds`、`bindOpen`（P0-A 加） | `packages/topos-ui/src/features/models/ui/ComposerModel.tsx:20-45`                                 |
| 「模型组」只在 `onChange` 存在且筛选为「全部」时出现，是用户配置的组，不是来源分组                                                   | 同文件 `:87-108`、`:213-239`                                                                       |
| **来源分组按 `channelId` 归并**，组头 = `renderSourceIcon(channelId)` + `channelDisplayName`                                         | 同文件 `:241-247`                                                                                  |
| 模型行：名字 + `composerCapabilityLabel` 小字 + 选中勾；**行上没有任何可挂引擎标识的位置**                                           | 同文件 `:248-282`                                                                                  |
| 触发器图标写死 `Bot`（菜单可用与不可用两态都是）                                                                                     | 同文件 `:118`、`:305`                                                                              |
| app 薄封装：`renderSourceIcon` 走 `ProviderSourceLogo`（按连接的 `provider.kind` 取供应商标），模型组与选择来自 `useTaskModelScope`  | `packages/topos-app/src/features/models/ui/ComposerModel.tsx:12-71`；`ProviderSourceLogo.tsx:6-24` |
| 输入区两处挂载：正常输入（`:1039`）与待答应答（`:1179`），都包在 `NativeControls` 里                                                 | `packages/topos-app/src/features/conversation/ui/composer/AppComposer.tsx:1038-1051`、`:1178-1191` |
| 选择只记在内存，键为 `[workspaceId, sessionId]`，换连接即丢；宿主重启后打开旧会话，触发器回落到全局默认模型                          | `packages/topos-app/src/features/models/application/task-model-choice.ts:27-39`、`:58-80`          |
| 提交：`modelSelection` 或旧字段 `modelProfileId`，另带 `sandboxMode` 与 `annotations`                                                | `packages/topos-app/src/features/conversation/data/session-commands.ts:17-50`                      |
| 第三方插件（自动化）也直接用平台 `ComposerModel`                                                                                     | `packages/topos-plugin-automation/src/surface/ui/AutomationCompose.tsx:183`                        |

**结论**：组头图标通道可直接复用（引擎模型的来源是 OpenAI / Anthropic 这类模型供应商，平台已有供应商标）；**行右侧的引擎图标与名称（M01）和触发器引擎图标（M02）在平台组件里都没有位置，需要新增中性插槽**。

### 1.2 模型目录来源

| 事实                                                                                                                                           | 位置                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 下拉的 `models` 来自宿主 `model.list`，即用户在「模型设置」里配置的档案（DocStore），不来自插件                                                | `packages/topos-app/src/app/composition/app-flows.ts:324`、`host-commands.ts:110`；`packages/topos-host/src/model-rpc.ts:383`、`model-doc.ts:64`                                                |
| 已有插件声明 `modelProviders`（`detect / listModels` 等 control），但它的产物是**写进用户模型档案的、走主模型 transport 的连接**，不是会话引擎 | `packages/topos-plugin-contract/src/model-provider-declaration.ts:3-23`；`packages/topos-host/src/model-provider-rpc.ts:16-38`；唯一使用者 `packages/topos-plugin-local-inference/package.json` |
| 清单贡献键白名单（新增键须进这里，并按协议次版本门控）                                                                                         | `packages/topos-plugin-contract/src/manifest.ts:59-96`、`:150-205`                                                                                                                              |
| 插件协议次版本现状：随仓最高 1.12（`conversationMenu`）；本插件清单仍是 1.10                                                                   | `manifest.ts:179`；`packages/topos-plugin-external-agent/package.json` `toposPlugin.protocol`                                                                                                   |

**结论**：`modelProviders` 语义是「替用户配置主模型来源」，不能挪用为会话引擎；需要独立的 `sessionEngines` 声明（`design.md` §3.1 已说明这是拟议名，非冻结字段）。

### 1.3 本机文本模型路径（local-client）——必须与引擎区分

| 事实                                                                             | 位置                                                                                                                           |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 平台共享库里写死两家本机客户端名单（既有治理债务，名单含两款程序的标识与显示名） | `packages/topos-model-catalog/src/local-model-process.ts:8-16`                                                                 |
| 宿主按名单解析本机客户端，`local-client` 协议只供桌面对话，禁后台                | `packages/topos-host/src/local-model-provider.ts:17-45`                                                                        |
| `local-client` 是模型连接的协议之一，走主模型 run-driver，纯文本、每轮重放       | `packages/topos-core/src/composition/model-profiles.ts:23`、`:199`；`packages/topos-host/src/run-driver.ts:372`、`:537`        |
| 下拉里它以用户配置的连接组出现（与 API 连接同形）                                | `packages/topos-ui/src/platform/host/contracts/model-listings.ts:118-126`（`protocol: 'openai-compatible' \| 'local-client'`） |

**结论**：local-client 行是「主模型 + 本机文本客户端」，引擎行是「插件整会话持有」。二者同名模型可能同时出现在下拉里（例如同一个模型标识）。**P1 不改 local-client 的任何语义**（`design.md` §3.2、`proposal.md`），但必须保证：两类行的选择身份不同（档案 id vs 引擎引用），宿主不在两者之间回落；引擎行没被认领时报错，不改走 local-client 或 API。

### 1.4 会话输入认领与整会话持有

| 事实                                                                                                                                                | 位置                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 认领契约：`unclaimed / claimed(start, abandon, holdSession?) / queued(state)`；`annotation` 只交给键名对应的插件                                    | `packages/topos-plugin-node-api/src/session-input.ts:23-75`                                            |
| 会话控制端口：`ask` 只接 `InputRequest`（P3 才扩权限请求）                                                                                          | 同文件 `:150-178`                                                                                      |
| 宿主认领落点：先读日志归属事实；有归属而归属插件不在场即拒（`SESSION_HOLDER_UNAVAILABLE`）；**无归属时谁都可以认领，没人认领返回 false → 交主模型** | `packages/topos-host/src/session-input-claim.ts:98-200`（`:110-116`、`:146-157`）                      |
| `holdSession` 时先写归属事实再 `start`                                                                                                              | 同文件 `:164-168`                                                                                      |
| 运行时逐个问已启用插件；`heldBy` 只在已有归属时限制被问者                                                                                           | `packages/topos-plugin-runtime/src/session-inputs.ts:158-214`（`:165-167`）                            |
| **归属事实「一经写定不转让，后写的一律不算」**，没有释放原语                                                                                        | `packages/topos-core/src/session/session-holder.ts:28-43`                                              |
| 提交入口只认 `modelSelection.kind ∈ {profile, group}`                                                                                               | `packages/topos-host/src/session-submit-rpc.ts:12-42`                                                  |
| `session.submit` 不带 `sandboxMode` 时宿主缺省为 `danger-full-access`                                                                               | `packages/topos-host/src/control.ts:587`                                                               |
| 插件认领：有绑定走固定引擎会话，否则只认 `@agent{…}` 首部地址                                                                                       | `packages/topos-plugin-external-agent/src/node/session-input/index.ts:85-93`                           |
| 固定引擎会话认领时返回 `holdSession: true`（召唤来的绑定除外）                                                                                      | `packages/topos-plugin-external-agent/src/node/session-input/bound-session.ts:197-210`                 |
| 绑定只能落在**日志为空**的会话上（`records.length > 0` 即拒），且绑定后「不能替换」引擎与目录                                                       | `packages/topos-plugin-external-agent/src/node/session-bind.ts:61-65`；`src/session-binding.ts:93-125` |
| 现有绑定入口只有控制方法 `external-agent.session.bind`（同伴插件 / 召唤），没有用户界面入口                                                         | `packages/topos-plugin-external-agent/src/session-bind-control.ts:11-60`                               |

**结论**：claim / holdSession 原语已在，P1 不需要新的会话调度器；需要补的是「指定认领者」约束和插件侧「首句即绑定」。`session-bind.ts:61` 的空会话判据在「首句认领时才绑定」场景下可能误判（新会话可能已有 `session.started` 记录，宿主的空会话判据见 `packages/topos-host/src/session-empty.ts:18-34`，它按 `user.message` 判断），实现时须先写红用例确认。

### 1.5 被持有会话里输入区的收起逻辑

| 事实                                                                             | 位置                                                                                                        |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `addressed = recipient !== undefined \|\| address.holder !== undefined`          | `AppComposer.tsx:456`                                                                                       |
| `composerModelGate(…, addressed, …)` 的 `external` 即 `addressed`                | `composer-model-readiness.ts:25-39`                                                                         |
| `NativeControls external` 为真时模型菜单整个不渲染                               | `AppComposer.tsx:1038`、`:1098-1100`、`:1178`                                                               |
| `ComposerFooter external` 为真时权限按钮不渲染（注释：交给插件时沙箱档位不适用） | `ComposerFooter.tsx:27-43`；调用处 `AppComposer.tsx:1014`、`:1167`                                          |
| 插件附加区可见性：`addressed` 看收件人或归属，`held` 只看归属                    | `composer-address.tsx:60-73`                                                                                |
| `composer.draft` 答复：`addressed / recipient / modelMenu`                       | `composer-address.tsx:51-58`；契约 `packages/topos-plugin-contract/src/surface-bridge.ts:16-20`、`:154-175` |

**结论**：P1 要让「归属插件声明了会话引擎、且这条会话是模型优先绑定」时输入区不收起，同时**不改变**召唤、同伴绑定等既有持有会话的样子（它们仍收起控件、显示身份带）。判据必须来自会话事实，不能按插件分支。

### 1.6 权限控件与 approvalMode

| 事实                                                                                                                     | 位置                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 盾形按钮 + 浮层，三档 `read-only / workspace-write / danger-full-access`；危险档两段确认，确认按钮「了解风险，关闭沙箱」 | `packages/topos-app/src/features/conversation/ui/composer/ComposerPermission.tsx:28-112`                                     |
| 浮层顶部说明两句：危险档说明 / 「当前操作在安全沙箱约束内执行，超出范围时将请求授权。」                                  | 同文件 `:115-120`                                                                                                            |
| 档名全仓唯一一张表：只读 / 可写入工作区 / 完全访问（注释说明为什么不叫「仅工作区」）                                     | `packages/topos-ui/src/shared/lib/sandbox-labels.ts:36-49`                                                                   |
| 档位枚举                                                                                                                 | `packages/topos-ui/src/shared/lib/slash.ts:162-163`                                                                          |
| `approvalMode`（standard / strict / autonomous）是宿主审批策略，只出现在权限请求帧与审批卡上，P1 不碰                    | `packages/topos-core/src/protocol/requests.ts:260-261`；`packages/topos-core/src/security/approval-authorization.ts:247-248` |

**结论**：S02/S10 获批的是在**同一个控件**里换成四档名称并加「自动」行。现有危险档确认、说明句与按钮都沿用。注意 S10 初稿里档名是「完全放行」、说明句仍是既有的「完全访问会让命令绕过沙箱…」——这是获批原样，实现照做，但两词并列（见 §8 D7）。

### 1.7 插件侧权限映射（P1 可直接复用）

| 事实                                                                                                                             | 位置                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 插件已有三档 `ExternalAccess.level: read-only / workspace-write / full`                                                          | `packages/topos-plugin-external-agent/src/ports.ts:23-49`                           |
| Codex：`sandbox` 按档位，`approvalPolicy: 'never'`（越界即沙箱拒绝，不弹）                                                       | `src/providers/codex.ts:27-37`、`:77-87`                                            |
| Claude：`--permission-mode` 按档位（`dontAsk / acceptEdits / bypassPermissions`），`--permission-prompts none`（会弹窗的一律拒） | `src/providers/arguments.ts:4-47`                                                   |
| 未给档位即最宽（`full`）——旧 @ 路径与固定引擎会话今天都是最宽档                                                                  | `codex.ts:34`、`arguments.ts:44-46`                                                 |
| 运行授权允许尾随参数（`allowTrailing: true`，上限 100 个 / 16 KiB），加 `--permission-mode auto` 等不需要改清单前缀              | `package.json` `runtime.nativeCapabilities[1]`（requestId `external-task-runtime`） |

**结论**：P1「越界请求一律拒绝、不声称人工审批」的要求，与现有「`never` / `prompts none`」语义一致，P1 只需把**档位来源**从「缺省最宽」改成「用户选的四档」，并补「自动」档的两家原生参数。不能走旧缺省最宽（`tasks.md` P1 第 5 条）。

### 1.8 程序授权与任务授权：两层，粒度都不是「引擎 × 工作区 × 权限档」

| 层             | 事实                                                                                                                                                                                                           | 位置                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宿主程序授权   | 授权键 = 插件 id + 插件包摘要 + requestId + executableId；记录可执行文件路径与 sha256 和清单权限（参数前缀、cwd 种类、网络）。**无工作区、无权限档维度**；插件包摘要变化即全部重授                             | `packages/topos-plugin-node-api/src/node/process-policy.ts:58-60`；`process-policy-broker.ts:21-33`；`packages/topos-host/src/process-grant-rpc.ts:16-36`、`:79-118` |
| 两份清单请求   | 检查：`--version / auth status --json / app-server --help / app-server / --help`，不许尾随，cwd 用户主目录，不联网；运行：codex `app-server`、claude `-p --output-format stream-json` 加尾随，cwd 工作区，联网 | `packages/topos-plugin-external-agent/package.json` `runtime.nativeCapabilities`                                                                                     |
| 插件任务授权卡 | 固定引擎会话每个任务问一次（「授权外部任务 … 授权仅在当前宿主生命周期内对本任务有效」），选项「暂不执行 / 授权并执行」；@ 直发路径不问，视用户的 @ 为授权                                                      | `packages/topos-plugin-external-agent/src/authorization.ts:4-72`；`bound-session.ts:183-189`                                                                         |

**结论**：「引擎 × 工作区 × 权限档一次」只能在插件里实现（插件私有数据），宿主程序授权保持现状作为下层门槛。现有任务授权卡的正文写的是「完全访问…本应用不逐项审批内部调用」，与四档语义不符（§8 D4）。

### 1.9 @ 派发入口及其依赖（D01 删什么、留什么）

| 部件                                                                                          | 位置                                                                                                                              | P1 处置                                                                  |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 清单 `mentionSources: local-runtimes`（`insert: recipient`），全仓唯一的收件人型提及来源      | `package.json` `declares.mentionSources`；`packages/topos-plugin-contract/src/mention-source-declaration.ts:81-99`                | 删声明                                                                   |
| 候选列表 control `external-agent.mentions.list`                                               | `src/control.ts:21`、`:110-112`                                                                                                   | 删                                                                       |
| 认领里的 `@agent{…}` 首部解析                                                                 | `src/conversation.ts:13-24`；`src/node/session-input/index.ts:91-92`                                                              | 删新输入路径（旧格式处理见 §5、§8 D3）                                   |
| 收件人目录与授权行里的收件人逻辑                                                              | `src/surface/composer/RecipientDirectory.tsx`、`recipients.ts`、`ExternalGrantRow.tsx:193`、`src/surface/entries/grant.tsx:22-68` | 授权行改为跟随引擎选择（P1-f），收件人目录随入口删除                     |
| `directMessageAuthorizer`（@ 直发视为已授权）                                                 | `src/authorization.ts:56-72`；`src/node/session-input/conversation.ts`                                                            | 随入口删除                                                               |
| **保留**：对话任务提交器 `createConversationSubmitter`，被消息工具交接与团队成员执行使用      | `src/conversation-messaging.ts:44`、`src/node/host-runtime.ts:188`、`src/member-runtime.ts:88`                                    | 不动                                                                     |
| **保留**：输入转换 `external-agent-mention`（把 `@agent{}` / `@expert{}` 改写成给人读的标签） | `src/input-transform.ts:1-10`；`src/plugin.ts:89`                                                                                 | 不动                                                                     |
| **保留**：历史可读——委派子会话、本轮脚注卡、任务详情、交接记录                                | `src/node/session-input/index.ts:45-76`；surface `turn-footer`、`task-details`                                                    | 不动                                                                     |
| 平台侧收件人机制（`recipientOf`、`ComposerRecipientFact`、`annotationsFor`）                  | `packages/topos-app/src/shared/lib/recipient.ts:7-21`；`composer-address.tsx:15-87`                                               | 平台通用机制，不点名插件，P1 不删（删除后零使用者属另一件事，见 §8 D10） |

### 1.10 P0-A 恢复行目前的触发条件

- 授权行只在草稿有收件人时渲染：`if (draft.recipient === null) return null;`（`src/surface/entries/grant.tsx:65-67`），检查结论按收件人档案 id 取（`use-grant-catalog.ts:27`、`:75-80`）。
- N16 只在 `modelMenu` 为真时出现，而今天收件人一出现模型菜单就被收起（`slices/p0a.md` §2「差异一」）。

**结论**：D01 删掉收件人之后，恢复行就没有触发条件了。P1 必须同一批把触发改为「当前选中的是本插件的引擎行，或本会话由本插件以模型优先方式持有」，否则 P0-A 的四类恢复会整体失联（这是 Wire 硬要求，不是可选项）。

### 1.11 会话附加区（与获批初稿对照）

- 被持有会话今天还有两块插件附加区：顶部身份带（「继续外部会话 / 执行中，可追加指令」，`src/surface/entries/identity.tsx:19-32`）与工具条执行目录浮层（`src/surface/entries/directory.tsx:16-40`）。
- 获批 S13（引擎会话）与 S01/S02 的输入区里**两者都没有**，且模型、权限、工作区控件都在。按获批初稿，模型优先绑定的会话不显示这两块；召唤/同伴绑定的旧会话不变。仍列入 §8 D6 请用户确认，避免把「图上没有」误读成「批准删除」。

---

## 2. 分层设计

### 2.1 平台中性原语（只写机制，不写清单）

所有名称为建议名，评审时可改；平台包、测试、注释不得出现任何插件标识、品牌名或领域词，夹具一律「示例插件甲 / 乙」「示例引擎甲 / 乙」。

**(1) 清单声明 `declares.sessionEngines`（插件协议次版本 1.13）**

```
sessionEngines: [{
  id: string,                 // 插件内唯一
  title: string,              // 引擎显示名（N01/N02 由插件在这里给出）
  brandIcon: string,          // 指向本插件 declares.brandIcons 的种子
  models: string,             // 列模型的 control 方法，须已在 declares.controls 登记
  permissionLevels: ('read-only' | 'ask-outside' | 'native-auto' | 'full')[]  // 静态上限
}]
```

- 解析放 `packages/topos-plugin-contract/src/session-engine-declaration.ts`（新文件），进 `manifest.ts` 的 `CONTRIBUTION_KEYS`，`assertProtocolCoversDeclares` 加 1.13 门槛；`brandIcon` 必须命中同一清单的 `brandIcons`，`models` 必须在 `controls` 里。
- 无插件声明时：平台行为与今天完全相同（下拉、权限、提交一字不变）。

**(2) 列表 RPC `session.engines.list`（宿主）**

- 宿主遍历已启用、声明了 `sessionEngines` 的插件，调其 `models` control（入参 `{ workspaceId }`），校验每行：`ref`（插件自有不透明串）、`displayName`、`sourceId` 与 `sourceTitle`（来源分组，如模型供应商）、`sourceKind?`（供应商标种子，平台已有供应商标）、`capabilities?`（沿用 `ListedModel` 的模态/思考形状，缺省未知）、`ready`（可执行性，配合恢复行），以及每行实际可用的 `permissionLevels`（静态上限的子集，按版本与能力探测结果收窄）。
- 每行由宿主加上 `owner: pluginId` 与 `engineId`；插件不得自报 owner。单个插件列表失败只让该插件的行缺席并带回稳定错误码，不影响其他行和主模型列表。
- 只在桌面组合根接；命令行没有模型菜单，不接（两个组合根装配本来不同）。

**(3) 模型选择第三种：`{ kind: 'engine'; owner: string; engineId: string; ref: string }`**

- 类型在 `packages/topos-ui/src/features/models/model/model-selection.ts`；宿主 `session-submit-rpc.ts` 接受并校验（owner 已启用且声明了该 engineId；`ref` 原样转交，不解析）。
- 与 `modelProfileId / thinkingValue / group` 互斥；带 `engine` 选择时宿主**不解析主模型档案**。

**(4) 指定认领者 + 失败即拒（核心不变量）**

- `claimSessionInput` 收到 `engine` 选择时：只问 owner（与 `heldBy` 同一机制，`session-inputs.ts:165`），把选择以中性字段交给它：`PluginSessionInput.engine = { engineId, ref, permission }`；owner 未认领、不在场或认领抛错 → 抛新码 `SESSION_ENGINE_UNCLAIMED`（只回码与插件标识，文案由两端按既有「归属插件缺席」处理方式解析），**绝不交主模型、不交 local-client**。
- 选择同时经现有附注通道交给 owner 也可以，但附注是「平台不读内容」的，宿主据它无法做失败即拒，所以失败即拒的判据必须是 `modelSelection` 这一格（这是对 plan「写入 session.submit 注解」的落地方式：附注仍可带插件私有内容，选择身份走 `modelSelection`）。
- 已有归属且归属插件不是 owner → 拒（跨插件换持有者属 P4）。

**(5) 权限档位传给认领者**

- 四档是平台通用词（只读 / 越界询问 / 自动 / 完全放行），平台拥有档名与说明（N03–N06 不含任何插件名）。`native-auto` 的含义是「执行方自带的自动审查」，没装任何插件也成立；平台没有自建的自动档，主模型不提供这一档。
- `session.submit` 的 `sandboxMode` 在引擎选择下改为传 `permission`（四档之一）；宿主校验它属于该行的 `permissionLevels`，不属于即拒，不降级、不升级。
- 主模型那一路的三档与 `sandboxMode` 语义完全不变（见 §8 D1：主模型菜单是否也改名）。

**(6) 会话展示：模型优先绑定的事实**

- `PluginSessionPresentation` 新增 `engineBinding?: { owner 由平台补; engineId; ref; label; permission }`（插件投影，只有模型优先绑定的会话才投）。用途两个真实消费者：①打开会话时把下拉选择与权限档恢复成这条会话的事实（解决 1.1 末行的重启回落）；②输入区据它决定被持有时不收起模型与权限控件（解决 1.5）。
- 与 P0-C 的 `executor`（会话头身份）分开：`executor` 是「最近实际执行者」，`engineBinding` 是「下一句交给谁」。core 协议次版本 7 → 8（P0-C 用掉 7）。

**(7) 输入区接线（app）**

- `ComposerAddress` 增加 `engine?: { owner; engineId; ref }`：来源是当前下拉选择（`kind: 'engine'`）或会话的 `engineBinding`。`addressedOwnerOf` 在没有收件人时依次看 `engine.owner`、`holder`；`composer.draft` 答复加 `engine: { engineId, ref } | null`（只答给 owner 自己），协议上是增量字段。
- `external`（收起控件）的判据改为：有收件人，或「有归属且没有 `engineBinding`」。模型优先绑定的会话不收起，召唤/同伴绑定的会话照旧收起。
- `composerModelGate` 在 `engine` 选择下不要求主模型配置（今天 `addressed` 已豁免，保持同一判据）。

**(8) 下拉组件插槽（topos-ui，M01/M02）**

- `ComposerModel` 增加可选 `engineRows?: readonly EngineListedModel[]` 与 `renderEngineMark?(row) => ReactNode`（或把引擎行并进 `models` 并加 `engine?: { title; brand }` 字段，二选一，评审时定）。行右侧在选中勾之前渲染引擎标识（图标 + 名称）；触发器在选中引擎行时用引擎图标替代 `Bot`，可访问名称包含引擎名。
- 引擎行按 `sourceId` 分组，组头用 `renderSourceIcon(sourceKind)` + `sourceTitle`；**不与用户配置的连接组合并**（同名来源也分开，见 §8 D8）。
- 引擎行不进「模型组」、不受 `hiddenProfileIds` 影响、不进 `requirements` 兼容判断（它们不走主模型）；搜索与「支持思考 / 图像输入」筛选按行上的能力字段，缺省未知即不命中筛选。
- 自动化等其他调用方不传引擎行即无变化。

### 2.2 插件侧（`@topos/plugin-external-agent`，Codex / Claude Code 名称只在这里）

1. **清单**：协议 1.10 → 1.13；`declares.sessionEngines` 两项（id 建议 `codex` / `claude`，`title` 为 N01「Codex」/ N02「Claude Code」，`brandIcon` 复用现有 `codex` / `claude` 种子，`models` 指向新 control `external-agent.engines.models`，`permissionLevels` 写静态上限）；删 `mentionSources` 与 `external-agent.mentions.list`（P1-g）。
2. **模型目录**：Codex 用 app-server `model/list` 分页（V10 已实测返回 `data / nextCursor`，重复游标即停）；Claude 用初始化返回的模型目录（V10 已实测 SDK 与 stream-json 初始化两条通道都能取到）。来源映射只在插件：Codex 行 → 来源 OpenAI，Claude Code 行 → 来源 Anthropic（`design.md` §3.2：只对插件贡献的本机订阅绑定生效，不改 API、网关、local-client）。结果按 `(引擎, 可执行文件摘要)` 缓存在插件数据目录，供 CLI 暂不可用时仍列出上次的行（行 `ready: false`，选中即进入 P0-A 恢复态）。
   - 进程必须走已授权的检查请求（cwd 用户主目录、不联网）。Claude 若需 stream-json 初始化，参数形状与检查请求「不许尾随」冲突，须新增一条检查前缀，属清单权限变化（升级后需重授，见 §7 R5）。
3. **认领**：`claim` 在没有绑定、`input.engine` 存在时：校验会话无用户消息 → 以 `project = 工作区根`（经公开工作区端口取，不自拼路径）落绑定，新增字段 `engineModel: { engineId, model, permission }`，档案字段不再必需（用插件内保留的合成标识，不出现在任何界面）→ 走 `bound-session` 既有认领并 `holdSession: true`。有绑定时用绑定 + 本次 `input.engine.permission`（权限档每句可变，写回绑定，供命令行与重启后使用）。
   - **不建隔离目录**（`research/plan.md` 用户裁决：直接在工作区改）：模型优先绑定的任务固定 `directory.isolated = false`。
4. **权限映射（P1，无人工审批）**：

| 档位             | Codex                                                                                            | Claude Code                                                                      | P1 越界行为                                              |
| ---------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 只读             | `sandbox: read-only`，`approvalPolicy: never`                                                    | 无等价强制只读（V05：plan / dontAsk 都不是强制只读）                             | Codex 拒；Claude 该档不可执行（`permissionLevels` 不含） |
| 越界询问（默认） | `workspace-write` + `never`                                                                      | `acceptEdits` + `prompts none`                                                   | 沙箱/权限拒绝，不弹卡（P3 才接审批）                     |
| 自动             | `workspace-write` + `approvalsReviewer: auto_review`（V05 已实测接受）；需人确认的升级请求一律拒 | `--permission-mode auto`（V05 已实测接受）；分类器未决的请求经 `prompts none` 拒 | 拒                                                       |
| 完全放行         | `danger-full-access` + `never`                                                                   | `bypassPermissions`                                                              | 不越界，经 S10 二次确认后才可选                          |

每行实际可用档位按版本与能力探测收窄（V05/V08 未证的组合不放出）；不在 `permissionLevels` 里的档位平台禁用，不加说明文字。5. **一次授权（引擎 × 工作区 × 权限档）**：插件数据目录记一份同意记录，键 `(engineId, workspaceId, permission, 可执行文件摘要)`；首次在某工作区以某档发送时，经现有 `ask` 弹一次插件授权卡；已有记录的档位与更低档位不再问（「更低」是否免问见 §8 D4）。宿主程序授权仍是下层门槛，摘要变化走 P0-A 的 N18/N19 恢复。6. **身份**：会话展示投 `engineBinding`（label 用 N01/N02），P0-C 的 `executor` 在模型优先绑定下用引擎名而非档案名；回复头像沿用实时帧的 `product`。7. **恢复行**：授权行改为在 `draft.engine` 属于本插件时出现，**只在恢复态渲染**（就绪态不画任何行，与 S01/S02 一致）；恢复判据沿用 P0-A 的 `state + cause`，按引擎（而非档案）取检查结论。

### 2.3 协议与版本

| 面               | 变化                                                                                                | 兼容                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 插件清单协议     | 1.13：新键 `sessionEngines`                                                                         | 旧平台按 `rejectUnknown` 拒收新键（既有行为）；声明 1.13 以下却用新键当场报错                                                            |
| core 协议次版本  | 8：会话展示可附 `engineBinding`；`composer.draft` 答复多 `engine`                                   | 旧端忽略：旧界面把引擎会话当普通持有会话（收起控件），不出错                                                                             |
| 宿主 RPC         | 新增 `session.engines.list`；`session.submit` 接受 `modelSelection.kind = 'engine'` 与 `permission` | 旧客户端不发即无变化；新客户端对旧宿主发 `engine` 选择会收到既有「模型选择类型无效」——界面据 `session.engines.list` 不存在而不展示引擎行 |
| 插件会话输入契约 | `PluginSessionInput.engine?`                                                                        | 只交给 owner；不认识的插件不会被问到                                                                                                     |

### 2.4 每个已批准元素与文案落在哪里

| 编号                                        | 落点                                                                                  | 切片                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------- |
| M01 引擎图标与名称                          | 平台 `ComposerModel` 行插槽；图来自插件 `brandIcons`，名来自 `sessionEngines[].title` | P1-c（平台）、P1-e（数据） |
| M02 触发器引擎图标                          | `ComposerModel` 触发器图标替换 `Bot`，可访问名称含引擎名                              | P1-c                       |
| N01「Codex」/ N02「Claude Code」            | 只在插件清单 `sessionEngines[].title`；平台测试用「示例引擎甲」                       | P1-e                       |
| D01 删除 @ 派发                             | 插件清单与认领路径                                                                    | P1-g                       |
| P01 四档名称                                | 平台 `sandbox-labels` 的引擎档位表（或新表）与 `ComposerPermission` 引擎模式          | P1-d                       |
| P02 自动行 + N06 说明                       | `ComposerPermission` 引擎模式，说明与标签同一行内容列（`design.md` §10）              | P1-d                       |
| N03「越界询问」N04「自动」N05「完全放行」   | 平台档名表                                                                            | P1-d                       |
| N06「由本机程序自动审查，必要时仍需确认。」 | 平台档名表的说明                                                                      | P1-d                       |
| S10 二次确认                                | 沿用 `ComposerPermission` 既有逻辑（`:79-108`），「完全放行」触发                     | P1-d                       |
| N16「选择其他模型」                         | P0-A 已接通；P1-c 让模型菜单在引擎会话里常驻后自然出现                                | P1-c + P1-f                |
| H01                                         | P0-C                                                                                  | —                          |

**P1 不引入任何未批准文字。** 需要新文字的地方全部列在 §8。

---

## 3. 数据迁移

1. **旧 @ 派发会话（主会话里挂着对话任务）**：日志、脚注卡、任务详情、委派子会话、交接全部只读可用；进行中的对话任务与交接照常结算（提交器保留）。不回填、不改写日志。
2. **平台队列里升级前排着的 @ 项**（`claimState.pluginId` 为本插件）：放行时仍会问本插件。建议插件保留一个只读的旧格式识别：带 `@agent{…}` 首部的输入一律拒收，不交主模型；用哪句话拒收见 §8 D3。
3. **升级前保存的草稿里的收件人标记**：平台 `recipientOf` 仍识别，`addressed` 为真但已无提及来源归属（owner 缺席）→ 今天的行为是无附注、无人认领、**落主模型**，且输入转换会把标记改写成「@名字」再交给主模型。这违反「不静默互换」，必须由插件按第 2 条同一处理拦下（§8 D3）。
4. **召唤 / 同伴（修复任务）创建的固定引擎会话**：绑定没有 `engineModel`，不投 `engineBinding`，输入区维持今天的样子（收起控件、身份带、目录浮层），执行档位维持现状。P1 不迁移它们。
5. **档案配置（Agent 档案）**：团队成员、召唤、消息交接仍使用，设置页保留。模型优先会话不需要档案。
6. **程序授权**：插件版本变化本身就会让授权失效（授权键含包摘要），首次使用走既有授权流程；若新增 Claude 检查前缀，同样落在这次重授里，不另加提示。
7. **local-client 连接**：不动。

---

## 4. 测试与变异计划

测试只断言行为与数据属性，不断言文案或颜色；平台用例一律中性夹具。

| 切片 | 用例（测什么）                                                                                                                              | 变异（改坏哪里 → 应红）                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| P1-a | 清单解析：合法声明物化；`brandIcon` 不在 `brandIcons`、`models` 未登记、档位越界、id 重复、协议 < 1.13 各自拒收                             | 去掉 1.13 门槛 / 去掉 brandIcon 交叉校验                           |
| P1-b | 列表：甲乙两插件各贡献一行，owner 由宿主补、插件自报 owner 被丢弃；一家列表抛错只缺它自己                                                   | owner 改为信任插件自报                                             |
| P1-b | 提交：`engine` 选择只问 owner；owner 未认领 → `SESSION_ENGINE_UNCLAIMED`，主模型 transport 调用次数为 0；有 local-client 同名档案时也不落它 | 未认领回落 `return false`（交主模型）；放开 `heldBy` 式过滤        |
| P1-b | 认领 `holdSession` 后日志归属事实只有一条且是 owner；重复提交、队列放行（`fromQueue`）同样只问 owner                                        | 删掉 owner 过滤后让乙也认领 → 应抛重复认领                         |
| P1-b | `permission` 不在行的档位内即拒；缺省不得落成 `danger-full-access`（`control.ts:587` 的缺省不能用于引擎选择）                               | 引擎选择沿用 `sandboxMode` 缺省                                    |
| P1-c | 下拉：引擎行渲染引擎标识数据属性（种子、引擎 id），不与同名连接组合并；选中写 `kind: 'engine'`；触发器换图；键盘上下键能到达引擎行          | 行插槽不渲染 / 选择写成 `profile`                                  |
| P1-c | 会话有 `engineBinding` 时模型与权限控件不收起，`modelMenu` 为真；只有 `holder`、无 `engineBinding` 时照旧收起                               | `external` 判据退回 `holder !== undefined`                         |
| P1-c | 重新打开会话：下拉选择恢复为 `engineBinding.ref`，不回落全局默认                                                                            | 不读 `engineBinding`                                               |
| P1-d | 引擎模式显示四档；不在行档位内的档 `disabled`；「完全放行」首点只举确认、二点才提交；主模型模式三档与今天一致                               | 危险档一点即提交 / 不支持档可点                                    |
| P1-e | Codex 与 Claude 参数：每档一条 argv / thread 参数断言**加**一条真实进程层证据（录制回放：越界写被拒且目标文件不存在）                       | 越界询问映射回 `full` → 回放用例红（参数层断言单独杀不死时如实记） |
| P1-e | 首句认领即绑定：空会话成功；有用户消息的会话拒；`project` 等于工作区根；`isolated = false`                                                  | 绑定改用 `records.length` 旧判据（预期在新会话上误拒）             |
| P1-e | 同意记录：同一 (引擎, 工作区, 档位) 第二次不问；换工作区、升档、摘要变化各问一次                                                            | 键去掉 workspaceId                                                 |
| P1-e | 来源映射与目录：游标重复即停；缓存行 `ready: false`；两家行 ref 不冲突                                                                      | 去掉游标去重                                                       |
| P1-f | 选中引擎行 → 授权行在四类恢复态出现、就绪态不渲染；N16 动作打开模型菜单                                                                     | 授权行仍按 `recipient` 判                                          |
| P1-g | 清单不再有收件人型提及来源；旧格式 `@agent{}` 输入（新提交、队列放行、草稿）都不落主模型；对话任务交接与团队成员执行回归通过                | 删掉旧格式拦截 → 主模型收到该句                                    |
| P1-h | BDD（`e2e/features/` 新增「模型优先引擎会话」主场景 + 未认领失败分支）：真实组合根、临时目录、模型传输在边界替换，插件执行器用录制回放      | —                                                                  |

核心变异必做：P1-b 的「未认领回落」、P1-c 的「收起判据」、P1-e 的「档位映射」与「绑定判据」、P1-g 的「旧格式拦截」。按项目规矩记录变红条数并逐字节还原；杀不死的如实写，并把断言挪到能区分的那一层。

---

## 5. 浏览器与真机验收点（由指挥在沙箱外执行）

浏览器夹具只算设计/回归辅助，不算验收证据。真机：macOS 与 Windows 桌面端，亮、暗、窄窗（约 430px）、键盘、减少动态效果。

1. 打开模型菜单：两个来源组（OpenAI / Anthropic）下的行右侧有引擎图标与名称（M01），与用户自己的 API 连接组、本机文本客户端组并存且不合并；窄窗下名字截断不挤掉引擎标识；减少动态效果下菜单无多余动效。
2. 选中引擎行后菜单关闭，触发器图标换成引擎图标（M02），读屏读到引擎名。
3. 权限按钮显示「越界询问」；打开菜单四档等宽、自动行说明与标签同列（S02）；不支持的档禁用；点「完全放行」先出既有确认（S10），再点才生效。键盘可遍历与关闭。
4. 新会话发送一句：只出现一次插件授权卡（首次该工作区该档），之后同档不再出现；会话头与回复头像为引擎身份（H01，P0-C）；输入区控件不收起；命令在工作区根执行、未创建隔离目录。
5. 让引擎尝试越界（写工作区外文件、联网安装）：被拒，目标文件不存在，界面不显示审批卡（P1 限制，须在 PR 里写明）。
6. 重启应用后打开该会话：触发器仍是该引擎模型、档位仍是会话档位。
7. 四类恢复：卸载/改名可执行文件、升级（摘要变化）、登出、能力缺失，各自出现 P0-A 提示；「选择其他模型」可用（N16 首次在引擎会话出现）。
8. 输入 `@`：不再出现本机执行服务候选，文件等其他候选照旧（D01）。升级前留下的带收件人草稿与排队项按 §8 D3 的决定处理，且确认没有落到主模型。
9. 召唤或修复任务创建的旧固定引擎会话外观与行为不变。
10. 命令行打开一条模型优先会话继续提问：由插件按绑定档位执行。

---

## 6. 切片（按可独立提交验收排序）

| 切片                              | 内容                                                                                                                                                           | 依赖                                            | 可并行                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------ |
| **P1-0 证据补齐**（不写产品代码） | 补 V05/V08 的档位×引擎×版本矩阵（决定 `permissionLevels`）、V10 两家模型目录在**检查请求权限**下能否读取（cwd 主目录、不联网）、首句绑定的空会话判据红用例     | 无                                              | 与 P1-a 并行             |
| **P1-a 契约**                     | `sessionEngines` 声明解析、1.13 门槛、`PluginSessionInput.engine`、`PluginSessionPresentation.engineBinding`、`composer.draft.engine`、core 次版本 8；中性夹具 | P0-C 合入（次版本号）                           | 先做，体量小             |
| **P1-b 宿主**                     | `session.engines.list`；`session.submit` 的 `engine` 选择与 `permission`；指定认领者 + `SESSION_ENGINE_UNCLAIMED`；归属事实；不回落主模型 / local-client       | P1-a                                            | 与 P1-c、P1-d、P1-e 并行 |
| **P1-c 下拉与输入区**             | topos-ui 行插槽与触发器（M01/M02）；app 合并引擎行、`kind: 'engine'` 选择、`engineBinding` 恢复；`external` 判据；N16 自然出现                                 | P1-a（可先对夹具开发），联调需 P1-b             | 与 P1-b、P1-d、P1-e 并行 |
| **P1-d 权限四档**                 | `ComposerPermission` 引擎模式、档名与说明（P01/P02/N03–N06）、禁用态、S10 沿用、提交带 `permission`                                                            | P1-a                                            | 与 P1-b、P1-c、P1-e 并行 |
| **P1-e 插件引擎**                 | 清单 1.13 与 `sessionEngines`；模型目录与来源映射、缓存；首句绑定 + `holdSession`；档位映射与自动档；同意记录；`engineBinding` 投影                            | P1-a；联调需 P1-b；P0-C                         | 与 P1-b、P1-c、P1-d 并行 |
| **P1-f 恢复行接线**               | 授权行改跟引擎选择、只在恢复态渲染；按引擎取检查结论；N16 端到端；（发送阻断视 §8 D9）                                                                         | P1-c、P1-e                                      | —                        |
| **P1-g 删除 @ 派发**              | 删提及来源、列表 control、首部解析与直发授权；旧格式输入拦截；回归交接与团队成员执行                                                                           | P1-b～P1-f 全部完成，且至少一次真实安全回合通过 | —                        |
| **P1-h 合并验收**                 | BDD、受影响测试、变异记录、`sumi run check`、真机矩阵、PR 内嵌获批图与对照                                                                                     | 全部                                            | —                        |

**独立提交的含义**：P1-a～P1-d 是平台切片，没有插件声明 `sessionEngines` 时界面与行为一字不变，可以各自带中性夹具用例先合入；P1-e 一合入，引擎行就会出现在下拉里，所以 P1-e、P1-f、P1-g 必须在同一次推送里生效（`tasks.md` P1：模型路径真实回合通过后原子移除 @ 派发，不能原子完成则整阶段不推送）。实践上建议 P1-e/f/g 在同一分支上分提交、一起推送。

---

## 7. 风险

- **R1 归属不可转让**：`session-holder.ts:28-43`。选了引擎的会话永远交给该插件；在 P4 之前用户回不到主模型，也不能跨插件换。P1 只能在下拉里如实约束（见 D2），P4 需要平台补「释放归属」原语。
- **R2 第一次使用的鸡蛋问题**：列模型要启动 CLI，启动要先有程序授权；从未授权时插件列不出任何行，用户在下拉里根本看不到引擎（D5）。
- **R3 Claude 的「越界询问」在 P1 几乎跑不了命令**：`acceptEdits + prompts none` 下除编辑外需询问的 Bash 一律被拒，测试、构建都执行不了，直到 P3 接审批。这是 `tasks.md` 预期的「可用但遇越界拒绝」，但对 Claude 影响远大于 Codex（Codex 的沙箱内命令照常执行）。
- **R4 只读档 Claude 不可执行**：V05 没有证明可强制只读，按裁决禁用该档；禁用时没有说明文字，用户只能看到灰掉的一行（D7）。
- **R5 清单权限变化**：Claude 若需 stream-json 初始化列模型，要新增检查前缀；清单变化本身随插件升级触发重授，但若 P1 再改一次清单，用户短期内会被要求授权两次。
- **R6 SDK 未进 P1**：本方案 P1 的执行仍走现有每轮进程适配器（Codex app-server 每轮、Claude `-p` + `--resume`），SDK 与常驻进程在 P2。若用户要求 P1 就换 SDK，P1-e 体量翻倍且受 V04 摘要授权与 Windows 子树回收阻断（D11）。
- **R7 同名来源组**：用户同时配有 OpenAI API 连接时，下拉会有两个「OpenAI」组（一个是 API，一个是本机订阅登录），只有行上的引擎标识能区分（D8）。
- **R8 「两个消费者」门槛**：`plugin-boundary.md`「正确出口」要求平台新原语至少两个消费者。本方案的平台消费者是下拉选择、会话提交与输入区收起判据三处，但**提供方插件目前只有一个**；评审可能据此质疑，需要在 PR 里举证「没装插件时原语仍成立」（中性夹具甲乙两家）。
- **R9 P0-C 冲突**：P0-C 正在改 core 次版本、会话展示与本插件的身份投影；P1-a、P1-e 必须在 P0-C 合入后再开工，否则次版本号与 `session-source.ts` 必冲突。
- **R10 首句绑定的空会话判据**：`session-bind.ts:61` 用「日志记录数为 0」，新会话可能已有 `session.started`；改判据时不能放宽到让已有梅莉对话的会话被静默改绑（与 D2 相关）。
- **R11 宿主 `sandboxMode` 缺省最宽**：`control.ts:587` 缺省 `danger-full-access`；引擎提交若漏传档位会落到最宽，必须在宿主侧对引擎选择强制要求 `permission`。
- **R12 平台残留**：本机文本客户端名单（`local-model-process.ts:8-16`）在平台共享库里点名了两款程序，是既有债务；P1 不碰，但真机上用户会同时看到「本机文本客户端」与「引擎行」两种同名模型，靠引擎标识区分。

---

## 8. 需要用户决定的事项（不自行决定）

- **D1 主模型的权限菜单是否也改名**：获批 S02/S10 只画了选中引擎模型时的四档。选主模型（API / 本机文本客户端）时，菜单是保持现在的「只读 / 可写入工作区 / 完全访问」三档，还是也改成「只读 / 越界询问 / 完全放行」（没有「自动」）？后者会改变主模型那一路的用户可见文字。
- **D2 已有梅莉对话的会话里能不能选引擎行**：今天绑定只允许落在空会话上（`session-bind.ts:61-64`），而获批 S01/S06 的初稿画的恰好是「有梅莉历史的会话里选了 Codex」。三种做法：①P1 只允许在新会话（没发过消息）里选引擎，已有对话里引擎行禁用——需要一种禁用表达，可能需要新文字；②允许选，发送时报错——需要一句新的错误提示（现有那句「已有原生会话不能切换执行引擎，请创建新会话。」含内部用语，不宜直接上屏）；③允许并把之前的梅莉对话作为上下文交给引擎——这是 P4 的摘要交接，不在本轮。另外，引擎会话里再选主模型或另一款引擎（R1）在 P4 前怎么表现，也需要同一个决定。
- **D3 升级前的 @ 草稿与排队项怎么处理**：删除 @ 入口后，旧草稿里的收件人标记与升级前排在队列里的 @ 项，若不拦截会被静默交给主模型。拦下时要给用户一句话：沿用现有「提交已取消，请重新发送指令。」，还是另写一句（需审批）？或者在升级时直接清掉这类草稿标记（会丢用户草稿的一部分）？
- **D4 「引擎 × 工作区 × 权限档一次」的授权卡写什么、降档要不要问**：现有插件授权卡正文写着「本任务完全访问…本应用不逐项审批内部调用」（`authorization.ts:18-21`），与四档语义不符，原样沿用会误导。需要按四档改写正文（新文字，需审批），或改为不弹插件卡、只依赖宿主程序授权（那么「一次授权」就只剩程序层，没有工作区与档位维度）。另：已授权较高档后改用较低档是否免问？「完全放行」是否每个工作区单独问（它在菜单里已有二次确认）？
- **D5 从未授权时下拉里有没有引擎行**：列模型需要先启动 CLI、先过程序授权。可选：①什么都不显示，用户需先去「外部执行服务设置」页授权，之后才出现引擎行；②每个已检测到（找得到可执行文件）的引擎先显示一行占位（例如引擎默认模型），选中后走既有授权提示——这是新元素，需要初稿与审批；③其他。
- **D6 模型优先会话里是否不再显示身份带与执行目录浮层**：获批 S13/S01/S02 的引擎会话输入区里都没有这两块（今天固定引擎会话会显示「继续外部会话 / 执行中，可追加指令」与执行目录）。请确认「按初稿不显示」，召唤与修复任务的旧会话保持不变。
- **D7 档位禁用与提示句的 P1 偏差**：①某引擎某档不可执行（如 Claude 只读）时只禁用、不加说明，可以吗？②P1 阶段权限菜单底部既有说明「当前操作在安全沙箱约束内执行，超出范围时将请求授权。」对引擎会话不成立（P3 之前越界一律拒绝、不会请求授权）；S10 里「完全放行」与既有说明句里的「完全访问」两词并列。要不要为 P1 换一句说明（新文字，需审批），还是接受到 P3 为止说明与实际不一致？
- **D8 同名来源组**：用户自己配了 OpenAI / Anthropic API 连接时，下拉会出现两个同名组（API 与本机订阅登录）。是否接受只靠行上的引擎标识区分？如需在组头区分，要新文字或新元素。
- **D9 恢复态是否禁用发送**：P0-A 留下的口子（F01–F04「保留草稿、禁用发送」没做）。P1 有了引擎选择，平台可以在引擎行 `ready: false` 时禁用发送按钮而不加新文字（提示已在恢复行里）。要不要在 P1 做？
- **D10 平台收件人机制的去留**：D01 之后，平台的「收件人型 @ 提及」机制全仓零使用者（只有本插件用过）。P1 保留不动（不夹带无关清理），还是另立一项删除？
- **D11 P1 的执行后端**：本方案 P1 继续用现有每轮进程适配器（Claude 走 `claude -p`），官方 SDK 与常驻进程放 P2（`tasks.md` 的 P2 正是这部分）。边界里「Claude 用官方 SDK」是否要求 P1 就切到 SDK？若是，P1 受 V04（摘要授权账本、Windows 子树回收）阻断。
