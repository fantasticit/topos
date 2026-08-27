import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli, type CliIo } from '@/cli.js';
import { mcpCommand } from '@/commands/mcp.js';
import { openProcess } from '@/commands/runtime.js';
import { readMcpConfig } from '@topos/plugin-mcp';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const homedir = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-cli-'));
  roots.push(homedir);
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { out: (text) => out.push(text), err: (text) => err.push(text) };
  return { homedir, out, err, io };
}

describe('topos mcp', () => {
  it('TTY 秘密经遮罩输入接线，列表输出不回显秘密', async () => {
    const target = await fixture();
    const code = await runCli(
      ['mcp', 'add', 'local', '--command', 'node', '--secret', 'env:TOKEN'],
      target.io,
      {
        env: {},
        homedir: target.homedir,
        isTty: true,
        readSecret: async () => 'never-print-this',
      },
    );
    await runCli(['mcp', 'list'], target.io, { env: {}, homedir: target.homedir });

    expect(code).toBe(0);
    expect(target.out.join('\n')).not.toContain('never-print-this');
    expect(target.out.join('\n')).toContain('configured');
  });

  it('连接配置变更后重新停用', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    await runCli(['mcp', 'enable', 'local'], target.io, deps);
    await runCli(
      ['mcp', 'update', 'local', '--command', 'node', '--arg', 'server.mjs'],
      target.io,
      deps,
    );
    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect((await readMcpConfig(runtime.docs)).servers[0]?.enabled).toBe(false);
    } finally {
      runtime.dispose();
    }
  });

  it('已启用服务器提升为受信任时重新停用', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    await runCli(['mcp', 'enable', 'local'], target.io, deps);
    const code = await runCli(['mcp', 'trust', 'local'], target.io, deps);

    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect(code).toBe(0);
      expect((await readMcpConfig(runtime.docs)).servers[0]).toMatchObject({
        enabled: false,
        toolApproval: 'trusted',
      });
    } finally {
      runtime.dispose();
    }
  });

  it('秘密更新支持删除，命令行参数仍不承载秘密字面量', async () => {
    const target = await fixture();
    const deps = {
      env: {},
      homedir: target.homedir,
      isTty: true,
      readSecret: async () => 'stored-secret',
    };
    await runCli(
      ['mcp', 'add', 'local', '--command', 'node', '--secret', 'env:TOKEN'],
      target.io,
      deps,
    );
    await runCli(['mcp', 'update', 'local', '--delete-secret', 'env:TOKEN'], target.io, deps);

    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect((await readMcpConfig(runtime.docs)).servers[0]).not.toHaveProperty('env');
    } finally {
      runtime.dispose();
    }
  });

  it('导入文件读取或 JSON 解析失败按运行错误退出，不伪报为参数错误', async () => {
    const target = await fixture();
    const missing = path.join(target.homedir, 'missing.json');
    const readFailure = await mcpCommand(
      { kind: 'mcp', action: 'import', source: missing, replace: false },
      {
        io: target.io,
        env: {},
        homedir: target.homedir,
      },
    );
    const invalid = path.join(target.homedir, 'invalid.json');
    await writeFile(invalid, '{');
    const parseFailure = await mcpCommand(
      { kind: 'mcp', action: 'import', source: invalid, replace: false },
      {
        io: target.io,
        env: {},
        homedir: target.homedir,
      },
    );
    const usageFailure = await mcpCommand(
      { kind: 'mcp', action: 'remove', id: 'missing' },
      { io: target.io, env: {}, homedir: target.homedir },
    );

    expect(readFailure).toBe(1);
    expect(parseFailure).toBe(1);
    expect(usageFailure).toBe(2);
  });
});
