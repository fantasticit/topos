import type { BoundaryGuard, Tool } from '@topos/core';

import type { McpRuntime } from './runtime.js';

export function mcpBoundaryGuard(
  runtime: McpRuntime,
  tools: readonly Tool[],
  fallback?: BoundaryGuard,
): BoundaryGuard {
  const approvals = new Map(
    tools.flatMap((tool) => {
      const approval = runtime.approvalForTool(tool);
      return approval === undefined ? [] : [[tool.name, approval] as const];
    }),
  );
  return (subject) => {
    const approval = approvals.get(subject.toolName);
    if (approval === 'ask') {
      return { kind: 'host.tool', tool: subject.toolName, scope: 'mcp' };
    }
    return fallback?.(subject);
  };
}
