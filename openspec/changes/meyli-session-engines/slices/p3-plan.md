# P3 实施方案：原生权限请求 → 宿主审批卡 → 审计

2026-12-01 · 诊断/设计代理 · 只读调查加方案，未改产品代码，未提交，未运行 Sumi 与真实 CLI。
依据：`specs/engine/boundary.md`（含补充裁决）、`design.md` §3.1/§4、`tasks.md` P3、`approval.md`（R01 已批）、`research/verification.md` V01/V03/V05/V11、`research/recording-review.md`、`research/codex-schema/`、已装 SDK 的 `sdk.d.ts`。

文中路径都相对仓库根。`T:` 指 `packages/topos-plugin-external-agent/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`（已装 0.3.333）；`CS/` 指 `openspec/changes/meyli-session-engines/research/codex-schema/`（codex-cli 0.171.0 生成）；`REC/` 指同目录 `research/recordings/`。行号是本次重新核对过的当前行号：`offline-evidence.md` 记的 schema 行号和当前文件对不上（例如它记 `approvalId` 在 546 行，现在是 418 行），以本文为准。

---

## 0. 结论先行

1. **现状不能直接用**：公开 `PluginSessionControl.ask` 只收 `InputRequest`，也只返回提问答复；宿主实现只停一个输入槽，不走审批策略，不写审计，也不复核代际。插件收场时，宿主用「输入取消」去兑现所有停着的槽，权限槽会因此**一直挂着**。插件 Codex 写死 `approvalPolicy: 'never'`；Claude 走 `claude -p` 加 `--permission-prompts none`，SDK 还没接进源码。
2. **方案核心**：插件发来的权限请求**不另造审批服务**，而是在宿主端交给 core 现成的审批闸门 `createApprovalGate`，接上宿主 `policyFor` 和审计运行时。approvalMode、拒绝规则、强制保护、5 分钟超时、串台判拒、`approval.requested/resolved` 双账（中央审计加会话日志）都整套复用。新增的中性内容只有四样：请求方身份（R01）、只出单次允许候选、按请求撤回、答复后再核对代际与作用域。
3. **插件侧**：Codex 的三类 server request 和 Claude 的 `canUseTool` 先归一成中性请求，答复只回单次范围（`accept` / `{behavior:'allow', updatedInput}`）。会话级、execpolicy、网络长期规则、`updatedPermissions` 一律不回。
4. **未决事项**：有 13 项需要用户新决定（§8）。最关键的三项：「取消审批」是否中断原生回合；宿主长期规则和自主模式能否不弹卡就替原生请求放行；非命令类请求的卡片标题要用新文案。
5. **依赖**：P3-A/B 只依赖平台，可以先做；P3-C（Codex）依赖 P2 常驻 app-server 的请求路由与进程代；P3-D（Claude）依赖 P2 的 SDK 持久 Query 与监督；两者都依赖 P1 的四档状态和「越界暂拒」临时路径。P3-E 再把 P1 的临时拒绝换成审批。

---

## 1. 现状（文件:行）

### 1.1 公开端口只有提问

- `packages/topos-plugin-node-api/src/session-input.ts:165`：`ask(session, request: InputRequest): Promise<PluginSessionAnswer>`；答复类型在 `:134–138`，只有 `outcome/value/choiceId`，没有审批决定。
- `packages/topos-plugin-runtime/src/data-scope-peers.ts:35–43`：`SESSION_CONTROL_METHODS` 是**白名单**，`:49–70` 只给名单里的方法套代际守卫。新方法不登记就不会出现在插件拿到的端口上（Wire 点）。守卫只在**调用时**查 `generationState === 'active'`，答复回来时不再查。

### 1.2 宿主实现

`packages/topos-host/src/plugin-session-control.ts`：

- `:324–337` `ask`：`requireOwned` → `parkInput` → `emitFrame(journal.request)` → `emitStatus('needs-input')`。没有策略、审计、超时，也不复核代。答完后不回 `running`，由插件自己 `setPhase`。
- `:184–196` `release`：对 `claim.asks` 一律调 `host.requests.answer(sessionId, id, { type: 'input', outcome: 'cancelled' })`。权限槽碰上 `payloadMatches` 会返回 false（`request-hub.ts:126–131`），**权限槽不会被兑现**。今天没有权限槽所以没暴露，P3 必须改。
- `:245–254` `bindStops`：停止时先 `dropSession`，按类型兑现取消，权限槽兑现成 `decision: 'cancelled'`，这条路是对的。
- `:211–225`：`ownedClaim/requireOwned` 只核对插件 id 和会话所在工作区；`SessionClaim`（`:44–50`）不记代。

### 1.3 RequestHub

`packages/topos-host/src/request-hub.ts`：`parkPermission`（`:45–51`）已经有了。`answer`（`:65–76`）校验会话与类型后先删槽再兑现，同一 id 只能结算一次，第二次返回 false，这就是现成的「重复答复」防线。`dropSession`（`:96–108`）按类型兑现取消。**hub 不校验 candidateId 是否属于本请求**：候选校验在 core 闸门的 `approvalSelectionOf`（`packages/topos-core/src/security/approval-policy-gate.ts:37–60`）里。绕开闸门就等于丢掉这道校验。

### 1.4 主循环的审批闸门（要复用的「宿主审批服务」）

- `packages/topos-host/src/run-driver.ts:137–146`：只有有人在场才装应答方。`:154–165` 的 `permissionResponder` 做的是发帧、`needs-input`、`parkPermission` 三件事。
- `packages/topos-core/src/security/approval.ts:64`：`DEFAULT_APPROVAL_TIMEOUT_MS = 300_000`。`:362–377` 是 `serializePrompt` 队头串行，`:382–415` 是超时判 `rejected/timeout`、中止判 `cancelled/aborted`、id 对不上判 `rejected/mismatched`。文件头 `:7–17` 是完整的结局表。
- `packages/topos-core/src/security/approval-authorization.ts:351–454`：`authorizeApproval` 依次做冻结入参、`guard` 出越界、`prepareApprovalPolicy`、执行前审计（`:59–97`，写失败就拒）、规则和模式自动裁决（`:191–229`）、发请求、校验候选、裁决审计（`:99–130`）。**`:431–443`：guard 没给出越界时直接 `allowed-once/not-required`**，插件路径必须保证越界不缺省。
- `:231–253` `requestOf`：`approvalMode/approvalModeSource/effect/target/candidates` 都从策略填入，**approvalMode 由宿主给，插件给不了**。
- `packages/topos-core/src/security/approval-policy.ts:312–357` `evaluateApprovalPolicy` 依次判强制保护、拒绝规则、允许规则、任务预批准、模式。`:361–406` 的 `modeDecision` 在 `autonomous` 模式或 `danger-full-access` 下**直接放行**；`standard` 模式遇越界就询问；无人值守时判 `no-channel`。
- `approval-policy-gate.ts:201–250` `candidatesOf`：生成 allow call/session/workspace 与 deny call/workspace，`:349–422` 只在 `prompt` 时出候选。
- `packages/topos-host/src/host-security.ts:44–49,251` `policyFor({ workspaceId, session: SessionLog, unattended, preapproval })`；`packages/topos-host/src/host-approval-policy.ts:112` 起装上规则、会话规则和审计运行时。
- **顺带发现的现存口子（不在 P3 范围）**：主路径闸门超时后，`permissionResponder` 停的 hub 槽不会自己撤，只能等运行收尾 `dropSession`（`run-driver.ts:429,685`）。超时后卡片仍可点，`session.answer` 会得到 ok 但闸门已经判拒，所以不会执行，只是界面上卡片过时。P3 在插件路径上自己收槽，主路径是否同修见 §8 D14。

