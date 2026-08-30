import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { readMcpConfig } from '@topos/plugin-mcp';

import { withHost } from './support.js';

const execFileAsync = promisify(execFile);
async function rpc(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params?: Record<string, unknown>,
) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

describe('MCP 控制面', () => {
  it('新增服务器默认停用，回执和列表都不暴露秘密', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, '@topos/plugin-mcp.upsert', {
        server: {
          id: 'remote',
          name: '远端服务',
          toolApproval: 'ask',
          transport: 'streamable-http',
          url: 'https://127.0.0.1/mcp',
          bearer: {
            operation: 'replace',
            value: { source: 'literal', value: 'never-return-this' },
          },
        },
      });
      const listed = await rpc(host, '@topos/plugin-mcp.list');
      const serialized = JSON.stringify([saved, listed]);

      expect('result' in saved).toBe(true);
      expect(serialized).not.toContain('never-return-this');
      expect(serialized).toContain('configured');
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    });
  });

  it('通用启停接口拒绝绕过连接测试直接启用服务器', async () => {
    await withHost(async (host) => {
      await rpc(host, '@topos/plugin-mcp.upsert', { server: localServer() });

      const enabled = await rpc(host, '@topos/plugin-mcp.set-enabled', {
        id: 'local',
        enabled: true,
      });

      expect('error' in enabled ? enabled.error.data : undefined).toEqual({
        code: 'MCP_TEST_REQUIRED',
      });
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    });
  });

  it('导入包含错误时整批保持原配置', async () => {
    await withHost(async (host) => {
      await rpc(host, '@topos/plugin-mcp.upsert', {
        server: {
          id: 'kept',
          name: '保留服务',
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'node',
        },
      });
      const imported = await rpc(host, '@topos/plugin-mcp.import', {
        document: { mcpServers: { bad: { type: 'sse', url: 'https://127.0.0.1/events' } } },
      });

      expect('result' in imported && JSON.stringify(imported.result)).toContain('errors');
      expect((await readMcpConfig(host.process.docs)).servers.map((server) => server.id)).toEqual([
        'kept',
      ]);
    });
  });

  it('桌面 RPC 与独立 CLI 进程读写同一份用户级配置', async () => {
    await withHost(async (host, home) => {
      const added = await runCliProcess(home, ['mcp', 'add', 'shared', '--command', 'node']);
      expect(added.stderr).toBe('');
      const listed = await rpc(host, '@topos/plugin-mcp.list');
      expect('result' in listed && JSON.stringify(listed.result)).toContain('shared');

      await rpc(host, '@topos/plugin-mcp.upsert', {
        server: {
          id: 'shared',
          name: '共享服务',
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'node',
        },
      });
      const cliList = await runCliProcess(home, ['mcp', 'list']);
      expect(cliList.stderr).toBe('');
      expect(JSON.parse(cliList.stdout).servers[0]).toMatchObject({
        id: 'shared',
        name: '共享服务',
      });
    });
  });

  it('能力块停用时拒绝连接测试，删除不存在的服务器返回明确错误', async () => {
    await withHost(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['mcp']));

      const tested = await rpc(host, '@topos/plugin-mcp.test', { id: 'missing' });
      expect('error' in tested ? tested.error.data : undefined).toEqual({
        code: 'CAPABILITY_DISABLED',
      });

      const removed = await rpc(host, '@topos/plugin-mcp.remove', { id: 'missing' });
      expect('error' in removed ? removed.error.data : undefined).toEqual({
        code: 'MCP_SERVER_NOT_FOUND',
      });
    });
  });
});

function localServer() {
  return {
    id: 'local',
    name: '本地服务',
    toolApproval: 'ask',
    transport: 'stdio',
    command: 'node',
    args: ['server.mjs'],
  };
}

async function runCliProcess(home: string, args: readonly string[]) {
  const cliEntry = pathToFileURL(path.resolve(process.cwd(), '../topos-cli/src/cli.ts')).href;
  const script = [
    `import { runCli } from ${JSON.stringify(cliEntry)};`,
    `const code = await runCli(${JSON.stringify(args)}, {`,
    'out: (text) => process.stdout.write(`${text}\\n`),',
    'err: (text) => process.stderr.write(`${text}\\n`),',
    '});',
    'process.exitCode = code;',
  ].join('\n');
  return execFileAsync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '--eval', script],
    {
      cwd: process.cwd(),
      env: { ...process.env, TOPOS_HOME: home },
      windowsHide: true,
    },
  );
}
