import { describe, expect, it } from 'vitest';

import { mcpConfigOf } from '@/config';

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
});
