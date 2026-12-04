# 会话工具访问：给引擎侧（S4–S6）的接口说明

平台侧 S1–S3 已落地。本文只写引擎插件接入时要用到的东西；类型的权威定义在
`packages/topos-plugin-node-api/src/session-tools.ts`。

## 怎么取端口

1. 清单：`toposPlugin.protocol` 不低于 `1.16`，`declares.sessionToolAccess: true`（只认 `true`）。
2. 入口挂在**会话控制端口**上，不在会话输入上：生命周期上下文里的 `context.sessionControl`
   （`PluginSessionControl`），与 `askPermission` 同一个对象。
3. 认领这条会话之后调用：

```ts
const access = sessionControl.tools(
  { sessionId, workspaceId },
  { sandboxMode, requester: { name, product }, unattended },
);
```

`tools()` 是同步的，当场校验并可能抛错（见「错误形状」）；真正的装配在第一次 `list()` 或
`call()` 时进行。同一份认领里用相同的 `sandboxMode` 与 `requester` 再取，复用同一份装配。

## 类型签名

```ts
interface PluginSessionToolAccessOptions {
  sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
  requester: { name: string; product?: string };
  unattended?: boolean;
}

interface PluginSessionToolAccess {
  list(): Promise<readonly PluginSessionToolDescriptor[]>;
  call(
    name: string,
    input: unknown,
    options: { callId: string; signal: AbortSignal },
  ): Promise<PluginSessionToolOutcome>;
}

interface PluginSessionToolDescriptor {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>; // 工具声明的 JSON Schema，原样
  kind?: ToolKind;
  presentation?: ToolUiPresentation; // 工具行的标题等，取自工具自己的声明
}

interface PluginSessionToolOutcome {
  status: 'ok' | 'error' | 'rejected' | 'cancelled';
  result: ToolResult; // { ok, output, code? ... }，被拒与取消时正文是平台给的说明
}
```

## 行为约定

- **清单里有什么**：两道判据都成立的工具。一是带归属标记，即其他已启用插件贡献的工具；二是
  贡献它的插件在自己的清单里为这件工具声明了开放——`declares.tools[]` 那一条写
  `"sessionAccess": true`（协议 1.16 起，只认 `true`，缺省即不开放；声明了但协议低于 1.16 的
  清单整份拒收）。平台读的是注册面盖章的所有者的受信清单（与工具面同一份代次快照），不读工具
  对象自报的字段；所有者的清单不可得时它的工具一件都不可见。平台内置工具、没有声明开放的插件
  工具都不在清单里，按名字调用也调不到（同样按「工具不存在」结算，不执行、不出卡）。贡献方被
  停用后，下一次取端口即不再包含。今天随仓插件里只有一件工具声明了开放，所以引擎会话拿到的
  工具表在它没启用时是空的。
- **审批**：需要审批的调用由平台出卡并等待，引擎侧只管等 `call` 返回。卡上的请求方是
  `requester` 加平台按端口身份盖章的插件标识。同一会话一次只出一张卡，与 `askPermission`
  共用一条队列；多个调用同时发生时出卡先后不保证等于调用先后。
- **取消**：`signal` 中止时，停在审批上的调用收卡并以 `cancelled` 结算；执行中的调用把取消交给
  工具自己（工具不认取消信号的，要等它自己结束）。用户停止（需已 `onStop` 登记）与认领收回
  同样使等待中的调用以 `cancelled` 结算。
- **超时**：审批超时以 `rejected` 结算，卡片撤下。
- **工具执行中向用户提问**（P3 的 PA4 起）：端口里的工具与主运行里一样，从工具扩展上下文的
  `config.ask` 拿提问通道，调用 `ask(request, { signal })`。平台出一张提问卡（宿主待答名单、
  请求帧、会话置等输入），与审批卡、越界申请共用同一条队列，一次一张；`signal` 中止即撤卡并以
  `{ outcome: 'cancelled' }` 返回（工具交的通常是自己 `execute` 收到的调用信号，它在调用方撤回、
  用户停止、认领收回时都会中止）；收场与收回认领时停着的卡以 `cancelled` 撤下（不带信号也一样）；
  轮到出卡时认领已收回、换绑或插件这一代不在运行，返回 `{ outcome: 'unavailable' }`、不出卡。
  平台不设提问时限，时限由发起方合进自己的信号。给运行附件的提问通道（运行附件上下文的
  `input`）仍恒回不可用；平台内置的提问工具没有归属，对认领者不可见。
- **认领收回、插件停用或换代之后**：`list()` 给空表，`call()` 以 `cancelled` 结算且工具不执行。
  按轮认领的插件每一轮都要重新 `tools()`。
