import { writeFile, readFile, unlink, chmod } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture } from '@test/git-fixture.js';

it('detached HEAD 可预览指定本地目标分支，确认前不检出，确认后合入', async () => {
  const fixture = await gitFixture();
  try {
    fixture.git(fixture.root, 'checkout', '--detach');
    const dir = await fixture.manager.prepare('detached', fixture.root);
    await fixture.manager.materialize(dir);
    await writeFile(path.join(dir.cwd, 'result.txt'), 'result');
    const preview = await fixture.manager.diff(dir, 'main');
    expect(preview.targetBranch).toBe('main');
    expect(preview.detachedTarget).toBe(true);
    expect(fixture.git(fixture.root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
    expect(await fixture.manager.merge(dir, preview.fingerprint, 'main')).toEqual({
      conflict: false,
    });
    expect(fixture.git(fixture.root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(await readFile(path.join(fixture.root, 'result.txt'), 'utf8')).toBe('result');
  } finally {
    await fixture.close();
  }
}, 30000);

it('差异包含已提交新增、删除和二进制状态，审阅后文件变化会拒绝合入', async () => {
  const fixture = await gitFixture();
  try {
    const dir = await fixture.manager.prepare('review', fixture.root);
    await fixture.manager.materialize(dir);
    await unlink(path.join(dir.cwd, 'binary.dat'));
    await writeFile(path.join(dir.cwd, 'added.txt'), 'added');
    fixture.git(dir.cwd, 'add', '.');
    fixture.git(dir.cwd, 'commit', '-m', '新增与删除');
    const preview = await fixture.manager.diff(dir);
    expect(preview.files.find((file) => file.path === 'added.txt')?.status).toBe('added');
    expect(preview.files.find((file) => file.path === 'binary.dat')).toMatchObject({
      status: 'deleted',
      binary: true,
      bytes: 3,
    });
    await writeFile(path.join(dir.cwd, 'added.txt'), 'changed');
    await expect(fixture.manager.merge(dir, preview.fingerprint)).rejects.toThrow();
    expect(fixture.git(fixture.root, 'rev-parse', 'HEAD')).toBe(dir.git?.head);
  } finally {
    await fixture.close();
  }
}, 20000);

it('Git hook 失败不合入，冲突保留双方内容和 Git 合并现场', async () => {
  const fixture = await gitFixture();
  try {
    const dir = await fixture.manager.prepare('conflict', fixture.root);
    await fixture.manager.materialize(dir);
    await writeFile(path.join(dir.cwd, 'base.txt'), 'task\n');
    const hook = path.join(fixture.root, '.git/hooks/pre-commit');
    await writeFile(hook, '#!/bin/sh\nexit 1\n');
    await chmod(hook, 0o755);
    const blocked = await fixture.manager.diff(dir);
    await expect(fixture.manager.merge(dir, blocked.fingerprint)).rejects.toThrow();
    expect(fixture.git(fixture.root, 'rev-parse', 'HEAD')).toBe(dir.git?.head);
    await unlink(hook);
    await writeFile(path.join(fixture.root, 'base.txt'), 'target\n');
    fixture.git(fixture.root, 'add', '.');
    fixture.git(fixture.root, 'commit', '-m', '修改目标');
    const preview = await fixture.manager.diff(dir);
    expect(await fixture.manager.merge(dir, preview.fingerprint)).toEqual({ conflict: true });
    expect(fixture.git(fixture.root, 'diff', '--name-only', '--diff-filter=U')).toBe('base.txt');
    expect(await readFile(path.join(fixture.root, '.git/MERGE_HEAD'), 'utf8')).not.toBe('');
  } finally {
    await fixture.close();
  }
}, 30000);
