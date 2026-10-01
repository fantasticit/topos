import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

import { isManagedDirectory, removeManagedDirectory } from '@/asset-remove-rpc.js';

import { withHost } from './support.js';

it('受管路径判定拒绝根目录本身及其父目录', () => {
  const root = path.resolve('managed', 'plugins');

  expect(isManagedDirectory(root, root)).toBe(false);
  expect(isManagedDirectory(root, path.dirname(root))).toBe(false);
});

/**
 * **递归删除只许落在受管根目录里。**
 *
 * `skill.remove` 收到的是一个名字，删的却是一整个目录树。名字到目录之间隔着来源那一层
 * （`dirOf`），而来源可以指到别处去——软链、被改过的技能目录、装到别处的第三方来源。
 * 判定坏掉时不会有任何提示：一次"删掉了这个技能"背后是一次落在受管目录之外的
 * `rm -r`。所以判据落在**那个目录还在不在**，不落在有没有抛。
 */
it('受管目录之外的路径拒绝递归删除，目标原样留在盘上', async () => {
  await withHost(async (_host, home) => {
    const managed = path.join(home, 'skills');
    const outside = path.join(home, 'not-managed');
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, 'keep.txt'), '别删我\n', 'utf8');

    await expect(removeManagedDirectory(managed, outside)).rejects.toBeInstanceOf(Error);

    expect(await readFile(path.join(outside, 'keep.txt'), 'utf8')).toBe('别删我\n');
  });
});
