import type { ApprovalSubject, BoundaryGuard, Tool } from '@topos/core';

import { isMcpGatewayDescribe } from './gateway.js';
import type { McpRuntime } from './runtime.js';
import type { McpToolApproval } from './types.js';

interface OwnedTool {
  readonly approval: McpToolApproval;
  readonly serverId: string;
  readonly address: string | undefined;
  readonly gateway: boolean;
}

export function mcpBoundaryGuard(
  runtime: McpRuntime,
  tools: readonly Tool[],
  fallback?: BoundaryGuard,
  workspaceAllowedServerIds: ReadonlySet<string> = new Set(),
): BoundaryGuard {
  const approvals = new Map<string, OwnedTool>(
    tools.flatMap((tool) => {
      const approval = runtime.approvalForTool(tool);
      const serverId = runtime.serverIdForTool(tool);
      if (approval === undefined || serverId === undefined) {
        return [];
      }
      const owned: OwnedTool = {
        approval,
        serverId,
        address: runtime.accessAddressForTool(tool),
        gateway: runtime.isGatewayTool(tool),
      };
      return [[tool.name, owned] as const];
    }),
  );
  return (subject) => {
    const entry = approvals.get(subject.toolName);
    if (entry !== undefined && asksApproval(entry, subject, workspaceAllowedServerIds)) {
      return {
        kind: 'host.tool',
        tool: subject.toolName,
        scope: 'mcp',
        ...(entry.address === undefined ? {} : { address: entry.address }),
      };
    }
    return fallback?.(subject);
  };
}

/**
 * 服务器级 `ask` 对每次远程调用生效，与 eager 形态一致。入口工具的 `describe` 不是远程
 * 调用——它只读连接时已取回的说明与入参，等价于 eager 形态下免审批就在工具表里的那些
 * 文字——因此不进审批。
 */
function asksApproval(
  entry: OwnedTool,
  subject: ApprovalSubject,
  workspaceAllowedServerIds: ReadonlySet<string>,
): boolean {
  if (entry.approval !== 'ask' || workspaceAllowedServerIds.has(entry.serverId)) {
    return false;
  }
  return !(entry.gateway && isMcpGatewayDescribe(subject.input));
}
