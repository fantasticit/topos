# 第二期实施方案：会话引擎工具桥

写于 2026-12-02，行号以分支 `feat/browser-automation` 的 `82fa75f79` 为准。只读代码得出，没有运行任何实现。
凡标「未核实」的条目是没有读到源码或没有实测的事实，落地时先核实再动手；没有标的行号与函数名都是读过原文的。

探针结论以 `spike-engines.md` 为准，本文不重复论证。`design.md` 第 2 节里被探针推翻的部分，以及本文对它的三处偏离，集中列在 §0.2。

路径约定：不带前缀的路径相对仓库根；`引擎包/` 指 `packages/topos-plugin-local-engines/`。

---

## 0. 结论

### 0.1 一句话方案

平台新增一个中性原语「会话工具访问」：认领了一条会话的插件，可以列出并调用这条会话里已启用插件贡献的工具；调用在宿主里走 `dispatchToolCalls`，也就是主循环执行工具的那一个函数，预检、审批闸门、执行前拦截点、执行、审计一步不少。引擎插件把这个端口翻译成两种传输：Claude 用 SDK 进程内服务，Codex 用本机 HTTP 端点加线程级配置。

### 0.2 与 `design.md` 第 2 节的出入

| 设计稿原文                                     | 本方案                                                                           | 理由                                                                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 端口挂在 `PluginSessionInput.tools`（§2.1）    | 挂在 `PluginSessionControl.tools(session, options)`                              | 见 §1.2。输入是一份冻结的数据，端口是带生命周期的活对象；引擎插件现有的申请端口正是经会话控制端口按会话取的，照同一条路接最短 |
| Codex 审批「加一个只对本桥放行的分支」（§2.3） | 服务条目带 `default_tools_approval_mode: "approve"`，征询分支保持一律拒绝        | 探针 §2.4                                                                                                                     |
| 「没有密钥槽，不用请求头令牌」（§2.3）         | 路径段加线程级 `http_headers` 令牌两道                                           | 探针 §3                                                                                                                       |
| 关闭键用 `features.*` 与三个插件开关（§2.4）   | 只下发嵌套写法的 `unified-computer-use@openai-bundled`，不下发 `node_repl`       | 探针 §4                                                                                                                       |
| 宿主实现「同一条分发与审批」，未指明函数       | core 新增 `createToolRuntime`，内部就是 `createToolSuite` 加 `dispatchToolCalls` | §1.4                                                                                                                          |

### 0.3 切片

S1 core 工具运行时 → S2 契约与清单声明 → S3 宿主实现 → S4 引擎插件公共层 → S5 Claude → S6 Codex → S7 真实冒烟与验收。S5 与 S6 互不依赖，可并行。

---

## 1. 平台原语

### 1.1 类型定义

新文件 `packages/topos-plugin-node-api/src/session-tools.ts`，由 `src/index.ts` 转出（与 `:64` 的 `session-input.js` 并排）：

```ts
import type { ToolKind, ToolUiPresentation } from '@topos/core/protocol'; // 导出位置未核实，见下
import type { ToolResult } from '@topos/core';

/** 一件对认领者可见的工具：字段全部取自工具自己的声明，平台不改写。 */
export interface PluginSessionToolDescriptor {
  readonly name: string;
  readonly description: string;
  /** 工具声明的入参 JSON Schema，原样。 */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** 工具声明的类别与展示快照；没声明即缺省。 */
  readonly kind?: ToolKind | undefined;
  readonly presentation?: ToolUiPresentation | undefined;
}

export interface PluginSessionToolAccessOptions {
  /** 执行方此刻的沙箱档；工具面按它装配。与 `PluginPermissionRequest.sandboxMode` 同义。 */
  readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
  /** 审批卡与审计上的请求方；插件标识由平台按端口身份盖章。 */
  readonly requester: { readonly name: string; readonly product?: string | undefined };
  /** 无人值守（`PluginSessionInput.preapproved`）：只会收得更严。 */
  readonly unattended?: boolean | undefined;
}

export interface PluginSessionToolCallOptions {
  /** 执行方对这次原生调用的关联键；进审批、审计，平台不解释。 */
  readonly callId: string;
  /** 执行方撤回这次调用：停在审批上的收卡并以取消结算，执行中的交给工具自己的取消。 */
  readonly signal: AbortSignal;
}

export interface PluginSessionToolOutcome {
  /** 与主循环工具结局同一组取值。 */
  readonly status: 'ok' | 'error' | 'rejected' | 'cancelled';
  /** 交还执行方（模型）的结果；被拒与取消时正文是闸门给的说明。 */
  readonly result: ToolResult;
}

export interface PluginSessionToolAccess {
  list(): Promise<readonly PluginSessionToolDescriptor[]>;
  call(
    name: string,
    input: unknown,
    options: PluginSessionToolCallOptions,
  ): Promise<PluginSessionToolOutcome>;
}
```

`ToolUiPresentation` 与 `ToolKind` 引擎包今天从 `@topos/core/protocol` 引（`引擎包/src/providers/engine-events.ts:19` 引了 `ToolKind`）；`ToolUiPresentation` 的确切导出入口未核实，写这个文件前先 grep。

挂载点在 `packages/topos-plugin-node-api/src/session-input.ts` 的 `PluginSessionControl`，加在 `askPermission`（`:270-274`）之后：

```ts
/**
 * 取本插件认领的这条会话的工具访问。不在认领中即抛 PLUGIN_SESSION_NOT_OWNED；清单没有声明
 * 会话工具访问即抛（见 §1.3）。认领收回后，已取得的端口上的调用一律以取消结算。
 */
tools(session: PluginSessionRef, options: PluginSessionToolAccessOptions): PluginSessionToolAccess;
```

### 1.2 为什么挂在会话控制端口而不是会话输入

三条都是读代码得出的：

1. `PluginSessionInput` 在分发闸里被逐字段复制并冻结（`packages/topos-plugin-runtime/src/session-inputs.ts` 的 `inputFor`，`persona` 与 `context` 都是 `Object.freeze({...})` 复制），它是数据。工具访问要持有一次运行作用域、一个闸门、若干停着的审批卡，是活对象，寿命跟认领走，不跟某一句输入走。
2. 引擎包已有一个形状相同的先例：越界申请端口。它不是从输入拿的，而是 `引擎包/src/node/session-input/index.ts:73` 的 `permissionFor(task)` 按任务现取，底下是 `host.askPermission(session, …)`，即会话控制端口。执行链在 `引擎包/src/provider-execution.ts:28` 取、`:42` 放进轮次。工具端口照同一条路接，改动点一一对应。
3. 人格是存在任务上的（`引擎包/src/task-manager.ts:103`、`provider-execution.ts:39`）。挂在输入上的端口没法存进任务，只能另开一张按会话的活表，再处理「这一句被插件自己排队、晚些才执行」时端口属于哪一轮的问题。挂在控制端口上没有这个问题：归属判据就是 `requireOwned`（`packages/topos-host/src/plugin-session-control.ts:296-302`）。

「只交给被点名的引擎拥有者」这条约束因此不靠分发闸，靠归属：没认领这条会话的插件调 `tools()` 直接抛。

代价：`design.md` §2.1、§2.5 与 `tasks.md` P2 第 1、4 条的措辞要随之改（`PluginSessionInput.tools` → `PluginSessionControl.tools`；`bound-session.ts:108-131` 那一条不再需要改）。

### 1.3 清单声明与协议次版本

契约里的次版本下限现值到 1.15（`packages/topos-plugin-contract/src/session-declarations.ts:9-11` 的 `SESSION_CONTEXTS_MIN_PROTOCOL`；1.13 在 `session-engine-declaration.ts:41-43`，1.14 在 `source-quota.ts:38-40`）。本期升到 **1.16**。

做法照 `session-declarations.ts:36-52` 的现成写法：

