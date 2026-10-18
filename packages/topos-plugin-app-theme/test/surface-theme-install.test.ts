import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { saveAndInstallThemePack } from '@/surface/theme-install.js';
import type { SurfaceThemePack } from '@/surface/model.js';
import { readUserSkin, writeUserSkin } from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const homes: string[] = [];
const PACK: SurfaceThemePack = {
  schemaVersion: 1,
  id: 'surface-theme',
  name: '表面主题',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#336699', secondary: '#557799', surface: '#101820', text: '#F0F4F8' },
};

afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

describe('surface 安装主题包', () => {
  it('先经 owner control 持久化，成功后才交给通用外观端口安装', async () => {
    const order: string[] = [];
    const client = {
      call: vi.fn(async () => void order.push('install')),
      callControl: vi.fn(async () => void order.push('save')),
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient;

    await saveAndInstallThemePack(client, PACK);

    expect(order).toEqual(['save', 'install']);
    expect(client.callControl).toHaveBeenCalledWith('theme.skin.save', PACK);
    expect(client.call).toHaveBeenCalledWith('appearance.installThemePack', { pack: PACK });
  });

  it('owner 保存失败时不调用安装，也不返回可用于显示成功的结果', async () => {
    const client = {
      call: vi.fn(async () => undefined),
      callControl: vi.fn(async () => {
        throw new Error('save failed');
      }),
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient;

    await expect(saveAndInstallThemePack(client, PACK)).rejects.toThrow('save failed');
    expect(client.call).not.toHaveBeenCalled();
  });

  it('持久化后的主题在全新读取中仍可见', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'topos-surface-theme-'));
    homes.push(home);
    const client = {
      call: vi.fn(async () => undefined),
      callControl: vi.fn(async (_method: string, params = {}) => {
        writeUserSkin(themesAt(home), params as Parameters<typeof writeUserSkin>[1]);
      }),
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient;

    await saveAndInstallThemePack(client, PACK);

    expect(readUserSkin(themesAt(home), PACK.id)).toMatchObject(PACK);
  });
});
