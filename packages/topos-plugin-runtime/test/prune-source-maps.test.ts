import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { pruneSourceMaps } from '@/prune-source-maps.js';

it('递归移除配对的编译映射，保留普通数据、未配对映射与同名目录', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-source-maps-'));
  try {
    const nested = path.join(root, 'nested');
    await mkdir(nested);
    const compiled = ['a.js', 'b.cjs', 'c.mjs', 'd.css', 'e.d.ts', 'f.d.cts', 'g.d.mts'];
    const retained = ['region.map', 'unpaired.js.map', 'data.wasm', ...compiled];
    await Promise.all(
      [...retained, ...compiled.map((file) => `${file}.map`)].map((file) =>
        writeFile(path.join(nested, file), file),
      ),
    );
    await mkdir(path.join(root, 'folder.js.map'));
    await writeFile(path.join(root, 'folder.js'), 'export {};');

    await pruneSourceMaps(root);

    expect((await readdir(nested)).sort()).toEqual(retained.sort());
    expect((await readdir(root)).sort()).toEqual(['folder.js', 'folder.js.map', 'nested']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
