import { access, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { createNodeWorkspaceManager } from '@/node/workspace.js';
import { managerFixture } from '@test/manager-fixture.js';
import { gitFixture } from '@test/git-fixture.js';

/**
 * **工作树物化是这条路上离「丢用户改动」最近的一步。**
 *
 * 它在拿到授权之后、真正让外部程序动手之前跑，回答的是「这棵树还是当初那棵吗」。
 * 判松了，外部程序会在一棵基线已经变了的树上改东西，而合入那一步只比对指纹，
 * 看不出基线换过。
 */
describe('Git 工作树物化', () => {
  it('工作树已在原处时是空操作，里面已有的改动一个字不动', async () => {
    const fixture = await gitFixture();
    try {
      const prepared = await fixture.manager.prepare('task-a', fixture.root);
      await fixture.manager.materialize(prepared);
      await writeFile(path.join(prepared.cwd, 'draft.txt'), '外部 Agent 写到一半');

      await fixture.manager.materialize(prepared);

      expect(await readFile(path.join(prepared.cwd, 'draft.txt'), 'utf8')).toBe(
        '外部 Agent 写到一半',
      );
    } finally {
      await fixture.close();
    }
  });

  it('工作树被切到别的分支时拒绝启动，不在别人的分支上开工', async () => {
    const fixture = await gitFixture();
    try {
      const prepared = await fixture.manager.prepare('task-b', fixture.root);
      await fixture.manager.materialize(prepared);
      // 用户（或另一个工具）在这棵树里换了分支——它已经不是这条任务的树了。
      fixture.git(prepared.git!.worktree, 'checkout', '-b', 'someone-else');

      await expect(fixture.manager.materialize(prepared)).rejects.toThrow();
    } finally {
      await fixture.close();
    }
  });

  it('授权之后源仓库又提交了新内容时拒绝启动，请用户重新创建任务', async () => {
    const fixture = await gitFixture();
    try {
      const prepared = await fixture.manager.prepare('task-c', fixture.root);
      await writeFile(path.join(fixture.root, 'base.txt'), '授权之后又改了\n');
      fixture.git(fixture.root, 'commit', '-am', '授权之后的新提交');

      await expect(fixture.manager.materialize(prepared)).rejects.toThrow();
      // 拒绝要发生在建树之前：建了再拒，机器上会留一棵挂着任务分支的孤儿树。
      await expect(access(prepared.git!.worktree)).rejects.toThrow();
    } finally {
      await fixture.close();
    }
  });

  it('授权之后源仓库换了分支时同样拒绝启动', async () => {
    const fixture = await gitFixture();
    try {
      const prepared = await fixture.manager.prepare('task-d', fixture.root);
      fixture.git(fixture.root, 'checkout', '-b', 'feature');

      await expect(fixture.manager.materialize(prepared)).rejects.toThrow();
    } finally {
      await fixture.close();
    }
  });

  it('源目录有未提交改动时如实记在基线上，隔离出来的树仍从 HEAD 起', async () => {
    const fixture = await gitFixture();
    try {
      const clean = await fixture.manager.prepare('task-e', fixture.root);
      await writeFile(path.join(fixture.root, 'untracked.txt'), '还没 add 的文件\n');
      const dirty = await fixture.manager.prepare('task-f', fixture.root);

      expect(clean.git?.dirtySource).toBe(false);
      // 未跟踪的文件也算脏：合入那一步要靠这一格判断能不能落回源目录。
      expect(dirty.git?.dirtySource).toBe(true);
      expect(dirty.git?.head).toBe(clean.git?.head);
    } finally {
      await fixture.close();
    }
  });
});

describe('工作树目录的选址', () => {
  it('应用数据目录落在源仓库里时当场拒绝，不把工作树套进被隔离的仓库', async () => {
    const fixture = await gitFixture();
    const supervisor = createNodeProcessSupervisor();
    // 走 realpath 之后的仓库路径：`prepare` 拿到的 repository 也是 realpath 过的，
    // 两侧必须是同一种形态，否则比的是两条不同的路径。
    const inside = path.join(await realpath(fixture.root), '.topos-trees');
    try {
      const manager = createNodeWorkspaceManager({
        root: inside,
        docs: managerFixture().docs,
        supervisor,
        env: process.env as Record<string, string>,
      });

      await expect(manager.prepare('task-g', fixture.root)).rejects.toThrow();
    } finally {
      await supervisor.dispose();
      await rm(inside, { recursive: true, force: true });
      await fixture.close();
    }
  });

  it('任务标识含分隔符时拒绝，防止它拼进工作树路径', async () => {
    const fixture = await gitFixture();
    try {
      await expect(fixture.manager.prepare('../escape', fixture.root)).rejects.toThrow();
      await expect(fixture.manager.prepare('task/one', fixture.root)).rejects.toThrow();
    } finally {
      await fixture.close();
    }
  });
});