### 1.5 审计账本

- `packages/topos-core/src/security/approval-audit.ts:46–84` requested、`:86–143` resolved、`:145–168` execution 三条写入中央 `SecurityAuditStore`。前两条同时写会话日志 `approval.requested/approval.resolved`。
- `packages/topos-core/src/protocol/security.ts:70–94`：`SecurityAuditEvent` 没有「请求方」字段。
- 插件现有审计口：`packages/topos-plugin-node-api/src/user-runtime.ts:37` 的 `audit(event)` 能写任意审计事件，外部任务授权已在用（`packages/topos-plugin-external-agent/src/audit-event.ts`）。**P3 不能让插件自写审批裁决**：裁决必须由宿主闸门写，插件只能在 §8 D8 那种「本地自动拒绝」的情况下用这个口子。

### 1.6 审批卡（S03 要复用的）

- `packages/topos-app/src/features/conversation/ui/requests/ComposerPermissionAnswer.tsx`：头部 `:50–56` 显示「权限审批 · toolName」和 approvalMode 标签；`:21–23` 遇内核强制时过滤掉允许候选；`:39–41,183–191` 只要有 deny/call 候选就显示「拒绝本次」；`:193–200` 是「取消审批」。
- `packages/topos-app/src/features/conversation/model/requests/approval-presentation.ts:6–8` approvalMode 文案，`:62–117` 候选与范围文案。
- `packages/topos-app/src/features/conversation/model/requests/pending-request.ts:126–137` 候选映射到 `allowed-once/rejected`，`:189–190` 取消映射到 `cancelled`。
- 获批初稿 `assets/s03-approval-v3-*.png`：头部是「权限审批 · 执行命令」加 R01 标记，按钮只有「允许一次」和「取消审批」，没有「拒绝本次」。所以**候选只能有 allow/call 一项**，否则 `denyOnce` 会让「拒绝本次」出现。图中范围行写着「~/project · sh · 工作区写入」，但 `sh` 是样本：核心类型的 shell 只有 `bash | powershell`（`packages/topos-core/src/protocol/requests.ts:77–83,157–165`），见 §8 D9。
- 品牌图标：`packages/topos-ui/src/shared/ui/BrandIcon.tsx` 按不透明 `seed` 取插件声明的图，取不到就画 fallback；`packages/topos-core/src/protocol/speech.ts:12–17` 的 `ExtensionSpeaker { name, product? }` 已经是「插件给名字和种子，平台通用渲染」的先例。

### 1.7 第二个作答面：原生浮窗

`packages/topos-host/src/native/attention.ts:78–87`：会话只有一条请求、带 command、`effect === 'read'`、不是严格模式时，浮窗可以直接回 `allowed-once`。浮窗不显示 R01，插件请求是否要排除，见 §8 D10。

### 1.8 插件现状（`packages/topos-plugin-external-agent`）

- `src/providers/codex.ts:77` 写死 `approvalPolicy: 'never'`；`:86` 的 sandbox 按档位取值，缺省 `danger-full-access`（`:33–38`）。没有处理任何 server request。
- `src/providers/arguments.ts:11–27` 给 Claude 传 `--permission-mode` 和 `--permission-prompts none`；`:48–53` 的档位映射是：完全放行用 `bypassPermissions`、可写用 `acceptEdits`、只读用 `dontAsk`。还是 `-p` 进程，`package.json` 里有 SDK 依赖，但 `src` 里没有引用。
- 现有 `ask` 调用都是提问类的任务授权：`src/node/session-input/context.ts:70–83`（排空时用本地 `CANCELLED` 抢答，**宿主槽并没有撤**）、`bound-session.ts:186–193`、`index.ts:116`。
- `ExternalAccess`（`src/ports.ts:36–51`）只有三档，没有「自动」，四档属于 P1。

### 1.9 命令行组合根

`packages/topos-plugin-node-api/src/cli-session.ts:4–8` 的 `PluginCliRunChannel.ask(request: AgentRequest)` 两类请求都收，但 `packages/topos-cli/src/commands/serve.ts:105–123` 只发帧等答复，不走策略和审计；`sessionControl` 也只在桌面宿主签发（`packages/topos-host/src/plugin-data-scopes.ts:67`）。两个组合根的接缝不同形（verification V11 已记）。

### 1.10 缺口清单（P3 要补）

| #   | 缺口                                         | 证据                                                  |
| --- | -------------------------------------------- | ----------------------------------------------------- |
| G1  | 公开端口不收权限请求，答复也表达不了审批决定 | session-input.ts:134–138,165                          |
| G2  | 插件请求不走策略、approvalMode、审计         | plugin-session-control.ts:324–337                     |
| G3  | 收场时权限槽不会被兑现                       | plugin-session-control.ts:191；request-hub.ts:126–131 |
| G4  | 答复后不复核代与归属                         | data-scope-peers.ts:49–70 只在调用时查                |
| G5  | 插件没法撤回已发出的卡（原生撤销、旧代退役） | 端口无 signal；context.ts:76–79 只是本地抢答          |
| G6  | 卡片没有请求方身份（R01）                    | requests.ts:250–264；permission-frame.ts:3–18         |
| G7  | 审计没有请求方字段                           | security.ts:70–94                                     |
| G8  | 插件原生配置是「从不询问」，没接任何审批回调 | codex.ts:77；arguments.ts:26–27                       |

---

## 2. 平台中性原语（P3-A）

判别方法（plugin-boundary.md）：没装任何插件时，「被认领会话的执行方请求一次权限，由宿主按同一策略裁决并入账」仍然成立。design.md §3.1 表格已经把它列为准入的中性机制，两个真实消费位置是原生工具请求和被认领会话请求。平台代码、测试、注释里不出现任何引擎名，测试一律用「示例插件甲 / 乙」。

### 2.1 公开端口（`@topos/plugin-node-api`）

新增一个方法，不重载 `ask`：返回类型不同，旧调用方一字不改，类型也不会出现联合体收窄。