- `packages/topos-plugin-contract/src/session-declarations.ts` 加 `SESSION_TOOL_ACCESS_MIN_PROTOCOL = { major: 1, minor: 16 }` 与 `declares.sessionToolAccess`（取值只有 `true` 或缺省）的解析；低于 1.16 的清单写了它即拒。
- `packages/topos-plugin-contract/src/types.ts` 的 `declares` 加同名可选字段（`ToposPluginManifest` 在 `:510` 附近，`declares` 的确切行号未核实）。
- 引擎包 `package.json:6` 的 `"protocol": "1.14"` 改 `"1.16"`，`declares` 加 `"sessionToolAccess": true`；发行清单 `distribution/topos-plugin-bundles.json` 里引擎包那一条同步（条目在 `:383` 起，逐字段位置落地时核对）。

为什么要一个声明而不是只升版本：`control/rules/plugin-boundary.md` 第二节第 6 条要求插件间调用必须声明。这个端口让一个插件替模型触发别的插件的工具，虽然经平台中转、走平台闸门，仍是一条新通道。声明让它在清单上看得见，宿主也有了「没声明就不签发」的最小权限判据。不要声明的做法更省（少动契约包两个文件），代价是通道不可见。这一条列在 §7 待确认。

协议协商不用动：`packages/topos-plugin-runtime/src/protocol-negotiation.ts:9` 只比主版本。

### 1.4 复用主循环链路：core 的改动

主循环执行一件工具的全部步骤都在 `packages/topos-core/src/loop/pipeline.ts` 的 `dispatchToolCalls`（`:701-722`）里：

| 步骤                                                     | 位置                                         |
| -------------------------------------------------------- | -------------------------------------------- |
| 已中止、无名、入参残缺、未知工具的分流                   | `settle` `:551-571`                          |
| 入参预检 `Tool.precheck`                                 | `prechecked` `:398-414`                      |
| 审批：`effectOf`、`target`、沙箱档、只读档的写入追加审批 | `authorize` `:313-349`                       |
| 未放行即不执行，结局记 `rejected` 或 `cancelled`         | `attempt` `:440-446`                         |
| 执行前拦截点 `TOOLS_PRE_EXECUTE`                         | `decidePre` `:282-293`，`attempt` `:450-460` |
| 审批后目标复核                                           | `attempt` `:475-493`                         |
| 用审批时冻结的入参执行                                   | `attempt` `:448`、`:494`                     |
| 执行结果写安全审计                                       | `recordExecution` `:516-536`                 |
| 执行后拦截点、输出预算与溢出                             | `runOne` `:655-669`                          |

主循环自己就是这样调的（`loop/step.ts:719-733`）。桥不另写任何一步，只再调一次这个函数。

问题在于拿到与主循环同一份的四样入参：工具表、`ToolContext`、闸门、事件总线。它们今天在 `createAgent`（`composition/agent.ts:462-537`）里装出来，而 `createAgent` 同时要建模型客户端（`:528`）、装派生运行扩展（`:473`）。引擎会话没有平台模型，也不跑平台循环。所以 core 加一个不带模型的装配口：

新文件 `packages/topos-core/src/composition/tool-runtime.ts`，由 `composition/index.ts` 转出（该文件 270 行；包入口 `src/index.ts:39` 是 `export * from './composition/index.js'`，不用动那份已顶到行数上限的入口）：

```ts
export interface ToolRuntime {
  readonly tools: readonly Tool[];
  readonly policy: ToolSuite['policy'];
  call(
    call: ToolCallRecord,
    options: { readonly signal: AbortSignal; readonly requester?: PermissionRequester | undefined },
  ): Promise<ToolCallOutcome>;
}

export function createToolRuntime(
  run: RunContext,
  config: ToolSuiteConfig &
    Pick<
      AgentConfig,
      | 'boundary'
      | 'boundaryForTools'
      | 'permission'
      | 'approvalPolicy'
      | 'approvalTimeoutMs'
      | 'toolFinalizers'
      | 'availableToolNames'
      | 'kindOf'
      | 'now'
    >,
): ToolRuntime;
```

内部只调现有函数：

1. `createToolSuite(run, config)`（`composition/tools.ts:503-616`）——内置工具、提问工具、`extraTools`、`toolExtensions` 逐条求值（`appendExtensionTools` `:470-489`）。
2. `finalizeAgentTools`（`agent.ts:652-663`，今天是文件内私有函数，挪到可共用的位置）——会话级工具筛选走的就是 `toolFinalizers`。
3. `availableScoped`（`agent.ts:666-674`，同样私有，同样挪）——召唤给的工具上限。
4. 每次 `call` 建一个闸门：把 `approvalGateOf`（`agent.ts:247-271`）改成两处共用，并允许把本次调用的 `signal` 与 `run.signal` 合并（`AbortSignal.any`）。每次调用一个闸门是现成先例（`packages/topos-host/src/plugin-session-permission.ts:142`），审批策略对象一个认领只建一份、各闸门共用。
5. `dispatchToolCalls([call], { runId: run.runId, tools, context: suite.context, bus: run.session.workspace.process.registry.events, gate, signal, kindOf, now })`。总线取法与 `runLoop` 一致（`agent.ts:702`）。**不传 `events`**：这类调用的工具行由认领者自己上屏（§3.5），宿主不再发一份工具帧。

刻意不做的三件，各有理由：

- 不装派生运行扩展（`installAgentExtensions`）。它们贡献的工具依赖循环的 `prepare` / `settle` / 认领源（`agent.ts:552`、`:560-566`、`:606-613`），没有循环就是坏的。
- 不做专家白名单裁剪与延迟加载。前者属于平台循环的专家配置，后者是平台循环省上下文的手段，引擎各有自己的。
- `ToolDispatchOptions` 加一个可选的 `requester`，在 `authorize` 里并进审批主体（`pipeline.ts:327` 那次 `gate.authorize`；主体已有这个字段，`security/types.ts:199`）。这是唯一一处动管线的改动，零插件时等于没有。

「每次调用一个闸门」有一处未核实：用户在卡上选「本次任务内这个工具不再询问」时，那份授权存在策略对象里还是闸门实例里。存在闸门里的话，换闸门就丢了。S1 的用例要钉这一条（同一个运行时连调两次，第一次选该档，第二次不出卡）；红了就改成一个运行时一个闸门，单次撤回改走闸门的撤回通道。

### 1.5 哪些工具对引擎可见

判据只有一条，中性，不看插件名：

> `createToolRuntime` 装出的最终工具表里，**带所有者的那些**（`Tool.owner !== undefined`）。

所有者由注册面按受信清单盖章，插件自报的会被覆盖（`packages/topos-core/src/tools/types.ts` 的 `Tool.owner` 注释，约 `:292-295`；盖章处在 `packages/topos-plugin-runtime/src/agent-materialization.ts:116`、`:141`）。于是：

- **可见**：已启用、当前一代在运行的插件经 `tool` 贡献交出的工具。启用判据与主循环同一处（`enabledPluginIdsOf`，`packages/topos-host/src/run-wiring.ts:219`），物化同一个函数（`materializeAgentContributions`，`run-wiring.ts:445-450`）。召唤给的工具上限照样生效（`availableToolNames`，`run-wiring.ts:472`）。
- **不可见**：没有所有者的工具，即 core 内置的文件读写、搜索、命令执行，以及提问工具。理由不是「引擎有等价物所以特判」，而是这些工具的边界是平台沙箱加平台工作区守卫，引擎做同一件事走的是引擎自己的沙箱加越界申请（`askPermission`）。两套边界并存，模型会挑松的那一套。
- **不可见**：派生运行扩展贡献的工具（§1.4）。它们不在 `createToolSuite` 的产出里，不需要过滤。

「内置工具一律没有所有者」是从类型注释与盖章位置推出的，没有逐件核对。S3 的第一条用例钉它：零插件时 `list()` 为空。

已知的重叠：别的插件贡献的工具里可能有引擎也自带的能力（例如取网页）。平台不按能力去重，那需要认识工具在做什么。重叠的后果是模型面前有两件，其中平台这一件走平台审批。本期接受，记进已知口子。

