import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mcpRunContribution } from '@/run.js';

const factorySpy = vi.hoisted(() => ({ roots: [] as string[] }));
vi.mock('@/managed-client.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/managed-client.js')>();
  return {
    ...original,
    managedMcpClientFactory: (...args: Parameters<typeof original.managedMcpClientFactory>) => {
      factorySpy.roots.push(args[2]);
      return original.managedMcpClientFactory(...args);
    },
  };
});

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('MCP 运行附件', () => {
  it('能力被显式停用时不读取作用域也不修改 AgentConfig', async () => {
    const config = { maxTurns: 7 };
    const attached = await mcpRunContribution.attach?.({
      run: {} as never,
      config,
      environment: { TOPOS_MCP: '0' },
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });

    expect(attached?.config).toBe(config);
    await attached?.close();
  });

  it('从真实四层作用域装入工具扩展、收尾器与边界包装', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-mcp-run-'));
    roots.push(home);
    const processContext = createProcessContext({ home });
    const workspace = await openWorkspaceContext(processContext, {
      userId: 'local',
      workspaceId: 'workspace',
    });
    const session = openSessionContext(workspace, { sessionId: 'session' });
    const run = beginRun(session, { runId: 'run' });
    try {
      const attached = await mcpRunContribution.attach?.({
        run,
        config: {},
        environment: {},
        input: async () => ({ outcome: 'unavailable' }),
        events: () => undefined,
      });

      expect(factorySpy.roots).toEqual([
        path.join(processContext.home, 'users', 'local', 'integrations'),
      ]);
      expect(attached?.config.toolExtensions).toHaveLength(1);
      expect(attached?.config.toolFinalizers).toHaveLength(1);
      expect(attached?.config.boundaryForTools).toBeTypeOf('function');
      await attached?.close();
    } finally {
      run.dispose();
      session.dispose();
      workspace.dispose();
      processContext.dispose();
    }
  });
});