```ts
// session-input.ts（形状草案，以评审为准）
export interface PluginPermissionRequest {
  /** 插件侧对这次原生动作的不透明关联键；进审计 callId 与界面关联，平台不解释。 */
  readonly callId: string;
  /** 展示用动作名；面向用户的文字，须为已批准文案（见 §8 D3）。 */
  readonly toolName: string;
  /** 冻结快照：交给用户看的就是将被执行的那份。 */
  readonly input: unknown;
  /** 必填：没有越界就不该来问；宿主收到缺省或非法值一律判拒（防 :431–443 的放行分支）。 */
  readonly violation: BoundaryViolation;
  readonly effect?: ToolEffect;
  readonly target?: ApprovalMatcher;
  readonly command?: string;
  /** 本会话执行方当前的沙箱档；用于 command/tool 匹配器与模式策略。 */
  readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
  /** R01：请求方显示名与品牌种子；名称由插件给，归属由宿主按端口身份盖章，不信载荷自报。 */
  readonly requester: { readonly name: string; readonly product?: string };
}

export interface PluginPermissionAnswer {
  readonly decision: ApprovalDecision; // allowed-once | rejected | cancelled | unavailable
  readonly cause: string;              // 闸门成因原样透传：answered/timeout/aborted/mismatched/...
  readonly modelText: string;          // 拒绝时交还原生的说明（闸门已有两份文字）
  /** 原生动作收场后回报一次；第二次起无效。未回报则不写执行记录。 */
  recordExecution(result: { ok: boolean; code?: string; exitCode?: number | null }): Promise<void>;
}

askPermission(
  session: PluginSessionRef,
  request: PluginPermissionRequest,
  options?: { readonly signal?: AbortSignal; readonly unattended?: boolean },
): Promise<PluginPermissionAnswer>;
```

- `signal`：插件撤回。宿主把对应 hub 槽兑现为 `cancelled`，然后广播最新的待答名单。请求还在闸门队列里没轮到时，轮到它的那一刻直接回 `cancelled`。
- `unattended`：只能把裁决收得更严（无应答通道就判 `unavailable/no-channel`），不能放宽。插件按 `PluginSessionInput.preapproved` 传。
- 平台中性候选限制：宿主固定只出 **allow/call** 这一个候选，见 2.2。

### 2.2 core 增量（`@topos/core`）

1. `ApprovalSubject`（`security/types.ts:175–196`）增加 `requester?` 和 `offer?: { scopes: readonly ('call'|'session'|'workspace')[]; actions: readonly ('allow'|'deny')[] }`。`prepareApprovalPolicy` 生成候选后按 `offer` 取交集，所以长期候选在源头就不会产生。`snapshotApprovalSubject`（`approval-verdict.ts:22–32`）已经整体展开，新字段会自动保留，补一条用例锁住即可。
2. `requestOf`（`approval-authorization.ts:231–253`）把 `requester` 带进 `PermissionRequest`。
3. `PermissionRequest`（`protocol/requests.ts:250–264`）增加可选 `requester?: { name: string; product?: string; pluginId?: string }`。`pluginId` 由宿主盖章，界面不显示。
4. `SecurityAuditEvent`（`protocol/security.ts:70–94`）增加可选结构化字段 `requester?: { pluginId: string; name: string }`。CSV 列不变，JSONL 导出自然带上。不往 `chain` 写新文案，避免出现未批文字。
5. **协议次版本**：线上帧与会话日志共用一套主次版本（`protocol/version.ts:54`，当前次版本 6）。第 3、4 两项是老端忽略即可的增补，**只抬次版本**，变更史补一行。P1/P2 可能也在抬，号码不在本文预写，落盘时取「当时最大号 + 1」，变更史各记各的。
6. 插件协议：新方法不增加 manifest 键，沿用 P0-A 的先例不抬插件协议。插件按 `typeof control.askPermission === 'function'` 检测，宿主旧就退回 P1 的「越界暂拒」。是否需要抬插件协议次版本，以评审意见为准。

### 2.3 宿主实现（`@topos/host`）

`plugin-session-control.ts` 新增 `askPermission`：

1. `requireOwned`，记下 `claim` 对象、`plugin.generation` 和工作区。校验 `violation` 非空且 `kind` 合法，不合法直接返回 `rejected`，不发卡。
2. **每个被认领会话一个闸门**，挂在 `SessionClaim` 上，第一次请求时创建，`release` 时丢弃：
   `createApprovalGate({ guard: subject → 本次请求的 violation, permission: responder, policy: host.security.policyFor({ workspaceId, session: <该会话 SessionLog>, unattended }), signal: claim 级 AbortSignal })`。
   `SessionLog` 的取法和 `run-driver.ts:548` 一样，用 `openSessionContext(workspace, { sessionId })`；认领与主循环互斥，所以写日志不会交错。
   一个会话一个闸门，就复用了 `serializePrompt` 的队头串行（同一会话一次只出一张卡）。
3. `responder` 和 `permissionResponder`（run-driver.ts:154–165）一样发帧、`needs-input`、`parkPermission`，另外：把槽 id 记进 `claim.asks`；请求已被撤回就直接回 `cancelled`，不停槽。
4. 闸门出结果后，在 `finally` 里**无条件收槽**（`requests.answer(..., { type: 'permission', decision: 'cancelled' })`，槽已不在就是 no-op）并广播待答名单。超时以后卡片因此不会再残留。
5. **答复后再核对**：只有 `allowed-once` 需要这一步，要求同时满足
   - `tables.get(host).sessions.get(sessionId) === claim`（归属没变，也没有被 release 换成新对象）；
   - `host.sessions.get(sessionId)?.workspaceId` 仍是原工作区；
   - `host.pluginContributions.generationState(plugin) === 'active'` 且代号相同；
   - 请求没有被撤回。
     任一不满足就改判为 `cancelled`（成因记 `aborted`），并给同一 auditId 追加一条更正审计。这和 `publishSelection` 失败时追加更正而不覆盖（`approval-authorization.ts:162`）是同一个模式。
6. `release`（`:184–196`）按槽类型兑现：权限槽用 `{ type: 'permission', decision: 'cancelled' }`，然后 abort claim 级 signal，修掉 G3。
7. 不自动把相位切回 `running`，和现有 `ask` 的约定一致，由插件在答复后 `setPhase`。在端口注释里写清楚。
8. 审计请求方：创建闸门时把 `requester`（宿主盖上 `pluginId`）注入 `approval-audit` 的写入。`ApprovalAuditOptions` 加一个可选的 `requester`，只在插件路径上传，主路径不变。

`packages/topos-plugin-runtime/src/data-scope-peers.ts:35–43` 把 `askPermission` 加进白名单。

### 2.4 界面（P3-B，R01）

