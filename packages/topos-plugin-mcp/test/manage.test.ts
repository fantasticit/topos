import { describe, expect, it } from 'vitest';
import type { DocKey, DocStore } from '@topos/core';

import {
  readMcpConfig,
  removeMcpServer,
  setMcpServerApproval,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
} from '@/manage';
import { allowMcpServerInWorkspace, readMcpWorkspaceApprovalIds } from '@/workspace-approval';

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

describe('MCP 服务器更新', () => {
  it('连接配置一经变更就永久撤销旧工作区授权，恢复旧地址也不复活', async () => {
    const docs = memoryDocs();
    const initial = { version: 1 as const, servers: [httpServer('remote', true)] };
    await updateMcpConfig(docs, () => initial, 'u');
    await allowMcpServerInWorkspace(docs, 'users/u/workspaces/a', initial.servers[0]!);

    const changed = await updateMcpConfig(
      docs,
      (current) =>
        upsertMcpServer(current, {
          id: 'remote',
          name: 'remote',
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: 'https://localhost/changed',
        }),
      'u',
    );
    const restored = await updateMcpConfig(
      docs,
      (current) =>
        upsertMcpServer(current, {
          id: 'remote',
          name: 'remote',
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: 'https://localhost/remote',
        }),
      'u',
    );

    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/a', changed),
    ).resolves.toEqual(new Set());
    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/a', restored),
    ).resolves.toEqual(new Set());
  });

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
          id: 'u',
          name: 'u',
          enabled: true,
          toolApproval: 'ask' as const,
          transport: 'stdio' as const,
          command: 'node',
          args: ['server.mjs', '--token', 'secret'],
        },
      ],
    };

    const next = upsertMcpServer(current, {
      id: 'u',
      name: 'u',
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
    await updateMcpConfig(
      docs,
      () => ({
        version: 1,
        servers: [httpServer('remove-me', false), httpServer('enable-me', false)],
      }),
      'u',
    );

    await Promise.all([
      updateMcpConfig(docs, (current) => removeMcpServer(current, 'remove-me'), 'u'),
      updateMcpConfig(docs, (current) => setMcpServerEnabled(current, 'enable-me', true), 'u'),
    ]);

    expect(await readMcpConfig(docs)).toEqual({
      version: 1,
      servers: [httpServer('enable-me', true)],
    });
  });

  it('撤销授权只作用于当前用户名下的工作区，不遍历其它用户', async () => {
    const docs = memoryDocs();
    const initial = { version: 1 as const, servers: [httpServer('remote', true)] };
    await updateMcpConfig(docs, () => initial, 'u');
    await allowMcpServerInWorkspace(docs, 'users/u/workspaces/a', initial.servers[0]!);
    await allowMcpServerInWorkspace(docs, 'users/other/workspaces/a', initial.servers[0]!);

    await updateMcpConfig(docs, (current) => removeMcpServer(current, 'remote'), 'u');

    expect(await docs.read('users/u/workspaces/a/mcp-approvals.json')).toContain('"servers": {}');
    expect(await docs.read('users/other/workspaces/a/mcp-approvals.json')).toContain('"remote"');
  });

  it('连接变更撤销旧授权时，不覆盖同时新增的其他服务器授权', async () => {
    const memory = memoryDocs();
    const approvalKey = 'users/u/workspaces/a/mcp-approvals.json';
    const invalidationWrite = deferred();
    const releaseInvalidation = deferred();
    let blockInvalidation = false;
    let newApprovalWritten = false;
    const docs: DocStore = {
      ...memory,
      write: async (key, contents) => {
        if (key === approvalKey) {
          const servers = (JSON.parse(contents) as { servers: Record<string, string> }).servers;
          if (blockInvalidation && Object.keys(servers).length === 0) {
            invalidationWrite.resolve();
            await releaseInvalidation.promise;
          }
          if (servers['new-approval'] !== undefined) {
            newApprovalWritten = true;
          }
        }
        await memory.write(key, contents);
      },
    };
    const initial = {
      version: 1 as const,
      servers: [httpServer('change-me', true), httpServer('new-approval', true)],
    };
    await updateMcpConfig(docs, () => initial, 'u');
    await allowMcpServerInWorkspace(docs, 'users/u/workspaces/a', initial.servers[0]!);
    blockInvalidation = true;

    const configUpdate = updateMcpConfig(
      docs,
      (current) =>
        upsertMcpServer(current, {
          id: 'change-me',
          name: 'change-me',
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: 'https://localhost/changed',
        }),
      'u',
    );
    await invalidationWrite.promise;
    const approvalUpdate = allowMcpServerInWorkspace(
      docs,
      'users/u/workspaces/a',
      initial.servers[1]!,
    );

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(newApprovalWritten).toBe(false);
    releaseInvalidation.resolve();
    const [changed] = await Promise.all([configUpdate, approvalUpdate]);
    await expect(
      readMcpWorkspaceApprovalIds(docs, 'users/u/workspaces/a', changed),
    ).resolves.toEqual(new Set(['new-approval']));
  });

  it('启停、审批策略和删除都只修改稳定 id 命中的服务器', () => {
    const current = {
      version: 1 as const,
      servers: [httpServer('first', false), httpServer('target', false)],
    };

    const enabled = setMcpServerEnabled(current, 'target', true);
    expect(enabled.servers).toMatchObject([
      { id: 'first', enabled: false },
      { id: 'target', enabled: true },
    ]);

    const trusted = setMcpServerApproval(enabled, 'target', 'trusted');
    expect(trusted.servers[1]).toMatchObject({ enabled: false, toolApproval: 'trusted' });

    const removed = removeMcpServer(trusted, 'target');
    expect(removed.servers.map((server) => server.id)).toEqual(['first']);
    expect(() => setMcpServerEnabled(current, 'missing', true)).toThrow(Error);
    expect(() => setMcpServerApproval(current, 'missing', 'trusted')).toThrow(Error);
  });

  it('切换传输时重建连接字段，并逐项应用秘密的删除与替换', () => {
    const current = {
      version: 1 as const,
      servers: [
        {
          ...httpServer('remote', true),
          bearer: { source: 'literal' as const, value: 'old' },
          headers: {
            REMOVE: { source: 'literal' as const, value: 'remove' },
            KEEP: { source: 'env' as const, name: 'KEEP_TOKEN' },
          },
        },
      ],
    };

    const patched = upsertMcpServer(current, {
      id: 'remote',
      name: '远程',
      toolApproval: 'ask',
      transport: 'streamable-http',
      bearer: { operation: 'delete' },
      headers: {
        REMOVE: { operation: 'delete' },
        ADDED: {
          operation: 'replace',
          value: { source: 'literal', value: 'new' },
        },
      },
      allowInsecureHttp: true,
    });
    expect(patched.servers[0]).toMatchObject({
      enabled: false,
      url: 'https://localhost/remote',
      headers: {
        KEEP: { source: 'env', name: 'KEEP_TOKEN' },
        ADDED: { source: 'literal', value: 'new' },
      },
      allowInsecureHttp: true,
    });
    expect(patched.servers[0]).not.toHaveProperty('bearer');

    const switched = upsertMcpServer(patched, {
      id: 'remote',
      name: '本机',
      toolApproval: 'ask',
      connectTimeoutMs: 1_000,
      transport: 'stdio',
      command: 'node',
      args: ['server.mjs'],
      cwd: process.cwd(),
      env: {
        TOKEN: { operation: 'replace', value: { source: 'env', name: 'MCP_TOKEN' } },
      },
    });
    expect(switched.servers[0]).toMatchObject({
      transport: 'stdio',
      connectTimeoutMs: 1_000,
      args: ['server.mjs'],
      cwd: process.cwd(),
      env: { TOKEN: { source: 'env', name: 'MCP_TOKEN' } },
    });

    expect(() =>
      upsertMcpServer(switched, {
        id: 'remote',
        name: '远程',
        toolApproval: 'ask',
        transport: 'streamable-http',
      } as Parameters<typeof upsertMcpServer>[1]),
    ).toThrow(Error);
  });
});

