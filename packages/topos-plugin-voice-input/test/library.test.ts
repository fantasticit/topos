import { expect, it } from 'vitest';
import { createVoiceLibrary } from '@/library.js';
import type { DocStore } from '@topos/core';
it('历史默认关闭，清理后迟到结果不复活，术语修改冲突不覆盖', async () => {
  const values = new Map<string, string>();
  const docs = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
    runExclusive: async <T>(_key: string, work: () => Promise<T>) => work(),
  } as DocStore;
  const library = createVoiceLibrary(docs);
  await library.append('not-saved', 0);
  expect((await library.read()).history).toEqual([]);
  let state = await library.read();
  state = await library.update({
    expectedRevision: state.revision,
    operation: 'set-history',
    enabled: true,
  });
  const epoch = state.historyEpoch;
  await library.append('saved', epoch);
  expect((await library.read()).history.map((entry) => entry.text)).toEqual(['saved']);
  state = await library.read();
  await library.update({ expectedRevision: state.revision, operation: 'clear-history' });
  await library.append('late', epoch);
  expect((await library.read()).history).toEqual([]);
  await expect(
    library.update({ expectedRevision: 0, operation: 'add-term', term: 'term' }),
  ).rejects.toThrow('VOICE_LIBRARY_CONFLICT');
});
