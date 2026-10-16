import { describe, expect, it } from 'vitest';

import { parseMcpArgs } from '@/cli-args.js';

const parseArgs = (argv: readonly string[]) => parseMcpArgs(argv.slice(1));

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

  it('解析列表、导入替换和全部单服务器操作', () => {
    expect(parseArgs(['mcp', 'list'])).toEqual({ kind: 'mcp', action: 'list' });
    expect(parseArgs(['mcp', 'import', '-', '--replace'])).toEqual({
      kind: 'mcp',
      action: 'import',
      source: '-',
      replace: true,
    });
    for (const action of ['remove', 'enable', 'disable', 'trust', 'untrust', 'test'] as const) {
      expect(parseArgs(['mcp', action, 'server_id'])).toEqual({
        kind: 'mcp',
        action,
        id: 'server_id',
      });
    }
  });

  it('解析 HTTP 的凭据来源、安全开关和超时参数', () => {
    expect(
      parseArgs([
        'mcp',
        'add',
        'remote_tools',
        '--name',
        '远端工具',
        '--url',
        'http://10.0.0.8/mcp',
        '--header',
        'Authorization=MCP_TOKEN',
        '--bearer-env',
        'MCP_BEARER',
        '--secret',
        'header:X-Private',
        '--allow-insecure-http',
        '--connect-timeout',
        '5000',
        '--call-timeout',
        '30000',
      ]),
    ).toMatchObject({
      kind: 'mcp',
      action: 'add',
      server: {
        id: 'remote_tools',
        name: '远端工具',
        url: 'http://10.0.0.8/mcp',
        headerRefs: { Authorization: 'MCP_TOKEN' },
        bearerEnv: 'MCP_BEARER',
        secretSlots: ['header:X-Private'],
        allowInsecureHttp: true,
        connectTimeoutMs: 5000,
        callTimeoutMs: 30000,
      },
    });
  });

  it('--tool-loading 只接受 eager 或 deferred，省略时不出现在参数里', () => {
    expect(
      parseArgs(['mcp', 'add', 'local', '--command', 'node', '--tool-loading', 'eager']),
    ).toMatchObject({ server: { id: 'local', toolLoading: 'eager' } });
    expect(parseArgs(['mcp', 'update', 'local', '--tool-loading', 'deferred'])).toMatchObject({
      server: { id: 'local', toolLoading: 'deferred' },
    });
    const omitted = parseArgs(['mcp', 'add', 'local', '--command', 'node']);
    expect(
      omitted.kind === 'mcp' && omitted.action === 'add' ? omitted.server : {},
    ).not.toHaveProperty('toolLoading');
    expect(parseArgs(['mcp', 'update', 'local', '--tool-loading', 'lazy']).kind).toBe(
      'usage-error',
    );
  });

  it('更新允许沿用既有传输，并能显式撤销明文 HTTP 授权', () => {
    expect(parseArgs(['mcp', 'update', 'remote', '--no-allow-insecure-http'])).toMatchObject({
      kind: 'mcp',
      action: 'update',
      server: { id: 'remote', allowInsecureHttp: false },
    });
  });

  it('拒绝多余位置参数、缺值、无效键值对、无效超时和未知选项', () => {
    const invalid = [
      ['mcp', 'list', 'extra'],
      ['mcp', 'import', '--replace'],
      ['mcp', 'import', 'config.json', '--unknown'],
      ['mcp', 'remove'],
      ['mcp', 'enable', 'server', 'extra'],
      ['mcp', 'add', 'local', '--command'],
      ['mcp', 'add', 'local', '--command', 'node', '--env', 'TOKEN='],
      ['mcp', 'add', 'local', '--command', 'node', '--header', '=TOKEN'],
      ['mcp', 'add', 'local', '--command', 'node', '--connect-timeout', '0'],
      ['mcp', 'add', 'local', '--command', 'node', '--call-timeout', '1.5'],
      ['mcp', 'add', 'local', '--command', 'node', '--unknown', 'value'],
    ];

    for (const argv of invalid) {
      expect(parseArgs(argv).kind).toBe('usage-error');
    }
  });
});
