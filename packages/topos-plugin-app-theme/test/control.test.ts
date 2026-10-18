import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_THEME_CONTROL_METHODS, appThemeControl, appThemePacksCatalog } from '@/control.js';
import { themesRoot } from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const homes: string[] = [];
const SKIN = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
} as const;

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function context() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-theme-control-'));
  homes.push(home);
  return { home, changed: vi.fn() };
}

describe('主题插件控制面', () => {
  it('声明标准主题包提供方与插件私有增删操作', () => {
    expect(APP_THEME_CONTROL_METHODS).toEqual([
      'theme.skin.save',
      'theme.skin.list',
      'theme.skin.remove',
    ]);
    expect(appThemeControl).toMatchObject({
      api: 'topos.platform-control.v1',
      methods: APP_THEME_CONTROL_METHODS,
    });
    expect(appThemePacksCatalog).toMatchObject({
      api: 'topos.platform-catalog.v1',
      read: expect.any(Function),
    });
  });

  it('主题包目录读取 owner 的真实存储并与私有列出操作一致', async () => {
    const { home } = await context();
    const platform = { home };
    await appThemeControl.handle(platform, 'theme.skin.save', { ...SKIN });

    const listed = await appThemeControl.handle(platform, 'theme.skin.list', {});
    const catalog = await appThemePacksCatalog.read(platform);

    expect(catalog).toEqual([SKIN]);
    expect(catalog).toEqual(listed);
  });

  it('保存、列出与删除全部由插件落盘，并通知客户端刷新', async () => {
    const { home, changed } = await context();
    const platform = { home, clientAppearance: { read: () => ({}), write: vi.fn(), changed } };

    await appThemeControl.handle(platform, 'theme.skin.save', { ...SKIN });
    const listed = await appThemeControl.handle(platform, 'theme.skin.list', {});
    await appThemeControl.handle(platform, 'theme.skin.remove', { id: SKIN.id });
    const removed = await appThemeControl.handle(platform, 'theme.skin.list', {});

    expect(listed).toEqual([SKIN]);
    expect(removed).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('无壁纸主题列出后原样存回不会被误判为空参数', async () => {
    const { home } = await context();
    const platform = { home };
    await appThemeControl.handle(platform, 'theme.skin.save', { ...SKIN });
    const listed = (await appThemeControl.handle(platform, 'theme.skin.list', {})) as Record<
      string,
      unknown
    >[];

    await expect(
      appThemeControl.handle(platform, 'theme.skin.save', listed[0] ?? {}),
    ).resolves.toBeUndefined();
  });

  it('保留可选色板与叠加参数，并归一化遮罩颜色', async () => {
    const { home } = await context();
    const platform = { home };
    await appThemeControl.handle(platform, 'theme.skin.save', {
      ...SKIN,
      colors: { ...SKIN.colors, accentAlt: '#7a5cff' },
      heroComposition: { maskColor: '#aabbcc', maskOpacity: 0.4, panelOpacity: 0.6 },
    });

    const listed = (await appThemeControl.handle(platform, 'theme.skin.list', {})) as Record<
      string,
      unknown
    >[];
    expect(listed[0]).toMatchObject({
      colors: { accentAlt: '#7A5CFF' },
      heroComposition: { maskColor: '#AABBCC', maskOpacity: 0.4, panelOpacity: 0.6 },
    });
  });

  it.each([
    [{ ...SKIN, appearance: 'Dark' }, 'appearance'],
    [{ ...SKIN, colors: { ...SKIN.colors, panelAlt: '#123456' } }, 'panelAlt'],
    [{ ...SKIN, heroComposition: { focusZ: 0.5 } }, 'focusZ'],
    [
      {
        ...SKIN,
        appearance: 'light',
        colors: { ...SKIN.colors, surface: '#FFFFFF', text: '#F8F8F8' },
      },
      '4.5',
    ],
  ])('坏主题被插件拒绝并点名问题字段', async (draft, problem) => {
    const { home } = await context();

    await expect(appThemeControl.handle({ home }, 'theme.skin.save', draft)).rejects.toThrow(
      problem,
    );
    await expect(appThemeControl.handle({ home }, 'theme.skin.list', {})).resolves.toEqual([]);
  });

  it('用户上传的 data URL 壁纸可经控制面保存', async () => {
    const { home } = await context();
    const platform = { home };
    await appThemeControl.handle(platform, 'theme.skin.save', {
      ...SKIN,
      hero: 'data:image/png;base64,iVBORw0KGgo=',
    });

    const listed = (await appThemeControl.handle(platform, 'theme.skin.list', {})) as Record<
      string,
      unknown
    >[];
    expect(listed[0]?.hero).toContain('base64,');
  });

  it('盘上已有的低对比度主题原样存回放行，改坏或换标识仍拒绝', async () => {
    const { home } = await context();
    const dim = {
      ...SKIN,
      id: 'dim-legacy',
      appearance: 'light',
      colors: { ...SKIN.colors, surface: '#FFFFFF', text: '#F8F8F8' },
    } as const;
    const directory = path.join(themesRoot(themesAt(home)), dim.id);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'theme.json'), `${JSON.stringify(dim)}\n`, 'utf8');
    const platform = { home };
    const listed = (await appThemeControl.handle(platform, 'theme.skin.list', {})) as Record<
      string,
      unknown
    >[];

    await expect(
      appThemeControl.handle(platform, 'theme.skin.save', listed[0] ?? {}),
    ).resolves.toBeUndefined();
    await expect(
      appThemeControl.handle(platform, 'theme.skin.save', {
        ...(listed[0] ?? {}),
        colors: { ...dim.colors, text: '#FAFAFA' },
      }),
    ).rejects.toThrow('4.5');
    await expect(
      appThemeControl.handle(platform, 'theme.skin.save', {
        ...dim,
        id: 'another-theme',
      }),
    ).rejects.toThrow('4.5');
  });
});
