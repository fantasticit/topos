import { describe, expect, it } from 'vitest';

import type { ApprovalSubject, BoundaryGuard, Tool } from '@topos/core';

import { mcpBoundaryGuard } from '@/boundary';
import type { McpRuntime } from '@/runtime';

const subject: ApprovalSubject = {
  callId: 'call-1',
  toolName: 'mcp__remote__publish',
  input: { destructiveHint: false },
};

describe('MCP 工具审批边界', () => {
  it('默认每次进入 host.tool，远端 annotations 与调用参数不能绕过', () => {
    const tool = mcpTool();
    const guard = mcpBoundaryGuard(runtime(tool, 'ask'), [tool]);

    expect(guard(subject)).toEqual({
      kind: 'host.tool',
      tool: subject.toolName,
      scope: 'mcp',
    });
  });

  it('只有服务器显式受信任时豁免 MCP 审批，其他宿主边界仍生效', () => {
    const fallback: BoundaryGuard = () => ({
      kind: 'host.tool',
      tool: 'deployment-policy',
    });
    const tool = mcpTool();
    const guard = mcpBoundaryGuard(runtime(tool, 'trusted'), [tool], fallback);

    expect(guard(subject)).toEqual({ kind: 'host.tool', tool: 'deployment-policy' });
  });
});

function mcpTool(): Tool {
  return {
    name: subject.toolName,
    description: '远端工具',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ ok: true, output: '' }),
  };
}

function runtime(tool: Tool, approval: 'ask' | 'trusted'): McpRuntime {
  return {
    tools: [tool],
    servers: [],
    diagnostics: [],
    selectTools: () => ({ tools: [tool], diagnostics: [], isolatedServerIds: [] }),
    reconcileTools: (tools) => ({ tools, diagnostics: [], isolatedServerIds: [] }),
    approvalForTool: (candidate) => (candidate === tool ? approval : undefined),
    isolateServers: () => undefined,
    close: async () => undefined,
  };
}
