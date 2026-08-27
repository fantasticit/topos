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

  it('遇到 SSE 或冲突时整批拒绝，不产生半份配置', () => {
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
        legacy: { type: 'sse', url: 'https://localhost/sse' },
      },
    });

    expect(result.errors.map((error) => error.id).sort()).toEqual(['kept', 'legacy']);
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
});
