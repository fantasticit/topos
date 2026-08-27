import { describe, expect, it } from 'vitest';

import { parseArgs } from '@/commands/args.js';

describe('mcp 参数解析', () => {
  it('解析 stdio 配置且 argv 中只接收秘密来源，不接收秘密值', () => {
    expect(
      parseArgs([
        'mcp',
        'add',
        'local',
        '--command',
        'node',
        '--arg',
        'server.mjs',
        '--env',
        'TOKEN=MCP_TOKEN',
        '--secret',
        'env:PRIVATE',
        '--delete-secret',
        'header:OLD',
      ]),
    ).toMatchObject({
      kind: 'mcp',
      action: 'add',
      server: {
        id: 'local',
        command: 'node',
        args: ['server.mjs'],
        envRefs: { TOKEN: 'MCP_TOKEN' },
        secretSlots: ['env:PRIVATE'],
        deleteSecretSlots: ['header:OLD'],
      },
    });
  });

  it('新增时拒绝同时给 command 与 url，也拒绝两者都不给', () => {
    expect(parseArgs(['mcp', 'add', 'bad']).kind).toBe('usage-error');
    expect(
      parseArgs(['mcp', 'add', 'bad', '--command', 'node', '--url', 'https://127.0.0.1/mcp']).kind,
    ).toBe('usage-error');
  });

  it('导入缺路径和未知子命令均为参数错误', () => {
    expect(parseArgs(['mcp', 'import']).kind).toBe('usage-error');
    expect(parseArgs(['mcp', 'guess']).kind).toBe('usage-error');
  });
});
