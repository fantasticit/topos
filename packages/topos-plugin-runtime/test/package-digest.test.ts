import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPackageDigest } from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-digest-'));
  roots.push(root);
  for (const [relative, text] of [
    ['a.txt', 'alpha\n'],
    ['dist/plugin.js', 'export {};\n'],
    ['dist/deep/z.bin', 'zeta'],
    ['dist/deep/B.txt', 'beta'],
    ['b/c/d.txt', 'delta'],
    ['run.sh', '#!/bin/sh\n'],
    ['node_modules/skip/i.js', 'x'],
  ] as const) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  }
  await chmod(path.join(root, 'run.sh'), 0o755);
  return root;
}

describe('pluginPackageDigest', () => {
  // 固定值由并发化之前的串行实现算出：摘要口径（行格式与排序）一个字节都不许变，
  // 否则已发布 catalog 里记录的摘要会全部对不上。
  it('对固定目录给出与串行实现一致的具体摘要', async () => {
    const root = await fixture();

    expect(await pluginPackageDigest(root, { ignoredRootDirectories: ['node_modules'] })).toBe(
      'sha256:24e035052e4208592f3afe9cc3371b95d2bcf89a5b29ce30440772b9ab5947bd',
    );
    expect(await pluginPackageDigest(root)).toBe(
      'sha256:d3d3ab67c484db2dba3b5e688abf718fbe676151328c7726b114e52c0d78e0b2',
    );
  });
});