- **无人值守**（`unattended: true`）：`list()` 给空表，`call()` 以 `rejected` 结算，不出卡。
- **平台不发工具帧**：工具行由引擎侧自己呈现；`callId` 进审批卡与审计，平台不解释。

## 错误形状

| 情形                                     | 表现                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 不在认领中                               | `tools()` 同步抛，`code: 'PLUGIN_SESSION_NOT_OWNED'`                                                       |
| 清单未声明                               | `tools()` 同步抛 `PluginSessionToolAccessUndeclaredError`，`code: 'PLUGIN_SESSION_TOOL_ACCESS_UNDECLARED'` |
| `sandboxMode` 或 `requester.name` 不合法 | `tools()` 同步抛 `TypeError`                                                                               |
| `callId` 为空                            | `call()` 的 Promise 以 `TypeError` 拒绝                                                                    |
| 装配失败（工作区打不开、插件装配出错）   | `list()` / `call()` 的 Promise 拒绝；下一次调用重新装配                                                    |
| 工具不存在、入参不合法、工具自己失败     | 不抛，`status: 'error'`，`result.ok === false`                                                             |
| 用户拒绝、审批超时、无人值守             | 不抛，`status: 'rejected'`                                                                                 |
| 撤回、停止、认领收回、代次不再活跃       | 不抛，`status: 'cancelled'`                                                                                |

## 与方案的偏离

- 请求方没有加到分发选项上，而是在工具运行时里包在闸门入口：`loop/pipeline.ts` 已到单文件
  500 行上限。对外行为相同。
- `PluginSessionToolCallOptions.signal` 必填；方案里没有明说。

## 变异检验记录

core（`test/composition/tool-runtime.test.ts`）：

| 改坏的地方                                   | 红  |
| -------------------------------------------- | --- |
| 分发时不传闸门                               | 7   |
| 分发时不传事件总线                           | 1   |
| 去掉可用工具收窄、放行后复核、请求方（三处） | 3   |
| 本次调用的取消信号不给闸门                   | 1   |

契约与运行时：

| 改坏的地方           | 红  |
| -------------------- | --- |
| 代次复验表缺 `tools` | 2   |
| 协议下限换成 1.15    | 1   |

宿主（`test/plugin-session-tools.test.ts`、`test/plugin-session-tools-lifecycle.test.ts`，共 17 条）：

| 改坏的地方                 | 红  |
| -------------------------- | --- |
| 去掉归属过滤               | 3   |
| 去掉清单声明检查           | 1   |
| 认领与代次判据恒真         | 2   |
| 出卡不排队                 | 1   |
| 停着的审批槽不登记到认领   | 1   |
| 放行后复核恒真             | 1   |
| 收回认领时不关闭工具运行时 | 1   |

逐件开放（`sessionAccess`）补做的变异，契约 `test/tool-declaration.test.ts` 与
`test/manifest.test.ts`，宿主两份用例共 19 条：

| 改坏的地方                           | 红  |
| ------------------------------------ | --- |
| 契约：协议下限换成 1.15              | 2   |
| 契约：标记取值不再只认 `true`        | 4   |
| 宿主：去掉标记判据（只按归属）       | 3   |
| 宿主：判据也认工具对象自报的同名字段 | 3   |

宿主两处变异各跑了不止一次：负载高时 `plugin-session-tools-lifecycle.test.ts` 里等审批卡的用例
偶尔另外红一两条（等待超时，单独跑那一份是 8 条全过），与变异无关，上表只记冲着变异的那 3 条。

未单独变异：「不在认领中即抛」这一条与 `askPermission` 共用同一段取作用域的代码，有一条用例
直接断言；「放行与返回之间认领被收回」那条用例在复核恒真时不红，因为认领上的取消信号先一步
让闸门改判，真正钉住复核的是「代次不再活跃」那一条。

## 引擎包公共层（给 S5、S6）

S4 已落地，路径都在 `packages/topos-plugin-local-engines/` 下。两款真实适配器此时还不读
`turn.tools`：端口有调用者（假适配器的接线用例），没有传输。

### 轮次上的端口怎么取

适配器只看 `ProviderTurn.tools`（`src/ports.ts`），不要自己去碰会话控制端口：

```ts
interface ProviderToolsPort {
  descriptors(): Promise<readonly ProviderToolDescriptor[]>; // 即平台的 PluginSessionToolDescriptor
  invoke(
    name: string,
    input: unknown,
    options: { callId: string; signal: AbortSignal },
  ): Promise<{ content: { type: 'text'; text: string }[]; isError: boolean }>;
}
```

- **缺席即不挂**：`turn.tools === undefined` 时保持今天的行为。成员、召唤、命令行、不在认领中、
  插件收场之后，都是缺席。
