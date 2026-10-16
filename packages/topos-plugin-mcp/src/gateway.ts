import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { toolFailure } from '@topos/core/extension';

import type { McpRedactor } from './redaction.js';
import { stableJson } from './result.js';
import { exposedToolName } from './tool-name.js';
import type { McpServerConfig } from './types.js';
import { mcpApprovalMatcher } from './workspace-approval.js';

/**
 * 按需加载（`toolLoading: 'deferred'`）下，一台服务器在工具表里只占这一件入口工具。
 *
 * 工具表在整次运行开始时定死（`loop/step.ts` 的 `state.toolSchemas`），所以这里不做
 * 「展开后进入下一步的工具表」：模型拿到的是名字索引，说明与入参由 `describe` 当场返回
 * （一条普通 `tool.result`，本来就落日志），调用由 `call` 转给直接调用形态下的那件
 * 内部 `Tool`——结果包装、脱敏、溢出转存与 eager 逐字相同。裁决见
 * `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §二。
 */
export const MCP_GATEWAY_ACTIONS = Object.freeze(['describe', 'call'] as const);

export interface McpGatewayMember {
  /** 服务器给这件工具起的名字（经脱敏）；模型在 `tools` / `tool` 里写的就是它。 */
  readonly displayName: string;
  /** 直接调用形态下的那件工具：说明、入参、执行、脱敏与结果包装全在它身上。 */
  readonly tool: Tool;
}

export interface McpGatewayOptions {
  readonly server: McpServerConfig;
  readonly redactor: McpRedactor;
  readonly members: readonly McpGatewayMember[];
  /**
   * 每造出一件收窄后的入口就告诉调用方一声。运行时按工具对象登记归属（审批档位、
   * 服务器、是不是入口），收窄出来的是新对象，不登记的话审批边界认不出它。
   */
  readonly onNarrowed?: ((gateway: Tool) => void) | undefined;
}

export function mcpGatewayToolName(serverId: string): string {
  return `mcp_${serverId}`;
}

/** `describe` 只读本地已取回的元数据，不碰服务器；审批边界据此放行。 */
export function isMcpGatewayDescribe(input: unknown): boolean {
  return recordOf(input)?.action === 'describe';
}

const GATEWAY_INPUT_SCHEMA: ToolInputSchema = Object.freeze({
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: [...MCP_GATEWAY_ACTIONS],
      description: 'describe 取工具的说明与入参；call 调用工具。',
    },
    tools: {
      type: 'array',
      items: { type: 'string' },
      description: 'describe 时要查看的工具名，一到多件。',
    },
    tool: { type: 'string', description: 'call 时要调用的工具名。' },
    arguments: {
      type: 'object',
      additionalProperties: true,
      description: 'call 时交给该工具的入参，按 describe 返回的入参定义填写。',
    },
  },
  required: ['action'],
});

export function mcpGatewayTool(options: McpGatewayOptions): Tool {
  const { server, members, redactor } = options;
  const byName = membersByName(members);
  const names = members.map((member) => member.displayName);
  const memberOf = (raw: unknown): McpGatewayMember | undefined =>
    typeof raw === 'string' ? byName.get(raw) : undefined;
  return {
    name: mcpGatewayToolName(server.id),
    uiPresentation: {
      title: `MCP · ${server.id}`,
      tone: 'indigo',
      icon: 'plug',
      // 转录卡片一行摘要：call 显示远程工具名，describe 显示动作名。
      summary: { from: 'input', fields: ['tool', 'action'] },
    },
    description: redactor.text(descriptionOf(server.name, names)),
    inputSchema: GATEWAY_INPUT_SCHEMA,
    // 专家白名单里写的是各件工具的名字（`mcp__<id>__<tool>`）；只点到其中几件时，
    // 白名单解析经 `narrowTo` 拿到只承载那几件的入口：索引、describe、call、审批目标同收窄。
    whitelistAliases: members.map((member) => member.tool.name),
    narrowTo: (aliases) => narrowedGateway(options, aliases),
    security: {
      effect: 'external',
      target: (input) => {
        const tool = recordOf(input)?.tool;
        const member = memberOf(tool);
        if (member !== undefined) {
          return mcpApprovalMatcher(server, member.tool.name);
        }
        // 点到不存在的名字也按那个名字落目标：用户若为这次必然失败的调用选「始终允许」，
        // 留下的是一条匹配不上任何真实调用的规则，而不是整台服务器的放行。
        return typeof tool === 'string'
          ? mcpApprovalMatcher(server, exposedToolName(server.id, tool))
          : mcpApprovalMatcher(server);
      },
    },
    async execute(input, context): Promise<ToolResult> {
      const value = recordOf(input);
      if (value?.action === 'describe') {
        return describe(value.tools, byName, names);
      }
      if (value?.action === 'call') {
        return call(value, memberOf, names, context);
      }
      return toolFailure(
        'invalid-input',
        `action 必须是 describe 或 call。可用工具：${listOf(names)}`,
      );
    },
  };
}

