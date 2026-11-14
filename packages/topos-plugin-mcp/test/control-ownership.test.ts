import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mcpControl } from '@/control.js';
import type { McpConnectorProvider, McpConnectorSetupState } from '@/connectors/types.js';
import { readMcpConfig, updateMcpConfig, upsertMcpServer } from '@/manage.js';
import {
  connectorRegistryOf,
  managedConnectorDraft,
  managedMcpClientFactory,
} from '@/managed-client.js';
import { managedGeneration } from '@/managed-session.js';
import type { McpServerConfig, McpServerDraft, McpStdioServerConfig } from '@/types.js';

const fixtureServer = fileURLToPath(new URL('./fixtures/stdio-server.mjs', import.meta.url));
const opened: Array<{ runtime: ProcessContext; home: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.runtime.dispose();
    await rm(entry.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

async function contextOf(
  overrides: Partial<PluginControlContext> = {},
): Promise<PluginControlContext> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-control-owner-'));
  const runtime = createProcessContext({ home, homedir: home });
  opened.push({ runtime, home });
  return {
    home,
    runtime,
    userId: 'local',
    workspaceId: 'workspace',
    workspace: { rootOf: async () => home } as never,
    capabilities: { isEnabled: async () => true },
    ...overrides,
  };
}

const localServer = (id = 'local'): McpServerDraft => ({
  id,
  name: '本地工具',
  toolApproval: 'ask',
  transport: 'stdio',
  command: process.execPath,
  args: [fixtureServer],
  connectTimeoutMs: 10_000,
  callTimeoutMs: 10_000,
});

describe('配置控制面归插件所有', () => {
  it('新增、停用、导入与删除都只经标准运行时文档端口', async () => {
    const context = await contextOf();
    const secret = {
      ...localServer(),
      env: {
        TOKEN: {
          operation: 'replace' as const,
          value: { source: 'literal' as const, value: 'secret' },
        },
      },
    };

    const saved = await mcpControl.handle(context, 'mcp.upsert', { server: secret });
    const listed = await mcpControl.handle(context, 'mcp.list', {});
    expect(JSON.stringify([saved, listed])).not.toContain('secret');
    expect(listed).toMatchObject({
      servers: [{ id: 'local', env: { TOKEN: { configured: true } } }],
    });

    await expect(
      mcpControl.handle(context, 'mcp.set-enabled', { id: 'local', enabled: 'yes' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      mcpControl.handle(context, 'mcp.set-enabled', { id: 'local', enabled: true }),
    ).rejects.toMatchObject({ code: 'MCP_TEST_REQUIRED' });
    await mcpControl.handle(context, 'mcp.set-enabled', { id: 'local', enabled: false });

    const imported = await mcpControl.handle(context, 'mcp.import', {
      replace: true,
      document: { mcpServers: { imported: { command: process.execPath, args: [fixtureServer] } } },
    });
    expect(imported).toMatchObject({
      config: { servers: expect.arrayContaining([expect.objectContaining({ id: 'imported' })]) },
    });
    await mcpControl.handle(context, 'mcp.remove', { id: 'imported' });
    await expect(mcpControl.handle(context, 'mcp.remove', { id: 'missing' })).rejects.toThrow(
      '没有 id 为 missing',
    );
    expect((await readMcpConfig(context.runtime!.docs)).servers.map((server) => server.id)).toEqual(
      ['local'],
    );
  });

  it('缺少运行时或用户身份时拒绝管理配置', async () => {
    await expect(mcpControl.handle({ home: '/tmp' }, 'mcp.list', {})).rejects.toMatchObject({
      code: 'PLUGIN_RUNTIME_UNAVAILABLE',
    });
    await expect(
      mcpControl.handle({ home: '/tmp', runtime: (await contextOf()).runtime }, 'mcp.list', {}),
    ).rejects.toMatchObject({ code: 'PLUGIN_RUNTIME_UNAVAILABLE' });
  });
});

describe('测试并启用由插件完成', () => {
  it('真实 stdio 连接测试成功后原子启用，并回传工具目录', async () => {
    const context = await contextOf();
    await updateMcpConfig(
      context.runtime!.docs,
      (current) => upsertMcpServer(current, localServer()),
      'local',
    );

    const tested = await mcpControl.handle(context, 'mcp.test', { id: 'local' });
    const activated = await mcpControl.handle(context, 'mcp.activate', { id: 'local' });

    expect(tested).toMatchObject({
      ok: true,
      tools: expect.arrayContaining([expect.objectContaining({ name: 'mcp__local__echo' })]),
    });
    expect(activated).toMatchObject({ test: { ok: true } });
    expect((await readMcpConfig(context.runtime!.docs)).servers[0]?.enabled).toBe(true);
  }, 30_000);

  it('缺少工作区、服务器或能力停用时给出各自错误', async () => {
    const context = await contextOf();
    await updateMcpConfig(
      context.runtime!.docs,
      (current) => upsertMcpServer(current, localServer()),
      'local',
    );
    await expect(
      mcpControl.handle({ ...context, workspace: undefined }, 'mcp.test', { id: 'local' }),
    ).rejects.toMatchObject({ code: 'WORKSPACE_REQUIRED' });
    await expect(mcpControl.handle(context, 'mcp.test', { id: 'missing' })).rejects.toMatchObject({
      code: 'MCP_SERVER_NOT_FOUND',
    });
    await expect(
      mcpControl.handle(
        { ...context, capabilities: { isEnabled: async () => false } },
        'mcp.test',
        { id: 'local' },
      ),
    ).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
  });
});

function providerOf(
  options: {
    readonly id?: string;
    readonly listed?: boolean;
    readonly cleanup?: ReturnType<typeof vi.fn>;
  } = {},
): McpConnectorProvider {
  const id = options.id ?? 'fixture';
  return {
    definition: {
      id,
      name: 'Fixture',
      description: '测试连接器',
      serverIds: [`managed-${id}`],
      ...(options.listed === undefined ? {} : { listed: options.listed }),
      setup: {
        kind: 'credentials',
        introduction: '完成接入。',
        fields: [{ key: 'name', label: '名称' }],
      },
    },
    commands: [`topos-managed:${id}`],
    createDraft: (fields) => ({
      id: `managed-${id}`,
      name: String(fields.name ?? 'Fixture'),
      transport: 'stdio',
      command: `topos-managed:${id}`,
      toolApproval: 'ask',
    }),
    ...(options.cleanup === undefined ? {} : { cleanup: options.cleanup }),
  };
}

const withProviders = (
  context: PluginControlContext,
  providers: readonly McpConnectorProvider[],
): PluginControlContext => ({
  ...context,
  extensionSlots: {
    consumers: () =>
      providers.map((value) => ({
        owner: {
          id: `@fixture/${value.definition.id}`,
          version: '1.0.0',
          generation: 1,
        },
        value: () => value,
        release() {},
      })),
  } as never,
});

describe('连接器目录与接入流程归插件所有', () => {
  it('目录过滤隐藏提供方，配置型提供方可写入停用草稿', async () => {
    const context = withProviders(await contextOf(), [
      providerOf(),
      providerOf({ id: 'hidden', listed: false }),
    ]);

    expect(await mcpControl.handle(context, 'mcp.connectors', {})).toEqual([
      expect.objectContaining({ id: 'fixture' }),
    ]);
    const configured = await mcpControl.handle(context, 'mcp.configure-managed', {
      provider: 'fixture',
      fields: { name: '已配置' },
    });
    expect(configured).toMatchObject({
      servers: [expect.objectContaining({ id: 'managed-fixture', enabled: false })],
    });
    await expect(
      mcpControl.handle(context, 'mcp.configure-managed', { provider: 'fixture' }),
    ).rejects.toThrow('已配置');
  });

  it('流程型提供方保存授权结果，状态与取消均从插件维护', async () => {
    const base = providerOf();
    let state: McpConnectorSetupState = { id: 'attempt-1', phase: 'idle' };
    const provider: McpConnectorProvider = {
      ...base,
      definition: {
        ...base.definition,
        setup: { kind: 'flow', introduction: '完成接入。', steps: [] },
      },
      createSetup: (_root, save) => ({
        start: async () => {
          state = { id: state.id, phase: 'authorizing' };
          await save(base.createDraft!({}), new AbortController().signal, () => {
            state = { id: state.id, phase: 'ready' };
          });
          return state;
        },
        status: () => state,
        cancel: async (id) => {
          if (id === state.id) {
            state = { id, phase: 'cancelled' };
          }
        },
        stop: () => undefined,
      }),
    };
    const context = withProviders(await contextOf(), [provider]);

    expect(
      await mcpControl.handle(context, 'mcp.connector-status', { provider: 'fixture' }),
    ).toBeNull();
    expect(
      await mcpControl.handle(context, 'mcp.connector-connect', { provider: 'fixture' }),
    ).toMatchObject({ phase: 'ready' });
    expect(
      await mcpControl.handle(context, 'mcp.connector-status', { provider: 'fixture' }),
    ).toMatchObject({ phase: 'ready' });
    expect(
      await mcpControl.handle(context, 'mcp.connector-cancel', {
        provider: 'fixture',
        id: 'attempt-1',
      }),
    ).toMatchObject({ phase: 'cancelled' });
    expect((await readMcpConfig(context.runtime!.docs)).servers[0]?.enabled).toBe(true);
  });

  it('未知提供方、未知操作与无接入流程均明确失败', async () => {
    const base = await contextOf();
    await expect(
      mcpControl.handle(withProviders(base, []), 'mcp.connector-connect', { provider: 'missing' }),
    ).rejects.toThrow('未安装');
    await expect(
      mcpControl.handle(withProviders(base, [providerOf()]), 'mcp.connector-connect', {
        provider: 'fixture',
      }),
    ).rejects.toThrow('先保存配置');
    await expect(
      mcpControl.handle(withProviders(base, []), 'mcp.connector-unknown', { provider: 'missing' }),
    ).rejects.toThrow('未知');
  });
});

describe('托管客户端只消费扩展槽与标准文档端口', () => {
  it('测试并启用托管连接时可列出工具，且保留原加载设置', async () => {
    const listTools = vi.fn(async () => [
      { name: 'echo', inputSchema: { type: 'object' as const } },
    ]);
    const context = withProviders(await contextOf(), [
      {
        ...providerOf(),
        openClient: async () => ({
          instructions: undefined,
          protocolVersion: undefined,
          listTools,
          callTool: vi.fn(),
          close: async () => undefined,
        }),
      },
    ]);
    await mcpControl.handle(context, 'mcp.configure-managed', { provider: 'fixture' });

    const tested = await mcpControl.handle(context, 'mcp.test', { id: 'managed-fixture' });
    expect(tested).toMatchObject({ ok: true, tools: [{ name: 'mcp__managed-fixture__echo' }] });
    const activated = await mcpControl.handle(context, 'mcp.activate', { id: 'managed-fixture' });
    expect(activated).toMatchObject({ test: { ok: true } });
    expect(listTools).toHaveBeenCalledTimes(2);
    const server = (await readMcpConfig(context.runtime!.docs)).servers[0];
    expect(server?.enabled).toBe(true);
    expect(server?.toolLoading).not.toBe('eager');
  });

  it('提供方生成草稿并打开托管客户端，配置变化后拒绝迟到连接', async () => {
    const context = await contextOf();
    const close = vi.fn(async () => undefined);
    const provider: McpConnectorProvider = {
      ...providerOf(),
      openClient: async () => ({
        instructions: undefined,
        protocolVersion: undefined,
        listTools: async () => [],
        callTool: vi.fn(),
        close,
      }),
    };
    const registry = connectorRegistryOf(withProviders(context, [provider]));
    const draft = managedConnectorDraft(registry, 'fixture', {});
    await updateMcpConfig(
      context.runtime!.docs,
      (current) => upsertMcpServer(current, draft),
      'local',
    );
    const saved = (await readMcpConfig(context.runtime!.docs)).servers[0]!;
    const server = { ...saved, enabled: true } as McpServerConfig;
    const root = path.join(context.home, 'users', 'local', 'integrations');
    const factory = managedMcpClientFactory(context, registry, root, true);
    const client = await factory(server, { workspaceRoot: context.home });
    await client.close();
    expect(close).toHaveBeenCalledOnce();

    await updateMcpConfig(
      context.runtime!.docs,
      (current) => ({ ...current, servers: [] }),
      'local',
    );
    await expect(factory(server, { workspaceRoot: context.home })).rejects.toThrow('已变化');
    expect(managedGeneration(root, server.id)).toBe(0);
  });

  it('缺少文档端口、提供方或草稿能力时拒绝', async () => {
    const registry = connectorRegistryOf(withProviders({ home: '/tmp' }, [providerOf()]));
    expect(() => managedMcpClientFactory({}, registry, '/tmp/integrations')).toThrow('存储不可用');
    expect(() => managedConnectorDraft(registry, 'missing', {})).toThrow('不支持配置');
    const factory = managedMcpClientFactory(
      await contextOf(),
      connectorRegistryOf(withProviders({ home: '/tmp' }, [])),
      '/tmp/integrations',
    );
    const missing: McpStdioServerConfig = {
      id: 'managed',
      name: 'Managed',
      enabled: true,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'topos-managed:missing',
    };
    await expect(factory(missing, { workspaceRoot: '/tmp' })).rejects.toThrow('未安装');
  });
});

it('只有拥有连接器的插件可用已启用的凭据执行连接器读取', async () => {
  const read = vi.fn(async () => ({ total: 1 }));
  const provider = { ...providerOf(), read };
  const context = withProviders(await contextOf(), [provider]);
  const owner = { id: '@fixture/fixture', version: '1.0.0', generation: 1 };
  const draft = {
    ...provider.createDraft!({}),
    env: {
      TOKEN: {
        operation: 'replace' as const,
        value: { source: 'literal' as const, value: 'fixture-token' },
      },
    },
  };
  await updateMcpConfig(context.runtime!.docs, (config) => upsertMcpServer(config, draft), 'local');
  const input = { provider: 'fixture' };
  const control = (peerCaller?: typeof owner) =>
    mcpControl.handle({ ...context, peerCaller }, 'mcp.connector-read', input);
  await expect(control(owner)).rejects.toThrow();
  await updateMcpConfig(
    context.runtime!.docs,
    (config) => ({
      ...config,
      servers: config.servers.map((server) => ({ ...server, enabled: true })),
    }),
    'local',
  );
  await expect(control()).rejects.toThrow();
  await expect(control({ ...owner, id: '@fixture/other' })).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  await expect(control(owner)).resolves.toEqual({ total: 1 });
  expect(read).toHaveBeenCalledOnce();
});