### 1.6 宿主实现

新文件 `packages/topos-host/src/plugin-session-tools.ts`，由 `plugin-session-control.ts` 的 `createPluginSessionControl`（`:380-475`）接入，写法与 `askPermission`（`:419-432`）并排：`requireOwned` 之后把 `{ host, plugin, session, claim, stillOwned }` 交给新文件。`PluginPermissionScope`（`plugin-session-permission.ts:42-49`）原样复用。

认领记录 `SessionClaim`（`plugin-session-control.ts:48-55`）加一格 `toolRuntime`（一个带 `close()` 的句柄）。第一次 `list()` 或 `call()` 时惰性打开，`release()`（`:247-273`）里关闭。`plugin-session-control.ts` 现有 475 行，新增只放接线，实现都在新文件。

打开一次做的事，逐项对应主运行装配（`packages/topos-host/src/run-driver.ts` 的 `startRun`，`:527-693`）：

| 步骤             | 复用                                                                       | 主运行里的位置                                                                                                             |
| ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 会话与运行作用域 | `openSessionContext`、`beginRun`                                           | `run-driver.ts:543-544`                                                                                                    |
| 帧日志           | `host.journalOf(sessionId, runId)`                                         | `:553`                                                                                                                     |
| 执行环境         | `execConfigOf(host, root, sandboxMode)`                                    | `:559`                                                                                                                     |
| 插件装配         | `runWiringOf(...)`                                                         | `:561-575`，实现在 `run-wiring.ts:359-404`                                                                                 |
| 沙箱档与边界     | `runtimeAccessOf(...)`                                                     | `:576`，定义在 `:290`                                                                                                      |
| 审批策略         | `host.security.policyFor({ workspaceId, session, unattended, requester })` | `run-approval-policy.ts:12-17`；带 `requester` 的写法见 `plugin-session-permission.ts:151-156`                             |
| 应答通道         | `hostPermissionResponder(host, sessionId, journal, { parked })`            | `permission-responder.ts:19-43`；`parked` 把槽记进 `claim.asks`，同 `plugin-session-permission.ts:145-150`                 |
| 插件运行附件     | `activateScopedPluginRun(...)`、`pluginRun.ready({ tools }, config)`       | `:463`、`:655-672`；`ready` 只要一个带 `tools` 的对象（`packages/topos-plugin-runtime/src/run-attachment-lifecycle.ts:8`） |
| 工具运行时       | `createToolRuntime(run, config)`                                           | 对应 `createAgent` `:671`                                                                                                  |

三处要先处理：

1. `startRun` 里这些步骤是内联的，其中几个函数是文件内私有（`permissionSlotOf` `:139`、`askResponderOf` `:180`、`activateScopedPluginRun` `:463`）。S3 先做一次不改行为的抽取：把「装出这一轮的配置」这一段搬进新文件 `run-assembly.ts`，主运行与工具访问都调它。`run-driver.ts` 现有 740 行，抽取本身也在给它减负。
2. `runWiringOf` 要一个模型档案（`run-wiring-types.ts` 的 `WiringInput.profile`），而实际只读了 `contextWindow` 一个字段（`run-wiring.ts:412`）。把入参收窄成只要这一个可选字段，引擎会话不给。
3. `runWiringOf` 要一个提问通道 `ask`。工具访问给的是「恒回不可用」的那一种（`askResponderOf` 无人值守分支，`run-driver.ts:180` 起，具体行未核实），因为内置的提问工具不对引擎可见，而插件工具在执行中向用户发起的提问（P3 接管卡的前置）本期不接。

归属与代次复核照会话权限请求的先例：闸门的 `revalidate` 写 `!signal.aborted && scope.stillOwned() && generationActive(host, plugin)`（`plugin-session-permission.ts:157`、`:95-98`）。`createToolRuntime` 的闸门选项里要能带上这一格（`approvalGateOf` 今天没传 `revalidate`，S1 加成可选）。会话换绑、插件停用、用户切换后迟到的调用因此一律不执行。

执行前拦截点里宿主自己的三道闸（`tool-gate.ts:25-29`）照常经过，但它按运行标识找会话（`sessionIdOfRun` `:95-97`，查的是会话表上登记的运行）。工具访问的运行没有登记在会话表上，所以本机网页接管与写锁两道对它不生效，子进程预算那道照常。对插件工具这与派生运行今天的行为一致（同一段注释 `:79-80`），本期不动。

记账：审批的两本账（中央审计与会话日志）由策略对象写，执行结果由 `recordExecution` 补写，都是既有路径。调用与结果的会话记录由认领者自己的任务日志承担（引擎包把工具开始与结束定形后落盘，重放走它自己的会话投影），平台不为这类调用新增会话事件类型。`design.md` §2.1 末尾那条「记账形状未核实」按此收口；如果评审认为平台日志里也必须有一条，另开切片，不在本期。

命令行组合根不实现这个端口（它不装引擎包，`tasks.md` 已知口子里已有）。`PluginSessionControl` 在命令行那侧有没有实现、加了方法之后要不要补一个「不支持」的桩，未核实，S2 时 grep `createPluginSessionControl` 与 `PluginSessionControl` 的全部实现方。

---

## 2. 审批

### 2.1 出卡与等待

引擎那一层对桥接工具预先放行（Claude 的 `allowedTools`，Codex 的 `default_tools_approval_mode`），所以一步只会有平台这一张卡。

出卡走的是主循环同一个应答通道：`hostPermissionResponder` 发请求帧、把会话置为等待输入、把请求停在请求表上（`permission-responder.ts:25-41`）。卡片候选、范围档位、规则命中全部由闸门按工具的 `security` 声明生成，与主模型会话里看到的是同一张卡。请求方经 `requester` 进卡片与审计。审批卡上请求方那一行在工具类审批上是否会显示，未核实（要读 `packages/topos-host/src/permission-frame.ts` 与界面的卡片组件）；不显示的话是一处界面改动，按 §7 处理。

等待期间引擎那边的工具调用一直挂着：Claude 是进程内处理函数没返回，Codex 是那次 HTTP 请求没答复。

审批卡与引擎越界申请卡的串行：越界申请按 `claim.permissionTail` 串行（`plugin-session-permission.ts:189-192`），「同一会话同一时刻只出一张卡」。工具访问的审批走闸门自己的队列。两者同时发生时会不会并排出两张卡，未核实。S3 加一条用例；并排的话把工具访问的审批也挂到 `permissionTail` 上。

### 2.2 超时

闸门的人工等待缺省 300 秒（`packages/topos-core/src/security/approval.ts:64`），到点按拒绝结算并收卡，`call()` 返回 `status: 'rejected'`，正文是闸门给模型的说明。

引擎侧的超时必须比它长，否则引擎先放弃、平台卡还摆着：

- Claude：进程内服务配置有 `timeout` 字段（`sdk.d.ts:1317-1342`），单位与缺省值未核实。
- Codex：服务条目的 `tool_timeout_sec`（Cindy 用过这个键，0.171.0 上是否仍有效未核实，探针 §2.4 末尾）。

两边都设成 600 秒量级，并在 S5、S6 各做一次「处理函数挂 6 分钟再返回」的实测（§6.2）。引擎先超时的那一种情形，桥靠撤回信号收场（下一小节），不依赖超时数值相等。

### 2.3 取消

三个来源，都落到 `call()` 的 `signal` 或认领的中止信号上：

| 来源                     | 传到平台                                                                                                                               | 平台结局                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 用户点停止               | `bindStops`（`plugin-session-control.ts:322-334`）撤掉停着的卡、中止 `claim.permissions`；工具访问的运行作用域同时 `run.abort(reason)` | 等审批的以 `cancelled` 结算；执行中的工具收到 `context.signal` |
| 引擎自己放弃这次调用     | Claude：处理函数的 `extra.signal`。Codex：HTTP 请求被对端关闭                                                                          | 同上，只影响这一次调用                                         |
| 认领收回、插件停用或换代 | `release()` 关闭工具运行时；`revalidate` 不再成立                                                                                      | 迟到的放行改判取消，工具不执行                                 |

