import { describe, expect, it } from 'vitest';

import type { DocStore } from '@topos/core';

import {
  allowMcpServerInWorkspace,
  mcpServerAccessAddress,
  mcpServerConnectionDigest,
  readMcpWorkspaceApprovalIds,
  mcpApprovalMatcher,
} from '@/workspace-approval';
import type { McpConfigDoc, McpHttpServerConfig } from '@/types';

describe('MCP 工作区授权', () => {
  it('结构化服务授权绑定提供方、服务与连接摘要', () => {
    const server = httpServer('https://127.0.0.1:9443/mcp', 'first');
    const service = mcpApprovalMatcher(server);
    const tool = mcpApprovalMatcher(server, 'mcp__remote__search');

    expect(service).toMatchObject({
      kind: 'external-tool',
      provider: 'mcp',
      service: server.id,
    });
    expect(service.configDigest).toBe(tool.configDigest);
    expect(service.tool).toBeUndefined();
    expect(tool.tool).toBe('mcp__remote__search');
  });
  it('工具加载方式不进连接摘要：改它不作废已有授权', () => {
    const server = httpServer('https://127.0.0.1:9443/mcp', 'first');

    expect(mcpServerConnectionDigest({ ...server, toolLoading: 'eager' })).toBe(
      mcpServerConnectionDigest({ ...server, toolLoading: 'deferred' }),
    );
    expect(mcpServerConnectionDigest({ ...server, toolLoading: 'eager' })).toBe(
      mcpServerConnectionDigest(server),
    );
  });
  it('只在写入的工作区生效，并且文档不保存连接凭据', async () => {
    const { docs, values } = memoryDocs();
    const server = httpServer('https://127.0.0.1:9443/mcp', 'credential-value');
    const config: McpConfigDoc = { version: 1, servers: [server] };

    await allowMcpServerInWorkspace(docs, 'users/u/workspaces/a', server);

    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/a', config),
    ).resolves.toEqual(new Set(['remote']));
    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/b', config),
    ).resolves.toEqual(new Set());
    expect([...values.values()].join('\n')).not.toContain('credential-value');
  });

  it('连接配置变化后不再沿用原授权', async () => {
    const { docs } = memoryDocs();
    const server = httpServer('https://127.0.0.1:9443/mcp', 'first');
    await allowMcpServerInWorkspace(docs, 'users/u/workspaces/a', server);

    const changed = httpServer('https://127.0.0.1:9443/v2/mcp', 'first');
    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/a', {
        version: 1,
        servers: [changed],
      }),
    ).resolves.toEqual(new Set());
  });

  it('损坏或越界形状的授权文档按未授权处理', async () => {
    const { docs, values } = memoryDocs();
    values.set('users/u/workspaces/a/mcp-approvals.json', '{broken');

    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/a', {
        version: 1,
        servers: [httpServer('https://127.0.0.1:9443/mcp', 'first')],
      }),
    ).resolves.toEqual(new Set());
  });

  it('HTTP 展示地址移除认证、查询参数和片段', () => {
    const server = httpServer('https://user:pass@127.0.0.1:9443/mcp?token=value#next', 'first');

    expect(mcpServerAccessAddress(server)).toBe('https://127.0.0.1:9443/mcp');
  });
});

function httpServer(url: string, secret: string): McpHttpServerConfig {
  return {
    id: 'remote',
    name: 'Remote',
    enabled: true,
    toolApproval: 'ask',
    transport: 'streamable-http',
    url,
    bearer: { source: 'literal', value: secret },
  };
}

function memoryDocs(): { docs: DocStore; values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    docs: {
      read: async (key) => values.get(key) ?? null,
      write: async (key, contents) => {
        values.set(key, contents);
      },
      exists: async (key) => values.has(key),
      delete: async (key) => values.delete(key),
      list: async (prefix = '') =>
        [...values.keys()].filter((key) => key.startsWith(prefix)).sort(),
    },
  };
}
