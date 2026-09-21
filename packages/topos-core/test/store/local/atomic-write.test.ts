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

/**
 * **二进制照样原子写。**
 *
 * 这条不是"再测一遍已经测过的东西"：签名此前只收 `string`，而 Node 的
 * `handle.writeFile(contents, 'utf8')` 在拿到 Buffer 时**忽略**那个编码参数——
 * 于是传 Buffer 运行期碰巧是对的、类型上是错的，用例一条都不会红。
 * 头像上传（`topos-agent-identity`）正是第一个真要写字节的调用点。
 *
 * 判的是**逐字节相等**，不是"文件存在"：走了 utf8 编码的话，0x80 以上那些字节
 * 会被替换成 U+FFFD，文件仍然在、长度还变大了。
 */
it('写入的是字节本身，不经过 utf8 编码', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-atomic-binary-'));
  const file = path.join(root, 'avatar.png');
  /* 0x80–0xFF 里挑几个：它们不是合法的 utf8 单字节序列。 */
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x80]);

  await writeFileAtomic(file, bytes);

  expect(await readFile(file)).toEqual(bytes);
  await rm(root, { recursive: true, force: true });
});
