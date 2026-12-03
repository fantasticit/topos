/**
 * **工具桥与传输无关的那一半。**
 *
 * 两款本机程序各有各的传输（进程内服务、本机 HTTP），但下面几样是同一份：挂给程序的服务名、
 * 平台工具结局到 MCP 工具结果的翻译、工具集摘要（配置指纹用），以及把程序报回来的工具条目认成
 * 「桥接工具」的判据与查找表。
 */
import { createHash } from 'node:crypto';

import type { PluginSessionToolOutcome } from '@topos/plugin-node-api';

import type { ProviderToolDescriptor, ProviderToolResult } from '../ports.js';

/** 挂给本机程序的工具服务名；它会出现在程序给模型的工具名里。 */
export const TOOL_BRIDGE_SERVER = 'topos_tools';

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

/** 只有 `ok` 不是错误；被拒、取消与工具失败的正文都是平台给的那一句，原样交给模型。 */
export function mcpToolResult(outcome: PluginSessionToolOutcome): ProviderToolResult {
  return {
    content: [{ type: 'text', text: outcome.result.output }],
    isError: outcome.status !== 'ok',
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
