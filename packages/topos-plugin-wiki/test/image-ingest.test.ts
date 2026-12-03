import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { makeToolContext } from '@topos/core/testing';
import { expect, it } from 'vitest';

import { createWikiTools } from '@/tools.js';

it.each([true, false])('根据本轮 Read 权限引导原图读取（%s）', async (canRead) => {
  const workspace = makeToolContext('wiki-image-ingest');
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff]);
  const [init, ingest] = createWikiTools({ now: () => new Date(2026, 7, 22, 12) });
  try {
    if (!init || !ingest) {
      throw new Error('缺少知识库初始化或收录工具');
    }
    expect((await init.execute({}, workspace.ctx)).ok).toBe(true);
    await writeFile(path.join(workspace.root, 'photo.png'), image);
    const result = await ingest.execute(
      { path: 'photo.png', title: 'photo' },
      { ...workspace.ctx, imageInput: true, availableTools: canRead ? [{ name: 'Read' }] : [] },
    );
    expect(result.ok).toBe(true);
    expect(/\bRead\b/u.test(result.output)).toBe(canRead);
    const stored = await readFile(path.join(workspace.root, 'wiki/raw/2026-08-22-photo.png'));
    expect(stored).toEqual(image);
  } finally {
    workspace.cleanup();
  }
});
