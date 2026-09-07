import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { mkdtemp, rm, readdir, writeFile, mkdir, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createLocalEventStore } from '@/store/local/event-store';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('多个独立实例同时追加和读取同一流，序号连续且载荷一条不丢', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-concurrent-stream-'));
  roots.push(root);
  const stores = Array.from({ length: 12 }, () =>
    createLocalEventStore<number>({ root, maxSegmentRecords: 4 }),
  );
  await stores[0]!.append('shared', [0]);
  await Promise.all(stores.map((store) => store.lastSeq('shared')));
  const results = await Promise.allSettled(
    stores.map((store, index) => store.append('shared', [index + 1])),
  );
  expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
  const rows = [];
  for await (const row of stores[0]!.read('shared')) {
    rows.push(row);
  }
  expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: 13 }, (_, index) => index + 1));
  expect(rows.map((row) => row.value).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 13 }, (_, index) => index),
  );
  await expect(
    Promise.all(
      stores.map(async (store, index) => {
        await store.append('shared', [index + 20]);
        return store.lastSeq('shared');
      }),
    ),
  ).resolves.toHaveLength(12);
  expect(await stores[0]!.lastSeq('shared')).toBe(25);
});

it('独立 Node 进程共享序号分配，跨分片追加不覆盖其他写入者', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-process-stream-'));
  roots.push(root);
  const store = createLocalEventStore<string>({ root });
  await store.append('shared', ['seed']);
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const moduleUrl = new URL('../../src/store/local/event-store.ts', import.meta.url).href;
  const script = `
    import { access, writeFile } from 'node:fs/promises';
    import { createLocalEventStore } from ${JSON.stringify(moduleUrl)};
    const root = process.env.TOPOS_TEST_ROOT;
    const label = process.env.TOPOS_TEST_LABEL;
    const store = createLocalEventStore({ root, maxSegmentRecords: 4 });
    void (async () => {
      await store.lastSeq('shared');
      await writeFile(root + '/ready-' + label, '');
      for (;;) {
        try { await access(root + '/go'); break; }
        catch { await new Promise(resolve => setTimeout(resolve, 5)); }
      }
      for (let index = 0; index < 10; index++) {
        await store.append('shared', [label + ':' + index]);
        await store.lastSeq('shared');
      }
    })();
  `;
  const children = ['a', 'b', 'c'].map((label) =>
    promisify(execFile)(process.execPath, [tsxCli, '--eval', script], {
      env: { ...process.env, TOPOS_TEST_ROOT: root, TOPOS_TEST_LABEL: label },
      timeout: 10000,
    }),
  );
  const completion = Promise.allSettled(children);
  await vi.waitFor(
    async () => {
      expect((await readdir(root)).filter((name) => name.startsWith('ready-'))).toHaveLength(3);
    },
    { timeout: 5000 },
  );
  await writeFile(path.join(root, 'go'), '');
  expect((await completion).every((result) => result.status === 'fulfilled')).toBe(true);
  const rows = [];
  for await (const row of store.read('shared')) {
    rows.push(row);
  }
  expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: 31 }, (_, index) => index + 1));
  expect(new Set(rows.map((row) => row.value)).size).toBe(31);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  '存储根目录可写时，无需父目录写权限即可追加和读取',
  async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'topos-event-parent-'));
    roots.push(parent);
    const root = path.join(parent, 'events');
    await mkdir(root);
    await chmod(parent, 0o555);
    try {
      const store = createLocalEventStore<number>({ root });
      await store.append('shared', [1]);
      expect(await store.lastSeq('shared')).toBe(1);
      expect(await store.segments('shared')).toHaveLength(1);
    } finally {
      await chmod(parent, 0o755);
    }
  },
);
