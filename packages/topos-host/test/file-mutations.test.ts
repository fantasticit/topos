import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { deleteWorkspaceFile, renameWorkspaceFile } from '@/file-mutations';

it('只删除指定子目录内的普通文件，拒绝越界、目录、符号链接及未确认请求', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-delete-'));
  try {
    await mkdir(path.join(root, 'fixture'));
    await writeFile(path.join(root, 'fixture/file.txt'), 'content');
    await writeFile(path.join(root, 'outside.txt'), 'keep');
    await symlink(root, path.join(root, 'fixture/link'));
    await symlink(path.join(root, 'outside.txt'), path.join(root, 'fixture/symlink.txt'));
    for (const name of ['../outside.txt', '/outside.txt', '.', 'link/outside.txt', 'symlink.txt']) {
      await expect(deleteWorkspaceFile(root, 'fixture', name, true)).rejects.toThrow();
    }
    await expect(deleteWorkspaceFile(root, 'fixture', 'file.txt', false)).rejects.toThrow();
    expect(await readFile(path.join(root, 'fixture/file.txt'), 'utf8')).toBe('content');
    await deleteWorkspaceFile(root, 'fixture', 'file.txt', true);
    await expect(readFile(path.join(root, 'fixture/file.txt'))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    );
    expect(await readFile(path.join(root, 'outside.txt'), 'utf8')).toBe('keep');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('改名只动最后一段，拒绝越界与目录分隔符，同名文件不被覆盖', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-rename-'));
  try {
    await mkdir(path.join(root, 'fixture/gen'), { recursive: true });
    await writeFile(path.join(root, 'fixture/gen/alpha.md'), 'alpha');
    await writeFile(path.join(root, 'fixture/gen/taken.md'), 'taken');
    await writeFile(path.join(root, 'outside.txt'), 'keep');
    await symlink(path.join(root, 'outside.txt'), path.join(root, 'fixture/symlink.md'));
    for (const name of ['../outside.txt', 'gen/beta.md', '', '.', '..', 'taken.md']) {
      await expect(renameWorkspaceFile(root, 'fixture', 'gen/alpha.md', name)).rejects.toThrow();
    }
    await expect(renameWorkspaceFile(root, 'fixture', 'symlink.md', 'beta.md')).rejects.toThrow();
    await expect(renameWorkspaceFile(root, 'fixture', 'gen', 'beta')).rejects.toThrow();
    expect(await readFile(path.join(root, 'fixture/gen/taken.md'), 'utf8')).toBe('taken');
    expect(await readFile(path.join(root, 'outside.txt'), 'utf8')).toBe('keep');
    expect(await renameWorkspaceFile(root, 'fixture', 'gen/alpha.md', 'beta.md')).toBe(
      'gen/beta.md',
    );
    expect(await readFile(path.join(root, 'fixture/gen/beta.md'), 'utf8')).toBe('alpha');
    await expect(readFile(path.join(root, 'fixture/gen/alpha.md'))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    );
    // 只改大小写：在大小写不敏感的文件系统上，「目标已存在」指的正是它自己。
    expect(await renameWorkspaceFile(root, 'fixture', 'gen/beta.md', 'Beta.md')).toBe(
      'gen/Beta.md',
    );
    expect(await readFile(path.join(root, 'fixture/gen/Beta.md'), 'utf8')).toBe('alpha');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
