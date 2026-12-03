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
