import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeFileAtomic } from '@/store/local/atomic-write.js';

const rename = vi.hoisted(() => vi.fn());
vi.mock('node:fs/promises', async () => ({
  ...(await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')),
  rename,
}));
const directories: string[] = [];
beforeEach(async () => {
  const original = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  rename.mockReset().mockImplementation(original.rename);
});
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'topos-atomic-retry-'));
  directories.push(directory);
  const file = path.join(directory, 'document.json');
  await writeFile(file, 'OLD_CONTENT');
  return { directory, file };
}

it('共享锁临时阻止 rename 时，保留旧内容并重试同一临时文件', async () => {
  const { directory, file } = await fixture();
  rename.mockImplementationOnce(async () => {
    expect(await readFile(file, 'utf8')).toBe('OLD_CONTENT');
    throw Object.assign(new Error('sharing violation'), { code: 'EPERM' });
  });
  await writeFileAtomic(file, 'NEW_CONTENT');
  expect(await readFile(file, 'utf8')).toBe('NEW_CONTENT');
  expect(rename).toHaveBeenCalledTimes(2);
  expect(rename.mock.calls[0]).toEqual(rename.mock.calls[1]);
  expect(await readdir(directory)).toEqual(['document.json']);
});

it.each(['EPERM', 'ENOSPC'])('永久 %s 失败保持旧文档并清理临时文件，重试有上限', async (code) => {
  const { directory, file } = await fixture();
  const error = Object.assign(new Error('write rejected'), { code });
  rename.mockRejectedValue(error);
  await expect(writeFileAtomic(file, 'NEW_CONTENT')).rejects.toBe(error);
  expect(rename).toHaveBeenCalledTimes(code === 'EPERM' ? 5 : 1);
  expect(await readFile(file, 'utf8')).toBe('OLD_CONTENT');
  expect(await readdir(directory)).toEqual(['document.json']);
});
