import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@/composition/process';
import { createApprovalRuleStore } from '@/security/approval-store';
import { withStorageAccess } from '@/store/local/maintenance-gate';
import { createLocalHistoryMaintenance } from '@/store/local/history-maintenance';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
it('纯文档读取不会向空根写入参与者文档', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-access-'));
  const runtime = createProcessContext({ home });
  cleanups.push(async () => {
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  });
  expect(await runtime.docs.list('')).toEqual([]);
  expect(await runtime.docs.read('missing')).toBeNull();
  expect(await runtime.docs.exists('missing')).toBe(false);
  await runtime.docs.stat?.('missing');
  expect(await runtime.docs.list('')).toEqual([]);
});
it('审计尚未完成时独立读者可读旧规则，授权只能在审计后发布', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-access-'));
  const runtime = createProcessContext({ home });
  const docs = runtime.storage.createDocStore(path.join(home, 'security'));
  const store = createApprovalRuleStore(docs);
  await store.save({
    id: 'rule',
    effect: 'deny',
    scope: 'user',
    matcher: { kind: 'path', root: '/vault', access: 'read' },
    enabled: false,
    createdAt: '2026-11-26T00:00:00.000Z',
  });
  const entered = deferred();
  const release = deferred();
  const writer = createApprovalRuleStore(docs, async () => {
    entered.resolve();
    await release.promise;
  });
  const pending = writer.setEnabled('rule', true);
  cleanups.push(async () => {
    release.resolve();
    await pending;
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  });
  await entered.promise;
  expect((await store.list())[0]?.enabled).toBe(false);
  release.resolve();
  await pending;
  expect((await store.list())[0]?.enabled).toBe(true);
}, 1500);

it('普通事务不能隐式升级成维护独占，失败后仍可独占维护', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-access-'));
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const maintenance = createLocalHistoryMaintenance(home);
  await expect(withStorageAccess(home, () => maintenance.recover())).rejects.toMatchObject({
    code: 'WRITE_CONFLICT',
  });
  await maintenance.recover();
});