- **有端口但清单为空**：无人值守的一句（平台给空表）。适配器要自己决定空表时挂不挂服务；建议
  按缺席处理。
- `descriptors()` 每次都问平台；平台装配失败时它会拒绝，适配器要接住（S4 没有替它决定是让本轮
  失败还是不挂）。
- `invoke()` 不拒绝：被拒、取消、工具失败、平台装配失败，一律是 `isError: true` 的结果，正文是
  平台给的那一句，直接交回本机程序即可。审批由平台出卡并等待，适配器只管等它返回。
- `signal` 中止即撤回这次调用（停在审批上的收卡）。本插件收场时，等待中的调用当场以取消结算。
- 端口按轮取：每一轮 `executeProvider` 重新向平台要一次，不要跨轮留着上一轮的端口。常驻原生
  会话（Claude 的 SDK 会话、Codex 的线程）要保证调用落到**当前这一轮**的端口上。

装配链：`session-input/index.ts` 的 `toolsFor` → `withSessionInputs` → `host-runtime.ts` →
`ExternalManagerOptions.toolsFor(task, turn)` → `provider-execution.ts` 放进轮次。端口本体在
`session-input/engine-tools.ts`。

### `callId` 的约定

**传给 `invoke` 的 `callId` 填本机程序这次调用的原生标识，并且必须与适配器为同一次调用发出的
工具事件（`ProviderToolEvent`）的 `callId` 相同。**

- Claude：工具块的 `id`（`toolu_…`），即 `claudeBlockEvent` 用的 `block.id`。
- Codex：`mcpToolCall` 条目的 `item.id`，即 `codexItemEvents` 用的那个。

端口内部按轮次补成工具行标识：`toolRowId(turn, 原生标识)`（`src/tool-activity.ts`），工具帧的
`callId` 也只从这一个函数拼，所以两边必然相同。`turn` 是这一轮的指令标识（`instruction.id`），
由任务执行交给 `toolsFor`，适配器不用管前缀。适配器若填了别的值（例如 MCP 请求自己的序号），
审批卡就对不上界面上的那一行——没有用例能替适配器守住这一点，S5、S6 各自要有一条。

### 查找表怎么传

```ts
import { bridgedToolsOf } from './tool-bridge.js';

const bridged = bridgedToolsOf(await turn.tools.descriptors());
new ClaudeEvents(turnLike, delivery, bridged); // 第三个参数
new CodexEvents(delivery, bridged); // 第二个参数
```

不传即空表，行为与今天逐字节相同（重放用例守着）。命中规则：

- Codex：`mcpToolCall` 且 `item.server === TOOL_BRIDGE_SERVER`。名字本来就是 `item.tool`；类别
  与展示信息取表里那一份。
- Claude：名字以 `mcp__topos_tools__` 开头。名字去掉前缀；类别与展示信息取表里那一份。
- 命中服务但表里没有这件工具：名字照上面处理，类别按其他，不带展示信息。

展示信息写进开始事件（`presentation` 字段）随任务日志落盘，重放不依赖当时的工具表。

Claude 流式成形时（`content_block_start` 起），呈现层自己按前缀把进度帧的名字换成工具名，并且
**不在入参收齐时开始工具行**，等助手消息里的工具块定形后才开始——否则展示信息会被先到的那次
开始挡掉。

### 常量与助手在哪

`src/providers/tool-bridge.ts`：

- `TOOL_BRIDGE_SERVER`：服务名 `topos_tools`，挂服务时用它做键。
- `claudeBridgedName(tool)`：Claude 的全名 `mcp__topos_tools__<工具>`，`allowedTools` 用。
- `bridgedClaudeTool(name)`：反过来，从全名取工具名；不是本服务的交回 `undefined`。
- `bridgedToolsOf(descriptors)`：查找表。
- `toolSetDigest(descriptors)`：工具集摘要（名字加入参 Schema，与先后无关），配置指纹用。
- `mcpToolResult(outcome)`：平台结局到 MCP 结果；端口已经调过，传输层一般用不到。

测试替身：`test/fixtures/engine/fake-tool-access.ts` 是**平台**工具访问的替身（给会话输入那一层
用）。适配器用例需要的是 `ProviderToolsPort` 的替身，S4 没有写，按需自己加在旁边。

### 与方案的偏离

- `toolsFor` 多收一个参数 `turn`（指令标识）。方案里只有任务；工具行标识的前缀是指令标识，从
  任务上反推（`task.current?.id`）不如由执行处直接给可靠。
- 无人值守：`preapproved` 此前只在认领时用于引擎授权卡，不进任务也不进指令。现在在认领确认
  送出时记进会话输入上下文（进程内，按会话），取端口时读；没记过的按无人值守。