回给引擎的形态：`rejected` 与 `cancelled` 都翻成一条 `isError: true` 的工具结果，正文用闸门给的 `modelText`，不新增文字。引擎那一轮继续，由模型决定下一步。这与引擎越界申请的既有取舍一致（`引擎包/src/providers/codex-permission.ts` 文件头「取消审批 = 拒绝本步、模型继续本轮」）。

浏览器工具本身今天不接取消信号（`tasks.md` 已知口子「工具调用不可取消」），所以执行中的浏览器动作会跑到自己的超时。这是工具的口子，不是桥的。

### 2.4 无人值守

本期缺省：**无人值守的一句不提供工具访问**。`options.unattended === true` 时 `list()` 返回空表，`call()` 直接以拒绝结算，正文用闸门「无通道」那一句（core `approval-verdict.ts` 的 `NO_CHANNEL`，引擎包已有逐字相同的引用，`引擎包/src/providers/claude-permission.ts` 的 `REFUSED_QUESTION`）。

为什么不照设计稿「按闸门既有规则判无通道」直接接上：主运行的无人值守靠预先批准对象同时做两件事，放行来源记账与可写集合收窄（`run-driver.ts:300-316` 的注释）。会话控制端口这一层只有一个布尔，拿不到那份预先批准。直接接上的结果是自主审批模式或完全访问档下，无人值守的引擎会话可以静默执行任何插件工具，而没有对应的收窄。

这比 `design.md` 文末「支持范围」里已记的边界更严。那一条写的是「无人值守输入下需要审批的调用判不可用，不出审批卡」，言下之意是不需要审批的调用照常执行；本方案连不需要审批的也不给。是收紧不是放宽，但它让「定时任务里用引擎加浏览器」在本期不可用，也与已记边界的字面不一致。列在 §7 待确认；要按已记边界放开，需要把预先批准对象一路带到端口，另开切片。

---

## 3. 引擎插件侧

### 3.1 公共层

| 文件                                                            | 改动                                                                                                                                                                                                            |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `引擎包/src/ports.ts` `:76-107`                                 | `ProviderTurn` 加 `tools?: ProviderToolsPort`。端口两个方法：`descriptors()` 与 `invoke(name, input, { callId, signal })`，返回已翻成 MCP 工具结果形状的 `{ content, isError }`                                 |
| `引擎包/src/task-types.ts` `:143` 旁                            | 执行选项加 `toolsFor?: (task) => ProviderToolsPort \| undefined`，与 `permissionFor` 并排                                                                                                                       |
| `引擎包/src/provider-execution.ts` `:28`、`:42`                 | 取 `options.toolsFor?.(getTask())`，有则放进轮次                                                                                                                                                                |
| `引擎包/src/node/session-input/context.ts` `:32-48`、`:111-121` | 上下文加 `tools(session, options)`，包一层插件收场信号，写法同 `askPermission`                                                                                                                                  |
| `引擎包/src/node/session-input/index.ts` `:73`、`:221`          | `toolsFor: (task) => engineToolsPort(host, task)`                                                                                                                                                               |
| 新 `引擎包/src/node/session-input/engine-tools.ts`              | 照 `engine-permission.ts` 写：只给引擎档案的任务；`sandboxMode` 取任务档位（复用 `sandboxModeOf`，`engine-permission.ts:15-22`）；`requester` 取引擎表的显示名与品牌种子；`unattended` 取这一句的 `preapproved` |
| 新 `引擎包/src/providers/tool-bridge.ts`                        | 与传输无关的那一半：`ToolResult` → MCP 结果的翻译、服务名常量、工具集摘要（给配置指纹用）                                                                                                                       |

`unattended` 怎么从输入带到任务：`PluginSessionInput.preapproved`（`session-input.ts:38`）今天在引擎包里落到哪一格未核实，S4 先 grep `preapproved`。

服务名用一个中性常量，暂定 `topos_tools`。它会出现在引擎给模型的工具名里（Claude 是 `mcp__topos_tools__<工具>`）。与用户自己配置里同名服务相撞时谁覆盖谁未核实（探针 §8）。

端口缺席的情形保持今天的行为：召唤、成员任务、命令行这些没有会话认领的轮次拿不到端口，也就不挂任何服务。

### 3.2 Claude：进程内服务

新文件 `引擎包/src/providers/claude-tools.ts`：

- `createSdkMcpServer({ name, tools, alwaysLoad: true })`，每个原生会话一个实例，会话身份用闭包带（探针 §5.5）。
- 处理函数里 `callId` 取 `extra._meta['claudecode/toolUseId']`，`signal` 取 `extra.signal`，然后 `port.invoke(...)`。
- 工具定义的入参形状：SDK 的 `tool()` 要 zod 原始形状（`sdk.d.ts:10883-10887`），而端口给的是 JSON Schema。**怎么把 JSON Schema 交给进程内服务未核实**，S5 的第一步先定这件事，候选按优先顺序：
  1. 不经 `tool()`，直接构造 `SdkMcpToolDefinition`（`sdk.d.ts:6024-6031`，字段里有 `inputSchema`）。它收不收原始 JSON Schema 要读类型与实测。
  2. 自建一个底层服务实例，交 `{ type: 'sdk', name, instance }`（探针 §5.1 实测返回值恰好这三个键）。实例来自另一份 MCP 库时 SDK 认不认，要实测。
  3. 引入 zod 并做 JSON Schema 到 zod 的转换。这要给引擎包加依赖，放最后。
- `alwaysLoad: true` 的效果探针没有与 `strictMcpConfig` 分开验证，S5 实测一轮确认调用前没有多出一次工具检索。

`引擎包/src/providers/claude-session.ts` 的改动：

