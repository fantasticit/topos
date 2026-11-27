import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { readStoragePreferences, updateStoragePreferences } from '@/storage/preferences';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('偏好按当前用户持久化且拒绝过期 revision', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-storage-'));
  roots.push(root);
  const runtime = createProcessContext({ home: root });
  try {
    expect((await readStoragePreferences(runtime.docs, 'alpha')).archive).toEqual({
      enabled: false,
      days: 7,
    });
    await updateStoragePreferences(runtime, 'alpha', 0, { archive: { enabled: true, days: 30 } });
    await expect(
      updateStoragePreferences(runtime, 'alpha', 0, { archive: { enabled: false, days: 7 } }),
    ).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
    expect((await readStoragePreferences(runtime.docs, 'alpha')).archive).toEqual({
      enabled: true,
      days: 30,
    });
    expect((await readStoragePreferences(runtime.docs, 'beta')).revision).toBe(0);
  } finally {
    runtime.dispose();
  }
});