- `invoke` 把平台装配失败也翻成错误结果（方案没有说）；`descriptors` 不翻，照旧拒绝。
- 调用期间的记账与相位照 `askPermission`：计入「有停着的提问」，返回后相位报回运行中。方案只
  说了收场信号。
- 呈现层对 Claude 流式成形的处理（上一节末尾）是方案没有写到的：不改的话，开始事件自带的展示
  信息在真实的流式会话里不生效。
- 发行清单 `distribution/topos-plugin-bundles.json` 里没有协议版本与声明字段，没有改。

### 变异检验记录

| 改坏的地方                                 | 红  |
| ------------------------------------------ | --- |
| 非引擎档案的任务也给端口                   | 2   |
| 翻译里把被拒当成功                         | 2   |
| 传给平台的调用标识不带本轮前缀             | 2   |
| 插件收场时不抢先结算（只等平台返回）       | 1   |
| Claude 的前缀判据放宽成只看 `mcp__`        | 2   |
| 流式成形的桥接工具仍在入参收齐时开始工具行 | 1   |

未变异：无人值守缺省值（有一条用例直接断言）；`descriptors()` 的转交；清单声明（清单用例直接
断言）。

## Claude 传输（S5）

S5 已落地：`packages/topos-plugin-local-engines/src/providers/claude-tools.ts`，由
`claude-session.ts` 接线。环境：Claude Agent SDK 0.3.333，Claude Code 2.1.335。

### JSON Schema 怎么交

方案 §3.2 的三个候选，结论是第二个，而且不用任何 MCP 库：

1. **直接给 `createSdkMcpServer` 一件带原始 JSON Schema 的工具定义：不行。** 实测当场抛
   `inputSchema must be a Zod schema or raw shape, received an unrecognized object`。SDK 内部把
   工具登记进它自带的 `McpServer`，只认 zod 模式或 zod 原始形状（空对象 `{}` 例外，被当成空形状，
   但那样入参会被剥成空对象）。
2. **自建服务实例：可行，采用。** SDK 对 `{ type: 'sdk', name, instance }` 里的 `instance` 只做
   一件事——`instance.connect(传输)`（`sdk.mjs` 的 `connectSdkMcpServer`）。传输是 SDK 自己的对象：
   服务把 `onmessage` / `onclose` 挂上去，回信走 `send`。所以实例可以是一个只有 `connect` 的对象，
   自己答 MCP 消息，工具清单里的 `inputSchema` 就是端口给的那一份，原样。真实程序两次验证通过
   （见下）。`instance` 的类型是 SDK 的 `McpServer`，代码里是一处强转。
3. 引入 zod 做转换：没有走到这一步，**没有新增依赖**。`zod` 与 `@modelcontextprotocol/sdk` 只是
   SDK 的对等依赖，引擎包自己解析不到。

服务要答的消息，全部取自真实一轮的线上记录：

| 收到                                            | 来自               | 答复                                                                    |
| ----------------------------------------------- | ------------------ | ----------------------------------------------------------------------- |
| `initialize`（`id` 是字符串）                   | SDK 自己，建会话时 | 沿用对方的 `protocolVersion`（实测 `2025-11-25`），`capabilities.tools` |
| `notifications/initialized`                     | SDK                | 不答                                                                    |
| `tools/list`（不带 `params`）                   | SDK                | 每件工具 `name`、`description`、`inputSchema`、`_meta`                  |
| `tools/call`（`id` 是数字）                     | 程序               | `{ content, isError }`，即端口 `invoke` 的结果                          |
| `notifications/cancelled`（`params.requestId`） | 程序，中断时       | 不答；中止那次调用的取消信号                                            |
| `ping`                                          | 未见到，按协议备着 | `{}`                                                                    |

握手与清单是 SDK 在把初始化请求写给程序**之前**自己问的（请求标识带 `sdk-manifest-capture:`
前缀），程序拿到的是 SDK 转交的清单；程序经控制请求 `mcp_message` 发来的第一条就是 `tools/call`。

常驻加载：清单里每件工具带 `_meta: { 'anthropic/alwaysLoad': true }`（`createSdkMcpServer` 的
`alwaysLoad` 选项内部就是加这一格）。**单独验证过**：不开 `strictMcpConfig`、模型面前有 42 件
`mcp__` 工具且工具检索可用的一轮里，模型直接调用，没有先检索，轮数是 2。探针 §5.4 当时没能把
这两个因素分开，现在分开了。

`timeout` 的单位是毫秒，小于 1000 的被忽略；不设时实际无上限（`sdk.d.ts` 里
`createSdkMcpServer` 的说明）。本片不设。

### `callId` 从哪取

