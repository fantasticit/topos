import { describe, expect, it } from 'vitest';

import type { UiControlProxy as HostBridge } from '@topos/ui-extension';
import {
  activateMcp,
  importMcp,
  loadMcp,
  removeMcp,
  setMcpEnabled,
  testMcp,
  upsertMcp,
} from '@/ui/mcp-commands.js';

describe('MCP 控制面结果解码', () => {
  it('保留连接测试返回的完整工具定义', async () => {
    const bridge = {
      call: async () => ({
        ok: true,
        servers: [{ id: 'github_tools', tools: ['mcp__github_tools__search'] }],
        tools: [
          {
            name: 'mcp__github_tools__search',
            description: '搜索代码仓库',
            inputSchema: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query'],
            },
          },
        ],
        diagnostics: [],
      }),
    } as unknown as HostBridge;

    await expect(testMcp(bridge, 'github_tools')).resolves.toMatchObject({
      tools: [
        {
          name: 'mcp__github_tools__search',
          description: '搜索代码仓库',
          inputSchema: {
            properties: { query: { type: 'string' } },
          },
        },
      ],
    });
  });

  it('测试并启用使用单个 Host RPC 返回同一配置的测试与启用结果', async () => {
    const calls: { readonly method: string; readonly params?: unknown }[] = [];
    const bridge = {
      call: async (method: string, params?: unknown) => {
        calls.push({ method, params });
        return {
          test: { ok: true, servers: [], tools: [], diagnostics: [] },
          config: { version: 1, servers: [] },
        };
      },
    } as unknown as HostBridge;

    await expect(activateMcp(bridge, 'github_tools')).resolves.toMatchObject({
      test: { ok: true },
      config: { version: 1 },
    });
    expect(calls).toEqual([
      { method: '@topos/plugin-mcp.activate', params: { id: 'github_tools' } },
    ]);
  });

  it('管理命令传递原始参数并完整解码两种传输的脱敏配置', async () => {
    const calls: { readonly method: string; readonly params?: unknown }[] = [];
    const listing = {
      version: 1,
      servers: [
        {
          id: 'local_tools',
          name: '本地工具',
          enabled: true,
          toolApproval: 'trusted',
          connectTimeoutMs: 5000,
          callTimeoutMs: 30000,
          transport: 'stdio',
          command: 'node',
          args: { configured: true, count: 2 },
          cwd: 'C:\\workspace',
          env: {
            TOKEN: { configured: true, source: 'stored' },
            API_KEY: { configured: true, source: 'environment', name: 'MCP_API_KEY' },
          },
        },
        {
          id: 'remote_tools',
          name: '远端工具',
          enabled: false,
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: { configured: true },
          bearer: { configured: true, source: 'stored' },
          headers: { Authorization: { configured: true, source: 'environment', name: 'TOKEN' } },
          allowInsecureHttp: false,
        },
      ],
    };
    const bridge = {
      call: async (method: string, params?: unknown) => {
        calls.push({ method, params });
        return listing;
      },
    } as unknown as HostBridge;

    const loaded = await loadMcp(bridge);
    await upsertMcp(bridge, { id: 'local_tools' });
    await removeMcp(bridge, 'local_tools');
    await setMcpEnabled(bridge, 'remote_tools', true);

    expect(loaded.servers).toEqual([
      expect.objectContaining({
        id: 'local_tools',
        args: { configured: true, count: 2 },
        env: {
          TOKEN: { configured: true, source: 'stored' },
          API_KEY: { configured: true, source: 'environment', name: 'MCP_API_KEY' },
        },
      }),
      expect.objectContaining({
        id: 'remote_tools',
        url: { configured: true },
        bearer: { configured: true, source: 'stored' },
        headers: {
          Authorization: { configured: true, source: 'environment', name: 'TOKEN' },
        },
      }),
    ]);
    expect(calls).toEqual([
      { method: '@topos/plugin-mcp.list', params: undefined },
      { method: '@topos/plugin-mcp.upsert', params: { server: { id: 'local_tools' } } },
      { method: '@topos/plugin-mcp.remove', params: { id: 'local_tools' } },
      { method: '@topos/plugin-mcp.set-enabled', params: { id: 'remote_tools', enabled: true } },
    ]);
  });

  it('导入只保留结构完整的逐项错误，并把替换选择交给 Host', async () => {
    const calls: { readonly method: string; readonly params?: unknown }[] = [];
    const bridge = {
      call: async (method: string, params?: unknown) => {
        calls.push({ method, params });
        return {
          config: { version: 1, servers: [] },
          errors: [{ id: 'unsupported', message: '不支持该传输' }, { id: 'missing-message' }, {}],
        };
      },
    } as unknown as HostBridge;
    const document = { mcpServers: { unsupported: { type: 'sse' } } };

    await expect(importMcp(bridge, document, true)).resolves.toEqual({
      config: { version: 1, servers: [] },
      errors: [{ id: 'unsupported', message: '不支持该传输' }],
    });
    expect(calls).toEqual([
      { method: '@topos/plugin-mcp.import', params: { document, replace: true } },
    ]);
  });

  it('拒绝版本、公共字段或传输摘要无法识别的配置响应', async () => {
    const responses = [
      null,
      { version: 2, servers: [] },
      { version: 1, servers: [{ id: 'missing-common-fields' }] },
      {
        version: 1,
        servers: [
          {
            id: 'unknown',
            name: '未知传输',
            enabled: false,
            toolApproval: 'ask',
            transport: 'sse',
          },
        ],
      },
      {
        version: 1,
        servers: [
          {
            id: 'remote',
            name: '远端服务',
            enabled: false,
            toolApproval: 'ask',
            transport: 'streamable-http',
            url: { configured: false },
          },
        ],
      },
    ];
    const bridge = {
      call: async () => responses.shift(),
    } as unknown as HostBridge;

    for (let index = 0; index < 5; index += 1) {
      await expect(loadMcp(bridge)).rejects.toBeInstanceOf(Error);
    }
  });

  it('连接测试忽略不完整工具，并在可选数组缺失时返回空集合', async () => {
    const bridge = {
      call: async () => ({
        ok: false,
        tools: [
          null,
          { name: 'missing-schema' },
          { name: 'valid', inputSchema: { type: 'object' } },
        ],
      }),
    } as unknown as HostBridge;

    await expect(testMcp(bridge, 'remote')).resolves.toEqual({
      ok: false,
      servers: [],
      tools: [{ name: 'valid', inputSchema: { type: 'object' } }],
      diagnostics: [],
    });
  });
});