- `ComposerPermissionAnswer.tsx:50–56` 头部在「权限审批 · toolName」后渲染 `request.requester`：用 `BrandIcon seed={product}`，取不到图就不画 fallback 图标，只显示名称（和 boundary 补充裁决里「找不到引擎图标时只显示名称」一致）。可访问名称就是 `name`。挂 `data-request-requester` 属性给测试用，**测试断言属性和结构，不断言文案和颜色**（`topos/no-presentation-assertion`）。
- 颜色只用 token。主题、窄窗换行、焦点顺序（允许一次 → 取消审批）都沿用现有卡片。不新增动效。
- `permission-frame.ts:3–18` 是逐字段白名单，**必须**把 `requester` 加进去，否则帧里会被悄悄丢掉（变异 M4）。
- 不改「授权范围：允许一次」、approvalMode 标签、「取消审批」等现有 formatter，也不新增「拒绝本次」：候选只有 allow/call，`denyOnce` 自然不存在。

---

## 3. 插件侧映射（P3-C Codex / P3-D Claude）

原则：插件只把原生请求**归一**成中性请求，不替宿主裁决（只读档例外，见 §8 D8）。答复**只回单次范围**；原生提供的更大范围一律不用（design §4：「原生只有更大范围而宿主要求本次范围时，不能批准更大范围」）。

### 3.1 Codex app-server（stdio JSON-RPC，经 P2 的常驻进程路由）

**请求（ServerRequest，必须用原 JSON-RPC `id` 回复）**

| 原生方法（`CS/ServerRequest.json`）              | 关键字段（文件:行）                                                                                                                                                                                                                                                                                                   | 归一为                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `item/commandExecution/requestApproval`（:1399） | `CS/CommandExecutionRequestApprovalParams.json`：必填 `itemId`:449、`startedAtMs`:490、`threadId`:495、`turnId`:498；可选 `command`:422（string\|null）、`cwd`:433、`kind`:452（`command`\|`writeStdin`:214，`humanCommand`:219）、`approvalId`:418、`networkApprovalContext`:461（`{host, protocol}`）、`reason`:486 | `command` 非空时：`violation: command.exact { command, cwd, shell: §8 D9, sandboxMode: 当前档 }`，`toolName` 用「执行命令」（沿用 S03 图）。带 `networkApprovalContext`：`network.egress { host, protocol }`。`command` 为空或 `kind: writeStdin`：`tool.side-effect { effect: 'process' }`（标题见 D3）。`kind: humanCommand` 需要 `requiredHumanApproval` 能力，我们不声明，出现就直接回 `decline` 不发卡 |
| `item/fileChange/requestApproval`（:1418）       | `CS/FileChangeRequestApprovalParams.json` 的 `grantRoot`（[UNSTABLE]，请求本会话剩余时间写该根）、`itemId`、`reason`、`threadId`、`turnId`                                                                                                                                                                            | 没有 `grantRoot`：`tool.side-effect { effect: 'write' }`（标题见 D3）。有 `grantRoot` 属于更大范围，见 D5                                                                                                                                                                                                                                                                                                   |
| `item/permissions/requestApproval`（:1475）      | 回复必填 `permissions`，`scope` 缺省为 `turn`，可选 `session`、`strictAutoReview`（`CS/PermissionsRequestApprovalResponse.json`）                                                                                                                                                                                     | 至少是回合级扩权，没有单次等价，见 D5。录制里**从未触发**（`REC/codex-permissions-1796131783413.jsonl:57` 实际是命令审批）                                                                                                                                                                                                                                                                                  |

`callId` 用 `${进程代}:${threadId}:${itemId}[:${approvalId}]`。`approvalId` 对普通 unified exec 为 null（schema 说明），对 zsh-exec-bridge 子命令区分同一 item 下的多次回调。

**答复**（`CS/CommandExecutionRequestApprovalResponse.json`，`accept`:8、`acceptForSession`:13、`decline`:57、`cancel`:62；文件变更同名枚举在 `FileChangeRequestApprovalResponse.json`:8/13/18/23）

| Topos 结局                                                               | 回原生                                                                             | 证据                                                                                                    |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `allowed-once`                                                           | `{ decision: 'accept' }`                                                           | `REC/codex-approval-1796131732324.jsonl:74–76`（请求、回复、`serverRequest/resolved`），`:176` 目标写入 |
| `rejected`（超时、拒绝规则、强制保护、串台、审计失败等）及 `unavailable` | `{ decision: 'decline' }`（回合继续）                                              | `REC/codex-approval-1796131752644.jsonl:75–77,170` 未写入                                               |
| `cancelled`（用户点「取消审批」、停止、排空、撤回）                      | **D1 待定**：`{ decision: 'cancel' }`（同时中断回合）或 `decline`                  | `REC/codex-approval-1796131772555.jsonl:70–71,77` cancel 后回合 interrupted                             |
| 永不发送                                                                 | `acceptForSession`、`acceptWithExecpolicyAmendment`、`applyNetworkPolicyAmendment` | 没有宿主等价范围；会话缓存语义与宿主规则不同（verification V01）                                        |

**撤回与一次性**

- 通知 `serverRequest/resolved { requestId, threadId }`（`CS/ServerNotification.json` 中 `ServerRequestResolvedNotification`:3227）到达时，原生已经自己结算（例如中断后）。这时插件 abort 对应的 `signal` 撤卡，**不再回复**。证据：`REC/codex-cancel-1796131828401.jsonl:79–81` 先 interrupted、再 resolved，之后迟到的 accept 没有产生写入（`:82`）；`REC/codex-timeout-1796131815889.jsonl:96–99` 同形。
- 每条原生请求一个 once 结算器，键是 `(进程代, JSON-RPC id)`，回复至多一次。`REC/codex-duplicate-1796131796554.jsonl:75–77` 显示 CLI 对重复 decline 只产生一次 resolved，但**不依赖这一点**，那份录制只证明了拒绝样本。
- 未知 thread（路由表里没有）、旧进程代、`turnId` 不是该 thread 当前活跃回合：直接回 `decline`，不发卡，只记诊断。用 `decline` 而不是 `cancel`，是因为不去中断一个无法归属的回合。宿主端 `askPermission` 抛 `PLUGIN_SESSION_NOT_OWNED` 时也回 `decline`。
- P2 进程退役：所有未结算请求一律撤卡（signal），不回复（进程已死），然后结算为取消。**不在新代重发任何批准**（design §3.3）。

### 3.2 Claude Agent SDK（`canUseTool`）

**回调签名**：`T:246` 的 `CanUseTool(toolName, input, options) => Promise<PermissionResult | null>`。options 含 `signal: AbortSignal`、`suggestions?`、`blockedPath?`、`mcpServer?: { name, source }`、`decisionReason?`、`title?`、`displayName?`、`description?`、`defaultToNo?`、`suppressAlwaysAllowRule?`、`toolUseID`（大小写如此）、`agentID?`、`requestId`、`matchedAskRule?`（`T:246–344`）。`T:237–244` 明确说：返回 null 会导致**永久挂起**，权限提示**没有挂起期限**。