`tools/call` 的 `params._meta['claudecode/toolUseId']`，等于事件流里工具块的 `id`（`toolu_…`）。
自建实例直接从请求里读，不经 MCP 库的 `extra`。实测原文：

```json
{
  "method": "tools/call",
  "params": {
    "name": "probe_echo",
    "arguments": { "text": "hi" },
    "_meta": { "claudecode/toolUseId": "toolu_01DJUJHBgYrf3Qt5eCgrVK8N", "progressToken": 2 }
  },
  "jsonrpc": "2.0",
  "id": 2
}
```

请求里没有这一格时不调端口，回 JSON-RPC 的参数不合法（`-32602`），**不用请求序号之类的值凑**。

取消信号：每次调用自己开一个，两种情形中止——程序发来 `notifications/cancelled` 且
`requestId` 对上；传输关闭（会话收场）。前者实测过：调用停着时 `query.interrupt()`，程序随即
发来 `{ "requestId": 2, "reason": "AbortError: remote-cancel" }`。

### 路由怎么做

- 服务随原生会话常驻，每个原生会话（每个进程）一个；会话身份不用带，闭包里只有一格
  「当前端口」（`ClaudeToolBridge.port`）。
- 每一轮开始把这一格换成这一轮的 `turn.tools`（`claude-session.ts` 的 `attempt`，与登记当前
  轮次同一处）。调用到达时读这一格，所以同一个进程里第二轮的调用落到第二轮的端口。
- 轮次结束后这一格不清空：迟到的调用交给最近一轮的端口，由平台按认领判定（认领收回后只回
  取消）。
- 工具集进配置指纹（`toolSetDigest`，没有可桥接的工具时是 `null`）。服务在建会话时定死，所以
  工具集变了、或有无之间切换，都带 `resume` 换一个进程。

### 会话选项

| 情形                                             | `mcpServers` | `allowedTools` | `strictMcpConfig` |
| ------------------------------------------------ | ------------ | -------------- | ----------------- |
| 有端口且工具表非空                               | 只有本服务   | 逐件全名       | `true`            |
| 没有端口、工具表为空、取清单被拒（平台装配失败） | 不设         | 不设           | 不设              |

SDK 落到程序上的样子（假程序用例据此断言）：`--allowedTools <逗号分隔>`、`--strict-mcp-config`，
进程内服务名在初始化控制请求的 `sdkMcpServers` 里。

### `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` 告警

它是 SDK 在**宿主进程**里用 `process.emitWarning` 打的，不是 Claude 进程的标准错误；只在同时
传了 `canUseTool` 与 `allowedTools` 时出现（即经宿主询问的档位）。引擎包的失败详情只取 Claude
进程的标准错误尾部，所以它进不去。实测：同一轮里宿主进程收到这条告警，经 SDK 的 `stderr` 回调
收到的子进程输出是 0 条。有一条用例钉住失败详情与事件里都没有它。没有压掉这条告警。

### 验证到哪一步

- 假程序（`fake-claude-cli.ts`）**接得住** SDK 与程序之间的控制协议：它本来就能向 SDK 发控制
  请求，`mcp_message` 只是又一种 `subtype`。所以「程序发 `tools/call` → SDK 递给服务实例 → 端口 →
  结果回到程序」这一跳有用例（真实 SDK，假进程）。
- 「模型决定调用」这一步用真实程序跑过：一次性脚本直接驱动 `ClaudeSessions`（真实 `claude`、
  同一会话两轮、可写工作区档）。两轮各调用一次，端口收到的 `callId` 与同一轮工具事件的 `callId`
  相同；工具事件只有一对开始与结束，名字是工具名并带展示信息；第二轮落在第二轮的端口上；
  调用前没有工具检索。脚本不在仓库里。
- 没有验证：只读、自动、完全放行三档；经宿主询问（`canUseTool`）与桥接工具并存的真实一轮；
  开发版应用里的一轮与界面截图；工具返回失败（`isError`）时真实程序的表现。

### 与方案的偏离

- `strictMcpConfig` 只在挂桥时设，不是方案 §3.2 写的无条件（已定的默认）。
- 不用 `createSdkMcpServer`、不取 `extra`：自建实例直接读请求（见上）。
- 取清单被拒按不挂桥处理，方案没有写。
- `claude-session.ts` 超过单文件行数上限，把一次性完成信号与流式输入队列原样搬到
  `claude-input.ts`，没有改行为。

### 变异检验记录

跑的是 `test/providers/claude-tools.test.ts` 与 `test/providers/claude-session-tools.test.ts`
（共 21 条），每处改完即还原，最后与改前副本逐字节比对一致。

