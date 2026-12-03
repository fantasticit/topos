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
