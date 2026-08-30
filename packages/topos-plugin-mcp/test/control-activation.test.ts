import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext, type WorkspaceContext } from '@topos/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runMcpControl, enableTestedMcpServer } from '@/control';
import { readMcpConfig } from '@/manage';

const runtimeProbe = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@/runtime', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  openMcpRuntime: runtimeProbe.open,
}));
beforeEach(() => runtimeProbe.open.mockReset());

async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-activation-'));
  const process = createProcessContext({ home, homedir: home });
  const workspaces = new Map<string, WorkspaceContext>();
  let selectedWorkspaceId: string | null = null;
  return {
    process,
    get selectedWorkspaceId() {
      return selectedWorkspaceId;
    },
    async createWorkspace(id: string, _name: string) {
      workspaces.set(
        id,
        await openWorkspaceContext(process, {
          userId: 'local',
          workspaceId: id,
          createIfMissing: true,
        }),
      );
    },
    selectWorkspace(id: string) {
      selectedWorkspaceId = id;
    },
    async workspaceOf(id: string) {
      const ws = workspaces.get(id);
      if (!ws) {
        throw new Error('工作区不存在。');
      }
      return ws;
    },
    async dispose() {
      for (const ws of workspaces.values()) {
        ws.dispose();
      }
      process.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}
type Target = Awaited<ReturnType<typeof fixture>>;
const contextOf = (target: Target) => ({
  process: target.process,
  adapters: {
    host: {
      selectedWorkspaceId: target.selectedWorkspaceId,
      environment: {},
      openWorkspace: target.workspaceOf,
      capabilityEnabled: () => true,
    },
  },
});
async function withHost(use: (target: Target) => Promise<void>) {
  const target = await fixture();
  try {
    await use(target);
  } finally {
    await target.dispose();
  }
}
async function rpc(
  host: Target,
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ result: unknown } | { error: { data: { code: unknown } } }> {
  try {
    return {
      result: await runMcpControl(
        contextOf(host),
        method.replace('@topos/plugin-mcp.', ''),
        params,
      ),
    };
  } catch (error) {
    return {
      error: {
        data: {
          code:
            typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined,
        },
      },
    };
  }
}

it('测试配置发生变化时不能把新配置误当已验证', () => {
  const tested = {
    id: 'remote',
    name: '远端',
    enabled: false,
    toolApproval: 'ask' as const,
    transport: 'streamable-http' as const,
    url: 'https://localhost/old',
  };
  expect(() =>
    enableTestedMcpServer(
      { version: 1, servers: [{ ...tested, url: 'https://localhost/new' }] },
      tested,
    ),
  ).toThrow();
  expect(enableTestedMcpServer({ version: 1, servers: [tested] }, tested).servers[0]?.enabled).toBe(
    true,
  );
});

it('成功启用后再次修改连接字段自动停用，临时连接已释放', async () => {
  const close = vi.fn(async () => undefined);
  runtimeProbe.open.mockResolvedValue({
    servers: [{ id: 'local', tools: [] }],
    tools: [],
    diagnostics: [],
    close,
  });
  await withHost(async (host) => {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await rpc(host, '@topos/plugin-mcp.upsert', { server: localServer() });
    await rpc(host, '@topos/plugin-mcp.activate', { id: 'local' });
    expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(true);
    await rpc(host, '@topos/plugin-mcp.upsert', {
      server: { ...localServer(), args: ['changed.mjs'] },
    });
    expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });
});
describe('MCP 连接测试与启用', () => {
  it('连接测试使用当前工作空间并在返回工具清单后关闭临时运行时', async () => {
    const close = vi.fn(async () => undefined);
    runtimeProbe.open.mockResolvedValue({
      servers: [{ id: 'local', protocolVersion: '2025-11-25', tools: ['mcp__local__ping'] }],
      tools: [
        {
          name: 'mcp__local__ping',
          description: '检查服务状态',
          inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
        },
      ],
      diagnostics: [],
      close,
    });

    await withHost(async (host) => {
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      const workspace = await host.workspaceOf('workspace');
      await rpc(host, '@topos/plugin-mcp.upsert', { server: localServer() });

      const tested = await rpc(host, '@topos/plugin-mcp.test', { id: 'local' });

      expect(tested).toMatchObject({
        result: {
          ok: true,
          tools: [{ name: 'mcp__local__ping', description: '检查服务状态' }],
          diagnostics: [],
        },
      });
      expect(runtimeProbe.open).toHaveBeenCalledWith(
        { version: 1, servers: [expect.objectContaining({ id: 'local', enabled: true })] },
        { workspaceRoot: workspace.scope.root, environment: {} },
      );
      expect(close).toHaveBeenCalledOnce();
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    });
  });

  it('启用只接受本次已验证配置，连接失败时保持停用', async () => {
    const failedClose = vi.fn(async () => undefined);
    const passedClose = vi.fn(async () => undefined);
    runtimeProbe.open
      .mockResolvedValueOnce({
        servers: [],
        tools: [],
        diagnostics: ['连接失败'],
        close: failedClose,
      })
      .mockResolvedValueOnce({
        servers: [{ id: 'local', protocolVersion: '2025-11-25', tools: [] }],
        tools: [],
        diagnostics: [],
        close: passedClose,
      });

    await withHost(async (host) => {
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      await rpc(host, '@topos/plugin-mcp.upsert', { server: localServer() });

      const failed = await rpc(host, '@topos/plugin-mcp.activate', { id: 'local' });
      expect(failed).toMatchObject({ result: { test: { ok: false } } });
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);

      const passed = await rpc(host, '@topos/plugin-mcp.activate', { id: 'local' });
      expect(passed).toMatchObject({
        result: { test: { ok: true }, config: { servers: [{ id: 'local', enabled: true }] } },
      });
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(true);
      expect(failedClose).toHaveBeenCalledOnce();
      expect(passedClose).toHaveBeenCalledOnce();
    });
  });

  it('连接测试期间配置变化时拒绝通过真实 RPC 启用未验证的新配置', async () => {
    const close = vi.fn(async () => undefined);
    const runtime = {
      servers: [{ id: 'local', protocolVersion: '2025-11-25', tools: [] }],
      tools: [],
      diagnostics: [],
      close,
    };
    let openedResolve: (() => void) | undefined;
    let runtimeResolve: ((value: typeof runtime) => void) | undefined;
    const opened = new Promise<void>((resolve) => {
      openedResolve = resolve;
    });
    const runtimeReady = new Promise<typeof runtime>((resolve) => {
      runtimeResolve = resolve;
    });
    runtimeProbe.open.mockImplementationOnce(() => {
      openedResolve?.();
      return runtimeReady;
    });

    await withHost(async (host) => {
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      await rpc(host, '@topos/plugin-mcp.upsert', { server: localServer() });

      const activation = rpc(host, '@topos/plugin-mcp.activate', { id: 'local' });
      await opened;
      await rpc(host, '@topos/plugin-mcp.upsert', {
        server: { ...localServer(), args: ['changed-server.mjs'] },
      });
      runtimeResolve?.(runtime);
      const result = await activation;

      expect('error' in result ? result.error.data : undefined).toEqual({
        code: 'MCP_CONFIG_CHANGED',
      });
      expect((await readMcpConfig(host.process.docs)).servers[0]).toMatchObject({
        enabled: false,
        args: ['changed-server.mjs'],
      });
      expect(close).toHaveBeenCalledOnce();
    });
  });

  it('连接测试在服务器不存在或未选择工作空间时返回可判定错误', async () => {
    await withHost(async (host) => {
      await rpc(host, '@topos/plugin-mcp.upsert', { server: localServer() });

      const missing = await rpc(host, '@topos/plugin-mcp.test', { id: 'missing' });
      const workspaceRequired = await rpc(host, '@topos/plugin-mcp.test', { id: 'local' });

      expect('error' in missing ? missing.error.data : undefined).toEqual({
        code: 'MCP_SERVER_NOT_FOUND',
      });
      expect('error' in workspaceRequired ? workspaceRequired.error.data : undefined).toEqual({
        code: 'WORKSPACE_REQUIRED',
      });
      expect(runtimeProbe.open).not.toHaveBeenCalled();
    });
  });

  it('控制面校验参数、支持原子导入与删除，并拒绝未注册方法', async () => {
    await withHost(async (host) => {
      const invalidId = await rpc(host, '@topos/plugin-mcp.set-enabled', {
        id: ' ',
        enabled: true,
      });
      const invalidEnabled = await rpc(host, '@topos/plugin-mcp.set-enabled', {
        id: 'local',
        enabled: 'yes',
      });
      const imported = await rpc(host, '@topos/plugin-mcp.import', {
        replace: true,
        document: { mcpServers: { local: { command: 'node', args: ['server.mjs'] } } },
      });
      const removed = await rpc(host, '@topos/plugin-mcp.remove', { id: 'local' });

      expect('error' in invalidId ? invalidId.error.data : undefined).toEqual({
        code: 'INVALID_PARAMS',
      });
      expect('error' in invalidEnabled ? invalidEnabled.error.data : undefined).toEqual({
        code: 'INVALID_PARAMS',
      });
      expect(imported).toMatchObject({
        result: { errors: [], config: { servers: [{ id: 'local' }] } },
      });
      expect(removed).toMatchObject({ result: { servers: [] } });
      await expect(runMcpControl(contextOf(host), 'unregistered', {})).rejects.toMatchObject({
        code: 'UNKNOWN_METHOD',
      });
    });
  });
});

function localServer() {
  return {
    id: 'local',
    name: '本地服务',
    toolApproval: 'ask',
    transport: 'stdio',
    command: 'node',
    args: ['server.mjs'],
  };
}