| 位置                              | 改动                                                                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claudeSessionOptions` `:195-229` | 加 `strictMcpConfig: true`（无条件）；有端口且工具表非空时加 `mcpServers: { [服务名]: server }` 与 `allowedTools: [每件工具的 mcp__<服务>__<工具> 全名]` |
| `configOf` `:173-184`             | 指纹数组加工具集摘要（名字加入参 Schema 的哈希）。工具集变了，原生会话要重建，因为服务在建会话时定死                                                     |
| `:332-336` 建会话处               | 把服务实例传进 `claudeSessionOptions`                                                                                                                    |

`allowedTools` 逐件列全名。能不能只写服务前缀未核实，不依赖它。

SDK 会对 `allowedTools` 里的工具往标准错误打 `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` 告警（探针 §5.2），这是预期行为。引擎包对 Claude 进程标准错误的处理（是否进失败详情）要看一眼，别让这条告警出现在用户看得到的错误里。

`strictMcpConfig: true` 无条件设，后果是用户自己在 Claude Code 里登记的外部服务在 Topos 的 Claude 会话里全部不可用，包括今天能用的。这是行为变更，列在 §7。

四个权限档下 `allowedTools` 是否都能让进程内工具执行，探针只测了 `acceptEdits`。只读档对应的原生权限模式下进程内工具会不会被原生拦掉，未核实，进 S7 的矩阵。

### 3.3 Codex：HTTP 桥

新文件 `引擎包/src/providers/codex-tool-bridge.ts`。

**生命周期与端口**

- 用户作用域一个实例，挂在引擎运行时上，与 Codex 常驻宿主池同寿命（`引擎包/src/node/host-runtime.ts` 的 `ownedAdapters`，`:76-104`）；运行时 `dispose` 时关闭监听并拒绝所有在途请求。
- 惰性启动：第一条会话登记时才 `listen`。只绑 `127.0.0.1`，端口交给系统分配。
- 宿主重启后端口会变，续接时重新下发即可（探针 §1.3）。

**登记表**

- 键是每会话一个随机路径段（`randomBytes(32)` 的 base64url），值是 `{ 令牌, 端口, 会话键, 线程号? }`。令牌另取 32 字节随机。
- 登记时机：常驻线程那条路第一次为这条会话建或续接线程之前（`引擎包/src/providers/codex-thread.ts:262-272`）。同一条会话在进程存活期间路径段与令牌不变，否则线程配置指纹（`codex-thread.ts:134`）每轮都变，每轮都会退订重连。
- 注销时机：线程从线程表移除、会话认领收回、运行时收场。注销后同一路径一律 401。
- 每轮一个进程的那条路（`引擎包/src/providers/codex.ts:45`）也调 `codexThreadParams`。它有没有会话认领下的轮次未核实；没有的话它拿不到端口，自然不挂桥。

**请求处理**

- 路径段不在表里：401。令牌头缺失或不等（定长比较）：401。两种都不透露路径是否存在。
- 带 `Origin` 头的请求一律拒绝，`Host` 头不是 `127.0.0.1:<端口>` 的一律拒绝。本机别的进程里的网页不该打得到它。
- `tools/call` 上的 `_meta.threadId` 与登记的线程号不等即拒（握手与列工具时没有这个字段，不能当唯一判据，探针 §3）。
- `_meta.x-codex-turn-metadata.turn_id` 不是该线程当前轮次即拒，迟到的调用不执行。当前轮次从线程路由取（`引擎包/src/providers/codex-host.ts:72` 的 `activeTurn()`）。
- `callId` 取 `_meta.callId`，它等于事件流里那条 `mcpToolCall` 的 `id`（探针 §3）。
- 对端断开连接即中止这次调用的 `signal`。
- 协议实现：探针用的是 MCP 官方库的服务端加流式 HTTP 传输。仓内 `packages/topos-plugin-mcp/package.json:146` 有 `@modelcontextprotocol/server`，它在那个包里是运行依赖还是开发依赖未核实。引擎包今天没有这个依赖（`引擎包/package.json:323-335`）。两条路：给引擎包加这一个依赖（要同步 `topos.runtimeDependencies` 与许可文件），或手写只含握手、列工具、调用三个方法的最小实现。手写版本 Codex 的客户端认不认没有测过。先按加依赖做，S6 的第一条用例就是用它起服务。

**线程配置**

`引擎包/src/providers/codex-params.ts` 的 `codexThreadParams`（`:108-130`）今天经 `codexWorkspaceConfig`（`:90-105`）给出至多一张表 `sandbox_workspace_write`。改成一个 `codexConfig(turn)`，合并三张表，全部嵌套写法，每张表只出现一次（探针 §4.4）：

```jsonc
{
  "sandbox_workspace_write": {/* 现状不变，只在可写档给 */},
  "plugins": { "unified-computer-use@openai-bundled": { "enabled": false } },
  "mcp_servers": {
    "topos_tools": {
      "url": "http://127.0.0.1:<端口>/<路径段>",
      "http_headers": { "authorization": "Bearer <令牌>" },
      "default_tools_approval_mode": "approve",
      "tool_timeout_sec": 600,
    },
  },
}
```

- `plugins` 那张表无条件下发（裁决 D8）。**不下发** `mcp_servers.node_repl.enabled`，也不下发任何 `features.*`。
- `mcp_servers` 只在轮次带端口且工具表非空时给。
- 续接走同一个函数（`thread/resume` 与 `thread/start` 共用，`引擎包/src/providers/codex-session.ts:18-37`），不用另改。
- 启动参数保持 `['app-server']`（`codex-host.ts:237`），握手保持 `experimentalApi: false`（`codex-params.ts:20`）。

令牌进了线程配置，而配置指纹是 `JSON.stringify(codexThreadParams(turn))`（`codex-thread.ts:134`）。指纹只在内存里比较，是否会进日志或诊断输出未核实，S6 要 grep 一遍并加一条「诊断文本里不含令牌」的用例。

**环境变量**

Codex 子进程要有 `NO_PROXY=127.0.0.1,localhost`，同时设小写的 `no_proxy`（探针 §1.4）。

- 代码：常驻进程的环境在 `codex-host.ts:239` 由 `providerEnvironment(this.options.env)` 给出（`引擎包/src/providers/shared.ts:165-180`）。在这里合并两个键；用户环境里已有值时在其后追加，不覆盖。
- 清单：`引擎包/package.json:55` 的 `literalKeys` 加这两个键，发行清单 `distribution/topos-plugin-bundles.json:407` 同步。
- **未核实，且可能改变做法**：常驻进程这条路走的是 `ProcessSupervisor.launch`，环境整份由插件给；宿主那一半是直通（`packages/topos-host/src/plugin-user-runtime.ts:42-46`），其后有没有再按清单的环境策略过滤没有读到。清单策略真正被强制的那条路是声明式启动（`PluginProcessLaunch`），那里 `literalKeys` 被写死成空表（`packages/topos-plugin-node-api/src/node/process-policy.ts:183`），环境只由继承键从宿主环境里取（`:315-318`），也就是说今天没有任何办法经那条路给子进程一个宿主环境里不存在的变量值。S6 的第一步先确认常驻进程走的是哪一条：直通的话改代码加改清单即可；被策略过滤的话，要先给平台加「字面量环境值」的通道，那是平台进程策略的变更，单独评审。

**征询分支**

`引擎包/src/providers/codex-permission.ts` 不改。扩展服务征询仍一律拒绝（文件头已写明），作为 `approve` 配置没生效时的保底：那种情形下工具被 Codex 判为用户拒绝，不会绕过平台闸门执行。S6 加一条用例钉住「本桥的服务名来的征询也回拒绝」。

### 3.4 关闭引擎自带能力

- Codex：§3.3 的 `plugins` 表。关掉一个用户没装的内置插件会不会让 `thread/start` 报错没有测（探针 §4.4 末尾）。不为它加重试；S7 在一台没装 ChatGPT 桌面应用的机器上验一次，报错的话再回来定。
- Claude：`strictMcpConfig: true`。探针三轮的初始化消息里没有出现浏览器扩展或电脑操作的条目（探针 §5.3），本期不另加 `disallowedTools`。

### 3.5 上屏

目标：桥接工具在界面上是一条平台工具行（工具自己的标题、图标、类别），不是「MCP · 服务 · 工具」，而且只有一行。

「只有一行」靠分工保证：宿主那边调 `dispatchToolCalls` 时不传事件出口（§1.4），所以平台不发工具帧；这一行只由引擎包按原生事件发。审批卡是请求帧，不是工具行，不构成重复。

今天的映射：

- Codex 的 `mcpToolCall` 条目落成名字为 `item.tool`、类别 `other`、没有展示信息的一行（`引擎包/src/providers/engine-events.ts:123-131`）。
- Claude 的 `mcp__<服务>__<工具>` 落成标题「MCP · 服务 · 工具」的一行（`引擎包/src/presentation.ts:199-216` 的 `toolUiPresentationOf`）。

改动：

| 文件                                                                               | 改动                                                                                                                                                             |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine-events.ts` `:23-33`                                                        | `ProviderToolEvent` 的开始事件加可选 `presentation`。展示信息写进事件本身，重放不依赖当时的工具表                                                                |
| `engine-events.ts` `codexActivity` `:97-133`、`claudeBlockEvent` `:179-198`        | 多收一个「桥接工具查找表」参数。Codex 按 `item.server === 服务名` 判，Claude 按名字前缀 `mcp__<服务名>__` 判；命中则名字取工具名，类别与展示信息取端口给的那一份 |
| `引擎包/src/providers/codex-events.ts` `:95-97`、`:151`，`claude-events.ts` `:163` | 把这一轮的查找表传下去                                                                                                                                           |
| `presentation.ts` 的工具状态                                                       | 开始事件自带展示信息时用它，不再走 `toolUiPresentationOf`                                                                                                        |

审批卡与工具行的关联：平台主循环里两者靠同一个 `callId` 对上。引擎包的工具行标识是带轮次前缀的（`presentation.ts` 的 `finishActivities` 里是 `${turn}:${tool.id}`）。传给 `invoke` 的 `callId` 要用同一个带前缀的值，卡片才对得上那一行。前缀的确切拼法在 `tool-activity.ts`，没有读，S4 核对。

