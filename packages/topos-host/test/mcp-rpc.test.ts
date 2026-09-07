import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { enableTestedMcpServer, handleMcp } from '@/mcp-rpc.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { readMcpConfig } from '@topos/plugin-mcp';

import { withHost } from './support.js';

const execFileAsync = promisify(execFile);
const runtimeProbe = vi.hoisted(() => ({ open: vi.fn() }));

vi.mock('@topos/plugin-mcp', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, openMcpRuntime: runtimeProbe.open };
});

beforeEach(() => {
  runtimeProbe.open.mockReset();
});

async function rpc(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params?: Record<string, unknown>,
) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

describe('MCP 控制面', () => {
  it('新增服务器默认停用，回执和列表都不暴露秘密', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'mcp.upsert', {
        server: {
          id: 'remote',
          name: '远端服务',
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: 'https://127.0.0.1/mcp',
          bearer: {
            operation: 'replace',
            value: { source: 'literal', value: 'never-return-this' },
          },
        },
      });
      const listed = await rpc(host, 'mcp.list');
      const serialized = JSON.stringify([saved, listed]);

      expect('result' in saved).toBe(true);
      expect(serialized).not.toContain('never-return-this');
      expect(serialized).toContain('configured');
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    });
  });

  it('通用启停接口拒绝绕过连接测试直接启用服务器', async () => {
    await withHost(async (host) => {
      await rpc(host, 'mcp.upsert', { server: localServer() });

      const enabled = await rpc(host, 'mcp.set-enabled', { id: 'local', enabled: true });

      expect('error' in enabled ? enabled.error.data : undefined).toEqual({
        code: 'MCP_TEST_REQUIRED',
      });
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
      expect(runtimeProbe.open).not.toHaveBeenCalled();
    });
  });

  it('更改连接字段后自动停用，重新测试当前配置才能恢复', async () => {
    await withHost(async (host) => {
      const close = vi.fn(async () => undefined);
      runtimeProbe.open.mockResolvedValue({
        servers: [{ id: 'local', protocolVersion: '2025-06-18', tools: [] }],
        tools: [],
        diagnostics: [],
        close,
      });
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      const base = {
        id: 'local',
        name: '本地服务',
        toolApproval: 'trusted',
        transport: 'stdio',
        command: 'node',
      };
      await rpc(host, 'mcp.upsert', { server: base });
      await rpc(host, 'mcp.activate', { id: 'local' });
      await rpc(host, 'mcp.upsert', { server: { ...base, args: ['server.mjs'] } });

      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
      expect(close).toHaveBeenCalledOnce();
    });
  });

  it('导入包含错误时整批保持原配置', async () => {
    await withHost(async (host) => {
      await rpc(host, 'mcp.upsert', {
        server: {
          id: 'kept',
          name: '保留服务',
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'node',
        },
      });
      const imported = await rpc(host, 'mcp.import', {
        document: { mcpServers: { bad: { type: 'sse', url: 'https://127.0.0.1/events' } } },
      });

      expect('result' in imported && JSON.stringify(imported.result)).toContain('errors');
      expect((await readMcpConfig(host.process.docs)).servers.map((server) => server.id)).toEqual([
        'kept',
      ]);
    });
  });

  it('桌面 RPC 与独立 CLI 进程读写同一份用户级配置', async () => {
    await withHost(async (host, home) => {
      const added = await runCliProcess(home, ['mcp', 'add', 'shared', '--command', 'node']);
      expect(added.stderr).toBe('');
      const listed = await rpc(host, 'mcp.list');
      expect('result' in listed && JSON.stringify(listed.result)).toContain('shared');

      await rpc(host, 'mcp.upsert', {
        server: {
          id: 'shared',
          name: '共享服务',
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'node',
        },
      });
      const cliList = await runCliProcess(home, ['mcp', 'list']);
      expect(cliList.stderr).toBe('');
      expect(JSON.parse(cliList.stdout).servers[0]).toMatchObject({
        id: 'shared',
        name: '共享服务',
      });
    });
  });

  it('能力块停用时拒绝连接测试，删除不存在的服务器返回明确错误', async () => {
    await withHost(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['mcp']));

      const tested = await rpc(host, 'mcp.test', { id: 'missing' });
      expect('error' in tested ? tested.error.data : undefined).toEqual({
        code: 'CAPABILITY_DISABLED',
      });

      const removed = await rpc(host, 'mcp.remove', { id: 'missing' });
      expect('error' in removed ? removed.error.data : undefined).toEqual({
        code: 'MCP_SERVER_NOT_FOUND',
      });
    });
  });

  it('连接测试期间配置发生变化时拒绝启用新配置', () => {
    const tested = {
      id: 'remote',
      name: '远端服务',
      enabled: false,
      toolApproval: 'ask' as const,
      transport: 'streamable-http' as const,
      url: 'https://localhost/old',
    };
    const changed = { ...tested, url: 'https://localhost/new' };

    expect(() => enableTestedMcpServer({ version: 1, servers: [changed] }, tested)).toThrowError(
      /配置已发生变化/u,
    );
    expect(
      enableTestedMcpServer({ version: 1, servers: [tested] }, tested).servers[0],
    ).toMatchObject({ enabled: true });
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
      await rpc(host, 'mcp.upsert', { server: localServer() });

      const tested = await rpc(host, 'mcp.test', { id: 'local' });

      expect(tested).toMatchObject({
        result: {
          ok: true,
          tools: [{ name: 'mcp__local__ping', description: '检查服务状态' }],
          diagnostics: [],
        },
      });
      expect(runtimeProbe.open).toHaveBeenCalledWith(
        { version: 1, servers: [expect.objectContaining({ id: 'local', enabled: true })] },
        {
          workspaceRoot: workspace.scope.root,
          environment: {},
          clientFactory: expect.any(Function),
        },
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
      await rpc(host, 'mcp.upsert', { server: localServer() });

      const failed = await rpc(host, 'mcp.activate', { id: 'local' });
      expect(failed).toMatchObject({ result: { test: { ok: false } } });
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);

      const passed = await rpc(host, 'mcp.activate', { id: 'local' });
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
      await rpc(host, 'mcp.upsert', { server: localServer() });

      const activation = rpc(host, 'mcp.activate', { id: 'local' });
      await opened;
      await rpc(host, 'mcp.upsert', {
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
      await rpc(host, 'mcp.upsert', { server: localServer() });

      const missing = await rpc(host, 'mcp.test', { id: 'missing' });
      const workspaceRequired = await rpc(host, 'mcp.test', { id: 'local' });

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
      const invalidId = await rpc(host, 'mcp.set-enabled', { id: ' ', enabled: true });
      const invalidEnabled = await rpc(host, 'mcp.set-enabled', {
        id: 'local',
        enabled: 'yes',
      });
      const imported = await rpc(host, 'mcp.import', {
        replace: true,
        document: { mcpServers: { local: { command: 'node', args: ['server.mjs'] } } },
      });
      const removed = await rpc(host, 'mcp.remove', { id: 'local' });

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
      await expect(handleMcp(host, 'mcp.unregistered', {})).rejects.toMatchObject({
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

async function runCliProcess(home: string, args: readonly string[]) {
  const cliEntry = pathToFileURL(path.resolve(process.cwd(), '../topos-cli/src/cli.ts')).href;
  const script = [
    `import { runCli } from ${JSON.stringify(cliEntry)};`,
    `const code = await runCli(${JSON.stringify(args)}, {`,
    'out: (text) => process.stdout.write(`${text}\\n`),',
    'err: (text) => process.stderr.write(`${text}\\n`),',
    '});',
    'process.exitCode = code;',
  ].join('\n');
  return execFileAsync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '--eval', script],
    {
      cwd: process.cwd(),
      env: { ...process.env, TOPOS_HOME: home },
      windowsHide: true,
    },
  );
}