| 改坏的地方                           | 红  |
| ------------------------------------ | --- |
| `allowedTools` 置空                  | 2   |
| 配置指纹不含工具集                   | 1   |
| 服务一直用建会话那一轮的端口         | 2   |
| 会话每一轮不换端口                   | 3   |
| 调用标识取请求序号而不是工具调用标识 | 5   |
| 不把这一轮的查找表交给事件定形       | 1   |
| `strictMcpConfig` 无条件设           | 3   |
| 取清单被拒时不接住                   | 2   |
| 收到撤回通知不中止                   | 2   |

「会话每一轮不换端口」是把判据取反改坏的，3 条红里只有「常驻会话换了一轮」一条是冲着它的，
另外两条是取反后在没有服务的会话上出错带出来的。

未变异：握手答复与工具清单的各格（各有一条用例直接断言）；传输关闭时中止（一条用例）。

## Codex 传输（S6）

S6 已落地：`packages/topos-plugin-local-engines/src/providers/codex-tool-bridge.ts`，由
`codex-thread.ts` 接线，实例由 `node/host-runtime.ts` 建与收。环境：codex-cli 0.171.0，本机开着
系统代理。探针脚本是一次性的，不在仓库里；留在仓库里的只有驱动产品代码的那一份
（`spike-engines/codex-06-product-bridge.mjs`）。

### 前置核实的结论

1. **常驻进程的环境是直通，清单策略管不到它。** 引擎运行时的进程监督口有两个来源
   （`node/host-runtime.ts` 的 `ownedProcessAccess`）：宿主交来的 `PluginUserRuntime.launch`，或
   本插件自己建的本机监督器。前者在宿主里是一句转交
   （`topos-host/src/plugin-user-runtime.ts`，`supervisor.launch(options)`），而且桌面组合根
   （`topos-host/src/main.ts` 的 `createDesktopHost`）建宿主时没有给 `processSupervisor`，所以生产
   路径走的是后者；两条路上环境都是插件给什么就是什么。清单里的 `env.literalKeys` 只约束声明式
   启动（`PluginProcessLaunch`，本插件只有 `local-engines-check` 这一条检查请求在用），而那条路把
   `literalKeys` 写死成空表。所以：**清单与发行清单都没有改**，改了也不起作用；平台包没有动。
2. **手写的最小 HTTP MCP 服务，真实 app-server 认。** 每条 JSON-RPC 消息一个 POST；带 `id` 的回
   `200` 加 `content-type: application/json` 的一份 JSON，通知回 `202` 空正文。握手、列工具、
   调用都通，没有用到 SSE、会话头与 `GET`。线上记录：

   | 收到                                                         | 答复                                           |
   | ------------------------------------------------------------ | ---------------------------------------------- |
   | `initialize`（`id: 0`，`protocolVersion` 实测 `2025-06-18`） | 沿用对方的协议版本，`capabilities.tools`       |
   | `notifications/initialized`                                  | `202`                                          |
   | `tools/list`                                                 | 每件工具 `name`、`description`、`inputSchema`  |
   | `tools/call`                                                 | `{ content, isError }`，即端口 `invoke` 的结果 |
   | `notifications/cancelled`（`params.requestId`）              | `202`；中止对上标识的那次调用                  |
   | `ping`                                                       | 未见到，按协议备着，`{}`                       |

   请求头：`user-agent: codex-mcp-client/0.171.0`、`accept: text/event-stream, application/json`、
   `host: 127.0.0.1:<端口>`、线程配置里下发的 `authorization`；握手之后多一个
   `mcp-protocol-version`。**没有 `Origin` 头**，所以「带 `Origin` 一律拒」不误伤它。

3. **调用请求里三样都拿得到。** `params._meta.callId`（`exec-…`）等于事件流里 `mcpToolCall` 条目的
   `id`；`params._meta.threadId` 等于线程号；`params._meta['x-codex-turn-metadata'].turn_id` 等于
   `turn/start` 应答里的轮次标识。撤回时桥这边**两样都看到**：那条调用的连接被掐断（应答没写完
   就关闭），紧接着另一个 POST 发来 `notifications/cancelled`，
   `{ "requestId": 2, "reason": "MCP request cancelled by caller" }`。中断轮次与工具超时都是这个
   样子。实现两样都认，以连接断开为主。
4. **`tool_timeout_sec` 生效。** 设 3、工具挂 10 秒：条目在 3.0 秒以 `failed` 结束，
   `error.message` 是 `timed out awaiting tools/call after 3s`，桥这边同时收到断开与撤回通知。
   不设时缺省是 300 秒（宿主直调 `mcpServer/tool/call`、工具挂 420 秒，302.9 秒时断开）——恰好
   等于平台的审批等待，所以设成 600。
   **线程配置指纹与令牌**：指纹只在内存里比较（`codex-thread.ts` 的 `HostedThread.config`），
   本插件没有把它或线程参数写进日志、诊断、失败详情的路径（JSON-RPC 的超时与错误文字只带方法名
   与程序回的错误）。程序那一侧：握手被 401 拒绝时，标准错误与启动状态通知里都没有地址与令牌；
   **连接层失败时两处都带完整地址（含路径段，不含令牌）**，原文形如
   `error sending request for url (http://127.0.0.1:<端口>/<路径段>)`。令牌始终没有出现。
