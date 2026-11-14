import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { createNodeWorkspaceManager } from '@/node/workspace.js';
import { gitTestEnvironment } from '@test/git-environment.js';
import { managerFixture } from '@test/manager-fixture.js';

it('从指定提交启动隔离工作树并拒绝不存在的提交', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-git-baseline-'));
  const env = gitTestEnvironment();
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, env, windowsHide: true }).toString().trim();
  const supervisor = createNodeProcessSupervisor();
  const trees = `${root}-trees`;
  try {
    git('init', '-b', 'main');
    git('config', 'user.name', 'Topos');
    git('config', 'user.email', '***@***');
    await writeFile(path.join(root, 'file.txt'), 'first');
    git('add', '.');
    git('commit', '-m', '最初版本');
    const source = git('rev-parse', 'HEAD');
    await writeFile(path.join(root, 'file.txt'), 'second');
    git('commit', '-am', '后续版本');
    const manager = createNodeWorkspaceManager({
      root: trees,
      docs: managerFixture().docs,
      supervisor,
      env: Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
      ),
    });
    await expect(manager.prepare('missing', root, '9'.repeat(40))).rejects.toThrow();
    const task = await manager.prepare('pinned', root, source);
    await manager.materialize(task);
    expect(await readFile(path.join(task.cwd, 'file.txt'), 'utf8')).toBe('first');
    expect(await readFile(path.join(root, 'file.txt'), 'utf8')).toBe('second');
    expect((await manager.diff(task)).files).toEqual([]);
  } finally {
    await supervisor.dispose();
    await rm(root, { force: true, recursive: true });
    await rm(trees, { force: true, recursive: true });
  }
});
