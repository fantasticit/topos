import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { publishLocalExport } from '@/local-export.js';

it('原子发布不覆盖，取消和冲突不留下临时文件', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-export-'));
  try {
    const target = path.join(dir, 'report.json');
    await publishLocalExport(target, 'first');
    await expect(publishLocalExport(target, 'second')).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(target, 'utf8')).toBe('first');
    const controller = new AbortController();
    controller.abort();
    await expect(
      publishLocalExport(path.join(dir, 'cancelled.json'), 'x', controller.signal),
    ).rejects.toBeDefined();
    expect(await readdir(dir)).toEqual(['report.json']);
    await writeFile(target, 'unchanged');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
