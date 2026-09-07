import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createLocalEventStore } from '@/store/local/event-store';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture(seqs: number[]) {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-sequence-recovery-'));
  roots.push(root);
  const dir = path.join(root, 'shared');
  await mkdir(dir);
  const file = path.join(dir, 'events-00000.jsonl');
  const original = seqs
    .map((seq, index) => `${JSON.stringify({ seq, value: { index } })}\n`)
    .join('');
  await writeFile(file, original);
  return { root, dir, file, original };
}
it('显式允许的流首次读取自动备份并恢复重号，独立实例可继续追加', async () => {
  const f = await fixture([1, 2, 3, 2, 3, 4]);
  const stores = Array.from({ length: 3 }, () =>
    createLocalEventStore({
      root: f.root,
      recoverDuplicateSequences: ['shared'],
    }),
  );
  await expect(Promise.all(stores.map((store) => store.lastSeq('shared')))).resolves.toEqual([
    6, 6, 6,
  ]);
  const rows = [];
  for await (const row of stores[0]!.read('shared')) {
    rows.push(row);
  }
  expect(rows).toEqual(
    Array.from({ length: 6 }, (_, index) => ({ seq: index + 1, value: { index } })),
  );
  const backups = await readdir(path.join(f.dir, '.recovery'));
  expect(backups).toHaveLength(1);
  expect(await readFile(path.join(f.dir, '.recovery', backups[0]!), 'utf8')).toBe(f.original);
  await expect(stores[1]!.append('shared', [{ index: 6 }])).resolves.toEqual({ from: 7, to: 7 });
  expect(await stores[0]!.lastSeq('shared')).toBe(7);
});
it('缺省仍拒收重号，不改动会话等未授权流', async () => {
  const f = await fixture([1, 1]);
  await expect(createLocalEventStore({ root: f.root }).lastSeq('shared')).rejects.toMatchObject({
    code: 'CORRUPT_SEGMENT',
  });
  expect(await readFile(f.file, 'utf8')).toBe(f.original);
});
it.each([
  [1, 3],
  [2, 2],
  [1, 0],
  [1, 2, 2, 5],
])('缺号或非法序号不自动重排：%j', async (...seqs) => {
  const f = await fixture(seqs);
  await expect(
    createLocalEventStore({ root: f.root, recoverDuplicateSequences: ['shared'] }).lastSeq(
      'shared',
    ),
  ).rejects.toMatchObject({ code: 'CORRUPT_SEGMENT' });
  expect(await readFile(f.file, 'utf8')).toBe(f.original);
});
it('完整行无法解析时保留原文件，不以跳行方式恢复', async () => {
  const f = await fixture([1, 1]);
  const damaged = `${f.original}broken\n`;
  await writeFile(f.file, damaged);
  await expect(
    createLocalEventStore({ root: f.root, recoverDuplicateSequences: ['shared'] }).lastSeq(
      'shared',
    ),
  ).rejects.toMatchObject({ code: 'CORRUPT_SEGMENT' });
  expect(await readFile(f.file, 'utf8')).toBe(damaged);
});
it('备份失败时原日志不变，解除故障后同一实例可以重试', async () => {
  const f = await fixture([1, 1]);
  const blocker = path.join(f.dir, '.recovery');
  await writeFile(blocker, 'blocked');
  const store = createLocalEventStore({ root: f.root, recoverDuplicateSequences: ['shared'] });
  await expect(store.lastSeq('shared')).rejects.toBeDefined();
  expect(await readFile(f.file, 'utf8')).toBe(f.original);
  await rm(blocker);
  expect(await store.lastSeq('shared')).toBe(2);
});
it('多分片重号保持原状，避免部分事务恢复', async () => {
  const f = await fixture([1, 1]);
  await writeFile(path.join(f.dir, 'events-00001.jsonl'), '{"seq":2,"value":0}\n');
  await expect(
    createLocalEventStore({ root: f.root, recoverDuplicateSequences: ['shared'] }).lastSeq(
      'shared',
    ),
  ).rejects.toMatchObject({ code: 'CORRUPT_SEGMENT' });
  expect(await readFile(f.file, 'utf8')).toBe(f.original);
});
it('运行期间已观察的历史改写不触发冷恢复', async () => {
  const f = await fixture([1, 2]);
  const store = createLocalEventStore({ root: f.root, recoverDuplicateSequences: ['shared'] });
  expect(await store.lastSeq('shared')).toBe(2);
  const changed = f.original.replace('"seq":2', '"seq":1');
  await writeFile(f.file, changed);
  await expect(store.lastSeq('shared')).rejects.toMatchObject({ code: 'CORRUPT_SEGMENT' });
  expect(await readFile(f.file, 'utf8')).toBe(changed);
});