| 原生                                             | 归一为                                                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toolName === 'Bash'`                            | `command.exact { command: input.command, cwd: 会话工作目录, shell: §8 D9 }`，`toolName` 用「执行命令」。有 `blockedPath` 时改为 `path.outside { path: blockedPath, workspaceRoot, access: 'write' }`，读写判定按 D9 一并核实 |
| `Write` / `Edit` / `NotebookEdit`                | `tool.side-effect { effect: 'write' }`，target 用 `input.file_path` 的 path 匹配器（标题见 D3）                                                                                                                              |
| `WebFetch` / `WebSearch`                         | `network.egress { host }`，能解析出 host 时才给（标题见 D3）                                                                                                                                                                 |
| `mcp__*`                                         | `host.tool { provider: 'mcp', service: mcpServer.name, tool }`。`mcpServer.name` 按 `T` 注释是**不可信文本**，只进技术详情                                                                                                   |
| `AskUserQuestion`、`ExitPlanMode` 等提问或流程类 | 不是权限请求，P3 回 `deny` 不发卡（见 D13）                                                                                                                                                                                  |
| 其余                                             | `tool.unknown-side-effect { tool, inputHash }`（标题见 D3）                                                                                                                                                                  |

`callId` 用 `${会话代}:${toolUseID}`，审计 `rawInput` 里附 `requestId`。上游原文（`title/description/decisionReason`）只进「技术详情与风险来源」，不当作产品文案。

**答复**（`T:2723` 的 `PermissionResult`）

| Topos 结局                 | 回原生                                                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allowed-once`             | `{ behavior: 'allow', updatedInput: <宿主冻结的那份 input> }`，不带 `updatedPermissions`，忽略 `suggestions`。可选带 `decisionClassification: 'user_temporary'`（`T:2679`）。探针写法见 `research/probes/claude.mjs:72` |
| `rejected` / `unavailable` | `{ behavior: 'deny', message: <闸门 modelText> }`                                                                                                                                                                       |
| `cancelled`                | **D1 待定**：`{ behavior: 'deny', message, interrupt: true }` 或不带 interrupt                                                                                                                                          |
| 永不                       | 返回 `null`；`updatedPermissions`；`user_permanent`                                                                                                                                                                     |

证据：允许后写入见 `REC/claude-approval-1796131839825.jsonl:57,120`；四次拒绝未写入见 `REC/claude-approval-1796131856444.jsonl:67,95,115,134,236`；取消和超时都是 abort 后进程退出、无写入，见 `REC/claude-cancel-1796132822541.jsonl:64–67`、`REC/claude-timeout-1796132831808.jsonl:64–67`（verification V03 第二批）。

**撤回**：`options.signal` 触发时插件 abort 宿主请求并撤卡，SDK 那边已不再等待。once 结算器的键是 `requestId`。

**已证实的绕过**（不能宣称「宿主卡覆盖全部副作用」）：`REC/claude-preallowed-1796131894132.jsonl:188`、`REC/claude-extension-preallowed-1796131922315.jsonl:14,47` 显示，`allowedTools` 或用户配置预授权会让工具**不经 canUseTool** 直接执行。只要沿用 CLI 的用户和项目配置，就存在这个缺口，见 D7。

### 3.3 四档到原生配置（对账表；P1 落档位，P3 只接「会产生询问」的那部分）

| 档位             | Codex（`CS/v2/ThreadStartParams.json` `approvalPolicy`:236、`approvalsReviewer`:246、`sandbox`:290；`CS/v2/TurnStartParams.json` `sandboxPolicy`:719）                                                                                                    | 证据                                                                                                                                                   | Claude（SDK Options）                                                                                                                                                                                                                                                              | 证据                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 只读             | `sandbox: 'read-only'` + `approvalPolicy: 'on-request'` + `approvalsReviewer: 'user'`，回合 `sandboxPolicy: { type: 'readOnly', networkAccess: false }`（`research/probes/codex.mjs:274–297`）。原生询问由插件**本地直接 decline**，不发卡（D8）          | `REC/codex-readonly-1796131930084.jsonl:71–73,126–128,138–140,230`：三次询问都被拒，目标未写。只证明「只读加拒绝」样本，不证明内核不可绕过（V05 未完） | **暂无可证明组合，该档保持禁用**。`plan` 只是提示词前言（`T:2172` 的 `planModeInstructions` 注释：CLI 包的是一层 read-only enforcement **preamble**，即系统提示），不能冒充。候选探针：`dontAsk` + 显式 `allowedTools` 只读集合 + `sandbox`（`T:2393`）+ 配置来源受控，须 V05 实测 | `REC/claude-readonly-1796131959646.jsonl:83` 只测了禁用工具，不能当方案  |
| 越界询问（默认） | `sandbox: 'workspace-write'` + `approvalPolicy: 'on-request'` + `approvalsReviewer: 'user'`，回合 `sandboxPolicy: { type: 'workspaceWrite', writableRoots: [cwd], excludeSlashTmp: true, excludeTmpdirEnvVar: true, networkAccess: false }`；询问走宿主卡 | approval、duplicate、timeout、cancel 四类录制（见 3.1）                                                                                                | `permissionMode: 'default'` **必须显式给**（`T:2153` 段：省略时可能落到 auto），`permissionPrompts: 'host'`（缺省，`T:2193`），`canUseTool` 走宿主卡。工作区内写也会询问（D6）                                                                                                     | `REC/claude-approval-1796131856444.jsonl:95,115,134` 三次都是 Write 回调 |
| 自动             | 同越界询问，但 `approvalsReviewer: 'auto_review'`；仍有询问时走宿主卡                                                                                                                                                                                     | `REC/codex-auto-1796131969181.jsonl:217`：无宿主请求，目标写入                                                                                         | `permissionMode: 'auto'`，分类器决定不了时走 `canUseTool` 到宿主卡；能力门控看 `ModelInfo.supportsAutoMode`（`T:1529`），不支持就禁用该档（P1）                                                                                                                                    | `REC/claude-auto-1796132011160.jsonl:77` 仍有一次回调，`:151` 写入       |
| 完全放行         | `sandbox: 'danger-full-access'` + `approvalPolicy: 'never'`（插件现状 codex.ts:77–86）；不会产生询问                                                                                                                                                      | 本轮没有录制                                                                                                                                           | `permissionMode: 'bypassPermissions'` + `allowDangerouslySkipPermissions: true`（`T:2179`）                                                                                                                                                                                        | 本轮没有录制                                                             |

说明：`approvalPolicy` 的枚举（`untrusted|on-request|never` 及 granular 对象）、`approvalsReviewer`（`user|auto_review|guardian_subagent`）、`SandboxMode` 三值都出自上述 schema。granular 的 `request_permissions` 缺省为 false，这是 `item/permissions/requestApproval` 没有触发的可能原因之一，属于推测，未证实。