describe('MCP 工具加载方式', () => {
  it('草稿不带这一格时保留已存值；只改这一格不算连接变更，服务器不被停用', () => {
    const current = {
      version: 1 as const,
      servers: [{ ...httpServer('remote', true), toolLoading: 'eager' as const }],
    };
    const draft = {
      id: 'remote',
      name: 'remote',
      toolApproval: 'ask' as const,
      transport: 'streamable-http' as const,
    };

    const kept = upsertMcpServer(current, draft);
    expect(kept.servers[0]).toMatchObject({ toolLoading: 'eager', enabled: true });

    const switched = upsertMcpServer(current, { ...draft, toolLoading: 'deferred' });
    expect(switched.servers[0]).toMatchObject({ toolLoading: 'deferred', enabled: true });

    const fresh = upsertMcpServer(
      { version: 1, servers: [] },
      { ...draft, url: 'https://localhost/fresh' },
    );
    expect(fresh.servers[0]).not.toHaveProperty('toolLoading');
  });

  it('切换传输时也保留工具加载方式', () => {
    const current = {
      version: 1 as const,
      servers: [{ ...httpServer('remote', true), toolLoading: 'eager' as const }],
    };

    const switched = upsertMcpServer(current, {
      id: 'remote',
      name: 'remote',
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
    });

    expect(switched.servers[0]).toMatchObject({ transport: 'stdio', toolLoading: 'eager' });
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
    list: async (prefix = '') => [...entries.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}
