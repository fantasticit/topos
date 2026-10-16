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
      address: 'https://127.0.0.1:9443/mcp',
    });
  });

  it('工作区授权按服务器动态生效，不改变其他工作区或其他服务器', () => {
    const tool = mcpTool();
    const allowed = new Set<string>();
    const guard = mcpBoundaryGuard(runtime(tool, 'ask'), [tool], undefined, allowed);

    expect(guard(subject)?.kind).toBe('host.tool');
    allowed.add('remote');
    expect(guard(subject)).toBeUndefined();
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

describe('按需加载入口工具的审批边界', () => {
  const gateway: Tool = { ...mcpTool(), name: 'mcp_remote' };
  const guard = mcpBoundaryGuard(runtime(gateway, 'ask', true), [gateway]);

  it('describe 只读本地已取回的元数据，不进审批', () => {
    expect(
      guard({ callId: 'c1', toolName: gateway.name, input: { action: 'describe', tools: ['a'] } }),
    ).toBeUndefined();
  });

  it('call 与直接调用一样进入 host.tool，归属到同一台服务器', () => {
    expect(
      guard({ callId: 'c2', toolName: gateway.name, input: { action: 'call', tool: 'a' } }),
    ).toEqual({
      kind: 'host.tool',
      tool: gateway.name,
      scope: 'mcp',
      address: 'https://127.0.0.1:9443/mcp',
    });
  });

  it('call 带着冻结出的远程工具目标时，审批卡上写的是远程工具真名，不是入口名', () => {
    expect(
      guard({
        callId: 'c4',
        toolName: gateway.name,
        input: { action: 'call', tool: 'a' },
        target: {
          kind: 'external-tool',
          provider: 'mcp',
          service: 'remote',
          tool: 'mcp__remote__a',
          configDigest: 'd'.repeat(64),
        },
      }),
    ).toMatchObject({ kind: 'host.tool', tool: 'mcp__remote__a' });
  });

  it('非入口工具不因入参里带 action=describe 而放行', () => {
    const direct = mcpTool();
    const directGuard = mcpBoundaryGuard(runtime(direct, 'ask'), [direct]);
    expect(
      directGuard({ callId: 'c3', toolName: direct.name, input: { action: 'describe' } })?.kind,
    ).toBe('host.tool');
  });
});

function runtime(tool: Tool, approval: 'ask' | 'trusted', gateway = false): McpRuntime {
  return {
    tools: [tool],
    servers: [],
    diagnostics: [],
    selectTools: () => ({ tools: [tool], diagnostics: [], isolatedServerIds: [] }),
    whitelistVocabulary: () => [],
    gatewayToolNames: () => [],
    reconcileTools: (tools) => ({ tools, diagnostics: [], isolatedServerIds: [] }),
    approvalForTool: (candidate) => (candidate === tool ? approval : undefined),
    serverIdForTool: (candidate) => (candidate === tool ? 'remote' : undefined),
    accessAddressForTool: (candidate) =>
      candidate === tool ? 'https://127.0.0.1:9443/mcp' : undefined,
    isGatewayTool: (candidate) => gateway && candidate === tool,
    isolateServers: () => undefined,
    close: async () => undefined,
  };
}
