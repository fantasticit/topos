import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext, userDataDocKey } from '@topos/core';
import { scopedDocuments } from '@/scoped-documents.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-documents-'));
  homes.push(home);
  return { home, runtime: createProcessContext({ home }), userId: 'local' };
}
it('同修订并发写入只有一方成功，用户数据隔离', async () => {
  const c = await fixture();
  const store = scopedDocuments<{ value: number }>(c, 'fixture-documents');
  const results = await Promise.allSettled([
    store.write('record', 0, { value: 1 }),
    store.write('record', 0, { value: 2 }),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({
    reason: { code: 'REVISION_CONFLICT' },
  });
  expect((await store.read('record'))?.revision).toBe(1);
  expect(await scopedDocuments({ ...c, userId: 'other' }, 'fixture-documents').list()).toEqual([]);
  await expect(store.write('../escape', 0, { value: 3 })).rejects.toThrow();
});
it('损坏记录保留原文，失效作用域拒绝写入', async () => {
  const c = await fixture();
  const key = userDataDocKey(c.userId, 'fixture-documents', 'broken.json');
  await c.runtime.docs.write(key, '{');
  await expect(scopedDocuments(c, 'fixture-documents').read('broken')).rejects.toMatchObject({
    code: 'STATE_CORRUPT',
  });
  expect(await c.runtime.docs.read(key)).toBe('{');
  const controller = new AbortController();
  controller.abort();
  await expect(
    scopedDocuments({ ...c, signal: controller.signal }, 'fixture-documents').write(
      'record',
      0,
      {},
    ),
  ).rejects.toThrow();
});
