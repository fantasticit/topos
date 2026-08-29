import type { BoundaryGuard, Tool } from '@topos/core';

import type { McpRuntime } from './runtime.js';

export function mcpBoundaryGuard(
  runtime: McpRuntime,
  tools: readonly Tool[],
  fallback?: BoundaryGuard,
  workspaceAllowedServerIds: ReadonlySet<string> = new Set(),
): BoundaryGuard {
  const approvals = new Map(
    tools.flatMap((tool) => {
      const approval = runtime.approvalForTool(tool);
      const serverId = runtime.serverIdForTool(tool);
      if (approval === undefined || serverId === undefined) {
        return [];
      }
      return [
        [tool.name, { approval, serverId, address: runtime.accessAddressForTool(tool) }] as const,
      ];
    }),
  );
  return (subject) => {
    const entry = approvals.get(subject.toolName);
    if (entry?.approval === 'ask' && !workspaceAllowedServerIds.has(entry.serverId)) {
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
