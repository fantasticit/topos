import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { documentRenderCacheRoot } from '@topos/document-render';
import { documentStorageMaintenance } from '@/storage-maintenance';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('真实共享缓存只读计量，不把其他用户的缓存授予当前用户删除', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cache-'));
  roots.push(home);
  const runtime = createProcessContext({ home });
  try {
    const directory = documentRenderCacheRoot(runtime.home);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'sample'), 'abc');
    const contribution = documentStorageMaintenance();
    const entries = await contribution.preview!({ process: runtime, userId: 'alpha' });
    expect(entries[0]?.bytes).toBe(3);
    expect(entries[0]?.clearable).toBe(false);
    expect(contribution.clear).toBeUndefined();
    await symlink(home, path.join(directory, 'outside'));
    await expect(contribution.preview!({ process: runtime, userId: 'alpha' })).rejects.toThrow();
  } finally {
    runtime.dispose();
  }
});
