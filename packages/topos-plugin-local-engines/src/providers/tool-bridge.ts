/**
 * **工具桥与传输无关的那一半。**
 *
 * 两款本机程序各有各的传输（进程内服务、本机 HTTP），但下面几样是同一份：挂给程序的服务名、
 * 平台工具结局到 MCP 工具结果的翻译、工具集摘要（配置指纹用），以及把程序报回来的工具条目认成
 * 「桥接工具」的判据与查找表。
 */
import { createHash } from 'node:crypto';

import type { PluginSessionToolOutcome } from '@topos/plugin-node-api';

import type {
  ProviderToolDescriptor,
  ProviderToolResult,
  ProviderToolsPort,
  ProviderTurn,
} from '../ports.js';

/** 挂给本机程序的工具服务名；它会出现在程序给模型的工具名里。 */
export const TOOL_BRIDGE_SERVER = 'topos_tools';

/** JSON-RPC 的标准错误（协议常量，不是产品文字）。 */
export const JSON_RPC_ERRORS = Object.freeze({
  invalidRequest: Object.freeze({ code: -32600, message: 'Invalid Request' }),
  methodNotFound: Object.freeze({ code: -32601, message: 'Method not found' }),
  invalidParams: Object.freeze({ code: -32602, message: 'Invalid params' }),
  internalError: Object.freeze({ code: -32603, message: 'Internal error' }),
});

/** 一条 MCP 请求的答复：结果或协议错误。 */
export type McpAnswer =
  | { readonly result: unknown }
  | { readonly error: { readonly code: number; readonly message: string } };

/** MCP 握手的答复：沿用对方的协议版本，只声明工具能力。 */
export function mcpInitializeResult(params: Record<string, unknown>): Record<string, unknown> {
  return {
    protocolVersion: params.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: TOOL_BRIDGE_SERVER, version: '1.0.0' },
  };
}

/** 这一轮要桥接的工具：没有端口、平台装配失败（端口拒绝）都按没有工具，这一轮照常进行。 */
export async function turnToolDescriptors(
  turn: Pick<ProviderTurn, 'tools'>,
): Promise<readonly ProviderToolDescriptor[]> {
  try {
    return (await turn.tools?.descriptors()) ?? [];
  } catch {
    return [];
  }
}

const CLAUDE_PREFIX = `mcp__${TOOL_BRIDGE_SERVER}__`;

/** Claude Code 给模型看的全名（也是 `allowedTools` 里要写的名字）。 */
export function claudeBridgedName(tool: string): string {
  return `${CLAUDE_PREFIX}${tool}`;
}

/** Claude Code 报回来的工具名若属于本服务，交回工具自己的名字。 */
export function bridgedClaudeTool(name: string): string | undefined {
  return name.startsWith(CLAUDE_PREFIX) && name.length > CLAUDE_PREFIX.length
    ? name.slice(CLAUDE_PREFIX.length)
    : undefined;
}

/** 这一轮的桥接工具，按工具名查；事件定形据它取类别与展示信息。 */
export type BridgedTools = ReadonlyMap<string, ProviderToolDescriptor>;

export const NO_BRIDGED_TOOLS: BridgedTools = new Map();

export function bridgedToolsOf(descriptors: readonly ProviderToolDescriptor[]): BridgedTools {
  return new Map(descriptors.map((descriptor) => [descriptor.name, descriptor]));
}

/**
 * 只有 `ok` 不是错误；被拒、取消与工具失败的正文都是平台给的那一句，原样交给模型。取消对模型仍是
 * 错误结果（这一步没有做成），另记一笔 `cancelled`，只给适配器给那一行定形用。
 *
 * 结局随附的图（平台已按单张上限与格式核过）翻成 MCP 图像内容排在正文之后；超限或取不到的图平台
 * 不交，模型看到的只有工具自己的正文。
 */
export function mcpToolResult(outcome: PluginSessionToolOutcome): ProviderToolResult {
  return {
    content: [
      { type: 'text', text: outcome.result.output },
      ...(outcome.images ?? []).map((image) => ({
        type: 'image' as const,
        data: image.base64,
        mimeType: image.mediaType,
      })),
    ],
    isError: outcome.status !== 'ok',
    ...(outcome.status === 'cancelled' ? { cancelled: true as const } : {}),
  };
}

/**
 * 端口外面套一层：端口按取消结算的调用，把原生调用标识记进 `cancelled`；交给传输（也就是交给程序）
 * 的结果只剩 MCP 的两格。引擎事件把那一行定形时据 `cancelled` 改判为已取消——程序自己只看得到
 * 错误标记，分不出取消。
 */
export function noteCancelled(port: ProviderToolsPort, cancelled: Set<string>): ProviderToolsPort {
  return {
    descriptors: () => port.descriptors(),
    async invoke(name, input, options) {
      const result = await port.invoke(name, input, options);
      if (result.cancelled === true) {
        cancelled.add(options.callId);
      }
      return { content: result.content, isError: result.isError };
    },
  };
}

/** 键按字典序重排，同一份 Schema 不因键的先后得出两个摘要。 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(source)
      .sort()
      .map((key) => [key, canonical(source[key])]),
  );
}

/**
 * 工具集摘要：只取名字与入参 Schema（哪些工具、怎么调），与工具的先后无关。说明与展示信息
 * 不进摘要——它们变了不值得为此重建原生会话。
 */
export function toolSetDigest(descriptors: readonly ProviderToolDescriptor[]): string {
  const entries = descriptors
    .map((descriptor) => [descriptor.name, canonical(descriptor.inputSchema)] as const)
    .sort(([left], [right]) => (left < right ? -1 : Number(left > right)));
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}
