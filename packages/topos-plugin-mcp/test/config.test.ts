import { describe, expect, it } from 'vitest';

import { McpConfigError, mcpConfigOf } from '@/config';

describe('MCP 配置', () => {
  it('从系统扩展口袋读取自己的版本化命名空间', () => {
    expect(
      mcpConfigOf({
        'topos.mcp': {
          version: 1,
          servers: [
            {
              id: 'local-tools',
              name: '本机工具',
              enabled: false,
              toolApproval: 'ask',
              transport: 'stdio',
              command: 'node',
              args: ['server.mjs'],
            },
          ],
        },
      }),
    ).toEqual({
      version: 1,
      servers: [
        {
          id: 'local-tools',
          name: '本机工具',
          enabled: false,
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'node',
          args: ['server.mjs'],
        },
      ],
    });
  });

  it('同时保留两种传输的安全字段、超时和秘密来源', () => {
    const cwd = process.cwd();

    expect(
      mcpConfigOf({
        'topos.mcp': {
          version: 1,
          servers: [
            {
              id: 'local_tools',
              name: '本机工具',
              enabled: true,
              toolApproval: 'trusted',
              connectTimeoutMs: 1_000,
              callTimeoutMs: 2_000,
              transport: 'stdio',
              command: 'node',
              args: ['server.mjs'],
              cwd,
              env: {
                TOKEN: { source: 'env', name: 'MCP_TOKEN' },
                EMPTY: { source: 'literal', value: '' },
              },
            },
            {
              id: 'remote',
              name: '远程工具',
              enabled: false,
              toolApproval: 'ask',
              transport: 'streamable-http',
              url: 'http://127.0.0.1/mcp',
              bearer: { source: 'literal', value: 'token' },
              headers: { AUTH: { source: 'env', name: 'MCP_AUTH' } },
              allowInsecureHttp: true,
            },
          ],
        },
      }).servers,
    ).toMatchObject([
      {
        id: 'local_tools',
        connectTimeoutMs: 1_000,
        callTimeoutMs: 2_000,
        cwd,
        env: {
          TOKEN: { source: 'env', name: 'MCP_TOKEN' },
          EMPTY: { source: 'literal', value: '' },
        },
      },
      {
        id: 'remote',
        url: 'http://127.0.0.1/mcp',
        bearer: { source: 'literal', value: 'token' },
        headers: { AUTH: { source: 'env', name: 'MCP_AUTH' } },
        allowInsecureHttp: true,
      },
    ]);
  });

  it('在入库前拒绝无法安全执行的结构与字段组合', () => {
    const valid = {
      id: 'server',
      name: '服务',
      enabled: false,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
    };
    const invalidServers: readonly unknown[] = [
      null,
      { ...valid, transport: 'sse' },
      { ...valid, id: 'INVALID' },
      { ...valid, enabled: 'yes' },
      { ...valid, toolApproval: 'always' },
      { ...valid, name: ' ' },
      { ...valid, cwd: 'relative/path' },
      { ...valid, args: ['ok', 1] },
      { ...valid, connectTimeoutMs: 0 },
      { ...valid, env: { TOKEN: { source: 'env', name: 'BAD-NAME' } } },
      { ...valid, env: { TOKEN: { source: 'vault', name: 'TOKEN' } } },
      {
        ...valid,
        transport: 'streamable-http',
        command: undefined,
        url: 'file:///tmp/mcp',
      },
      {
        ...valid,
        transport: 'streamable-http',
        command: undefined,
        url: 'not a url',
      },
      {
        ...valid,
        transport: 'streamable-http',
        command: undefined,
        url: 'https://localhost/mcp',
        allowInsecureHttp: 'yes',
      },
    ];

    for (const server of invalidServers) {
      expect(() => mcpConfigOf({ 'topos.mcp': { version: 1, servers: [server] } })).toThrow(
        McpConfigError,
      );
    }
    for (const raw of [
      null,
      { version: 2, servers: [] },
      { version: 1, servers: 'invalid' },
      { version: 1, servers: [valid, valid] },
    ]) {
      expect(() => mcpConfigOf({ 'topos.mcp': raw })).toThrow(McpConfigError);
    }
  });
});
