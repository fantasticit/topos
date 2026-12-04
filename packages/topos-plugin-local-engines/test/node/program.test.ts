/**
 * 本插件找本机 CLI：通用落点交给平台，插件只追加 Codex 专有的安装目录；从固定落点找到的
 * 程序，所在目录前置到子进程 PATH，脚本入口才找得到同目录的解释器。
 */
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveProgram } from '@/node/program.js';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';

async function script(file: string, body: string): Promise<string> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  await chmod(file, 0o755);
  return file;
}

async function home(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'topos-local-engines-program-'));
}

describe('按命令名找本机 CLI', () => {
  it('PATH 里没有时找到版本管理器目录里的入口，不解开符号链接', async () => {
    const root = await home();
    const entry = await script(
      path.join(root, '.nvm', 'versions', 'node', 'v24.1.0', 'bin', 'claude'),
      '#!/bin/sh\nexit 0\n',
    );

    await expect(resolveProgram('claude', { HOME: root, PATH: '/nonexistent' })).resolves.toBe(
      entry,
    );
  });

  it('Codex 专有的安装目录只对 Codex 生效；都找不到时是「未找到」', async () => {
    const root = await home();
    const installDir = path.join(root, 'codex-install');
    const codex = await script(path.join(installDir, 'codex'), '#!/bin/sh\nexit 0\n');
    await script(path.join(installDir, 'claude'), '#!/bin/sh\nexit 0\n');
    const env = { HOME: root, PATH: '/nonexistent', CODEX_INSTALL_DIR: installDir };
    // 系统级固定目录换成空，「找不到」不取决于开发机装了什么。
    const options = { systemDirectories: [] };

    await expect(resolveProgram('codex', env, options)).resolves.toBe(codex);
    await expect(resolveProgram('claude', env, options)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('启动时的 PATH', () => {
  it.skipIf(process.platform === 'win32')(
    '从固定落点找到的脚本入口能用上同目录的解释器',
    async () => {
      const root = await home();
      const bin = path.join(root, '.nvm', 'versions', 'node', 'v24.1.0', 'bin');
      await script(path.join(bin, 'fake-interp'), '#!/bin/sh\nexit 7\n');
      await script(path.join(bin, 'claude'), '#!/usr/bin/env fake-interp\n');
      const supervisor = createNodeProcessSupervisor();
      try {
        const child = await supervisor.launch({
          command: 'claude',
          args: [],
          cwd: root,
          env: { HOME: root, PATH: '/usr/bin:/bin' },
          stdout: () => undefined,
          stderr: () => undefined,
        });
        await expect(child.exited).resolves.toMatchObject({ code: 7 });
      } finally {
        await supervisor.dispose();
      }
    },
  );
});
