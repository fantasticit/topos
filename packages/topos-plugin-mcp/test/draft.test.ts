import { describe, expect, it } from 'vitest';

import { mcpServerDraftOf } from '@/draft.js';

describe('mcpServerDraftOf', () => {
  it('保留秘密的三态补丁而不展开值', () => {
    expect(
      mcpServerDraftOf({
        id: 'remote',
        name: '远端服务',
        toolApproval: 'ask',
        transport: 'streamable-http',
        url: 'https://127.0.0.1/mcp',
        bearer: { operation: 'preserve' },
        headers: {
          token: {
            operation: 'replace',
            value: { source: 'env', name: 'MCP_TOKEN' },
          },
        },
      }),
    ).toMatchObject({
      transport: 'streamable-http',
      bearer: { operation: 'preserve' },
      headers: { token: { operation: 'replace', value: { source: 'env', name: 'MCP_TOKEN' } } },
    });
  });

  it('拒绝未知秘密操作', () => {
    expect(() =>
      mcpServerDraftOf({
        id: 'bad',
        name: '错误服务',
        toolApproval: 'ask',
        transport: 'stdio',
        command: 'node',
        env: { token: { operation: 'merge' } },
      }),
    ).toThrow();
  });

  it('收窄两种传输的完整编辑草稿并保留秘密补丁语义', () => {
    expect(
      mcpServerDraftOf({
        id: 'local_tools',
        name: '本机工具',
        toolApproval: 'trusted',
        connectTimeoutMs: 1_000,
        callTimeoutMs: 2_000,
        transport: 'stdio',
        command: 'node',
        args: ['server.mjs'],
        cwd: process.cwd(),
        env: {
          REMOVE: { operation: 'delete' },
          TOKEN: {
            operation: 'replace',
            value: { source: 'literal', value: '' },
          },
        },
      }),
    ).toMatchObject({
      id: 'local_tools',
      connectTimeoutMs: 1_000,
      callTimeoutMs: 2_000,
      args: ['server.mjs'],
      cwd: process.cwd(),
      env: {
        REMOVE: { operation: 'delete' },
        TOKEN: { operation: 'replace', value: { source: 'literal', value: '' } },
      },
    });

    expect(
      mcpServerDraftOf({
        id: 'remote',
        name: '远程工具',
        toolApproval: 'ask',
        transport: 'streamable-http',
        url: 'https://localhost/mcp',
        bearer: { operation: 'delete' },
        headers: { AUTH: { operation: 'preserve' } },
        allowInsecureHttp: false,
      }),
    ).toMatchObject({
      transport: 'streamable-http',
      url: 'https://localhost/mcp',
      bearer: { operation: 'delete' },
      headers: { AUTH: { operation: 'preserve' } },
      allowInsecureHttp: false,
    });
  });

  it('拒绝无法转换成可写配置的控制面输入', () => {
    const stdio = {
      id: 'local',
      name: '本机工具',
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
    };
    const invalid: readonly unknown[] = [
      null,
      { ...stdio, id: '' },
      { ...stdio, name: 1 },
      { ...stdio, toolApproval: 'always' },
      { ...stdio, transport: 'sse' },
      { ...stdio, command: '' },
      { ...stdio, args: ['ok', 1] },
      { ...stdio, cwd: '' },
      { ...stdio, callTimeoutMs: -1 },
      { ...stdio, env: [] },
      { ...stdio, env: { TOKEN: { operation: 'replace', value: { source: 'vault' } } } },
      {
        ...stdio,
        env: { TOKEN: { operation: 'replace', value: { source: 'literal', value: 1 } } },
      },
      {
        ...stdio,
        transport: 'streamable-http',
        command: undefined,
        url: '',
      },
      {
        ...stdio,
        transport: 'streamable-http',
        command: undefined,
        url: 'https://localhost/mcp',
        allowInsecureHttp: 'yes',
      },
    ];

    for (const raw of invalid) {
      expect(() => mcpServerDraftOf(raw)).toThrow(Error);
    }
  });

  it('工具加载方式：省略不补缺省（由保存一侧保留原值），显式值透传，写错拒绝', () => {
    const base = {
      id: 'local',
      name: '本机',
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'node',
    };

    expect(mcpServerDraftOf(base)).not.toHaveProperty('toolLoading');
    expect(mcpServerDraftOf({ ...base, toolLoading: 'eager' })).toMatchObject({
      toolLoading: 'eager',
    });
    expect(() => mcpServerDraftOf({ ...base, toolLoading: 'lazy' })).toThrow();
  });
});
