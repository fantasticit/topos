import { expect, it } from 'vitest';
import type { DocStore } from '@topos/core';
import { createBrowserSettings } from '@/settings.js';
it('本机程序路径持久化需要匹配版本，损坏数据和相对路径不覆盖', async () => {
  let stored: string | null = null;
  const docs = {
    exists: async () => stored !== null,
    delete: async () => {
      stored = null;
      return true;
    },
    list: async () => [],
    read: async () => stored,
    write: async (_key: string, value: string) => {
      stored = value;
    },
    runExclusive: async <T>(_key: string, action: () => Promise<T>) => action(),
  } as DocStore;
  const settings = createBrowserSettings(docs);
  expect(await settings.read()).toEqual({ revision: 0, executable: '' });
  await expect(settings.save({ expectedRevision: 0, executable: 'chromium' })).rejects.toThrow();
  expect(stored).toBeNull();
  expect(await settings.save({ expectedRevision: 0, executable: '/opt/chromium' })).toEqual({
    revision: 1,
    executable: '/opt/chromium',
  });
  await expect(settings.save({ expectedRevision: 0, executable: '/opt/other' })).rejects.toThrow();
  stored = '{';
  await expect(
    settings.save({ expectedRevision: 1, executable: '/opt/chromium' }),
  ).rejects.toThrow();
  expect(stored).toBe('{');
});