### 3.4 审计记录内容（每次原生询问）

由宿主闸门写入，插件不能自写：

| 记录                                                 | 字段                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 中央 `approval.requested`（approval-audit.ts:55–68） | `workspaceId`、`sessionId`、`callId`（插件关联键）、`toolName`、`resourceKind`、`actionSummary`、`targetSummary/targetMatcher`、`rawInput`（冻结 input，附原生关联：Codex 的 threadId/turnId/itemId，Claude 的 toolUseID/requestId，**脱敏后**），**新增 `requester { pluginId, name }`** |
| 会话日志 `approval.requested`                        | approvalId、auditId、callId、toolName、actionSummary、`mode`、`modeSource`                                                                                                                                                                                                                |
| 中央 `approval.resolved`                             | decision（approved/denied/cancelled/unavailable）、decisionSource（user/deny-rule/hard-protection/mode-policy/no-channel/audit-failure）、`requester`                                                                                                                                     |
| 会话日志 `approval.resolved`                         | decision、source、durationMs                                                                                                                                                                                                                                                              |
| 更正（答复后复核失败）                               | 同 auditId 追加一条 `cancelled` 的 resolved，原记录不覆盖                                                                                                                                                                                                                                 |
| `execution.resolved`                                 | 插件调 `recordExecution`：Codex 取 `item/completed` 里该 item 的 exitCode/status；Claude 取对应 `tool_result.is_error`。回合被中断、拿不到终态时**不写**，并如实记为已知缺口（现有 execution 记录只能表达 ok 布尔，表达不了 unknown）                                                     |

V11 的验收判据是：**每个决策恰好一条 resolved**，更正除外，更正必须可识别。

---

## 4. 失败与取消路径

| 情形                                             | 宿主结局（闸门成因）                                                   | 原生回复                              | 卡片     |
| ------------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------- | -------- |
| 用户点「允许一次」，复核通过                     | allowed-once / answered                                                | accept / allow + updatedInput         | 撤       |
| 用户点「取消审批」                               | cancelled / answered                                                   | D1                                    | 撤       |
| 5 分钟无人答（`DEFAULT_APPROVAL_TIMEOUT_MS`）    | rejected / timeout                                                     | decline / deny                        | 宿主收槽 |
| 用户停止会话                                     | cancelled（`bindStops` → dropSession）                                 | D1 回复后再按 P2 中断回合             | 撤       |
| 插件排空或换代                                   | cancelled（release 修正后）                                            | Codex：进程不一定死，回 D1；Claude 同 | 撤       |
| 原生先结算（serverRequest/resolved、SDK signal） | cancelled（插件 signal 撤回）                                          | 不回复                                | 撤       |
| 进程退役（P2）                                   | cancelled                                                              | 不回复（进程已死）                    | 撤       |
| 会话移到别的工作区或归属变化                     | 答复后复核失败，改判 cancelled 并写更正审计                            | D1                                    | 撤       |
| 迟到点击（槽已收）                               | `session.answer` 回 ok:false（control.ts:504–545 → hub.answer false）  | 无                                    | 早已撤   |
| 重复点击                                         | hub 第二次 answer 返回 false；插件 once 结算器保证只回一次             | 一次                                  | —        |
| 未知 thread、旧代、非活跃 turn                   | 不进宿主                                                               | decline                               | 不出     |
| 宿主旧（没有 askPermission）                     | —                                                                      | 维持 P1 越界暂拒                      | 不出     |
| 无人值守（preapproved 输入）                     | unavailable / no-channel                                               | decline / deny                        | 不出     |
| 执行前审计写失败                                 | rejected / send-failed（audit-failure）                                | decline / deny                        | 不出     |
| 宿主策略拒绝规则、强制保护                       | rejected                                                               | decline / deny                        | 不出     |
| 宿主允许规则、自主模式、完全访问                 | **D2 待定**（现状是 allowed-once / mode-policy 或 allow-rule，不弹卡） | accept / allow                        | 不出     |

---

## 5. 测试与变异计划

### 5.1 平台（中性甲乙夹具；`test/` 镜像 `src/`，import 用 `@/`）

- `packages/topos-host/test/plugin-session-control.test.ts`（扩展）：
  1. 示例插件甲认领会话后调 `askPermission`：帧里 `candidates` 只有一个 allow/call，`approvalMode` 由宿主设置给出，`requester` 带宿主盖章的 pluginId；中央审计和会话日志各一条 requested。
  2. 答「允许一次」得到 allowed-once，requested 与 resolved 各一条，带 requester。
  3. 答取消得到 cancelled，审计 decision=cancelled。
  4. 超时用注入 `TimeoutSeam`，不用墙钟 sleep：结果 rejected/timeout，**`requests.list(sessionId)` 为空**。
  5. 排空（触发 `onDrain`）时权限槽被兑现为 cancelled，`list` 为空。
  6. 答复与返回之间插入排空，结局改判 cancelled，并且有更正审计。
  7. 撤回 signal：卡片消失，结局 cancelled；排队中被撤回的请求轮到时不再发帧。
  8. 回答 session、workspace 候选 id 判 MISMATCHED；回答 `approvalScope: 'workspace'` 判无效。
  9. 缺 `violation` 判拒，且**不是 allowed-once**。
  10. 示例插件乙对甲的会话调用时抛 NOT_OWNED。
  11. 同一会话两条并发请求：串行出卡，第二条在第一条结算前不发帧。
- `packages/topos-plugin-runtime/test/...`：`askPermission` 在代不活跃时抛 `PluginSessionControlUnavailableError`。
- `packages/topos-core/test/security/...`：`offer` 取交集；`requester` 从 subject 带到 request；`snapshotApprovalSubject` 保留新字段。
- `packages/topos-host/test/permission-frame.test.ts`：`requester` 原样透传。
- `packages/topos-app` 组件测试：`requester` 存在时渲染 `data-request-requester`；没有品牌图标时只出名称节点，不出 fallback 图标；只有允许和取消两个动作节点，没有 `data-answer-reject`。

### 5.2 插件（录制回放契约测试）

- **夹具来源**：从 `research/recordings` 中 approval、duplicate、timeout、cancel、permissions、readonly、auto 这几份 Codex 录制和对应的 Claude 录制，一次性转换成插件 `test/fixtures/` 下的脱敏 JSONL。被脱敏成 `{redacted, length}` 的字段换成确定性的合成串。**插件测试不得引用 openspec 路径**（plugin-boundary 第二节第 1 条），出处与 SHA 前缀记在本 change 的 tasks.md。
- Codex 回放（假 app-server 双工，逐行喂 `receive`，断言 `send`）：
  - approval 录制：每条 `requestApproval` 恰好一次 `askPermission`；宿主假答 allowed-once 时发出**逐字节** `{"id":<原id>,"result":{"decision":"accept"}}`。
  - decline 样本：宿主假答 rejected 时发 `decline`。
  - cancel 样本：按 D1 结论断言。
  - duplicate：同一 id 收到两次宿主结算，`send` 只有一条。
  - timeout、cancel 录制：`turn/interrupt` 之后到来的 `serverRequest/resolved` 触发撤回，**不发回复**。
  - 未知 threadId 的请求：不调用 `askPermission`，回 `decline`。
  - `kind` 为 `humanCommand` 时直接回 decline。
