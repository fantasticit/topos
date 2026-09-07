import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { createNodeWorkspaceManager } from '@/node/workspace.js';
import { managerFixture } from '@test/manager-fixture.js';
import { gitTestEnvironment } from '@test/git-environment.js';

export async function gitFixture(inheritedEnv: NodeJS.ProcessEnv = process.env) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-review-'));
  const trees = `${root}-trees`;
  const supervisor = createNodeProcessSupervisor();
  const env = gitTestEnvironment(inheritedEnv);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      .toString()
      .trim();
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Topos');
  git(root, 'config', 'user.email', '***@***');
  await writeFile(path.join(root, 'base.txt'), 'base\n');
  await writeFile(path.join(root, 'binary.dat'), Buffer.from([0, 1, 2]));
  git(root, 'add', '.');
  git(root, 'commit', '-m', '初始化测试仓库');
  const manager = createNodeWorkspaceManager({
    root: trees,
    docs: managerFixture().docs,
    supervisor,
    env: process.env as Record<string, string>,
  });
  return {
    root,
    git,
    manager,
    async close() {
      await supervisor.dispose();
      await rm(root, { recursive: true, force: true });
      await rm(trees, { recursive: true, force: true });
    },
  };
}
