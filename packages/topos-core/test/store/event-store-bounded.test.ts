import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { createLocalEventStore } from '@/store/local/event-store';

it('有界读取拒绝超量冷日志，取消不读取，正常读取保持序号', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-bounded-'));
  try {
    const store = createLocalEventStore({ root });
    await store.append('s1', [{ text: 'a'.repeat(1000) }]);
    const cold = createLocalEventStore({ root });
    const read = async (maxBytes: number, signal?: AbortSignal) => {
      const rows = [];
      for await (const row of cold.readBounded!('s1', {
        maxBytes,
        ...(signal === undefined ? {} : { signal }),
      })) {
        rows.push(row);
      }
      return rows;
    };
    await expect(read(100)).rejects.toMatchObject({ code: 'READ_LIMIT_EXCEEDED' });
    expect(await read(10_000)).toEqual([{ seq: 1, value: { text: 'a'.repeat(1000) } }]);
    const controller = new AbortController();
    controller.abort();
    await expect(read(10_000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
