import { mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createNodeWorkspaceManager } from '@/node/workspace.js';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { managerFixture } from '@test/manager-fixture.js';
import { gitTestEnvironment } from '@test/git-environment.js';

describe('Git 隔离工作目录', () => {
  it('从 HEAD 隔离开发且保留源目录未提交修改，审阅后可合入', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-external-git-'));
    const supervisor = createNodeProcessSupervisor();
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: root,
        env: gitTestEnvironment(),
        windowsHide: true,
      });
    try {
      git('init', '-b', 'main');
      git('config', 'user.name', 'Topos');
      git('config', 'user.email', '***@***');
      await writeFile(path.join(root, 'source.txt'), 'base');
      git('add', '.');
      git('commit', '-m', '初始化测试仓库');
      const baseline = git('rev-parse', 'HEAD').toString().trim();
      await writeFile(path.join(root, 'source.txt'), 'dirty source');
      const manager = createNodeWorkspaceManager({
        root: path.join(root, '..', `${path.basename(root)}-trees`),
        docs: managerFixture().docs,
        supervisor,
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
      });
      const prepared = await manager.prepare('task-1', root);
      expect(prepared.git?.head).toBe(baseline);
      await expect(access(prepared.cwd)).rejects.toThrow();
      await manager.materialize(prepared);
      expect(await readFile(path.join(prepared.cwd, 'source.txt'), 'utf8')).toBe('base');
      await writeFile(path.join(prepared.cwd, 'added.txt'), 'new');
      const dirtyPreview = await manager.diff(prepared);
      expect(dirtyPreview.files.map((file) => file.path)).toContain('added.txt');
      await expect(manager.merge(prepared, dirtyPreview.fingerprint)).rejects.toThrow();
      expect(await readFile(path.join(root, 'source.txt'), 'utf8')).toBe('dirty source');
      await writeFile(path.join(root, 'source.txt'), 'base');
      const preview = await manager.diff(prepared);
      expect(await manager.merge(prepared, preview.fingerprint)).toEqual({ conflict: false });
      expect(await readFile(path.join(root, 'added.txt'), 'utf8')).toBe('new');
    } finally {
      await supervisor.dispose();
      await rm(root, { recursive: true, force: true });
      await rm(path.join(root, '..', `${path.basename(root)}-trees`), {
        recursive: true,
        force: true,
      });
    }
  });
});