5. **`local-engines-process-deployment` 守的是**：发行清单里本插件的进程上限与清单里的进程请求
   声明逐项相等。两边都没改，不涉及。

另外看到、方案里没有的一件事：模型经 `exec`（代码执行工具）调用嵌套工具，`exec` 等约 30 秒后会
先把「脚本仍在运行」交回模型。假模型在那之后直接收尾，轮次于是结束，而那次工具调用仍在途，
轮次结束并不撤回它。真实模型会不会用 `wait` 继续等没有测，放进 S7。

后续实测（2026-12-03，真实 app-server 0.171.0 加假模型为主，真实模型各一轮）补上的协议事实：

- 目录内的模型都是代码模式（`tool_mode: code_mode_only`），MCP 工具经 `exec` 嵌套调用，线程配置
  关不掉。
- **30 秒让出**：`exec` 缺省 `yield_time_ms` 是 30000，31 秒时把带单元标识（cell ID）的「仍在
  运行」交回模型。此刻事件流没有新条目，`mcpToolCall` 仍是进行中，桥上的连接照常开着。
- **`wait`**：模型继续等靠 `functions.wait(cell_id)`，缺省 `yield_time_ms` 10000；也可以在 `exec`
  首行写 `// @exec: {"yield_time_ms": N}` 一次等到底（实测 199.8 秒不让出；`wait` 设 600000 实测
  388.9 秒不让出）。真实模型无提示时用 `wait` 轮询 11 次等了 150 秒（只一轮，不能当稳定行为）。
- **跨轮单元**：单元跨轮存活，下一轮可以主动 `wait(cell_id)` 取结果，不会自动注入；迟到的
  `item/completed` 带旧轮次的 `turnId`。
- **轮次结束桥收不到信号**：调用仍在途时轮次结束，不断连、也没有撤回通知。撤回只在
  `turn/interrupt`、`tool_timeout_sec` 到点、模型 `wait` 带 `terminate: true` 时出现；
  `tool_timeout_sec` 与 30 秒无关，轮次结束后照样生效。

据此的处理：一轮收场时（`CodexHosts.runOn` 的收尾，成功、失败、中断都经过）中止该会话在桥上
全部在途的调用（`CodexBridgeSession.abortCalls`，登记照留，下一轮照常）；轮次结束时还开着的
桥接工具条目由 `CodexEvents.finish` 按取消定形、不带输出，程序自带工具的行照旧由呈现层按轮次
终态收场。

### 路由与登记

- 登记键是会话键（外部任务标识）。每条会话一个路径段与一个令牌，各 32 字节随机；同一条会话
  再登记交回同一份，所以连续两轮的线程配置逐字节相同、不退订不重连。
- 每一轮开始时（`CodexHosts.runOn`）：取这一轮的工具表；有端口且非空就登记并把**这一轮**的端口
  换上去，否则注销此前的登记。线程建好或续接之后登记线程号与「当前轮次」的取法
  （`HostedThread.activeTurn()`，与原生审批请求用的是同一个判据）。
- 注销：这一轮不挂；线程没建成；线程所在的一代退役（含空闲回收）；宿主收场；运行时收场时
  整个桥关闭。**认领收回没有单独的时机**——适配器这一层收不到那个通知；那之后该线程没有在跑
  的轮次，调用被轮次复核拒掉。
- 配置指纹是「线程参数加工具集摘要」。工具集不在线程参数里，但变了要让程序重新连一次、重新
  列一次，所以算进指纹（与 S5 同一个考虑）。
- 握手与列工具只凭路径段与令牌：它们发生在 `thread/start` 返回之前，那时没有线程号。

### 线程配置

| 情形                                       | `plugins`（关电脑操作） | `mcp_servers.topos_tools` |
| ------------------------------------------ | ----------------------- | ------------------------- |
| 有端口且工具表非空                         | 有                      | 有                        |
| 没有端口、工具表为空、取清单被拒、桥不可用 | 有                      | 没有                      |

服务条目四格：`url`、`http_headers.authorization`、`default_tools_approval_mode: "approve"`、
`tool_timeout_sec: 600`。真实一轮里产品代码发出的原文（令牌与路径段打码）：

