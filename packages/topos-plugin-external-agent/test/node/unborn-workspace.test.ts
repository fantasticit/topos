import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createNodeWorkspaceManager } from '@/node/workspace.js';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { managerFixture } from '@test/manager-fixture.js';
import { gitTestEnvironment } from '@test/git-environment.js';

it('无首次提交的仓库直接执行且不修改索引、HEAD 和现有文件；损坏引用仍拒绝', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-unborn-'));
  const supervisor = createNodeProcessSupervisor();
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, env: gitTestEnvironment(), windowsHide: true });
  try {
    git('init', '-b', 'main');
    await writeFile(path.join(root, 'existing.txt'), 'keep');
    git('add', 'existing.txt');
    const index = await readFile(path.join(root, '.git/index'));
    const head = await readFile(path.join(root, '.git/HEAD'));
    const manager = createNodeWorkspaceManager({
      root: `${root}-trees`,
      docs: managerFixture().docs,
      supervisor,
      env: process.env as Record<string, string>,
    });
    const directory = await manager.prepare('task-empty', root);
    expect(directory.cwd).toBe(await realpath(root));
    expect(directory.git).toBeUndefined();
    await manager.materialize(directory);
    expect(await readFile(path.join(root, '.git/index'))).toEqual(index);
    expect(await readFile(path.join(root, '.git/HEAD'))).toEqual(head);
    expect(await readFile(path.join(root, 'existing.txt'), 'utf8')).toBe('keep');
    git('config', 'user.name', 'Topos');
    git('config', 'user.email', '***@***');
    git('commit', '-m', '模拟执行者创建首次提交');
    await manager.materialize(directory);
    expect((await manager.prepare('subsequent-task', root)).git?.head).toBe(
      git('rev-parse', 'HEAD').toString().trim(),
    );
    await writeFile(path.join(root, '.git/refs/heads/main'), `${'a'.repeat(40)}\n`);
    await expect(manager.prepare('task-broken', root)).rejects.toThrow();
    await expect(manager.materialize(directory)).rejects.toThrow();
    await writeFile(path.join(root, '.git/HEAD'), 'invalid-head');
    await expect(manager.prepare('task-malformed', root)).rejects.toThrow();
  } finally {
    await supervisor.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
