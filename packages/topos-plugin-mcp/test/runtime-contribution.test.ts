import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  beginRun,
  createKernelPluginRegistry,
  createKernelPluginScopeManager,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type PluginRuntimeServices,
  type Tool,
} from '@topos/core';
import { describe, expect, it, vi } from 'vitest';
import { MCP_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { mcpRuntimeContribution } from '@/runtime-contribution';
import { updateMcpConfig } from '@/manage';
import { readMcpWorkspaceApprovalIds } from '@/workspace-approval';
import type { McpRuntime } from '@/runtime';

const calls = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@/runtime', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  openMcpRuntime: calls.open,
}));

const tool: Tool = {
  name: 'mcp__remote__search',
  description: '查询',
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ ok: true, output: '' }),
};
const document = {
  version: 1 as const,
  servers: [
    {
      id: 'remote',
      name: '查询',
      enabled: true,
      toolApproval: 'ask' as const,
      transport: 'streamable-http' as const,
      url: 'https://127.0.0.1:9443/mcp',
    },
  ],
};
function runtime(close: () => Promise<void>): McpRuntime {
  return {
    tools: [tool],
    servers: [],
    diagnostics: [],
    selectTools: () => ({ tools: [tool], diagnostics: [], isolatedServerIds: [] }),
    reconcileTools: (tools) => ({ tools, diagnostics: [], isolatedServerIds: [] }),
    approvalForTool: (candidate) => (candidate === tool ? 'ask' : undefined),
    serverIdForTool: (candidate) => (candidate === tool ? 'remote' : undefined),
    accessAddressForTool: () => undefined,
    isolateServers: () => undefined,
    close,
  };
}

describe('MCP 运行贡献', () => {
  it('真实scope持有连接、审批持久化且异步关闭完成前不释放', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-runtime-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 'session' });
    const run = beginRun(session, { runId: 'run' });
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, MCP_BUILTIN_PLUGIN, { provenance: 'builtin' });
    const scopes = createKernelPluginScopeManager(registry);
    const scope = await scopes.open(run);
    const timeline: string[] = [];
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let closing!: () => void;
    const entered = new Promise<void>((resolve) => {
      closing = resolve;
    });
    calls.open.mockReset().mockResolvedValue(
      runtime(async () => {
        timeline.push('closing');
        closing();
        await barrier;
        timeline.push('closed');
      }),
    );
    let approval:
      Parameters<NonNullable<PluginRuntimeServices['onPermissionApproval']>>[0] | undefined;
    try {
      expect(
        await mcpRuntimeContribution({
          run,
          config: {
            modelName: 'test',
            deploymentMode: 'workspace-write',
            requiredEnforcement: 'full',
          },
          services: {
            capabilityEnabled: () => false,
            daemonHealth: () => ({
              state: 'running',
              reason: 'healthy',
              supervision: 'platform',
              lastScheduledEpochMs: 1,
              pid: 1,
            }),
          },
        }),
      ).toEqual({});
      expect(calls.open).not.toHaveBeenCalled();
      await updateMcpConfig(process.docs, () => document);
      const patch = await mcpRuntimeContribution({
        run,
        config: {
          modelName: 'test',
          deploymentMode: 'workspace-write',
          requiredEnforcement: 'full',
        },
        services: {
          scope,
          onDispose: scope.onDispose,
          onPermissionApproval: (handler) => {
            approval = handler;
          },
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            lastScheduledEpochMs: 1,
            pid: 1,
          }),
        },
      });
      expect(patch.toolExtensions).toHaveLength(1);
      expect(patch.toolFinalizers?.[0]?.([tool])).toEqual([tool]);
      const guard = patch.boundaryForTools?.([tool]);
      const subject = { callId: 'call', toolName: tool.name, input: {} };
      expect(guard?.(subject)).toMatchObject({ kind: 'host.tool', scope: 'mcp' });
      expect(
        await approval?.({
          request: {
            type: 'permission',
            violation: { kind: 'host.tool', scope: 'mcp', tool: tool.name },
          },
          scope: 'workspace',
        }),
      ).toBe(true);
      expect(guard?.(subject)).toBeUndefined();
      expect(
        await readMcpWorkspaceApprovalIds(process.docs, workspace.scope.dir, document),
      ).toEqual(new Set(['remote']));
      const disposing = scopes.release(run).then(() => {
        timeline.push('released');
      });
      await Promise.race([
        entered,
        disposing.then(() => {
          throw new Error('连接未进入关闭流程。');
        }),
      ]);
      expect(timeline).toEqual(['closing']);
      release();
      await disposing;
      expect(timeline).toEqual(['closing', 'closed', 'released']);
    } finally {
      release();
      await scopes.dispose();
      registry.dispose();
      run.dispose();
      session.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
