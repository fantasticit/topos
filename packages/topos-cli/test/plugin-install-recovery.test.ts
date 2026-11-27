import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { runCli } from '@/cli.js';

describe('命令行安装恢复接线', () => {
  it('坏安装账本不阻止命令行基本操作，且原账本保留', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-install-'));
    const context = createProcessContext({ home });
    const out: string[] = [];
    const err: string[] = [];
    try {
      await context.docs.write(
        'plugin-management/transactions/broken.json',
        '{"schemaVersion":999}',
      );
      const exit = await runCli(
        ['--version'],
        { out: (text) => out.push(text), err: (text) => err.push(text) },
        { env: { TOPOS_HOME: home }, homedir: home },
      );
      expect(exit).toBe(0);
      expect(out).toHaveLength(1);
      expect(err).toHaveLength(1);
      expect(await context.docs.read('plugin-management/transactions/broken.json')).toBe(
        '{"schemaVersion":999}',
      );
    } finally {
      context.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
