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
});