```json
{
  "cwd": "…",
  "approvalPolicy": "never",
  "sandbox": "read-only",
  "config": {
    "plugins": { "unified-computer-use@openai-bundled": { "enabled": false } },
    "mcp_servers": {
      "topos_tools": {
        "url": "http://127.0.0.1:59603/***(43)",
        "http_headers": { "authorization": "Bearer ***(43)" },
        "default_tools_approval_mode": "approve",
        "tool_timeout_sec": 600
      }
    }
  }
}
```

### 验证到哪一步

- 假 app-server：发出的线程参数、进程环境、续接带同一份、指纹稳定；连桥这一步由用例自己用
  Node 的 HTTP 客户端按上面的请求形状去做，地址与令牌取自发给假 app-server 的线程配置。
- 真实 app-server 加假模型，驱动产品代码里的 `CodexHosts` 与 `CodexToolBridge`
  （`codex-06-product-bridge.mjs`；它只在途中给线程请求补上假模型供应方与 `ephemeral`）：
  同一会话两轮，只有一次 `thread/start`；两轮各调用一次，各落在各自那一轮的端口上；端口收到的
  `callId` 与同一轮工具事件的 `callId` 相同；工具事件一对开始与结束，名字是工具名、类别与展示
  信息取自端口；只读档下没有征询；进程环境里 `NO_PROXY` 与 `no_proxy` 都是
  `127.0.0.1,localhost`，开着系统代理的本机连得上。中断场景：调用停着时中止轮次，端口的取消
  信号随即中止，轮次以取消结算。跑完没有留下 Codex 进程与监听端口。
- 没有验证：真实模型的一轮；可写、自动、完全放行三档下用产品代码里的桥；开发版应用里的一轮与
  界面截图；同一进程上退订后续接是否重新握手；没装 ChatGPT 桌面应用的机器；工具返回失败时
  真实模型的表现。

### 与方案的偏离

- 不加依赖：方案 §3.3 写「先按加依赖做」，实测手写的最小实现真实程序认，所以没有引入 MCP 库。
- 清单与发行清单不改（见前置核实 1）；方案 §3.3 写的是给 `literalKeys` 加两个键。
- 配置指纹多算一格工具集摘要；方案没有写。
- 取清单被拒、桥不可用按不挂处理；取清单的那个函数从 `claude-tools.ts` 挪到 `tool-bridge.ts`
  共用，改名 `turnToolDescriptors`，JSON-RPC 的协议常量与握手答复也一并共用。
- 认领收回时不注销（见「路由与登记」）。
- 免代理键：用户只设了大小写其中一个时，另一个沿用它再追加，免得把用户的免代理清单在另一个
  键上弄丢；已含本机回环地址的不重复追加。
- 请求体上限 4 MiB，超限回 413；方案只说「设上限」。

### 变异检验记录

跑的是 `test/providers/codex-tool-bridge.test.ts`、`codex-thread-tools.test.ts`、
`codex-params.test.ts`、`codex-permission.test.ts` 与 `test/engine/s6-codex-tools-wire.test.ts`
（共 92 条，其中本片新增 61 条），每处改完即还原，最后与改前副本逐字节比对一致。

| 改坏的地方                         | 红  |
| ---------------------------------- | --- |
| 去掉令牌比较                       | 3   |
| 去掉注销                           | 8   |
| 去掉 `default_tools_approval_mode` | 1   |
| 常驻进程环境去掉两个免代理键       | 1   |
| `plugins` 写成带引号的点路径键     | 9   |
| 路径段与令牌每次登记重新生成       | 4   |
| 一直用第一次换上的端口             | 2   |
| 调用标识取请求序号                 | 9   |
| 去掉轮次复核                       | 3   |
| 去掉线程号核对                     | 1   |
| 去掉 `Origin` 检查                 | 1   |
| 去掉 `Host` 检查                   | 1   |
| 对端断开连接时不中止               | 1   |
| 不把这一轮的查找表交给事件定形     | 1   |
| 配置指纹不含工具集                 | 1   |
| 运行时不把桥交给宿主               | 1   |
| 运行时收场不关桥                   | 1   |
| 收到撤回通知不中止                 | 1   |
| 请求体上限放宽一倍                 | 1   |

「去掉 `default_tools_approval_mode`」只有配置形状那一条用例守着：假 app-server 不执行审批策略，
它起不起作用只有真实程序说了算（探针 §2.4 测过四档）。

未变异：失败详情与事件里不含令牌的两条用例（本插件没有把线程参数写进任何文字的路径，找不到
一处「改坏一行就泄漏」的地方，这两条是防将来的）；握手答复与工具清单的各格（各有一条用例
直接断言）；线程所在一代退役时的注销单独没有变异（「去掉注销」那一处连带红了它）。