- Claude 回放（假 Query，按录制里的 `canUseTool` 参数调用回调）：
  - allowed-once 回 `{behavior:'allow', updatedInput}`，且 `updatedInput` 和冻结快照深等。
  - rejected 回 deny；cancelled 按 D1 断言。
  - signal abort 后宿主请求被撤回，回调 Promise 在有限 tick 内结算（轮询 tick，**不是**固定 sleep）。
  - 任何路径都**不返回 null**。
  - Bash、Write、mcp 三类的 violation 映射。
  - AskUserQuestion 回 deny 且不调用 `askPermission`。
- 档位：只读档收到询问时直接回 decline，不调用 `askPermission`；完全放行档的配置是 `never` / `bypassPermissions`（argv/params 层断言只证明拼装，进程实际权限由真机验收证明，见 arguments.ts:20–24 的教训）。

### 5.3 变异（改坏一处，跑用例，记录变红条数，逐字节还原）

| #   | 改坏处                                          | 应被杀死的用例                 |
| --- | ----------------------------------------------- | ------------------------------ |
| M1  | `release` 改回用输入取消兑现                    | 5.1-5                          |
| M2  | 删掉答复后的复核                                | 5.1-6                          |
| M3  | `offer` 交集不生效                              | 5.1-1、5.1-8；界面出现拒绝本次 |
| M4  | `permission-frame` 丢掉 `requester`             | 帧透传用例、5.1-1              |
| M5  | `finally` 收槽删除                              | 5.1-4                          |
| M6  | guard 返回 undefined                            | 5.1-9                          |
| M7  | Codex 把 allowed-once 映射成 `acceptForSession` | Codex approval 回放            |
| M8  | 插件 once 结算器失效                            | duplicate 回放                 |
| M9  | 去掉 `serverRequest/resolved` 撤回              | timeout、cancel 回放           |
| M10 | 未知 thread 也发卡                              | 未知 thread 回放               |
| M11 | Claude 撤回时返回 null                          | signal 回放（超时失败）        |
| M12 | `SESSION_CONTROL_METHODS` 漏登记                | runtime 用例（方法不存在）     |

杀不死的要如实写出来，并把断言挪到有区分力的那一层，不放宽断言。

---

## 6. 浏览器与真机验收点

**浏览器**（`*.browser.test.ts`，真实 ComposerRequest 链）：

- 亮、暗、宽、430px 窄、减少动态效果，对照 `assets/s03-approval-v3-*.png` 逐项核对：R01 位置、换行不溢出；按钮只有两个；approvalMode 标签和范围行来自 formatter。
- 键盘：Tab 顺序到「允许一次」再到「取消审批」，焦点环可见，Esc 行为沿用现有。

**原生桌面**（每款 CLI 各做一遍，构建提交对应的亮、暗、窄截图，加审计导出片段）：

1. 越界询问档让程序写工作区外文件：出卡，R01 显示正确引擎，点允许后文件存在，审计 requested/resolved/execution 各一条，带 requester。
2. 同样场景点取消：文件不存在，审计为 cancelled，回合行为符合 D1 结论。
3. 卡片挂着时停止会话：卡片消失，文件不存在，没有残留的待答项。
4. 卡片挂着时等 5 分钟（真机做一次；单测用注入计时器）：判拒，卡片消失，之后再点 `session.answer` 回 ok:false。
5. 自动档：Codex 应不出卡（复现 `REC/codex-auto-1796131969181.jsonl`）；Claude 出卡与否如实记录。
6. 只读档（仅 Codex）：越界写不出卡、不写入。Claude 只读档在界面上禁用。
7. 两个会话并发各出一张卡：互不串台，各自回到正确的 thread。
8. 不能用「卡片显示成功」代替原生动作证据（tasks.md P3 验收句），每条都附目标文件存在或不存在的证据。

---

## 7. 风险

1. **Claude 预授权绕过**（已证实，见 3.2）：沿用 CLI 配置时，宿主卡不是总闸。不先解决 D7，就不能宣称「默认越界人工确认」完整。
2. **Claude 只读档没有可证明方案**：按 design 不开放。如果用户要求本期必须有，就得先补 V05 探针。
3. **shell 字段失真**（D9）：选错会让审计里的 command 匹配器、未来的命令规则对不上号。
4. **核心协议次版本与 P1/P2 并发抬号**：会撞号，落盘前先对齐。
5. **toolName 文案**（D3）：除命令类以外，其余类型都需要新文案，不批就只能自动拒绝，能力会缩水。
6. **宿主策略自动放行**（D2）：用户在主循环里攒下的工作区命令允许规则，可能命中原生请求的 command 匹配器（同 cwd、同命令哈希、同 sandboxMode），造成意外的静默放行。
7. **审计 execution 的 unknown 表达不了**：回合中断时没有执行记录。现有 `execution()` 只收 ok 布尔，要扩展就要动 core。
8. **中性原语的两个消费者**：askPermission 只有一个插件调用方（两款引擎）。论证依据是 design §3.1 已准入，并且复用的是主循环同一个闸门，评审可能有异议。
9. **V11 尚未做产品探针**：本方案的宿主端行为都要在 P3-A 用真宿主契约用例证实，不能以本文代替。
10. 录制数量少：`item/permissions/requestApproval` 和 `fileChange` 从未触发，映射只有 schema 证据。

---

## 8. 需要用户决定的事项（不自行决定）