历史重放的字节一致性有用例守着（`引擎包/test/providers/engine-events-replay.test.ts`），改了定形函数的签名后要同步。

界面：工具行与审批卡用的都是现成组件，本期没有新控件。但引擎会话里这一行的样子变了，属于界面可见的变化。`design.md` §12 的初稿 S3 画的是主模型会话里的工具行；S5 动手前在 §12 补一条对照，说明引擎会话沿用同一稿，并在 S7 用真机截图逐项核对。如果审批卡要新增请求方一行（§2.1），那是新界面，要先补初稿。

---

## 4. 平台中立性自查

### 4.1 逐项

| 新增的平台代码                            | 没装浏览器插件时成立吗                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| core `createToolRuntime`                  | 成立。它说的是「在一次运行作用域里执行工具面上的一件工具」，零插件时工具面只有内置工具，照样能调 |
| core `ToolDispatchOptions.requester`      | 成立。主体上本来就有请求方字段，零插件时恒缺省                                                   |
| 契约 `declares.sessionToolAccess` 与 1.16 | 成立。它描述的是「本插件要代会话调用工具」，不提任何工具                                         |
| node-api `PluginSessionToolAccess` 等类型 | 成立。字段全是工具的通用属性                                                                     |
| 宿主 `plugin-session-tools.ts`            | 成立。判据是「带所有者」「已启用」「当前一代在运行」「认领仍在」，没有一处读插件标识做分支       |
| 宿主 `run-assembly.ts`（抽取）            | 成立。不改行为                                                                                   |

命名上要避开的词：平台代码、注释、用例名与夹具里不出现「浏览器」「引擎」的插件专名、两款程序的品牌名、`mcp`（它是某个插件的标识，`platform-plugin-ownership` 按清单标识整词扫）。平台侧统一叫「会话工具访问」「认领者」「执行方」。夹具用「示例插件甲 / 乙」「示例工具甲 / 乙」。`tasks.md` 已知口子里记过一次同类教训：工具名因为整词扫描从 `browser` 改成了 `browser_automation`。

「执行方」「认领者」在平台里已经在用（`session-input.ts:191-194`、`:247-250`），不是新词。

### 4.2 一个要正面回答的质疑

`control/rules/plugin-boundary.md` 的「正确出口」表要求平台新原语「至少两个消费者」。这个端口今天的消费者只有引擎包一个插件（它里面有两条传输）。

站得住的论证：端口的消费方定义是「任何认领了会话的插件」，而会话输入认领本身是已有的通用原语，消息通道、别的执行方都属于这一类；主循环是同一条链路的第一个消费者，端口只是把它开给了第二类调用方。站不住的论证是「引擎包里有两个引擎所以算两个」。评审时用前一条，并如实说明今天只有一个插件在用。

### 4.3 会触发的门禁

`packages/topos-plugin-acceptance/test/package/` 下：

| 用例                                                                     | 为什么会被触发                                   | 要做什么                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------ | --------------------------------------------- |
| `platform-neutral-vocabulary`                                            | 平台四包新增源码、注释、用例                     | 按 §4.1 的用词写；红了改措辞，不加存量        |
| `platform-plugin-ownership`                                              | 同上，按清单稳定标识整词扫                       | 平台侧不写服务名常量、不写任何工具名          |
| `platform-test-tree-isolation`                                           | 平台新用例                                       | 夹具自造，不引任何带清单的包                  |
| `bundled-manifest-contract`                                              | 引擎包清单升 1.16、加声明                        | 契约包先合，清单才解析得过                    |
| `distribution-catalog`                                                   | 发行清单同步改                                   | 两处逐字段一致                                |
| `local-engines-process-deployment`                                       | 环境变量策略变更                                 | 断言内容未读，S6 先看它守的是什么             |
| `host-process-policy-neutrality`                                         | 若最终要动平台进程策略                           | 只在 §3.3 环境变量那条走到最坏情形时才涉及    |
| `local-engines-platform-domain-bytes`、`local-engines-control-ownership` | 平台侧新增与会话控制相关的代码                   | 断言内容未读，S3 先看                         |
| `plugin-cross-package-boundary`、`plugin-no-platform-path`               | 引擎包新文件、可能新增的依赖                     | 新依赖写进 `package.json`；不按路径引平台内部 |
| `tool-descriptor-coverage`                                               | 引擎包清单 `declares.tools` 仍为空表，不应受影响 | 确认即可                                      |

各包自己的：