function narrowedGateway(options: McpGatewayOptions, aliases: readonly string[]): Tool {
  const kept = options.members.filter((member) => aliases.includes(member.tool.name));
  const gateway = mcpGatewayTool({ ...options, members: kept });
  options.onNarrowed?.(gateway);
  return gateway;
}

function descriptionOf(serverName: string, names: readonly string[]): string {
  const index = names.join('\n');
  return `[MCP：${serverName}] 这台服务器上可用的工具有 ${String(names.length)} 件，一行一个名字。要用某件：先 action=describe 取它的说明与入参，再 action=call 调用。\n${index}`;
}

/** 真名（`mcp__<id>__<tool>`）与服务器给的名字都认；两者撞上时真名那件先登记。 */
function membersByName(
  members: readonly McpGatewayMember[],
): ReadonlyMap<string, McpGatewayMember> {
  const byName = new Map<string, McpGatewayMember>();
  for (const member of members) {
    byName.set(member.tool.name, member);
  }
  for (const member of members) {
    if (!byName.has(member.displayName)) {
      byName.set(member.displayName, member);
    }
  }
  return byName;
}

function describe(
  raw: unknown,
  byName: ReadonlyMap<string, McpGatewayMember>,
  names: readonly string[],
): ToolResult {
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every((item) => typeof item === 'string')) {
    return toolFailure(
      'invalid-input',
      `describe 需要 tools：要查看的工具名数组，至少一项。可用工具：${listOf(names)}`,
    );
  }
  const requested = raw as readonly string[];
  const unknown = requested.filter((name) => !byName.has(name));
  if (unknown.length > 0) {
    return toolFailure(
      'invalid-input',
      `没有名为 ${listOf(unknown)} 的工具。可用工具：${listOf(names)}`,
    );
  }
  const picked = [...new Set(requested.map((name) => byName.get(name) as McpGatewayMember))];
  return { ok: true, output: picked.map(describeMember).join('\n\n') };
}

function describeMember(member: McpGatewayMember): string {
  return [
    `## ${member.displayName}`,
    member.tool.description,
    `入参（JSON Schema）：${stableJson(member.tool.inputSchema)}`,
  ].join('\n');
}

async function call(
  value: Record<string, unknown>,
  memberOf: (raw: unknown) => McpGatewayMember | undefined,
  names: readonly string[],
  context: ToolContext,
): Promise<ToolResult> {
  const member = memberOf(value.tool);
  if (member === undefined) {
    return toolFailure(
      'invalid-input',
      typeof value.tool === 'string'
        ? `没有名为 ${value.tool} 的工具。可用工具：${listOf(names)}`
        : `call 需要 tool：要调用的工具名。可用工具：${listOf(names)}`,
    );
  }
  const args = value.arguments ?? {};
  if (recordOf(args) === undefined) {
    return toolFailure(
      'invalid-input',
      `arguments 必须是对象。先用 action=describe 查看 ${member.displayName} 的入参。`,
    );
  }
  return member.tool.execute(args, context);
}

function listOf(names: readonly string[]): string {
  return names.join('、');
}

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}
