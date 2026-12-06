import { expect, it } from 'vitest';
import type { DocStore } from '@topos/core';
import { createSitePolicies } from '@/authority/site-policies.js';
import { createBrowserSettings } from '@/settings.js';

function memory() {
  const box = { stored: null as string | null };
  const docs = {
    exists: async () => box.stored !== null,
    delete: async () => {
      box.stored = null;
      return true;
    },
    list: async () => [],
    read: async () => box.stored,
    write: async (_key: string, value: string) => {
      box.stored = value;
    },
    runExclusive: async <T>(_key: string, action: () => Promise<T>) => action(),
  } as DocStore;
  return { box, settings: createBrowserSettings(docs) };
}

it('本机程序路径持久化需要匹配版本，损坏数据和相对路径不覆盖', async () => {
  const { box, settings } = memory();
  expect(await settings.read()).toEqual({
    revision: 0,
    executable: '',
    sitePolicy: 'interactions',
  });
  await expect(settings.save({ expectedRevision: 0, executable: 'chromium' })).rejects.toThrow();
  expect(box.stored).toBeNull();
  expect(await settings.save({ expectedRevision: 0, executable: '/opt/chromium' })).toEqual({
    revision: 1,
    executable: '/opt/chromium',
    sitePolicy: 'interactions',
  });
  await expect(settings.save({ expectedRevision: 0, executable: '/opt/other' })).rejects.toThrow();
  box.stored = '{';
  await expect(
    settings.save({ expectedRevision: 1, executable: '/opt/chromium' }),
  ).rejects.toThrow();
  expect(box.stored).toBe('{');
});

it('旧设置文件没有网站访问审批一项时按缺省读；存了不认识的值按损坏处理', async () => {
  const { box, settings } = memory();
  box.stored = JSON.stringify({ revision: 3, executable: '' });
  expect(await settings.read()).toMatchObject({ revision: 3, sitePolicy: 'interactions' });
  box.stored = JSON.stringify({ revision: 3, executable: '', sitePolicy: 'never' });
  await expect(settings.read()).rejects.toThrow('BROWSER_SETTINGS_INVALID');
});

it('读不到设置时忘掉记下的网站访问审批，回到逐站询问', async () => {
  const policies = createSitePolicies();
  await policies.refresh('u1', async () => 'interactions');
  expect(policies.of('u1')).toBe('interactions');
  await policies.refresh('u1', async () => {
    throw new Error('BROWSER_SETTINGS_INVALID');
  });
  expect(policies.of('u1')).toBeUndefined();
});
