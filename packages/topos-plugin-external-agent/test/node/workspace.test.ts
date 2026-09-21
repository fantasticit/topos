import { mkdtemp, readFile, realpath, writeFile, rm, access } from 'node:fs/promises';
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

/**
 * **一个还没有任何提交的仓库，隔离无从谈起——但它必须能跑。**
 *
 * 实测事故：用户在一个刚 `git init`、一次都没 commit 的工作区里 @ 了外部 Agent，
 * 只说了一句「你好」，屏幕上回来的是
 * `fatal: ambiguous argument 'HEAD': unknown revision or path not in the working tree`
 * ——那是 `git rev-parse HEAD` 的原文，任务根本没起来。
 *
 * 这条路本来就有降级：**根本不是 Git 目录时不做隔离**（`prepare` 开头那次
 * `--show-toplevel` 探测）。而"有 .git、零提交"比"没有 .git"更不该炸——两者手上都
 * 没有一个可当基准的提交。让前者失败、后者照跑，是一条说不出理由的分界。
 */
describe('空仓库使用独立普通目录，不依赖 Git HEAD', () => {
  it('刚 init 还没提交时按非 Git 目录处理，不把 rev-parse 的原文抛给用户', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-external-empty-'));
    const trees = `${root}-trees`;
    const supervisor = createNodeProcessSupervisor();
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, env: gitTestEnvironment(), windowsHide: true });
    try {
      git('init', '-b', 'main');
      git('config', 'user.name', 'Topos');
      git('config', 'user.email', '***@***');
      await writeFile(path.join(root, 'note.txt'), '还没提交过\n');
      const manager = createNodeWorkspaceManager({
        root: trees,
        docs: managerFixture().docs,
        supervisor,
        env: process.env as Record<string, string>,
      });

      const prepared = await manager.prepare('task-empty', root);

      // 无 HEAD 时使用独立普通目录，不提供工作树差异与合入。
      expect(prepared.git).toBeUndefined();
      expect(prepared.project).toBe(await realpath(root));
      expect(prepared.cwd).not.toBe(prepared.project);
      expect(prepared.isolated).toBe(true);
      // 创建独占任务目录，不该因为没有工作树而抛。
      await expect(manager.materialize(prepared)).resolves.not.toThrow();
    } finally {
      await supervisor.dispose();
      await rm(root, { recursive: true, force: true });
      await rm(trees, { recursive: true, force: true });
    }
  });
});
