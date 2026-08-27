import { describe, expect, it } from 'vitest';
import type { DocKey, DocStore } from '@topos/core';

import {
  readMcpConfig,
  removeMcpServer,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
} from '@/manage';

describe('MCP 服务器更新', () => {
  it('控制面省略已遮罩的 URL 时保留原值，不把服务器误判为连接变更', () => {
    const current = {
      version: 1 as const,
      servers: [httpServer('remote', true)],
    };

    const next = upsertMcpServer(current, {
      id: 'remote',
      name: 'remote',
      toolApproval: 'ask',
      transport: 'streamable-http',
    } as Parameters<typeof upsertMcpServer>[1]);

    expect(next.servers[0]).toMatchObject({
      enabled: true,
      url: 'https://localhost/remote',
    });
  });

  it('控制面省略已遮罩的 stdio 参数时保留原值', () => {
    const current = {
      version: 1 as const,
      servers: [
        {
          id: 'local',
          name: 'local',
          enabled: true,
          toolApproval: 'ask' as const,
          transport: 'stdio' as const,
          command: 'node',
          args: ['server.mjs', '--token', 'secret'],
        },
      ],
    };

    const next = upsertMcpServer(current, {
      id: 'local',
      name: 'local',
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
    });

    expect(next.servers[0]).toMatchObject({ enabled: true, args: current.servers[0]?.args });
  });

  it('秘密保留补丁不回传值，连接字段变化后自动停用', () => {
    const current = {
      version: 1 as const,
      servers: [
        {
          id: 'remote',
          name: '远端',
          enabled: true,
          toolApproval: 'trusted' as const,
          transport: 'streamable-http' as const,
          url: 'https://localhost/old',
          bearer: { source: 'literal' as const, value: '保留的秘密' },
        },
      ],
    };

    const next = upsertMcpServer(current, {
      id: 'remote',
      name: '远端',
      toolApproval: 'trusted',
      transport: 'streamable-http',
      url: 'https://localhost/new',
      bearer: { operation: 'preserve' },
    });

    expect(next.servers[0]).toMatchObject({
      enabled: false,
      url: 'https://localhost/new',
      bearer: { source: 'literal', value: '保留的秘密' },
    });
  });

  it('已启用服务器从逐次审批升级为受信任时自动停用', () => {
    const current = {
      version: 1 as const,
      servers: [
        {
          id: 'remote',
          name: '远端',
          enabled: true,
          toolApproval: 'ask' as const,
          transport: 'streamable-http' as const,
          url: 'https://localhost/mcp',
        },
      ],
    };

    const next = upsertMcpServer(current, {
      id: 'remote',
      name: '远端',
      toolApproval: 'trusted',
      transport: 'streamable-http',
      url: 'https://localhost/mcp',
    });

    expect(next.servers[0]).toMatchObject({ enabled: false, toolApproval: 'trusted' });
  });

  it('编辑服务器时保留原列表位置，删除不存在的服务器明确失败', () => {
    const current = {
      version: 1 as const,
      servers: [httpServer('first', false), httpServer('target', false), httpServer('last', false)],
    };

    const next = upsertMcpServer(current, {
      id: 'target',
      name: '更新后的名称',
      toolApproval: 'ask',
      transport: 'streamable-http',
    });

    expect(next.servers.map((server) => server.id)).toEqual(['first', 'target', 'last']);
    expect(() => removeMcpServer(current, 'missing')).toThrow();
  });

  it('同一文档存储上的并发更新按序读取最新配置，不丢失先完成的安全状态', async () => {
    const docs = memoryDocs();
    await updateMcpConfig(docs, () => ({
      version: 1,
      servers: [httpServer('remove-me', false), httpServer('enable-me', false)],
    }));

    await Promise.all([
      updateMcpConfig(docs, (current) => removeMcpServer(current, 'remove-me')),
      updateMcpConfig(docs, (current) => setMcpServerEnabled(current, 'enable-me', true)),
    ]);

    expect(await readMcpConfig(docs)).toEqual({
      version: 1,
      servers: [httpServer('enable-me', true)],
    });
  });
});

function httpServer(id: string, enabled: boolean) {
  return {
    id,
    name: id,
    enabled,
    toolApproval: 'ask' as const,
    transport: 'streamable-http' as const,
    url: `https://localhost/${id}`,
  };
}

function memoryDocs(): DocStore {
  const entries = new Map<DocKey, string>();
  return {
    read: async (key) => entries.get(key) ?? null,
    write: async (key, contents) => {
      entries.set(key, contents);
    },
    exists: async (key) => entries.has(key),
    delete: async (key) => entries.delete(key),
    list: async () => [...entries.keys()].sort(),
  };
}
