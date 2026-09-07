import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { deleteWorkspaceFile } from '@/file-deletion';

it('只删除指定子目录内的普通文件，拒绝越界、目录、符号链接及未确认请求', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-delete-'));
  try {
    await mkdir(path.join(root, 'wiki'));
    await writeFile(path.join(root, 'wiki/file.txt'), 'content');
    await writeFile(path.join(root, 'outside.txt'), 'keep');
    await symlink(root, path.join(root, 'wiki/link'));
    await symlink(path.join(root, 'outside.txt'), path.join(root, 'wiki/symlink.txt'));
    for (const name of ['../outside.txt', '/outside.txt', '.', 'link/outside.txt', 'symlink.txt']) {
      await expect(deleteWorkspaceFile(root, 'wiki', name, true)).rejects.toThrow();
    }
    await expect(deleteWorkspaceFile(root, 'wiki', 'file.txt', false)).rejects.toThrow();
    expect(await readFile(path.join(root, 'wiki/file.txt'), 'utf8')).toBe('content');
    await deleteWorkspaceFile(root, 'wiki', 'file.txt', true);
    await expect(readFile(path.join(root, 'wiki/file.txt'))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    );
    expect(await readFile(path.join(root, 'outside.txt'), 'utf8')).toBe('keep');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
