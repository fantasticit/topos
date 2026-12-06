import { describe, expect, it } from 'vitest';

import { importMcpServers } from '@/import';

describe('常见 MCP 配置导入', () => {
  it('精确环境变量引用转为引用，其余值按秘密字面量保存且默认停用', () => {
    const result = importMcpServers(
      { version: 1, servers: [] },
      {
        mcpServers: {
          Local: {
            command: 'node',
            args: ['server.mjs'],
            env: { TOKEN: '${MCP_TOKEN}', MODE: 'private' },
          },
        },
      },
    );

    expect(result.errors).toEqual([]);
    expect(result.config.servers[0]).toMatchObject({
      id: 'local',
      enabled: false,
      transport: 'stdio',
      env: {
        TOKEN: { source: 'env', name: 'MCP_TOKEN' },
        MODE: { source: 'literal', value: 'private' },
      },
    });
  });

  it('遇到冲突或无法识别的传输时整批拒绝，不产生半份配置', () => {
    const current = {
      version: 1 as const,
      servers: [
        {
          id: 'kept',
          name: '保留',
          enabled: true,
          toolApproval: 'ask' as const,
          transport: 'stdio' as const,
          command: 'node',
        },
      ],
    };
    const result = importMcpServers(current, {
      mcpServers: {
        kept: { command: 'node' },
        unknown: { type: 'websocket', url: 'https://localhost/ws' },
      },
    });

    expect(result.errors.map((error) => error.id).sort()).toEqual(['kept', 'unknown']);
    expect(result.config).toBe(current);
  });

  it('纯中文服务器名转换失败时返回逐项错误而不是让错误处理再次抛出', () => {
    const current = { version: 1 as const, servers: [] };

    const result = importMcpServers(current, {
      mcpServers: { 中文服务: { command: 'node' } },
    });

    expect(result.config).toBe(current);
    expect(result.errors).toEqual([{ id: '中文服务', message: '服务器名称无法生成稳定 id。' }]);
  });

  it('名称生成的 ID 不满足 slug 约束时返回逐项错误', () => {
    const current = { version: 1 as const, servers: [] };

    for (const name of ['_foo', '_']) {
      const result = importMcpServers(current, {
        mcpServers: { [name]: { command: 'node' } },
      });

      expect(result.config).toBe(current);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]?.id).toBe(name);
    }
  });

  it('显式替换时保留其他服务器，并将 HTTP 请求头按秘密来源导入', () => {
    const current = {
      version: 1 as const,
      servers: [
        {
          id: 'kept',
          name: '保留',
          enabled: true,
          toolApproval: 'ask' as const,
          transport: 'stdio' as const,
          command: 'node',
        },
        {
          id: 'remote_server',
          name: '旧服务',
          enabled: true,
          toolApproval: 'trusted' as const,
          transport: 'streamable-http' as const,
          url: 'https://localhost/old',
        },
      ],
    };

    const result = importMcpServers(
      current,
      {
        mcpServers: {
          Remote_Server: {
            type: 'streamable-http',
            url: 'https://localhost/new',
            headers: { AUTH: '${MCP_AUTH}', MODE: 'private' },
          },
        },
      },
      { replace: true },
    );

    expect(result.errors).toEqual([]);
    expect(result.config.servers).toMatchObject([
      { id: 'kept', enabled: true },
      {
        id: 'remote_server',
        enabled: false,
        transport: 'streamable-http',
        url: 'https://localhost/new',
        headers: {
          AUTH: { source: 'env', name: 'MCP_AUTH' },
          MODE: { source: 'literal', value: 'private' },
        },
      },
    ]);
  });

  it('任一导入项结构无法明确转换时整批保持原配置', () => {
    const current = { version: 1 as const, servers: [] };
    const invalidDocuments: readonly unknown[] = [
      null,
      {},
      { mcpServers: { bad: null } },
      { mcpServers: { bad: {} } },
      { mcpServers: { bad: { command: 'node', url: 'https://localhost/mcp' } } },
      { mcpServers: { bad: { command: 'node', cwd: 'relative/path' } } },
      { mcpServers: { bad: { command: 'node', args: ['ok', 1] } } },
      { mcpServers: { bad: { command: 'node', env: { TOKEN: 1 } } } },
      { mcpServers: { bad: { type: 'websocket', url: 'https://localhost/mcp' } } },
      { mcpServers: { bad: { url: 'https://localhost/mcp', headers: [] } } },
      { mcpServers: { 'A B': { command: 'node' }, 'a-b': { command: 'node' } } },
      { mcpServers: { '': { command: 'node' } } },
    ];

    for (const document of invalidDocuments) {
      const result = importMcpServers(current, document);
      expect(result.config).toBe(current);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });
});