| 用例                                                                                             | 要同步的地方                                                                                                                                          |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-plugin-runtime/src/data-scope-peers.ts:35-44` 的 `SESSION_CONTROL_METHODS`       | 这张表用 `satisfies readonly (keyof PluginSessionControl)[]` 约束；加了方法不加进表，代次复验就漏掉它。`test/data-scope-session-control.test.ts` 同步 |
| `packages/topos-host/test/session-input-claim.test.ts`、`plugin-session-permission.test.ts`      | 会话控制端口的替身要多一个方法                                                                                                                        |
| `引擎包/test/package-manifest.test.ts`                                                           | 清单与发行清单的对照                                                                                                                                  |
| `引擎包/test/fixtures/engine/fake-permission-port.ts` 及用它的用例                               | 旁边加一个工具端口替身                                                                                                                                |
| `引擎包/test/providers/engine-events-replay.test.ts`                                             | §3.5                                                                                                                                                  |
| `引擎包/test/providers/claude-session.test.ts`、`codex-host.test.ts`、`codex-permission.test.ts` | 选项与线程参数的断言                                                                                                                                  |
| `packages/topos-core/test/composition/`                                                          | `createToolRuntime` 的新用例；`seam-construction.test.ts` 守「core 不自建接缝实现」，新文件不得 `new` 任何接缝                                        |

棘轮只许缩短。本方案不需要新增任何一条存量豁免；如果实现中发现要加，停下来回到设计。

---

## 5. 切片

每片独立提交，顺序即依赖。每片的四件事：改哪些文件、先写哪条失败用例、变异、Wire。

### S1 core：工具运行时

- 文件：新 `packages/topos-core/src/composition/tool-runtime.ts`；`composition/agent.ts`（把 `approvalGateOf`、`finalizeAgentTools`、`availableScoped` 挪成两处共用，`approvalGateOf` 加可选的 `revalidate` 与附加信号）；`composition/index.ts`；`loop/pipeline.ts`（`ToolDispatchOptions.requester`）；新 `test/composition/tool-runtime.test.ts`。
- 先写的失败用例：标准审批模式、有应答通道，调用一件声明 `effect: 'external'` 的示例工具甲，应答方回拒绝 → 示例工具甲的 `execute` 调用次数为 0，结局 `rejected`。
- 其余用例：放行后执行拿到的是审批时冻结的入参；执行前拦截点回 `deny` 时不执行；不在 `availableToolNames` 里的名字按未知工具处理；调用前已中止则不问审批；等审批时中止本次调用的信号 → 结局 `cancelled` 且应答方收到撤回；`revalidate` 回假 → 放行改判取消；连调两次、第一次选「本次任务内不再询问」→ 第二次不问（§1.4 末尾那条未核实的事实由它定）。
- 变异：不传闸门（预期红第一条与撤回、复核三条）；不传总线（红拦截点那条）；去掉 `availableScoped`（红名单那条）；执行改用原始入参（红冻结入参那条）。每处记红了几条，逐字节还原。
- Wire：本片没有调用者，调用者在 S3。提交说明里如实写「Wire 待 S3」，S1 与 S3 进同一个 PR。

### S2 契约：声明、类型、代次复验

- 文件：`packages/topos-plugin-contract/src/session-declarations.ts`、`types.ts`；新 `packages/topos-plugin-node-api/src/session-tools.ts`；`session-input.ts`（`PluginSessionControl.tools`）；`src/index.ts`；`packages/topos-plugin-runtime/src/data-scope-peers.ts`（`SESSION_CONTROL_METHODS`）；对应用例。
- 先写的失败用例：协议 1.15 的清单声明了会话工具访问 → 解析报错；1.16 → 通过。
- 其余用例：插件换代后，旧一代手里的端口调 `tools()` 抛错。
- 变异：去掉次版本下限判断；把 `tools` 从方法表里拿掉。
- Wire：宿主实现是 S3。本片要保证所有 `PluginSessionControl` 的实现方与测试替身都编译得过（先 grep 全部实现方，含命令行组合根）。

### S3 宿主：会话工具访问

- 文件：新 `packages/topos-host/src/run-assembly.ts`（从 `run-driver.ts` 抽取，单独一个不改行为的提交）；`run-wiring.ts`、`run-wiring-types.ts`（模型档案入参收窄）；新 `plugin-session-tools.ts`；`plugin-session-control.ts`（接线与 `release` 里的关闭）；新 `test/plugin-session-tools.test.ts`。
- 先写的失败用例：示例插件甲认领了会话，示例插件乙贡献示例工具乙（`effect: 'external'`）。甲经 `tools(session).call('示例工具乙', …)` → 宿主发出一帧审批请求；经 `host.answerRequest` 允许一次 → 示例工具乙执行一次，中央审计里有这次放行与执行结果，请求方是甲。
- 其余用例：零插件时 `list()` 为空（钉住「内置工具没有所有者」）；`list()` 不含内置工具与提问工具；乙被停用后 `list()` 不含它的工具；没认领的插件调 `tools()` 抛 `PLUGIN_SESSION_NOT_OWNED`；没声明的插件调 `tools()` 抛；拒绝 → 不执行；用户停止 → 等审批的调用以取消结算、卡片撤下；认领收回后迟到的 `call()` 不执行；已有匹配的允许规则 → 不出卡直接执行；`unattended` → 空表与无通道拒绝；与越界申请同时发生时只出一张卡（§2.1 末尾）；抽取前后主运行的既有用例全绿。
- 变异：去掉所有者过滤；去掉 `requireOwned`；去掉声明检查；`release` 里不关运行时；应答通道不登记停着的槽（预期红「停止后卡片撤下」）；`revalidate` 恒真。
- Wire：真实入口是 `session.submit` 带引擎选择。用例从 `host` 的提交入口进，示例插件甲在 `start()` 里调工具，断言落在宿主发出的帧与审计记录上，不直接调新文件里的函数。

### S4 引擎包：公共层

- 文件：§3.1 那张表，加清单与发行清单（协议 1.16、声明）。
- 先写的失败用例：引擎档案的任务、会话在认领中 → 交给适配器的轮次带工具端口，`descriptors()` 与平台端口的 `list()` 一致；成员任务与召唤任务 → 不带。
- 其余用例：`invoke` 把 `rejected` 与 `cancelled` 翻成 `isError: true` 且正文是平台给的那一句；插件收场中 → `invoke` 以取消结算不挂住；`callId` 带轮次前缀。
- 变异：`toolsFor` 对非引擎档案也返回端口；翻译里把被拒当成功。
- Wire：仿 `引擎包/test/engine/p2-engine-session-wire.test.ts`，从会话输入认领进，假适配器在 `run` 里调端口，断言平台端口替身收到调用。此时两款真实适配器还没接，端口有调用者但没有传输，S5、S6 补齐。

### S5 Claude

- 文件：新 `引擎包/src/providers/claude-tools.ts`；`claude-session.ts`（`:173-184`、`:195-229`、`:332-336`）；`engine-events.ts`、`claude-events.ts`、`presentation.ts`（§3.5 的 Claude 半边）；对应用例。
- 前置核实（不写产品代码）：JSON Schema 怎么交给进程内服务（§3.2 三个候选）；`timeout` 字段的单位。
- 先写的失败用例：轮次带两件工具的端口 → 会话选项里 `mcpServers` 有且只有本服务，`allowedTools` 恰是两件工具的全名，`strictMcpConfig` 为真；不带端口 → 没有 `mcpServers`，`strictMcpConfig` 仍为真。
- 其余用例：直接调服务的处理函数 → 端口收到的 `callId` 是工具调用标识、`signal` 随 `extra.signal` 中止；工具集变了 → 配置指纹变；名为 `mcp__<服务>__<工具>` 的工具块 → 定形后的开始事件名字是工具名、带展示信息；别的服务的 `mcp__` 工具仍按原样；重放一致性用例更新后仍绿。
- 变异：`allowedTools` 置空（红选项那条）；指纹不含工具集；前缀判断改成只看 `mcp__`（红「别的服务按原样」那条）。
- Wire 与登录态：进程内服务走的是 SDK 与 Claude Code 进程之间的内部控制协议，`引擎包/test/fixtures/engine/fake-claude-cli.ts` 那个假程序接不接得住这部分没有读，**按接不住准备**。所以没有登录态时只能验证到「选项正确、处理函数正确、事件映射正确」三段，中间「模型发起调用 → SDK 调处理函数」这一跳没有替代验证。真实一轮放在 S7，需要 Claude 登录态。提交说明里如实写这一跳未验证。

### S6 Codex

- 文件：新 `引擎包/src/providers/codex-tool-bridge.ts`；`codex-params.ts`（`:90-130`）；`codex-thread.ts`（`:262-290` 登记、线程移除处注销）；`codex-host.ts`（`:239` 环境）；`engine-events.ts`、`codex-events.ts`（§3.5 的 Codex 半边）；`引擎包/package.json`（环境变量策略、可能的新依赖）与发行清单；`host-runtime.ts`（实例的建与收）；对应用例。
- 前置核实：常驻进程的环境走哪条路（§3.3，决定要不要动平台）；`tool_timeout_sec` 在 0.171.0 上是否有效；线程配置指纹有没有进日志的路径；`local-engines-process-deployment` 守什么。
- 先写的失败用例：起桥、登记一条会话，用真实 HTTP 客户端按 MCP 握手后调一件工具 → 端口替身收到调用且结果回到客户端；换一个没登记的路径段 → 401。
- 其余用例：令牌错 → 401；带 `Origin` 头 → 拒绝；注销后 → 401；`_meta.threadId` 与登记不符 → 不执行；轮次标识不是当前轮次 → 不执行；客户端断开 → `signal` 中止；两条会话各连各的路径，互不串；`thread/start` 的 `config` 三张表全部是嵌套对象、键里不含点号、`mcp_servers` 条目四个字段齐全；没有端口时不含 `mcp_servers` 但仍含 `plugins` 表；`thread/resume` 带同一份配置；子进程环境含大小写两个免代理键；同一条会话连续两轮的线程配置指纹相同；失败详情与诊断文本里不含令牌；本桥服务名来的征询仍回拒绝。
- 变异：去掉令牌比较；去掉注销；去掉 `default_tools_approval_mode`；去掉环境变量；把 `plugins` 写成带引号的点路径键（预期红「键里不含点号」）；路径段每轮重新生成（红指纹稳定那条）。
- Wire 与登录态：分两层。
  1. 不需要 Codex 程序：`引擎包/test/fixtures/engine/fake-codex-app-server.ts` 能验证我们发出的线程参数与环境，但它不会真去连桥。
  2. 需要本机装有 Codex 程序、不耗额度：照探针的做法，线程级 `model_provider` 指向本机假模型，脚本化地让模型调用桥上的一件工具，真实的 app-server 真去连真实的桥。把 `spike-engines/` 里的 `lib.mjs` 与 `codex-03-approval.mjs` 改成驱动产品代码里的桥模块，作为一个手动跑的脚本留在 `research/` 下，不进自动用例。假模型这条路在没有登录的机器上能不能跑没有测过（探针机器是登录状态）。
     真实模型一轮放在 S7。

### S7 真实冒烟与验收

需要两款程序的真实登录态，耗额度。每项记录原始输出与构建短 SHA。

- 两款引擎各一轮点名调用浏览器工具：出一张平台审批卡，允许后执行，界面上是一行平台工具行。
- 四个权限档 × 两款引擎的矩阵：每档下调用都到得了平台闸门，引擎那一层不征询、不代审、不拦截。Codex 四档探针已用假模型测过，这里用真实模型复核只读档与自动档；Claude 四档都是第一次测。
- §6 的两条风险实测。
- 引擎自带能力不可用：Codex 的工具表里没有 `mcp__cua_repl`；Claude 的初始化消息里只有本服务。
- 开着系统代理的机器上 Codex 连得上桥。
- 没装 ChatGPT 桌面应用的机器上 `thread/start` 不因 `plugins` 表报错（没有这样的机器就如实记未验证）。
- 真机截图：引擎会话里的工具行与审批卡，亮、暗、窄窗。
- `tasks.md` P2 逐条勾选，`design.md` 第 2 节按 §0.2 改写，§12 补对照。

没有登录态时，本片整片做不了，没有替代。S1 到 S6 的自动用例能证明的范围到「平台链路正确、两条传输各自的出入口正确」，证明不了「真实模型会这样调、真实程序会这样连」。

---

## 6. 风险与未决

### 6.1 不点名时模型会不会主动用

探针只验证了点名调用。Codex 把桥接工具放在 `exec` 的嵌套工具里，说明不在 `exec` 的描述正文中（探针 §1.2）；Claude 的进程内工具默认延迟加载（探针 §5.4）。

做法分两步，先测再决定加不加东西：

1. S7 各跑一轮不点名的任务（「打开某个本机测试页，告诉我标题」），Claude 这边带 `alwaysLoad: true`。记录模型有没有调桥接工具、有没有先去找引擎自带的办法。
2. 不调的话，再给引擎的开发者指令追加一段由端口工具表生成的说明（工具名加描述首句）。落点是现成的：Codex 的 `developerInstructions`（`codex-params.ts:128`），Claude 的 `systemPrompt.append`（`claude-session.ts:213`），两处今天放的是人格正文。这段话是给模型的提示词，不是界面文字，但仍是新增文字，写之前给用户过目。

不先加的理由：加了就分不清是工具本身可发现，还是靠说明撑着；而且它会改配置指纹与人格拼接，是一处要测的行为。

### 6.2 工具调用超时

未知量是两款引擎各自对一次工具调用等多久。实现中这样验：

- S6 的手动脚本加一个场景：桥上的示例工具挂 6 分钟再返回，分别在不设与设了 `tool_timeout_sec` 两种配置下跑，记录 Codex 那条 `mcpToolCall` 的终态与耗时。假模型即可，不耗额度。
- S5 做不了无登录的等价实验，放进 S7：处理函数挂 6 分钟，记录 SDK 的行为。
- 两边都要确认引擎先超时的那一刻，桥收到了撤回（连接断开或 `extra.signal`），平台卡被撤下。这一条有自动用例（S3 的取消用例加 S6 的断开用例），不依赖真实程序。

如果某一款引擎的上限调不过 5 分钟，就把平台这类调用的审批等待缩到引擎上限以内（`approvalTimeoutMs` 是闸门的现成选项，`composition/agent.ts:118`），而不是让两边错开。

### 6.3 `dynamicTools` 用不用

本期不用，理由三条：

- 它要求握手声明 `experimentalApi: true`（探针 §7.4）。这个开关是进程级的，会连带打开别的实验性字段与方法，影响这台常驻进程上的所有会话，属于控制面变更，稳定性没有承诺。
- 四个权限档只测了一个，工具表变更后的刷新、续接时要不要重发都没有测。HTTP 桥这条路每一项都有探针输出。
- 它只解决 Codex 一边，Claude 的进程内服务照样要做。

留的余地：§3.1 把「端口翻译成 MCP 结果」与传输分开，桥的传输可以换。如果 §6.2 测出 HTTP 这条路的超时压不住，或者 §3.3 的环境变量要动平台进程策略而评审不通过，再花半天评估它。届时它省掉的是端口监听、路径鉴别、代理、免征询配置四样，代价是上面第一条。

### 6.4 其余未核实的事实

按「会不会改变做法」排序：

1. Codex 常驻进程的环境是否被清单策略过滤（§3.3）。最坏情形要先改平台。
2. JSON Schema 怎么交给 Claude 进程内服务（§3.2）。最坏情形要加依赖。
3. 「本次任务内不再询问」的授权存在哪（§1.4）。决定一个运行时几个闸门。
4. 工具访问的审批与越界申请会不会并排出卡（§2.1）。
5. Claude 只读档下进程内工具是否被原生拦掉（§3.2）。
6. 关掉用户没装的内置插件是否报错；服务名与用户配置重名时的覆盖关系（探针 §8）。
7. 命令行组合根有没有 `PluginSessionControl` 的实现（§1.6）。
8. 假 Claude 程序接不接得住进程内服务的控制协议（S5）。
9. 审批卡上请求方一行在工具类审批上是否显示（§2.1）。
10. 插件运行附件在没有平台循环的运行里激活，各插件的附件是否都能正常 `ready` 与 `close`（§1.6 的表）。S3 的 Wire 用例会带着真实的装配跑，但夹具是示例插件，真实插件的附件要到 S7 才一起跑到。

---

## 7. 需要用户本人确认的事项

安全面放宽与控制面变更，单独列。前四条不确认不能动手。

1. **本机新开一个监听端口。** Codex 的桥在 `127.0.0.1` 上监听一个系统分配的端口，本机任何进程都连得到它；防线是每会话的随机路径段、令牌、`Origin` 与 `Host` 检查、轮次复核。这是宿主进程里第一个由插件开的入站端口（是不是第一个未核实）。插件开本机监听端口要不要在清单里声明、现有的网络声明覆盖不覆盖入站，没有读到。
2. **Codex 子进程的环境变量策略放宽。** 清单与发行清单加 `NO_PROXY`、`no_proxy` 两个字面量键。如果 §6.4 第 1 条核实下来要给平台进程策略加「字面量环境值」通道，那是平台控制面的变更，单独评审。
3. **引擎那一层对桥接工具整体免审。** Codex 的 `default_tools_approval_mode: "approve"` 与 Claude 的 `allowedTools` 让引擎自己的审批、Codex 的自动审查器、只读档的拦截对这一个服务全部不生效，审批只剩平台闸门一道。这是设计的本意（一步一张卡），但它确实去掉了一层。平台闸门在自主审批模式与完全访问档下对 `external` 效果直接放行（`design.md` §6.4），所以那两档下引擎会话里的浏览器动作是静默的，与主模型会话一致，P3 的「只认当场单次放行」标记之前都是如此。
4. **Claude 会话不再加载用户自己登记的外部服务。** `strictMcpConfig: true` 无条件设，今天在 Topos 的 Claude 会话里能用的用户自配服务会全部消失。探针已定要设，这里确认的是「无条件」还是「只在挂了桥时」。
5. **新增清单声明 `declares.sessionToolAccess` 与协议 1.16。** 契约面的增量。不要声明、只升版本也做得通（§1.3）。
6. **无人值守的引擎会话本期不提供工具访问**（§2.4）。这是收紧。要放开需另开切片把预先批准带到端口。
7. **端口挂在会话控制端口而不是会话输入**（§0.2、§1.2）。与设计稿和任务清单的措辞不同，不涉及安全，但改了已裁决文档里的落点。
8. **可能新增的文字与界面**：不点名时给引擎模型的工具说明（§6.1，测出需要才加）；审批卡上的请求方一行（§2.1，核实后才知道是不是新界面）。两者都不在已批的 19 条文字里。
9. **可能新增的依赖**：引擎包加 MCP 服务端库（§3.3），以及最坏情形下的 zod（§3.2）。

不需要确认、但要知道的：Codex 启动参数策略不动；握手的实验开关不动；平台不新增会话事件类型；不新增任何门禁豁免。
