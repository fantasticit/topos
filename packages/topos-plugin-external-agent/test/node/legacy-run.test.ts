import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import type { PluginCliCommandContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { externalLegacyRunCompatibility } from '@/node/legacy-run.js';

const roots: string[] = [];

async function context(argv: readonly string[]) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-legacy-run-'));
  roots.push(home);
  const runtime = createProcessContext({ home });
  const execute = vi.fn(async () => 7);
  const value: PluginCliCommandContext = {
    argv,
    io: { out() {}, err() {} },
    env: {},
    runtime,
    userId: 'local',
    workspaceId: 'default',
    now: () => 1,
    isProcessAlive: () => true,
    sessionHost: { execute },
  };
  return { value, execute, runtime };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('旧 run 兼容贡献', () => {
  it('接受旧 transport 选项并把会话交给通用 CLI 宿主', async () => {
    const fixture = await context([
      '执行任务',
      '--agent',
      'fixture',
      '--project',
      '/tmp',
      '--transport',
      'stdio',
    ]);
    try {
      await expect(externalLegacyRunCompatibility.claim(fixture.value)).resolves.toBe(true);
      await expect(externalLegacyRunCompatibility.execute(fixture.value)).resolves.toBe(7);
      expect(fixture.execute).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: '执行任务', json: false }),
      );
    } finally {
      fixture.runtime.dispose();
    }
  });

  it('不把等号选项或 -- 后面的 token 当成旧入口', async () => {
    for (const argv of [
      ['执行任务', '--agent=fixture'],
      ['执行任务', '--', '--agent', 'fixture'],
    ]) {
      const fixture = await context(argv);
      try {
        await expect(externalLegacyRunCompatibility.claim(fixture.value)).resolves.toBe(false);
      } finally {
        fixture.runtime.dispose();
      }
    }
  });

  it('任务参数与任务文件同时出现时 fail closed', async () => {
    const fixture = await context([
      '执行任务',
      '-p',
      '/tmp/task.txt',
      '--agent',
      'fixture',
      '--project',
      '/tmp',
    ]);
    try {
      await expect(externalLegacyRunCompatibility.claim(fixture.value)).resolves.toBe(false);
      await expect(externalLegacyRunCompatibility.execute(fixture.value)).resolves.toBe(2);
      expect(fixture.execute).not.toHaveBeenCalled();
    } finally {
      fixture.runtime.dispose();
    }
  });
});
