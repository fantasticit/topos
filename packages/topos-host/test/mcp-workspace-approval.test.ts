import { describe, expect, it } from 'vitest';

import { matchesApprovalTarget, type Tool } from '@topos/core';
import {
  mcpApprovalMatcher,
  migratedMcpApprovalRuleId,
  readMcpWorkspaceApprovalIds,
  type McpConfigDoc,
  type McpRuntime,
  type McpServerConfig,
} from '@topos/plugin-mcp';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

describe('MCP 工作区授权装配', () => {
  it('工作区持续允许会放行同工作区的活动运行，但不影响其他工作区', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'a');
      await openWorkspace(host, 'b');
      await host.createSession('s-a1', 'a');
      await host.createSession('s-a2', 'a');
      await host.createSession('s-b', 'b');
      const config = mcpConfig();
      const runtime = mcpRuntime();
      const a1 = await host.mcpWorkspaceApprovals.begin(
        's-a1',
        (await host.workspaceOf('a')).scope.dir,
        config,
        runtime,
      );
      const a2 = await host.mcpWorkspaceApprovals.begin(
        's-a2',
        (await host.workspaceOf('a')).scope.dir,
        config,
        runtime,
      );
      const b = await host.mcpWorkspaceApprovals.begin(
        's-b',
        (await host.workspaceOf('b')).scope.dir,
        config,
        runtime,
      );
      const pending = host.requests.parkPermission('s-a1', 'approval-1', {
        type: 'permission',
        toolName: 'mcp__remote__search',
        violation: {
          kind: 'host.tool',
          tool: 'mcp__remote__search',
          scope: 'mcp',
          address: 'https://127.0.0.1:9443/mcp',
        },
      });

      const result = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'session.answer',
        params: {
          sessionId: 's-a1',
          requestId: 'approval-1',
          decision: 'allowed-once',
          approvalScope: 'workspace',
        },
      });

      expect('result' in result && result.result).toEqual({ ok: true });
      await expect(pending).resolves.toMatchObject({
        decision: 'allowed-once',
        approvalScope: 'workspace',
      });
      expect([a1.has('remote'), a2.has('remote'), b.has('remote')]).toEqual([true, true, false]);
      await expect(
        readMcpWorkspaceApprovalIds(
          host.process.docs,
          (await host.workspaceOf('a')).scope.dir,
          config,
        ),
      ).resolves.toEqual(new Set(['remote']));
      await expect(
        host.security.audit.query({ workspaceId: 'a', pageSize: 10 }),
      ).resolves.toMatchObject({
        items: [expect.objectContaining({ type: 'mcp.authorization.changed' })],
      });

      const approvedServer = server();
      await host.security.migrateLegacyMcpApprovals('a', [
        {
          id: migratedMcpApprovalRuleId(approvedServer),
          effect: 'allow',
          scope: 'workspace',
          matcher: mcpApprovalMatcher(approvedServer),
          enabled: true,
          createdAt: '2026-09-04T00:00:00.000Z',
        },
      ]);
      const migrated = (await host.security.rules('a')).find(
        (rule) => rule.id === migratedMcpApprovalRuleId(approvedServer),
      );
      expect(migrated?.matcher).toEqual(mcpApprovalMatcher(approvedServer));
      expect(
        matchesApprovalTarget(
          migrated?.matcher ?? mcpApprovalMatcher(approvedServer),
          mcpApprovalMatcher({ ...approvedServer, url: 'https://127.0.0.1:9555/mcp' }),
        ),
      ).toBe(false);
      await expect(
        readMcpWorkspaceApprovalIds(
          host.process.docs,
          (await host.workspaceOf('a')).scope.dir,
          config,
        ),
      ).resolves.toEqual(new Set(['remote']));
    });
  });

  it('非 MCP 审批不能借工作区范围写入持续授权', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'a');
      await host.createSession('s-a', 'a');
      const pending = host.requests.parkPermission('s-a', 'approval-2', {
        type: 'permission',
        violation: { kind: 'quota', resource: 'turns', limit: 1, requested: 2 },
      });

      const result = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'session.answer',
        params: {
          sessionId: 's-a',
          requestId: 'approval-2',
          decision: 'allowed-once',
          approvalScope: 'workspace',
        },
      });

      expect('error' in result ? result.error.data : undefined).toEqual({ code: 'INVALID_PARAMS' });
      expect(host.requests.get('approval-2')).not.toBeUndefined();
      host.requests.dropSession('s-a');
      await pending;
    });
  });
});

function mcpConfig(): McpConfigDoc {
  return { version: 1, servers: [server()] };
}

function server(): Extract<McpServerConfig, { readonly transport: 'streamable-http' }> {
  return {
    id: 'remote',
    name: 'Remote',
    enabled: true,
    toolApproval: 'ask',
    transport: 'streamable-http',
    url: 'https://127.0.0.1:9443/mcp',
  };
}

function mcpRuntime(): McpRuntime {
  const tool: Tool = {
    name: 'mcp__remote__search',
    description: 'Search',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ ok: true, output: '' }),
  };
  return {
    tools: [tool],
    servers: [],
    diagnostics: [],
    selectTools: () => ({ tools: [tool], diagnostics: [], isolatedServerIds: [] }),
    reconcileTools: (tools) => ({ tools, diagnostics: [], isolatedServerIds: [] }),
    approvalForTool: () => 'ask',
    serverIdForTool: (candidate) => (candidate === tool ? 'remote' : undefined),
    accessAddressForTool: () => 'https://127.0.0.1:9443/mcp',
    isolateServers: () => undefined,
    close: async () => undefined,
  };
}
