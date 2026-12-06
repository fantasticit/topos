/**
 * 会话工具访问（协议 1.16 起）：认领了一条会话的插件，代这条会话的执行方列出并调用会话里
 * 其他已启用插件贡献的工具。
 *
 * 调用在平台里走平台循环执行工具的同一条链：入参预检、审批、执行前后拦截点、执行、审计。
 * 端口只经会话控制端口按会话取（`PluginSessionControl.tools`），清单须声明
 * `declares.sessionToolAccess`。平台不为这类调用发工具帧——工具行由认领者自己呈现。
 */
import type { ToolResult } from '@topos/core';
import type { ToolKind, ToolUiPresentation } from '@topos/core/protocol';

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
  /** 无人值守（`PluginSessionInput.preapproved`）：不提供工具访问——清单为空，调用一律拒绝。 */
  readonly unattended?: boolean | undefined;
  /**
   * 执行方的模型收图。工具面按「主模型收图」装配（与平台循环同一个 `ToolContext.imageInput`），
   * 结局随附工具交给模型看的图（{@link PluginSessionToolOutcome.images}）。缺省即不收图。
   */
  readonly imageInput?: boolean | undefined;
}

/** 一张随结局交给执行方模型的图：字节已按平台的单张上限与格式判据核过。 */
export interface PluginSessionToolImage {
  readonly mediaType: string;
  readonly base64: string;
}

export interface PluginSessionToolCallOptions {
  /** 执行方对这次原生调用的关联键；进审批与审计，平台不解释。 */
  readonly callId: string;
  /** 执行方撤回这次调用：停在审批上的收卡并以取消结算，执行中的交给工具自己的取消。 */
  readonly signal: AbortSignal;
}

export interface PluginSessionToolOutcome {
  /** 与平台循环的工具结局同一组取值。 */
  readonly status: 'ok' | 'error' | 'rejected' | 'cancelled';
  /** 交还执行方（模型）的结果；被拒与取消时正文是平台给的说明。 */
  readonly result: ToolResult;
  /**
   * 只在取访问时声明了 `imageInput` 才有：结果里标了模型可见的图像附件，按定位符取出、且能随
   * 模型请求内联（格式与单张上限同平台循环）的那几张。取不到或超限的不在其中，正文照旧。
   */
  readonly images?: readonly PluginSessionToolImage[] | undefined;
}

/**
 * 一条被认领会话的工具访问。两个方法都不因「工具不存在、被拒、取消、工具自己失败」而拒绝——
 * 那些一律是 `call` 的结局；只有装配本身失败（工作区打不开、插件装配出错）才以拒绝的 Promise 收场。
 * 认领收回、插件停用或换代之后，`list` 给空表，`call` 以 `cancelled` 结算且工具不执行。
 */
export interface PluginSessionToolAccess {
  list(): Promise<readonly PluginSessionToolDescriptor[]>;
  call(
    name: string,
    input: unknown,
    options: PluginSessionToolCallOptions,
  ): Promise<PluginSessionToolOutcome>;
}

/** 清单没有声明 `declares.sessionToolAccess` 的插件向会话控制端口要工具访问。 */
export class PluginSessionToolAccessUndeclaredError extends Error {
  readonly code = 'PLUGIN_SESSION_TOOL_ACCESS_UNDECLARED';

  constructor(pluginId: string) {
    super(`插件 ${pluginId} 的清单没有声明 declares.sessionToolAccess，不能取会话工具访问。`);
    this.name = 'PluginSessionToolAccessUndeclaredError';
  }
}