| #   | 事项                                                                           | 选项与影响                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | 「取消审批」对原生回合意味着什么                                               | a) Codex `cancel` / Claude `deny + interrupt:true`：本次不执行，**整个回合中断**（录制已证）；b) `decline` / `deny`：本次不执行，模型继续回合（可能换方式重试）。按钮现有提示是「结束本次审批，操作不会执行」，对回合是否继续没有表态   |
| D2  | 宿主长期允许规则、自主审批模式、完全访问沙箱，能否**不弹卡**直接替原生请求放行 | a) 完全复用（与主循环一致，审计来源记为规则或模式）；b) 插件请求只认宿主的拒绝和强制保护，放行必须人点；c) 只认插件来源专属的规则（目前没有，需要新设计）。design 写的是「取交集」，用 b 最贴字面                                       |
| D3  | 非命令类请求的卡片标题（toolName）                                             | 命令类用「执行命令」（S03 已沿用）。Codex 文件变更、Claude 的 Write/Edit/WebFetch/MCP/其他类各需一句标题，属于**新文案，需要逐条审批**；不批就只能把这些类型自动拒绝、不出卡                                                            |
| D4  | Claude 请求的 R01 名称用「Claude Code」（N02）                                 | approval 里 N02 的出现位置没列 S03（R01 写的是复用 N01），请确认可以复用                                                                                                                                                                |
| D5  | 原生只能给更大范围的请求：Codex 扩权（回合或会话级）、文件变更带 `grantRoot`   | a) 出卡但没有允许候选，只能取消；b) 不出卡直接拒绝，写审计。design §4 已裁定「不能批准更大范围」，这里只决定呈现方式                                                                                                                    |
| D6  | Claude 越界询问档里，工作区内的写操作是否也要人确认                            | a) `default`：工作区内 Write 也出卡（录制已证，卡会很多）；b) `acceptEdits`：工作区内编辑自动放行，但未验证是否限于工作区，需要先补 V05 探针；c) 插件按路径自行放行工作区内写，相当于 Topos 自建分类器，与 design「不是自建分类器」冲突 |
| D7  | Claude 用户、项目配置里的预授权规则会绕过宿主卡                                | a) 接受并如实标注：默认档不宣称全覆盖；b) 不加载用户和项目设置（`settingSources` 受控），同时会丢失 CLAUDE.md 等配置，与 design §3.4「沿用本机配置」冲突；c) 用其他强制手段，需探针                                                     |
| D8  | 只读档的原生询问由插件直接拒绝、不出卡，是否需要进审计账本                     | a) 经现有 `PluginUserRuntime.audit` 写一条（插件自报，来源可辨）；b) 不进审计，只留会话事件                                                                                                                                             |
| D9  | 命令目标的 shell                                                               | 核心类型只有 `bash`/`powershell`，原生请求不报 shell。a) 按平台推定（可能失真）；b) core 增加一个中性值，比如「未声明」，同时涉及界面 formatter；c) 不给 command 目标，改用 `tool.side-effect`，卡片范围行会和 S03 图不一致             |
| D10 | 原生浮窗能否回答插件来源的请求                                                 | 浮窗不显示 R01。a) 插件来源请求一律不可在浮窗作答，只能回原任务；b) 沿用现状（仅只读、低风险、单条时可答）                                                                                                                              |
| D11 | 命令行组合根是否纳入 P3                                                        | 命令行通道不走策略和审计，也没有会话控制端口。a) P3 只做桌面；b) 命令行同步接入，需要另行设计                                                                                                                                           |
| D13 | Claude 经 canUseTool 发来的提问或流程类工具（AskUserQuestion、ExitPlanMode）   | a) P3 一律拒绝，P4 再接提问；b) 映射到现有 InputRequest 卡（文案和交互需要审批）                                                                                                                                                        |
| D14 | 主循环闸门超时后 hub 槽残留（§1.4 顺带发现）                                   | a) 另开一单修；b) 在 P3-A 一起修（超出 P3 范围，需批准）                                                                                                                                                                                |

（D12 已不需要决定：超时沿用宿主现有的 `DEFAULT_APPROVAL_TIMEOUT_MS = 300_000`，design §4 已经定了「取宿主现有策略」。）

---

## 9. 切片（按可独立提交排序）

| 切片     | 内容                                                                                                                                                                                                                                  | 依赖                                                                                                                                             | 独立验收                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **P3-A** | 平台原语：node-api `askPermission` 类型；runtime 白名单；core 的 `offer`/`requester`、`PermissionRequest.requester`、审计字段、协议次版本；host 的每会话闸门、复核、收槽、release 修正、撤回；帧透传；§5.1 全部用例和 M1–M6、M12 变异 | 无产品依赖。需要 D2、D9 的结论，因为它们决定闸门参数和 violation 形状；协议号与 P1/P2 对齐                                                       | 中性甲乙契约全绿；真宿主（不是假 hub）跑通一次请求、答复、审计。没有插件调用者也自成一条可测的宿主路径 |
| **P3-B** | 界面 R01：ComposerPermissionAnswer 头部、BrandIcon；浏览器矩阵对照 S03 图                                                                                                                                                             | P3-A；D4、D10                                                                                                                                    | 浏览器亮、暗、窄、减少动态、键盘逐项过。没有插件时不渲染，不出现死元素                                 |
| **P3-C** | Codex 映射：三类 server request 归一、单次答复、once 结算、serverRequest/resolved 撤回、未知 thread 和旧代拒绝；把 P1「越界暂拒」换成 `askPermission`；回放契约与 M7–M10 变异                                                         | P3-A；**P2 常驻 app-server**（按 threadId 路由 server request、进程代号、退役结算回调、活跃 turn 表）；**P1 四档状态**和临时拒绝路径；D1、D3、D5 | 回放全绿；真机：越界写出卡，允许和取消各一次，停止一次，原生结果与审计一致                             |
| **P3-D** | Claude 映射：canUseTool 归一、allow+updatedInput、deny、撤回、绝不返回 null、提问类拒绝；回放契约与 M11                                                                                                                               | P3-A；**P2 的 SDK 持久 Query 与 supervisor 桥**（V04）；P1 四档和显式 `default` 模式；D1、D3、D6、D7、D13                                        | 同上，Claude 真机；预授权绕过按 D7 的结论如实标注                                                      |
| **P3-E** | 档位收口：越界询问和自动档接宿主卡；只读档本地拒绝（D8）；Claude 只读与自动按能力矩阵禁用或开放；完全放行不出卡；补跑 V05 缺口探针（最多 2 次 Claude 探针，临时目录）                                                                 | P3-C、P3-D、P1                                                                                                                                   | 四档×两款程序的矩阵每格都有实测结论，不能证明的格子在界面上不可选                                      |
| **P3-F** | 合并验收：§6 真机清单、审计导出核对、变异汇总、tasks.md 勾选与已知口子                                                                                                                                                                | 全部                                                                                                                                             | tasks.md P3「独立验收」原句逐条满足                                                                    |

可以并行的：P3-A 和 P2 并行；P3-B 在 P3-A 之后即可做，不等 P2；P3-C 和 P3-D 互不依赖。

## 10. 明确不做

- 不新增审批中心、不新增「拒绝本次」按钮、不新增未批文案；不往 `chain` 写新的人类可读字符串。
- 不使用 `acceptForSession`、execpolicy 和网络长期规则、`updatedPermissions`、`user_permanent`。
- 不用 `plan` 冒充只读，不自建「工作区内写自动放行」分类器（除非 D6 选 c）。
- 不在新进程代重发任何批准，不对未知 thread 发卡。
- 平台包不出现任何引擎名、SDK 名或协议方法名；这些只出现在插件适配层。
