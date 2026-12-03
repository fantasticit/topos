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

- **清单里有什么**：只有带归属标记的工具，即其他已启用插件贡献的工具。平台内置工具不在清单里，
  按名字调用也调不到（按「工具不存在」结算）。贡献方被停用后，下一次取端口即不再包含。
- **审批**：需要审批的调用由平台出卡并等待，引擎侧只管等 `call` 返回。卡上的请求方是
  `requester` 加平台按端口身份盖章的插件标识。同一会话一次只出一张卡，与 `askPermission`
  共用一条队列；多个调用同时发生时出卡先后不保证等于调用先后。
- **取消**：`signal` 中止时，停在审批上的调用收卡并以 `cancelled` 结算；执行中的调用把取消交给
  工具自己（工具不认取消信号的，要等它自己结束）。用户停止（需已 `onStop` 登记）与认领收回
  同样使等待中的调用以 `cancelled` 结算。
- **超时**：审批超时以 `rejected` 结算，卡片撤下。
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
